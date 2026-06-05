import type Anthropic from "@anthropic-ai/sdk";
import type { CardPage } from "./split";
import { pageRequestParams, parsePageMessage, type ExtractedPage } from "./extract";
import type { FailedPage } from "./load";

/**
 * Extract a whole card via the Anthropic **Message Batches API**.
 *
 * Why batch over the live per-page path: ~50% cheaper, and it sidesteps the
 * low-tier per-minute rate limits entirely (no concurrency=1 grind). Trade-off:
 * it's submit-then-poll. Each page is one request keyed by `page-<n>`; results
 * are matched back by that custom_id, validated, and returned in the same shape
 * the loader expects.
 *
 * Resumable: pass an existing `batchId` to skip submission and just await +
 * collect (handy if a previous poll was interrupted — the batch keeps running
 * server-side).
 */
const POLL_MS = 12_000;

export interface BatchResult {
  batchId: string;
  extracted: ExtractedPage[];
  failures: FailedPage[];
  usage: { input: number; cacheRead: number };
}

export async function runBatch(
  client: Anthropic,
  pages: CardPage[],
  opts: { batchId?: string; log?: (m: string) => void } = {},
): Promise<BatchResult> {
  const log = opts.log ?? (() => {});
  const byCustomId = new Map(pages.map((p) => [`page-${p.pageNumber}`, p]));

  let batchId = opts.batchId;
  if (!batchId) {
    const requests = pages.map((p) => ({
      custom_id: `page-${p.pageNumber}`,
      params: pageRequestParams(p),
    }));
    const batch = await client.messages.batches.create({ requests });
    batchId = batch.id;
    log(`Submitted batch ${batchId} (${requests.length} requests).`);
    log(`  If interrupted, resume with:  --batch-id=${batchId}`);
  } else {
    log(`Resuming existing batch ${batchId}`);
  }

  // Poll until the batch ends. Small batches usually finish in minutes.
  for (;;) {
    const b = await client.messages.batches.retrieve(batchId);
    const c = b.request_counts;
    log(
      `  ${b.processing_status}: processing=${c.processing} succeeded=${c.succeeded} ` +
        `errored=${c.errored} canceled=${c.canceled} expired=${c.expired}`,
    );
    if (b.processing_status === "ended") break;
    await new Promise((r) => setTimeout(r, POLL_MS));
  }

  // Collect results, matching back to pages and validating each.
  const extracted: ExtractedPage[] = [];
  const failures: FailedPage[] = [];
  let input = 0;
  let cacheRead = 0;

  for await (const entry of await client.messages.batches.results(batchId)) {
    const page = byCustomId.get(entry.custom_id);
    if (!page) continue;
    const res = entry.result;
    if (res.type === "succeeded") {
      input += res.message.usage.input_tokens;
      cacheRead += res.message.usage.cache_read_input_tokens ?? 0;
      try {
        extracted.push(parsePageMessage(page, res.message));
      } catch (err) {
        failures.push({
          pageNumber: page.pageNumber,
          kind: page.kind,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    } else {
      const detail =
        res.type === "errored" ? JSON.stringify(res.error) : res.type;
      failures.push({
        pageNumber: page.pageNumber,
        kind: page.kind,
        error: `batch result ${res.type}: ${detail}`,
      });
    }
  }

  return { batchId, extracted, failures, usage: { input, cacheRead } };
}
