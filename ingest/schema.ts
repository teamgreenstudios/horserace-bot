import { z } from "zod";

/**
 * Zod schemas describing the JSON the LLM must return for each page kind, and
 * the post-processed shapes the loader writes to Postgres. The LLM returns
 * semantic fields plus the verbatim source text; deterministic code
 * (`normalize.ts`) derives parsed values (ISO dates, numeric figures) so the
 * model isn't trusted with arithmetic/format conversions.
 */

// ----- Past line (a recent race for a horse, from a race-summary page) -------
export const PastLineRawSchema = z.object({
  dateRaw: z.string().describe('Race date token as printed, e.g. "08May26".'),
  track: z
    .string()
    .nullable()
    .describe('Track + race number as printed, e.g. "GP6", "AQU11", "SAR2".'),
  isTurf: z.boolean().describe('True if the line is marked turf (a leading "T").'),
  surfaceCondition: z
    .string()
    .nullable()
    .describe('Going code: ft, sy, my, gd, fm, yl, etc.'),
  distance: z.string().nullable().describe('Distance as printed, e.g. "1M", "6", "7-1/2".'),
  raceClass: z.string().nullable().describe('Class: MSW, MOC, MCL, AOC, ALW, CLM, STK...'),
  post: z.number().int().nullable(),
  finishPos: z.number().int().nullable(),
  beatenLengths: z
    .string()
    .nullable()
    .describe('Lengths back at first call as printed, e.g. "2¼", "½", "hd", "1".'),
  tgFigure: z
    .string()
    .nullable()
    .describe('The figure/time as printed, e.g. "24.36s". Use null / keep "XX","??" verbatim if illegible.'),
  equip: z.string().nullable().describe('Equipment flags, e.g. "bl".'),
  jockey: z.string().nullable(),
  lineRaw: z.string().describe("The entire line, verbatim."),
});
export type PastLineRaw = z.infer<typeof PastLineRawSchema>;

// ----- Entry (a horse in today's race) ---------------------------------------
export const EntryRawSchema = z.object({
  postLabel: z.string().describe('Post as printed: "1".."12", or "AE".'),
  postPosition: z.number().int().nullable(),
  isAlsoEligible: z.boolean(),
  horseName: z.string(),
  jockeyToday: z.string().nullable().describe("Today's rider (the PP line)."),
  trainer: z.string().nullable(),
  notes: z
    .string()
    .nullable()
    .describe('Trip/equipment notes by the post, e.g. "One run", "bl off", "bl on".'),
  isUnraced: z.boolean().describe('True if the entry shows "Unraced in N. America".'),
  shapeBucket: z
    .number()
    .int()
    .min(1)
    .max(10)
    .nullable()
    .describe("Which 10L..1L column the shape figure sits in (1=closest to lead). Null if unsure."),
  shapeFigure: z.number().nullable().describe("The figure printed in the shape ruler row, if any."),
  pastLines: z.array(PastLineRawSchema),
});
export type EntryRaw = z.infer<typeof EntryRawSchema>;

// ----- Race-summary page -----------------------------------------------------
export const RaceSummarySchema = z.object({
  raceNumber: z.number().int(),
  distance: z.string().nullable(),
  surface: z.string().nullable().describe('"DIRT" or "TURF".'),
  raceClass: z.string().nullable(),
  headerRaw: z.string().nullable().describe("The race header line, verbatim."),
  entries: z.array(EntryRawSchema),
});
export type RaceSummary = z.infer<typeof RaceSummarySchema>;

// ----- Horse-detail page -----------------------------------------------------
export const TrainerStatSchema = z.object({
  category: z.string().describe('Row label, e.g. "Overall", "Dirt", "At SAR", "3-y-o".'),
  starts: z.number().int().nullable(),
  winPct: z.number().nullable(),
  itmPct: z.number().nullable(),
  roi: z.number().nullable(),
  tgStarts: z.number().int().nullable(),
  tgTopPct: z.number().nullable(),
  tgPairPct: z.number().nullable(),
  tgOffPct: z.number().nullable(),
  tgXPct: z.number().nullable(),
});
export type TrainerStat = z.infer<typeof TrainerStatSchema>;

export const TgMonthlySchema = z.object({
  monthLabel: z.string().describe('Month header, e.g. "DEC", "NOV".'),
  figures: z.array(z.string()).describe("Figure tokens listed under the month, verbatim."),
});

export const HorseDetailSchema = z.object({
  horseName: z.string(),
  tgTopFigure: z.number().nullable().describe("The large figure printed beside the name, e.g. 120."),
  trainer: z.string().nullable(),
  profile: z
    .object({
      age: z.number().int().nullable(),
      sex: z.string().nullable().describe('Sex code: c, f, g, m, h.'),
      color: z.string().nullable().describe('Color code: b, ch, gr, "dk b", etc.'),
      sire: z.string().nullable(),
      dam: z.string().nullable(),
      damSire: z.string().nullable().describe("Broodmare sire (the name in parentheses after the dam)."),
    })
    .nullable(),
  trainerStats: z.array(TrainerStatSchema),
  tgMonthly: z.array(TgMonthlySchema),
});
export type HorseDetail = z.infer<typeof HorseDetailSchema>;

/** A horse-detail page may carry more than one horse (multi-column layout). */
export const HorseDetailPageSchema = z.object({
  horses: z.array(HorseDetailSchema),
});
export type HorseDetailPage = z.infer<typeof HorseDetailPageSchema>;
