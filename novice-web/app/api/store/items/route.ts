import { bffForward } from "@/lib/bff";

export async function GET(): Promise<Response> {
  const upstream = await bffForward("/api/store/items");
  return new Response(upstream.body, { status: upstream.status,
    headers: { "content-type": "application/json" } });
}
