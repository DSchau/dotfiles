/**
 * Stale-session compaction.
 *
 * Coming back to a big session after the prompt cache has expired re-bills the whole
 * context at full price on the expensive model (e.g. 180k tokens on Opus). Instead,
 * when a prompt arrives after a long idle gap, this:
 *   1. holds the prompt,
 *   2. compacts the session with GPT-5.4 Mini via OpenRouter (pi-memory already keeps durable
 *      facts, so the summary only needs the working state). Built-in pi compaction has no
 *      model setting and uses the active model, so this handler intercepts ALL compactions
 *      (manual/threshold/overflow too), not just stale ones; non-stale ones keep the recent
 *      messages pi would have kept (preparation.firstKeptEntryId).
 *   3. re-sends the prompt against the small compacted context.
 * The whole context is summarized (retain-none), not just the part beyond keepRecentTokens.
 *
 * Env:
 *   PI_STALE_COMPACT_IDLE_MIN    idle minutes before compacting (default 60)
 *   PI_STALE_COMPACT_MIN_TOKENS  only compact contexts at least this big (default 30000)
 *   PI_STALE_COMPACT_MODEL       override the summarizer, provider/model (default: pack above)
 *   PI_STALE_COMPACT=0           disable
 */

import { uuidv7 } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { convertToLlm, serializeConversation } from "@earendil-works/pi-coding-agent";

const IDLE_MS = Number(process.env.PI_STALE_COMPACT_IDLE_MIN ?? 60) * 60_000;
const MIN_TOKENS = Number(process.env.PI_STALE_COMPACT_MIN_TOKENS ?? 30_000);

// One summarizer for every session: GPT-5.4 Mini via OpenRouter. Uniform and fast
// (seconds, vs ~7 min for Glimmer to re-read a 100K-token context at ~235 tok/s, and
// vs re-billing the active frontier model). No Claude anywhere in the compaction path.
// PI_STALE_COMPACT_MODEL overrides it.
function summarizerFor(_ctx: { model?: { provider: string; id: string } }): string {
	return process.env.PI_STALE_COMPACT_MODEL ?? "openrouter/openai/gpt-5.4-mini";
}

export default function (pi: ExtensionAPI) {
	if (process.env.PI_STALE_COMPACT === "0") return;

	let staleCompaction = false;
	let staleSummarizer = "";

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

		staleSummarizer = summarizerFor(ctx);
		ctx.ui.notify(
			`Idle ${Math.round(idleMs / 60_000)}m, cache is cold: compacting ${Math.round(tokens / 1000)}k tokens with ${staleSummarizer} before sending`,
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
		const summarizer = staleSummarizer || summarizerFor(ctx);
		const slash = summarizer.indexOf("/");
		const model = ctx.modelRegistry.find(summarizer.slice(0, slash), summarizer.slice(slash + 1));
		if (!model) {
			ctx.ui.notify(`Summarizer ${summarizer} not found, using default compaction`, "warning");
			return;
		}

		const { preparation, customInstructions, signal } = event;
		const { tokensBefore } = preparation;
		// Stale resumption: summarize the whole projection and retain nothing verbatim.
		// Other compactions: summarize only what pi would summarize, and keep its
		// firstKeptEntryId so recent turns stay verbatim.
		const isStale = staleCompaction;
		staleCompaction = false;
		const messages = isStale
			? ctx.sessionManager.buildSessionProjection().messages.filter((m) => m.role !== "system")
			: [...preparation.messagesToSummarize, ...preparation.turnPrefixMessages];
		const previousContext = !isStale && preparation.previousSummary
			? `\n\nPrevious summary for context:\n${preparation.previousSummary}`
			: "";
		const conversation = serializeConversation(convertToLlm(messages));
		ctx.ui.notify(`Compacting ${tokensBefore.toLocaleString()} tokens with ${summarizer}`, "info");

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
									text: `Summarize this coding-agent conversation so work can continue from the summary alone.${previousContext} ${customInstructions ?? ""}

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
			// Stale: firstKeptEntryId omitted => retain-none compaction (nothing kept verbatim).
			// Other compactions: keep preparation.firstKeptEntryId (recent turns verbatim).
			return isStale
				? { compaction: { summary, tokensBefore, usage: response.usage } as any }
				: { compaction: { summary, firstKeptEntryId: preparation.firstKeptEntryId, tokensBefore, usage: response.usage } as any };
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			ctx.ui.notify(`Summary with ${summarizer} failed (${message}), using default compaction`, "warning");
			return;
		}
	});
}
