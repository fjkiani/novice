import { bffForward, jsonError } from "@/lib/bff";

export async function GET(req: Request): Promise<Response> {
  const childId = new URL(req.url).searchParams.get("child_id");
  if (!childId) return jsonError(422, "child_id required");
  const upstream = await bffForward(`/api/player/summary?child_id=${encodeURIComponent(childId)}`);
  return new Response(upstream.body, { status: upstream.status,
    headers: { "content-type": "application/json" } });
}
