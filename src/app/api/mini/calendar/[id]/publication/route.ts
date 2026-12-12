import { markMiniPublication } from "@/lib/mini/calendar";
import { jsonBody, miniHandler } from "@/lib/mini/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Body: { platformId, status: "published" | "not_published", reason? } */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  return miniHandler(req, async (db, user) => {
    const b = await jsonBody(req);
    await markMiniPublication(db, user, id, String(b.platformId ?? ""), b.status, b.reason);
    return { ok: true };
  });
}
