import Anthropic from "@anthropic-ai/sdk";

/** Default models. Override via env if needed. */
export const INGEST_MODEL = process.env.ANTHROPIC_INGEST_MODEL ?? "claude-opus-4-8";
export const CHAT_MODEL = process.env.ANTHROPIC_CHAT_MODEL ?? "claude-opus-4-8";

/**
 * Anthropic client factory. Used by both the ingestion parser (LLM extraction)
 * and the chatbot. Reads ANTHROPIC_API_KEY from the environment.
 *
 * `maxRetries` lets bulk callers (ingestion) ride out rate limits: the SDK
 * retries 429s honoring the `retry-after` header, so on a low usage tier a
 * paced run waits out the per-minute window instead of failing. Chat keeps the
 * SDK default (2) for snappy responses.
 */
export function createAnthropic(opts: { maxRetries?: number } = {}) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      "ANTHROPIC_API_KEY not set. Add it to .env.local — see .env.local.example.",
    );
  }
  return new Anthropic({ apiKey, ...(opts.maxRetries != null ? { maxRetries: opts.maxRetries } : {}) });
}
