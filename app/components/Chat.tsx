"use client";

import { useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { RaceRow } from "@/lib/queries";

interface Msg {
  role: "user" | "assistant";
  content: string;
}

const SUGGESTIONS = [
  "Who rides each horse in Race 1?",
  "Compare the field in Race 1 by TG figure.",
  "Which first-time starters have strong sires?",
];

export default function Chat({ races }: { races: RaceRow[] }) {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [raceNumber, setRaceNumber] = useState<number | "">("");
  const [streaming, setStreaming] = useState(false);
  const [toolStatus, setToolStatus] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  function scrollToBottom() {
    requestAnimationFrame(() => {
      scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
    });
  }

  async function send(text: string) {
    const trimmed = text.trim();
    if (!trimmed || streaming) return;
    const history: Msg[] = [...messages, { role: "user", content: trimmed }];
    setMessages([...history, { role: "assistant", content: "" }]);
    setInput("");
    setStreaming(true);
    setToolStatus(null);
    scrollToBottom();

    const appendToLast = (chunk: string) =>
      setMessages((prev) => {
        const next = [...prev];
        next[next.length - 1] = {
          role: "assistant",
          content: next[next.length - 1].content + chunk,
        };
        return next;
      });

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          messages: history,
          raceNumber: raceNumber === "" ? null : raceNumber,
        }),
      });
      if (!res.ok || !res.body) {
        appendToLast(`⚠️ request failed (${res.status})`);
        return;
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          let evt: { type: string; text?: string; name?: string; message?: string };
          try {
            evt = JSON.parse(line);
          } catch {
            continue;
          }
          if (evt.type === "text" && evt.text) {
            setToolStatus(null);
            appendToLast(evt.text);
          } else if (evt.type === "tool") {
            setToolStatus(evt.name ?? "query");
          } else if (evt.type === "error") {
            appendToLast(`\n\n⚠️ ${evt.message ?? "error"}`);
          }
          scrollToBottom();
        }
      }
    } catch (err) {
      appendToLast(`\n\n⚠️ ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setStreaming(false);
      setToolStatus(null);
      scrollToBottom();
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {/* Race selector */}
      <div className="flex items-center gap-3">
        <label htmlFor="race" className="text-sm text-[color:var(--muted)]">
          Focus race
        </label>
        <select
          id="race"
          value={raceNumber}
          onChange={(e) => setRaceNumber(e.target.value === "" ? "" : Number(e.target.value))}
          className="rounded-md border border-[color:var(--border)] bg-[color:var(--card)] px-2 py-1 text-sm"
        >
          <option value="">All races / general</option>
          {races.map((r) => (
            <option key={r.race_number} value={r.race_number}>
              R{r.race_number}: {r.distance ?? "?"} {r.surface ?? ""} {r.race_class ?? ""}
            </option>
          ))}
        </select>
      </div>

      {/* Messages */}
      <div
        ref={scrollRef}
        className="flex-1 space-y-4 overflow-y-auto rounded-lg border border-[color:var(--border)] bg-[color:var(--card)] p-4"
      >
        {messages.length === 0 && (
          <div className="text-sm text-[color:var(--muted)]">
            <p>Ask about the card — entries, jockeys, trainers, TG figures, race shape.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  onClick={() => send(s)}
                  className="rounded-full border border-[color:var(--border)] px-3 py-1 text-xs hover:border-[color:var(--accent)] hover:text-[color:var(--accent)]"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) =>
          m.role === "user" ? (
            <div key={i} className="text-right">
              <div className="inline-block rounded-lg bg-[color:var(--accent)] px-3 py-2 text-left text-sm text-white">
                {m.content}
              </div>
            </div>
          ) : (
            <div key={i}>
              <div className="inline-block max-w-full rounded-lg bg-[color:var(--background)] px-3 py-2 text-sm leading-relaxed">
                {m.content ? (
                  <div className="prose prose-invert prose-sm max-w-none prose-headings:mb-1 prose-headings:mt-3 prose-p:my-1.5 prose-table:my-2 prose-th:px-2 prose-td:px-2">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.content}</ReactMarkdown>
                  </div>
                ) : (
                  <span className="text-[color:var(--muted)]">
                    {toolStatus ? `🔧 ${toolStatus}…` : "…"}
                  </span>
                )}
              </div>
            </div>
          ),
        )}
      </div>

      {/* Input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
        className="flex gap-2"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={streaming ? "…" : "Ask about the card…"}
          disabled={streaming}
          className="flex-1 rounded-md border border-[color:var(--border)] bg-[color:var(--card)] px-3 py-2 text-sm outline-none focus:border-[color:var(--accent)]"
        />
        <button
          type="submit"
          disabled={streaming || !input.trim()}
          className="rounded-md bg-[color:var(--accent)] px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {streaming ? "…" : "Send"}
        </button>
      </form>
      <p className="text-center text-xs text-[color:var(--muted)]">
        Analysis from the parsed Thoro-Graph data — not betting advice.
      </p>
    </div>
  );
}
