import { parseLengths, parseShortDate } from "./split";

/** Split a track token like "GP6" / "AQU11" / "KD12" into code + race number. */
export function splitTrack(token: string | null): {
  trackCode: string | null;
  trackRaceNumber: number | null;
} {
  if (!token) return { trackCode: null, trackRaceNumber: null };
  const m = token.trim().match(/^([A-Za-z]+)\s*(\d+)?$/);
  if (!m) return { trackCode: token.trim(), trackRaceNumber: null };
  return {
    trackCode: m[1],
    trackRaceNumber: m[2] ? Number(m[2]) : null,
  };
}

/** Parse a TG figure token like "24.36s" -> 24.36. Returns null for "XX"/"??"/non-numeric. */
export function parseFigure(raw: string | null): number | null {
  if (!raw) return null;
  const m = raw.match(/-?\d+(\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

export { parseLengths, parseShortDate };

/** Best-effort ISO date from a short token, falling back to null. */
export function isoDate(dateRaw: string | null): string | null {
  if (!dateRaw) return null;
  return parseShortDate(dateRaw.trim());
}
