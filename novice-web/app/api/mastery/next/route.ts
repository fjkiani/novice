import { bffForward } from "@/lib/bff";

export async function GET(req: Request): Promise<Response> {
  const { searchParams } = new URL(req.url);
  const qs = searchParams.toString();
  const upstream = await bffForward(`/api/mastery/next${qs ? `?${qs}` : ""}`);
  return new Response(upstream.body, { status: upstream.status,
    headers: { "content-type": "application/json" } });
}
