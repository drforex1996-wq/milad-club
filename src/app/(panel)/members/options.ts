import type { Db } from "@/lib/db-types";
import { listJobTitles, listPlatforms } from "@/lib/repo/catalog";
import { memberOptions } from "@/lib/repo/members";
import type { MemberFormOptions } from "./member-form";

export async function loadMemberFormOptions(db: Db): Promise<MemberFormOptions> {
  const [jobTitles, managers, platforms] = await Promise.all([listJobTitles(db, true), memberOptions(db), listPlatforms(db, true)]);
  return { jobTitles, managers, platforms };
}
