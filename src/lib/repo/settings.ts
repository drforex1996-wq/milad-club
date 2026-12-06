import type { Db } from "../db-types";
import { DomainError } from "../errors";
import { writeAudit } from "./audit";

export interface Settings {
  org_name: string;
  product_name: string;
  panel_name: string;
  bot_display_name: string;
  timezone: string;
  invitation_ttl_hours: number;
  brand_colors: { primary: string; secondary: string; dark: string; accent: string };
  logo_url: string | null;
}

export const DEFAULT_SETTINGS: Settings = {
  org_name: "بازار میلاد",
  product_name: "Milad Club",
  panel_name: "Milad Marketing Control Center",
  bot_display_name: "Milad Marketing Team Warm-up",
  timezone: "Asia/Tehran",
  invitation_ttl_hours: 72,
  brand_colors: { primary: "#213368", secondary: "#00AEEF", dark: "#000034", accent: "#D71920" },
  logo_url: null,
};

export async function getSettings(db: Db): Promise<Settings> {
  const rows = await db.query<{ key: string; value: unknown }>(`select key, value from system_settings`);
  const out: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const r of rows) if (r.key in DEFAULT_SETTINGS && r.value !== undefined) out[r.key] = r.value;
  return out as unknown as Settings;
}

const HEX = /^#[0-9a-fA-F]{6}$/;

/** Validate an update; returns Persian errors per field. */
export function validateSettings(input: Partial<Settings>): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const k of ["org_name", "product_name", "panel_name", "bot_display_name"] as const) {
    const v = input[k];
    if (v !== undefined && (v.trim().length < 2 || v.length > 80)) errors[k] = "بین ۲ تا ۸۰ کاراکتر وارد کنید.";
  }
  if (input.invitation_ttl_hours !== undefined) {
    const n = input.invitation_ttl_hours;
    if (!Number.isInteger(n) || n < 1 || n > 720) errors.invitation_ttl_hours = "عددی بین ۱ تا ۷۲۰ ساعت وارد کنید.";
  }
  if (input.brand_colors) {
    for (const [k, v] of Object.entries(input.brand_colors)) if (!HEX.test(v)) errors[`brand_colors.${k}`] = "رنگ را به شکل #213368 وارد کنید.";
  }
  if (input.logo_url !== undefined && input.logo_url !== null && !/^https:\/\/\S+$/.test(input.logo_url)) {
    errors.logo_url = "آدرس لوگو باید با https شروع شود.";
  }
  return errors;
}

export async function updateSettings(db: Db, input: Partial<Settings>, actorId: string | null): Promise<void> {
  const errors = validateSettings(input);
  if (Object.keys(errors).length) throw new DomainError(Object.values(errors)[0]);
  await db.tx(async (tx) => {
    const current = await getSettings(tx);
    for (const [key, value] of Object.entries(input)) {
      if (!(key in DEFAULT_SETTINGS) || key === "timezone") continue;
      const prev = (current as unknown as Record<string, unknown>)[key];
      if (JSON.stringify(prev) === JSON.stringify(value)) continue;
      await tx.query(
        `insert into system_settings (key, value, updated_by) values ($1, $2::jsonb, $3)
         on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by`,
        [key, JSON.stringify(value), actorId],
      );
      await writeAudit(tx, { actorUserId: actorId, actorType: "admin", action: "settings.update", entityType: "setting", entityId: key, previous: prev, next: value });
    }
  });
}
