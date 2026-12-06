import type { Db } from "@/lib/db-types";
import { listPlatforms } from "@/lib/repo/catalog";
import { campaignOptions, contentTypes } from "@/lib/repo/content";
import { memberOptions } from "@/lib/repo/members";
import type { ContentFormOptions } from "./content-form";

export async function loadContentOptions(db: Db): Promise<ContentFormOptions> {
  const [types, campaigns, people, platforms] = await Promise.all([contentTypes(db), campaignOptions(db), memberOptions(db), listPlatforms(db, false)]);
  return { types, campaigns, people, platforms };
}
