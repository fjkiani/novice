import { bffForward } from "@/lib/bff";

/** POST /api/city/missions/complete — server re-verifies the kid's moves with
 * python-chess before any coin payout (never trust the client). */
export async function POST(req: Request): Promise<Response> {
  const body = await req.text();
  const upstream = await bffForward("/api/city/missions/complete", {
    method: "POST", body,
  });
  return new Response(upstream.body, { status: upstream.status,
    headers: { "content-type": "application/json" } });
}
