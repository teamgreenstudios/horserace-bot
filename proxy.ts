/**
 * Access gate (Next.js 16 "proxy", formerly middleware). Runs on the Edge before
 * every matched request, so it protects BOTH the UI and /api/chat — the latter
 * matters because each chat message spends the Anthropic API key.
 *
 * Unauthenticated page requests are redirected to /login; unauthenticated API
 * requests get a 401. A valid session is a signed cookie (see lib/auth.ts).
 *
 * Required env vars: APP_PASSWORD (the one password) and AUTH_SECRET (random
 * string used to sign sessions).
 */
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth";

/** Reachable without a session: the login page and the auth endpoints themselves. */
function isPublicPath(pathname: string): boolean {
  return pathname === "/login" || pathname.startsWith("/api/auth/");
}

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (isPublicPath(pathname)) return NextResponse.next();

  const authed = await verifySessionToken(
    process.env.AUTH_SECRET ?? "",
    req.cookies.get(SESSION_COOKIE)?.value,
  );
  if (authed) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  url.searchParams.set("next", pathname);
  return NextResponse.redirect(url);
}

export const config = {
  // Run on everything except Next internals and the favicon.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
