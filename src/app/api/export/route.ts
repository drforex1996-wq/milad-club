import { currentAdmin } from "@/lib/auth/session";
import { isIsoDate } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { DomainError } from "@/lib/errors";
import { buildExport, EXPORT_TYPES, type ExportType } from "@/lib/export/datasets";
import { buildCsv, buildXlsx } from "@/lib/export/xlsx";
import { isUuid } from "@/lib/members/validation";
import { writeAudit } from "@/lib/repo/audit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/export?type=weekly&format=xlsx|csv&from=YYYY-MM-DD&to=YYYY-MM-DD[&user=&campaign=&platform=] — admins only. */
export async function GET(req: Request): Promise<Response> {
  const admin = await currentAdmin();
  if (!admin) return new Response("unauthorized", { status: 401 });
  const u = new URL(req.url);
  const type = u.searchParams.get("type") as ExportType;
  const format = u.searchParams.get("format") === "csv" ? "csv" : "xlsx";
  const from = u.searchParams.get("from") ?? "";
  const to = u.searchParams.get("to") ?? from;
  if (!EXPORT_TYPES.some((t) => t.value === type) || !isIsoDate(from) || !isIsoDate(to) || to < from) return new Response("bad request", { status: 400 });
  const opt = (k: string) => { const v = u.searchParams.get(k); return v && isUuid(v) ? v : undefined; };
  const db = getDb();
  try {
    const { title, sheets } = await buildExport(db, type, { from, to, userId: opt("user"), campaignId: opt("campaign"), platformId: opt("platform") });
    await writeAudit(db, { actorUserId: admin.userId, actorType: "admin", action: "report.export", entityType: "export", entityId: type, next: { format, from, to } });
    const name = encodeURIComponent(`${title}.${format}`);
    if (format === "csv") {
      const rows = sheets.length === 1 ? sheets[0].rows : sheets.flatMap((s) => [[`— ${s.name} —`], ...s.rows, []]);
      return new Response(buildCsv(rows), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename*=UTF-8''${name}`, "cache-control": "no-store" } });
    }
    return new Response(new Uint8Array(buildXlsx(sheets)), {
      headers: { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "content-disposition": `attachment; filename*=UTF-8''${name}`, "cache-control": "no-store" },
    });
  } catch (err) {
    if (err instanceof DomainError) return new Response(err.message, { status: 400 });
    throw err;
  }
}
