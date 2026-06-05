"use client";

import { useState, type FormEvent } from "react";

export default function LoginPage() {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (res.ok) {
        const next = new URLSearchParams(window.location.search).get("next");
        const dest = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
        window.location.assign(dest);
        return;
      }
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setError(data.error ?? "Login failed.");
    } catch {
      setError("Network error — try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main style={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: "1.5rem" }}>
      <form
        onSubmit={onSubmit}
        style={{ width: "100%", maxWidth: 320, display: "flex", flexDirection: "column", gap: ".75rem" }}
      >
        <h1 style={{ fontSize: "1.25rem", fontWeight: 600, margin: 0 }}>🐎 Horserace Bot</h1>
        <p style={{ color: "#666", fontSize: ".875rem", margin: 0 }}>Enter the access password to continue.</p>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Password"
          autoFocus
          autoComplete="current-password"
          aria-label="Access password"
          style={{ padding: ".6rem .75rem", border: "1px solid #ccc", borderRadius: 8, fontSize: "1rem" }}
        />
        {error && (
          <p role="alert" style={{ color: "#c0392b", fontSize: ".85rem", margin: 0 }}>
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={loading || password.length === 0}
          style={{
            padding: ".6rem .75rem",
            borderRadius: 8,
            border: "none",
            background: "#111",
            color: "#fff",
            fontSize: "1rem",
            cursor: loading || password.length === 0 ? "not-allowed" : "pointer",
            opacity: loading || password.length === 0 ? 0.6 : 1,
          }}
        >
          {loading ? "Checking…" : "Enter"}
        </button>
      </form>
    </main>
  );
}
