import Chat from "./components/Chat";
import { getActiveCard, listRaces, type CardInfo, type RaceRow } from "@/lib/queries";

// Reads live race data at request time — never prerender at build (no DB at build).
export const dynamic = "force-dynamic";

export default async function Home() {
  let card: CardInfo | null = null;
  let races: RaceRow[] = [];
  let error: string | null = null;

  try {
    [card, races] = await Promise.all([getActiveCard(), listRaces()]);
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }

  return (
    <main className="mx-auto max-w-3xl px-4 py-4">
      <header className="mb-3">
        <h1 className="text-xl font-semibold">🐎 Horserace Bot</h1>
        <p className="text-sm text-[color:var(--muted)]">
          {card
            ? `${card.source_title ?? card.track}${card.race_date ? ` — ${card.race_date}` : ""} · ${races.length} races`
            : "Chat with Thoro-Graph race-card data."}
        </p>
      </header>

      {error ? (
        <div className="rounded-lg border border-[color:var(--border)] bg-[color:var(--card)] p-5 text-sm">
          <p className="font-medium">Couldn&apos;t reach the race database.</p>
          <p className="mt-2 text-[color:var(--muted)]">
            Check <code>DATABASE_URL</code> in <code>.env.local</code> and that a card has been
            ingested (<code>npm run ingest</code>).
          </p>
          <p className="mt-2 font-mono text-xs text-[color:var(--muted)]">{error}</p>
        </div>
      ) : races.length === 0 ? (
        <div className="rounded-lg border border-[color:var(--border)] bg-[color:var(--card)] p-5 text-sm text-[color:var(--muted)]">
          No races loaded yet. Run <code>npm run ingest -- data/cards/FRIDAY_SARATOGA1.md</code> to
          populate the card, then refresh.
        </div>
      ) : (
        <Chat races={races} />
      )}
    </main>
  );
}
