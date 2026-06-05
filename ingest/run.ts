/**
 * Ingestion entrypoint: card markdown -> structured rows in Postgres.
 *
 * Pipeline: split pages -> classify -> extract each page to JSON (Claude, or a
 * fixtures dir) -> validate (Zod) -> load into Postgres in one transaction.
 *
 * Usage:
 *   npm run ingest -- data/cards/FRIDAY_SARATOGA1.md
 *   npm run ingest -- <file> --dry-run                 # split/classify only
 *   npm run ingest -- <file> --no-db                   # extract+validate, no write
 *   npm run ingest -- <file> --pages=1-3               # only these pages
 *   npm run ingest -- <file> --limit=10                # cap pages extracted
 *   npm run ingest -- <file> --fixtures=ingest/fixtures # use pre-extracted JSON
 *
 * Live extraction needs ANTHROPIC_API_KEY; DB load needs DATABASE_URL.
 */
import "./load-env";
import { existsSync, readFileSync } from "node:fs";
import { resolve, basename } from "node:path";
import { createAnthropic } from "../lib/anthropic";
import { parseCardMeta, splitPages, type CardPage } from "./split";
import { extractPageLive, type ExtractedPage } from "./extract";
import { runBatch } from "./batch";
import { HorseDetailPageSchema, RaceSummarySchema } from "./schema";
import { createPool } from "./db";
import { loadCard, type LoadInput, type FailedPage } from "./load";

interface Args {
  file: string;
  dryRun: boolean;
  noDb: boolean;
  pages: [number, number] | null;
  limit: number | null;
  fixtures: string | null;
  concurrency: number;
  batch: boolean;
  batchId: string | null;
}

function parseArgs(argv: string[]): Args {
  const positional = argv.find((a) => !a.startsWith("--"));
  const flag = (name: string) => argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
  const has = (name: string) => argv.includes(`--${name}`);

  let pages: [number, number] | null = null;
  const p = flag("pages");
  if (p) {
    const [a, b] = p.split("-").map(Number);
    pages = [a, Number.isFinite(b) ? b : a];
  }

  return {
    file: positional ?? "data/cards/FRIDAY_SARATOGA1.md",
    dryRun: has("dry-run"),
    noDb: has("no-db"),
    pages,
    limit: flag("limit") ? Number(flag("limit")) : null,
    fixtures: flag("fixtures") ?? null,
    concurrency: flag("concurrency") ? Number(flag("concurrency")) : 4,
    batch: has("batch"),
    batchId: flag("batch-id") ?? null,
  };
}

/** Simple concurrency-limited map. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

function readFixture(dir: string, page: CardPage): ExtractedPage | null {
  const path = resolve(process.cwd(), dir, `page-${page.pageNumber}.json`);
  if (!existsSync(path)) return null;
  const json = JSON.parse(readFileSync(path, "utf8"));
  if (page.kind === "race-summary") {
    return { kind: "race-summary", pageNumber: page.pageNumber, data: RaceSummarySchema.parse(json) };
  }
  return { kind: "horse-detail", pageNumber: page.pageNumber, data: HorseDetailPageSchema.parse(json) };
}

/** Verify the DB target is reachable and has the schema, before any API spend. */
async function preflightDb(): Promise<void> {
  const url = process.env.DATABASE_URL ?? "";
  const host = url.replace(/^.*@/, "@").replace(/\?.*$/, "") || "(unset)";
  const pool = createPool();
  try {
    const { rows } = await pool.query(
      "select to_regclass('public.race_cards') as t, current_database() as db",
    );
    if (!rows[0]?.t) {
      throw new Error(
        `DB preflight failed: connected to ${host} (db ${rows[0]?.db}) but table ` +
          `public.race_cards is missing. Wrong database, or migrations not applied. ` +
          `Check DATABASE_URL in .env.local (a global DATABASE_URL can shadow it).`,
      );
    }
    console.log(`DB preflight OK: ${host} (db ${rows[0].db})`);
  } finally {
    await pool.end();
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const path = resolve(process.cwd(), args.file);
  const markdown = readFileSync(path, "utf8");
  const meta = parseCardMeta(markdown);
  const allPages = splitPages(markdown);

  const counts = allPages.reduce<Record<string, number>>((acc, p) => {
    acc[p.kind] = (acc[p.kind] ?? 0) + 1;
    return acc;
  }, {});
  console.log(`Card: ${meta.title}`);
  console.log(`Track/date: ${meta.track} / ${meta.raceDate}`);
  console.log(`Pages: ${allPages.length}`, counts);

  if (args.dryRun) {
    console.log("\n--dry-run: split/classify only. Done.");
    return;
  }

  // Pages we know how to extract.
  let pages = allPages.filter((p) => p.kind === "race-summary" || p.kind === "horse-detail");
  if (args.pages) {
    const [a, b] = args.pages;
    pages = pages.filter((p) => p.pageNumber >= a && p.pageNumber <= b);
  }
  if (args.limit != null) pages = pages.slice(0, args.limit);

  const skippedUnknown = allPages.filter((p) => p.kind === "unknown").length;

  // Fail fast if the DB target is wrong/unreachable BEFORE spending on the API.
  // (A stray global DATABASE_URL once pointed this at the wrong project, which
  // only surfaced at the load step after a full extraction run.)
  if (!args.noDb) await preflightDb();

  let inputTokens = 0;
  let cacheRead = 0;
  const failures: FailedPage[] = [];
  let extracted: ExtractedPage[];

  if (args.batch || args.batchId) {
    // Batch API path: ~50% cheaper and not bound by the live per-minute rate
    // limits. Submit all pages, poll, then collect + validate the results.
    const client = createAnthropic({ maxRetries: 8 });
    const r = await runBatch(client, pages, {
      batchId: args.batchId ?? undefined,
      log: (m) => console.log(m),
    });
    extracted = r.extracted;
    failures.push(...r.failures);
    inputTokens = r.usage.input;
    cacheRead = r.usage.cacheRead;
  } else {
    // Live path: fixtures (no API) or per-page streaming calls. A generous retry
    // budget lets the SDK ride out rate limits (it honors `retry-after`).
    const client = args.fixtures ? null : createAnthropic({ maxRetries: 8 });

    // One page's extraction (may throw — the API or Zod can reject a page).
    const extractOnce = async (page: CardPage): Promise<ExtractedPage | null> => {
      if (args.fixtures) {
        const fx = readFixture(args.fixtures, page);
        if (!fx) console.warn(`  (no fixture for page ${page.pageNumber} — skipped)`);
        return fx;
      }
      const { data, usage } = await extractPageLive(client!, page);
      inputTokens += usage.input_tokens;
      cacheRead += usage.cache_read_input_tokens ?? 0;
      return data;
    };

    // Resilient wrapper: a single bad page (transient API error, a
    // non-deterministic bad extraction, or a Zod miss) must not abort an
    // expensive run. Retry once, then quarantine the page and keep going.
    const extractPage = async (page: CardPage): Promise<ExtractedPage | null> => {
      try {
        return await extractOnce(page);
      } catch (err) {
        const first = err instanceof Error ? err.message : String(err);
        try {
          await new Promise((r) => setTimeout(r, 1500));
          const retried = await extractOnce(page);
          console.warn(`  ⟳ page ${page.pageNumber} (${page.kind}) recovered on retry`);
          return retried;
        } catch (err2) {
          const second = err2 instanceof Error ? err2.message : String(err2);
          console.warn(`  ✗ page ${page.pageNumber} (${page.kind}) failed: ${second}`);
          failures.push({ pageNumber: page.pageNumber, kind: page.kind, error: second || first });
          return null;
        }
      }
    };

    extracted = (await mapLimit(pages, args.concurrency, extractPage)).filter(
      (x): x is ExtractedPage => x !== null,
    );
  }

  const raceSummaries = extracted
    .filter((e) => e.kind === "race-summary")
    .map((e) => (e as Extract<ExtractedPage, { kind: "race-summary" }>).data);
  const horseDetailPages = extracted
    .filter((e) => e.kind === "horse-detail")
    .map((e) => ({ pageNumber: e.pageNumber, data: (e as Extract<ExtractedPage, { kind: "horse-detail" }>).data }));

  console.log(
    `\nExtracted: ${raceSummaries.length} race pages, ${horseDetailPages.length} horse-detail pages` +
      (skippedUnknown ? `, ${skippedUnknown} unknown pages skipped` : ""),
  );
  if (!args.fixtures) {
    console.log(`Tokens: ${inputTokens} input (${cacheRead} cache-read).`);
  }
  if (failures.length) {
    console.warn(
      `\n⚠ ${failures.length} page(s) failed extraction and were quarantined:` +
        failures.map((f) => `\n    page ${f.pageNumber} (${f.kind}): ${f.error}`).join(""),
    );
  }

  if (args.noDb) {
    console.log("\n--no-db: skipping DB load. Done.");
    return;
  }

  const input: LoadInput = {
    meta,
    sourceFilename: basename(args.file),
    pageCount: allPages.length,
    raceSummaries,
    horseDetailPages,
    failedPages: failures,
  };

  const pool = createPool();
  const conn = await pool.connect();
  try {
    const res = await loadCard(conn, input);
    console.log("\nLoaded into Postgres:");
    console.log(
      `  card ${res.cardId}\n  ${res.races} races, ${res.entries} entries, ${res.pastLines} past lines,` +
        `\n  ${res.profiles} profiles, ${res.trainerStats} trainer-stat rows, ${res.tgMonthly} monthly rows,` +
        `\n  ${res.warnings} parse warnings`,
    );
  } finally {
    conn.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
