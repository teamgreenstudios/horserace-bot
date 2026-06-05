import type Anthropic from "@anthropic-ai/sdk";
import {
  compareEntries,
  findEntries,
  getEntryDetail,
  runReadonlySql,
} from "./queries";

/**
 * Anthropic tool definitions for the chatbot + a dispatcher that runs each tool
 * against the read query layer. The model never sees raw SQL access except the
 * guarded `run_readonly_sql`.
 */
export const TOOLS: Anthropic.Tool[] = [
  {
    name: "find_entries",
    description:
      "Find horses (entries) on the active card, filtered by any of race number, horse name, jockey, or trainer (substring match on names). Returns each entry's entry_id plus post, jockey, trainer, shape, and top TG figure. Use this first to locate horses, then get_entry_detail for depth.",
    input_schema: {
      type: "object",
      properties: {
        race_number: { type: "integer", description: "Limit to this race number." },
        horse: { type: "string", description: "Horse name substring (case-insensitive)." },
        jockey: { type: "string", description: "Jockey name substring." },
        trainer: { type: "string", description: "Trainer name substring." },
        limit: { type: "integer", description: "Max rows (default 50, max 200)." },
      },
    },
  },
  {
    name: "get_entry_detail",
    description:
      "Full detail for one entry by entry_id (from find_entries): breeding profile, all past lines (most recent first), trainer stats, and monthly TG figures.",
    input_schema: {
      type: "object",
      properties: {
        entry_id: { type: "string", description: "The entry_id (uuid) from find_entries." },
      },
      required: ["entry_id"],
    },
  },
  {
    name: "compare_entries",
    description:
      "Side-by-side comparison of every horse in a race on the active card: post, jockey, trainer, shape, top/last/best TG figures, and past-line counts. Use for 'compare the field in race N' style questions.",
    input_schema: {
      type: "object",
      properties: {
        race_number: { type: "integer", description: "Race number to compare." },
      },
      required: ["race_number"],
    },
  },
  {
    name: "run_readonly_sql",
    description:
      "Run ONE read-only SQL query (must start with SELECT or WITH) against the parsed race data when the structured tools can't express what you need. Tables: race_cards, races, entries, past_lines, horse_profiles, trainer_stats, tg_monthly, parse_warnings. entries.race_id -> races.id; past_lines/horse_profiles/trainer_stats/tg_monthly.entry_id -> entries.id. Lower tg_figure = better. Runs in a read-only transaction; results capped at 200 rows.",
    input_schema: {
      type: "object",
      properties: {
        sql: { type: "string", description: "A single read-only SELECT/WITH statement (no semicolons)." },
      },
      required: ["sql"],
    },
  },
];

type ToolInput = Record<string, unknown>;

export async function runTool(name: string, input: ToolInput): Promise<unknown> {
  try {
    switch (name) {
      case "find_entries":
        return await findEntries({
          race_number: numOrNull(input.race_number),
          horse: strOrNull(input.horse),
          jockey: strOrNull(input.jockey),
          trainer: strOrNull(input.trainer),
          limit: numOrNull(input.limit),
        });
      case "get_entry_detail":
        return await getEntryDetail(String(input.entry_id ?? ""));
      case "compare_entries": {
        const n = numOrNull(input.race_number);
        if (n == null) return { error: "race_number is required." };
        return await compareEntries(n);
      }
      case "run_readonly_sql":
        return await runReadonlySql(String(input.sql ?? ""));
      default:
        return { error: `unknown tool: ${name}` };
    }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

function strOrNull(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
}
function numOrNull(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
