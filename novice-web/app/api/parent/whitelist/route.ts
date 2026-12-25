import { bffForward } from "@/lib/bff";

export async function GET(req: Request): Promise<Response> {
  const childId = new URL(req.url).searchParams.get("child_id");
  const upstream = await bffForward(
    `/api/parent/whitelist${childId ? `?child_id=${encodeURIComponent(childId)}` : ""}`
  );
  return new Response(upstream.body, { status: upstream.status,
    headers: { "content-type": "application/json" } });
}

export async function POST(req: Request): Promise<Response> {
  const body = await req.text();
  const upstream = await bffForward("/api/parent/whitelist", { method: "POST", body });
  return new Response(upstream.body, { status: upstream.status,
    headers: { "content-type": "application/json" } });
}
