/**
 * Stale-session compaction.
 *
 * Coming back to a big session after the prompt cache has expired re-bills the whole
 * context at full price on the expensive model (e.g. 180k tokens on Opus). Instead,
 * when a prompt arrives after a long idle gap, this:
 *   1. holds the prompt,
 *   2. compacts the session with a cheap/fast model from the same provider as the active
 *      model (pi-memory already keeps durable facts, so the summary only needs the working
 *      state): local llama.cpp -> Glimmer (free), Anthropic -> Haiku, OpenAI -> GPT mini,
 *      Google -> Gemini Flash-Lite, anything else -> local Glimmer. Built-in pi compaction
 *      has no model setting and uses the active model, so this handler intercepts ALL
 *      compactions (manual/threshold/overflow too), not just stale ones; non-stale ones
 *      keep the recent messages pi would have kept (preparation.firstKeptEntryId).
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
const LOCAL_SUMMARIZER = "llama.cpp/muse-glimmer-1.5";

// Pack: summarize with a cheap/fast model from the same provider as the active model,
// so local sessions stay free and frontier sessions stay on their provider's cheap tier.
// Coding defaults per pack: llama.cpp/muse-glimmer-1.5, openrouter/anthropic/claude-opus-5.5,
// openrouter/openai/gpt-5.5, openrouter/google/gemini-4-neon. /model switches pack and
// summarizer together; PI_STALE_COMPACT_MODEL overrides the summarizer.
function summarizerFor(ctx: { model?: { provider: string; id: string } }): string {
	if (process.env.PI_STALE_COMPACT_MODEL) return process.env.PI_STALE_COMPACT_MODEL;
	const { provider, id } = ctx.model ?? {};
	if (provider === "llama.cpp") return LOCAL_SUMMARIZER;
	if (provider === "openrouter" && id?.startsWith("anthropic/")) return "openrouter/anthropic/claude-haiku-5.5";
	if (provider === "openrouter" && id?.startsWith("openai/")) return "openrouter/openai/gpt-5.4-mini";
	if (provider === "openai") return "openai/gpt-5.4-mini"; // direct provider: id has no openai/ prefix
	if (provider === "openrouter" && id?.startsWith("google/")) return "openrouter/google/gemini-3.5-flash-lite";
	if (provider === "claude-code") return "claude-code/haiku";
	// Never re-bill compaction on the active (frontier) model: fall back to local Glimmer.
	return LOCAL_SUMMARIZER;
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
