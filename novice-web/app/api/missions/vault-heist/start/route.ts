import { bffForward } from "@/lib/bff";

export async function POST(req: Request): Promise<Response> {
  const body = await req.text();
  const upstream = await bffForward("/api/missions/vault-heist/start", { method: "POST", body });
  return new Response(upstream.body, { status: upstream.status,
    headers: { "content-type": "application/json" } });
}
