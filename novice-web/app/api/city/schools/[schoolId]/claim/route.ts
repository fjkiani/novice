import { bffForward } from "@/lib/bff";

/** POST /api/city/schools/[schoolId]/claim — idempotent banner claim.
 * The browser calls this SAME-ORIGIN route; bffForward attaches the
 * X-Internal-Secret server-side (never in the client bundle). */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ schoolId: string }> }
): Promise<Response> {
  const { schoolId } = await ctx.params;
  const body = await req.text();
  const upstream = await bffForward(`/api/city/schools/${encodeURIComponent(schoolId)}/claim`, {
    method: "POST", body,
  });
  return new Response(upstream.body, { status: upstream.status,
    headers: { "content-type": "application/json" } });
}
