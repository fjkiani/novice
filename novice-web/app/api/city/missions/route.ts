import { bffForward } from "@/lib/bff";

/** GET /api/city/missions?child_id=… — per-child city mission statuses. */
export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const childId = url.searchParams.get("child_id") ?? "";
  const upstream = await bffForward(`/api/city/missions?child_id=${encodeURIComponent(childId)}`);
  return new Response(upstream.body, { status: upstream.status,
    headers: { "content-type": "application/json" } });
}
