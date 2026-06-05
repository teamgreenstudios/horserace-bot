/**
 * Pure helpers for slicing a Thoro-Graph card markdown into page blocks and
 * classifying each block. No I/O, no network — safe to unit-test and reuse.
 *
 * The converted markdown looks like:
 *
 *   # Thoro-Graph Race Shapes — Saratoga, Friday 06/05/26
 *   ## Page 1
 *   ```text
 *   ...monospace page...
 *   ```
 *   ## Page 2
 *   ```text
 *   ...
 */

export type PageKind = "race-summary" | "horse-detail" | "unknown";

export interface CardPage {
  pageNumber: number;
  kind: PageKind;
  text: string; // the inner monospace text (without the ```text fences)
}

export interface CardMeta {
  title: string | null;
  track: string | null;
  raceDate: string | null; // ISO yyyy-mm-dd when parseable
}

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

/** Parse the document's H1 for title, track, and date. */
export function parseCardMeta(markdown: string): CardMeta {
  const titleMatch = markdown.match(/^#\s+(.+)$/m);
  const title = titleMatch ? titleMatch[1].trim() : null;

  // Date like "06/05/26" anywhere in the header region.
  let raceDate: string | null = null;
  const dmy = markdown.match(/\b(\d{2})\/(\d{2})\/(\d{2})\b/);
  if (dmy) {
    const [, mm, dd, yy] = dmy;
    raceDate = `20${yy}-${mm}-${dd}`;
  }

  // Track: word before a comma in the title, or "SARATOGA - ..." style.
  let track: string | null = null;
  if (title) {
    const t = title.match(/—\s*([A-Za-z .]+?),/);
    if (t) track = t[1].trim();
  }

  return { title, track, raceDate };
}

/** Split the whole markdown into page blocks. */
export function splitPages(markdown: string): CardPage[] {
  const pages: CardPage[] = [];
  // Match "## Page N" followed by a ```text ... ``` fenced block.
  const re = /##\s*Page\s+(\d+)\s*\n+```(?:text)?\n([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(markdown)) !== null) {
    const pageNumber = Number(m[1]);
    const text = m[2].replace(/\s+$/, "");
    pages.push({ pageNumber, kind: classifyPage(text), text });
  }
  return pages;
}

/**
 * Classify a page block. Race-summary pages start with a "SAR Race1 ..." style
 * header and the 10L..1L shape ruler. Horse-detail pages lead with a horse name
 * in caps followed by a TG figure and a "Trainer Profile" block.
 */
export function classifyPage(text: string): PageKind {
  const head = text.slice(0, 400);
  if (/\bRace\s*\d+\b/i.test(head) && /\b10L\b/.test(head)) return "race-summary";
  if (/Trainer Profile/.test(text) || /RUNS-BASED/.test(text)) return "horse-detail";
  return "unknown";
}

/** Best-effort ISO date from a past-line token like "08May26". */
export function parseShortDate(token: string): string | null {
  const m = token.match(/^(\d{2})([A-Za-z]{3})(\d{2})$/);
  if (!m) return null;
  const [, dd, mon, yy] = m;
  const month = MONTHS[mon.toLowerCase()];
  if (!month) return null;
  return `20${yy}-${String(month).padStart(2, "0")}-${dd}`;
}

/** Convert beaten-lengths text ("2¼", "½", "hd", "1") to a number when possible. */
export function parseLengths(raw: string): number | null {
  const t = raw.trim();
  if (t === "" || t === "-") return null;
  if (/^(hd|nk|ns|hf)$/i.test(t)) return 0.1; // head/neck/nose/half — token, approx
  const frac: Record<string, number> = {
    "¼": 0.25, "½": 0.5, "¾": 0.75, "⅛": 0.125, "⅜": 0.375, "⅝": 0.625, "⅞": 0.875,
  };
  const m = t.match(/^(\d+)?\s*([¼½¾⅛⅜⅝⅞])?$/);
  if (!m) return null;
  const whole = m[1] ? Number(m[1]) : 0;
  const f = m[2] ? frac[m[2]] : 0;
  const val = whole + f;
  return Number.isFinite(val) ? val : null;
}
