/**
 * bff.ts — same-origin Backend-For-Frontend helper.
 * Browser components call ONLY these Next.js route handlers; the handlers
 * forward to FastAPI with the X-Internal-Secret header, which is read from
 * server-side env and never shipped in the client bundle.
 */
export const FASTAPI_URL = process.env.FASTAPI_URL ?? "http://localhost:8000";
const INTERNAL_SECRET = process.env.INTERNAL_SECRET ?? "dev-internal-secret";

export async function bffForward(
  path: string,
  init: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("x-internal-secret", INTERNAL_SECRET);
  headers.set("content-type", "application/json");
  return fetch(`${FASTAPI_URL}${path}`, { ...init, headers, cache: "no-store" });
}

export function jsonError(status: number, message: string): Response {
  return Response.json({ error: message }, { status });
}
