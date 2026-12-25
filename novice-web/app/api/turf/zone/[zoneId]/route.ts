import { bffForward } from "@/lib/bff";

export async function GET(
  _req: Request,
  ctx: { params: Promise<{ zoneId: string }> }
): Promise<Response> {
  const { zoneId } = await ctx.params;
  const upstream = await bffForward(`/api/turf/zone/${encodeURIComponent(zoneId)}`);
  return new Response(upstream.body, { status: upstream.status,
    headers: { "content-type": "application/json" } });
}
