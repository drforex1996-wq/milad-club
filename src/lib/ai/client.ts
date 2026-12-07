/**
 * Minimal AI provider client (Anthropic Messages API over fetch, no SDK).
 * Returns null when no API key is configured, so callers never call out
 * when AI is not set up.
 */
import { env } from "../env";

export interface AiRequest { model: string; system: string; user: string; maxTokens: number }
export interface AiResponse { text: string; inputTokens: number; outputTokens: number }
export interface AiClient { complete(r: AiRequest): Promise<AiResponse> }

export class AiProviderError extends Error {
  constructor(message: string, readonly status: number | null) { super(message); }
}

let override: AiClient | null = null;
/** Tests (and future providers) can supply their own client. */
export function setAiClient(c: AiClient | null) { override = c; }

export function getAiClient(): AiClient | null {
  if (override) return override;
  const key = env.anthropicApiKey;
  return key ? anthropicClient(key) : null;
}

function anthropicClient(apiKey: string): AiClient {
  return {
    async complete(r) {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: r.model, max_tokens: r.maxTokens, system: r.system, messages: [{ role: "user", content: r.user }] }),
        signal: AbortSignal.timeout(25_000),
      });
      const body = await res.json().catch(() => null) as {
        content?: { type: string; text?: string }[]; usage?: { input_tokens?: number; output_tokens?: number }; error?: { message?: string };
      } | null;
      if (!res.ok || !body) throw new AiProviderError(body?.error?.message ?? `HTTP ${res.status}`, res.status);
      const text = (body.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("\n").trim();
      return { text, inputTokens: body.usage?.input_tokens ?? 0, outputTokens: body.usage?.output_tokens ?? 0 };
    },
  };
}
