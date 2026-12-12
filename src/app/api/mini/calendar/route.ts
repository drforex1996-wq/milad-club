import { createMiniItem, weekData } from "@/lib/mini/calendar";
import { jsonBody, miniHandler } from "@/lib/mini/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The week containing ?date= (default: this week), plus platforms and content types. */
export async function GET(req: Request): Promise<Response> {
  return miniHandler(req, async (db, user) => ({
    me: { name: user.fullName, isAdmin: user.isAdmin },
    ...(await weekData(db, new URL(req.url).searchParams.get("date"))),
  }));
}

export async function POST(req: Request): Promise<Response> {
  return miniHandler(req, async (db, user) => createMiniItem(db, user, await jsonBody(req)));
}
