import type Anthropic from "@anthropic-ai/sdk";
import { zodToJsonSchema } from "zod-to-json-schema";
import { INGEST_MODEL } from "../lib/anthropic";
import type { CardPage } from "./split";
import {
  HorseDetailPageSchema,
  RaceSummarySchema,
  type HorseDetailPage,
  type RaceSummary,
} from "./schema";

/**
 * LLM extraction of one page into structured JSON.
 *
 * We force structured output with a single tool whose input_schema is derived
 * from the Zod schema, and `tool_choice` pinned to that tool. The long, static
 * instruction block is marked `cache_control` so re-extracting 180+ pages reuses
 * the prompt-cache rather than re-billing the system prompt every call.
 */

const SYSTEM = `You extract data from Thoro-Graph horse-racing "race shapes" pages.

The text is layout-preserved monospace converted from a PDF, so columns are
aligned with spaces and may wrap awkwardly. Be precise and literal:

- Transcribe names, jockeys, and trainers exactly as printed (keep accents and
  punctuation, e.g. "Hadrian's Wall", "Ortiz, Jr., Irad").
- Keep figure/time tokens, beaten-lengths, and going codes VERBATIM in their raw
  fields (e.g. "24.36s", "2¼", "ft"). Do NOT convert or round them — downstream
  code parses numbers. If a token is illegible OCR (e.g. "XX", "??"), keep it as
  printed and set numeric companions to null.
- "Unraced in N. America" means the horse has no past lines: set isUnraced=true
  and pastLines=[].
- Rows under "AE" are also-eligibles: set isAlsoEligible=true.
- Never invent data. If a field isn't present, use null (or [] for lists).
- A horse-detail page can contain MORE THAN ONE horse in a two-column layout;
  return every horse you find on the page.`;

const MAX_TOKENS = 32000;

/**
 * Build an Anthropic tool `input_schema` from a Zod schema.
 *
 * Passing a *name* to zodToJsonSchema produces a `$ref`-wrapped document
 * (`{ $ref, definitions }`) with no top-level `type`, which the API rejects
 * ("input_schema.type: Field required"). We inline refs and drop `$schema` so
 * the result is a bare JSON Schema object with `type: "object"` at the root.
 */
function toInputSchema(
  schema: Parameters<typeof zodToJsonSchema>[0],
): Anthropic.Tool.InputSchema {
  const js = zodToJsonSchema(schema, { $refStrategy: "none" }) as Record<string, unknown>;
  delete js.$schema;
  return js as Anthropic.Tool.InputSchema;
}

const raceSummaryJsonSchema = toInputSchema(RaceSummarySchema);
const horseDetailJsonSchema = toInputSchema(HorseDetailPageSchema);

interface ToolConfig {
  name: string;
  description: string;
  jsonSchema: Anthropic.Tool.InputSchema;
}

function toolConfigFor(page: CardPage): ToolConfig {
  if (page.kind === "race-summary") {
    return {
      name: "record_race_summary",
      description: "Record the race header and every entry (horse) with its past lines.",
      jsonSchema: raceSummaryJsonSchema,
    };
  }
  return {
    name: "record_horse_details",
    description:
      "Record every horse's TG figure, breeding profile, trainer stats, and monthly figures on this page.",
    jsonSchema: horseDetailJsonSchema,
  };
}

/**
 * Messages request params for extracting one page — shared by the live
 * (streaming) path and the Batch API path so both send identical requests.
 * `tool_choice` is pinned to the page's tool to force structured output, and the
 * long instruction block is cache_control'd so re-extracting 180+ pages reuses
 * the prompt cache.
 */
export function pageRequestParams(page: CardPage): Anthropic.MessageCreateParamsNonStreaming {
  const cfg = toolConfigFor(page);
  return {
    model: INGEST_MODEL,
    // Dense pages produce large JSON; keep generous (only billed for actual output).
    max_tokens: MAX_TOKENS,
    system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
    tools: [{ name: cfg.name, description: cfg.description, input_schema: cfg.jsonSchema }],
    tool_choice: { type: "tool", name: cfg.name },
    messages: [
      { role: "user", content: `Extract this page (page ${page.pageNumber}):\n\n${page.text}` },
    ],
  };
}

export type ExtractedPage =
  | { kind: "race-summary"; pageNumber: number; data: RaceSummary }
  | { kind: "horse-detail"; pageNumber: number; data: HorseDetailPage };

/**
 * Validate a completed Message into typed page data — shared by live + batch.
 * A truncated (max_tokens) response yields partial JSON that fails Zod with a
 * confusing "Required" error, so surface the real cause instead.
 */
export function parsePageMessage(page: CardPage, message: Anthropic.Message): ExtractedPage {
  if (message.stop_reason === "max_tokens") {
    throw new Error(
      `Page ${page.pageNumber} extraction hit max_tokens (output truncated). ` +
        `Increase MAX_TOKENS in ingest/extract.ts.`,
    );
  }
  const block = message.content.find((b) => b.type === "tool_use");
  if (!block || block.type !== "tool_use") {
    throw new Error(`No tool_use returned for page ${page.pageNumber}`);
  }
  if (page.kind === "race-summary") {
    return {
      kind: "race-summary",
      pageNumber: page.pageNumber,
      data: RaceSummarySchema.parse(block.input),
    };
  }
  return {
    kind: "horse-detail",
    pageNumber: page.pageNumber,
    data: HorseDetailPageSchema.parse(block.input),
  };
}

/** Live (streaming) extraction of one page. */
export async function extractPageLive(
  client: Anthropic,
  page: CardPage,
): Promise<{ data: ExtractedPage; usage: Anthropic.Usage }> {
  // Stream, then await the assembled message: the non-streaming create() call
  // rejects requests whose max_tokens might run past the 10-minute non-streaming
  // ceiling ("Streaming is required for ..."), which our MAX_TOKENS trips.
  const msg = await client.messages.stream(pageRequestParams(page)).finalMessage();
  return { data: parsePageMessage(page, msg), usage: msg.usage };
}
