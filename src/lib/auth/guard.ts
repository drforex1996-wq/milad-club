import { getDb } from "../db";
import { isImplemented } from "../features/registry";

/** True when any of the features is on for the organisation and built in this deployment. */
export async function moduleOn(...keys: string[]): Promise<boolean> {
  for (const k of keys) {
    if (!isImplemented(k)) continue;
    const [r] = await getDb().query<{ on: boolean }>(`select feature_enabled_for($1, null) as on`, [k]);
    if (r?.on) return true;
  }
  return false;
}
