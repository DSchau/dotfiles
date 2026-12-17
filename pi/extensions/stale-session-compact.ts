/**
 * Stale-session compaction.
 *
 * Coming back to a big session after the prompt cache has expired re-bills the whole
 * context at full price on the expensive model (e.g. 180k tokens on Opus). Instead,
 * when a prompt arrives after a long idle gap, this:
 *   1. holds the prompt,
 *   2. compacts the session with a cheap model (pi-memory already keeps durable facts,
 *      so the summary only needs the working state),
 *   3. re-sends the prompt against the small compacted context.
 * The whole context is summarized (retain-none), not just the part beyond keepRecentTokens.
 *
 * Env:
 *   PI_STALE_COMPACT_IDLE_MIN    idle minutes before compacting (default 60)
 *   PI_STALE_COMPACT_MIN_TOKENS  only compact contexts at least this big (default 30000)
 *   PI_STALE_COMPACT_MODEL       summarizer, provider/model (default openrouter/anthropic/claude-haiku-5.5)
 *   PI_STALE_COMPACT=0           disable
 */

import { uuidv7 } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { convertToLlm, serializeConversation } from "@earendil-works/pi-coding-agent";

const IDLE_MS = Number(process.env.PI_STALE_COMPACT_IDLE_MIN ?? 60) * 60_000;
const MIN_TOKENS = Number(process.env.PI_STALE_COMPACT_MIN_TOKENS ?? 30_000);
const MODEL = process.env.PI_STALE_COMPACT_MODEL ?? "openrouter/anthropic/claude-haiku-5.5";

export default function (pi: ExtensionAPI) {
	if (process.env.PI_STALE_COMPACT === "0") return;

	let staleCompaction = false;

	pi.on("input", async (event, ctx) => {
		// Our own re-send, or a steer/follow-up into a running (warm) session.
		if (event.source === "extension" || event.streamingBehavior) return { action: "continue" };
		if (!ctx.isIdle()) return { action: "continue" };

		const last = ctx.sessionManager.getLeafEntry();
		if (!last) return { action: "continue" };
		const idleMs = Date.now() - Date.parse(last.timestamp);
		const tokens = ctx.getContextUsage()?.tokens ?? 0;
		if (!(idleMs >= IDLE_MS) || tokens < MIN_TOKENS) return { action: "continue" };

		const content = event.images?.length
			? [{ type: "text" as const, text: event.text }, ...event.images]
			: event.text;
		const resend = () => pi.sendUserMessage(content);

		ctx.ui.notify(
			`Idle ${Math.round(idleMs / 60_000)}m, cache is cold: compacting ${Math.round(tokens / 1000)}k tokens with ${MODEL} before sending`,
			"info",
		);
		staleCompaction = true;
		ctx.compact({
			customInstructions:
				"The user is resuming after a long break. Durable preferences/decisions/lessons live in pi-memory, so focus on current task state, open threads, and files in play.",
			onComplete: () => {
				staleCompaction = false;
				resend();
			},
			onError: (err) => {
				staleCompaction = false;
				ctx.ui.notify(`Stale-session compaction failed (${err.message}); sending as-is`, "warning");
				resend();
			},
		});
		return { action: "handled" };
	});

	pi.on("session_before_compact", async (event, ctx) => {
		if (!staleCompaction) return;

		const slash = MODEL.indexOf("/");
		const model = ctx.modelRegistry.find(MODEL.slice(0, slash), MODEL.slice(slash + 1));
		if (!model) {
			ctx.ui.notify(`Summarizer ${MODEL} not found, using default compaction`, "warning");
			return;
		}

		// Retain-none: summarize the whole current context (including any earlier summary and the
		// recent turns pi would normally keep verbatim) so the resumed context is just the summary.
		const { preparation, customInstructions, signal } = event;
		const { tokensBefore } = preparation;
		const messages = ctx.sessionManager.buildSessionProjection().messages.filter((m) => m.role !== "system");
		const conversation = serializeConversation(convertToLlm(messages));

		try {
			const response = await ctx.modelRegistry.complete(
				model,
				{
					messages: [
						{
							role: "user",
							content: [
								{
									type: "text",
									text: `Summarize this coding-agent conversation so work can continue from the summary alone. ${customInstructions ?? ""}

Cover: goal, what was done (files changed, commands that worked), current state, open questions / next steps. Keep the user's latest request and any unresolved question verbatim. Be concise; structured markdown.

<conversation>
${conversation}
</conversation>`,
								},
							],
							timestamp: Date.now(),
						},
					],
				},
				{ maxTokens: 8192, signal, cacheRetention: "none", sessionId: uuidv7() },
			);
			const summary = response.content
				.filter((c): c is { type: "text"; text: string } => c.type === "text")
				.map((c) => c.text)
				.join("\n");
			if (!summary.trim()) return;
			// firstKeptEntryId omitted => pi stores a retain-none compaction (nothing kept verbatim).
			return { compaction: { summary, tokensBefore, usage: response.usage } as any };
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			ctx.ui.notify(`Cheap summary failed (${message}), using default compaction`, "warning");
			return;
		}
	});
}
