import { bffForward } from "@/lib/bff";

/** GET /api/city/schools — public wg9x-4ke6 campus list (BFF forwards the
 * X-Internal-Secret; the FastAPI route itself is ungated, no PII). */
export async function GET(): Promise<Response> {
  const upstream = await bffForward("/api/city/schools");
  return new Response(upstream.body, { status: upstream.status,
    headers: { "content-type": "application/json" } });
}
