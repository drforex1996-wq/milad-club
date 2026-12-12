import { cancelMiniItem, updateMiniItem } from "@/lib/mini/calendar";
import { jsonBody, miniHandler } from "@/lib/mini/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return miniHandler(req, async (db, user) => updateMiniItem(db, user, id, await jsonBody(req)));
}

/** Cancels the item (kept in history and in the panel as cancelled). */
export async function DELETE(req: Request, { params }: Params): Promise<Response> {
  const { id } = await params;
  return miniHandler(req, async (db, user) => { await cancelMiniItem(db, user, id); return { ok: true }; });
}
