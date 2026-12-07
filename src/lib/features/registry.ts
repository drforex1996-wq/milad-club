/**
 * Feature registry. The database (feature_flags) is the source of truth
 * for enabled/disabled values; this file describes what the code knows
 * about each feature. tests/unit/registry.test.ts checks that it matches
 * the seed migration.
 */

/** Build phase currently deployed. Features from later phases have no handlers yet. */
export const CURRENT_PHASE = 3;

export type FeatureKey =
  | "authentication" | "authorization" | "team_management" | "feature_control"
  | "content_calendar" | "task_management" | "daily_warmup" | "daily_checkout"
  | "interactive_reporting" | "publication_tracking" | "delay_alerts" | "weekly_report"
  | "midday_check" | "content_approval" | "quality_scoring" | "smart_media_distribution"
  | "manager_approval_reminders" | "workload_management" | "campaign_management"
  | "idea_bank" | "smart_archive" | "monthly_report" | "ai_assistant" | "ai_performance_analysis";

export interface FeatureDefinition {
  key: FeatureKey;
  phase: 1 | 2 | 3 | 4 | 5;
  core: boolean;
  defaultEnabled: boolean;
  dependsOn: FeatureKey[];
}

const f = (key: FeatureKey, phase: FeatureDefinition["phase"], defaultEnabled: boolean, dependsOn: FeatureKey[] = [], core = false): FeatureDefinition =>
  ({ key, phase, core, defaultEnabled, dependsOn });

export const FEATURES: readonly FeatureDefinition[] = [
  f("authentication", 1, true, [], true),
  f("authorization", 1, true, [], true),
  f("team_management", 1, true, [], true),
  f("feature_control", 1, true, [], true),

  f("content_calendar", 2, true),
  f("task_management", 2, true),
  f("daily_warmup", 2, true),
  f("daily_checkout", 2, true),
  f("interactive_reporting", 2, true),
  f("publication_tracking", 2, true, ["content_calendar"]),
  f("delay_alerts", 2, true),
  f("weekly_report", 4, true),

  f("midday_check", 2, false),
  f("content_approval", 3, false, ["content_calendar"]),
  f("quality_scoring", 3, false, ["content_calendar"]),
  f("smart_media_distribution", 3, false),
  f("manager_approval_reminders", 3, false, ["content_approval"]),
  f("workload_management", 5, false, ["task_management"]),
  f("campaign_management", 5, false),
  f("idea_bank", 5, false),
  f("smart_archive", 5, false, ["content_calendar"]),
  f("monthly_report", 4, false),
  f("ai_assistant", 5, false),
  f("ai_performance_analysis", 5, false, ["weekly_report"]),
];

const byKey = new Map(FEATURES.map((d) => [d.key, d]));

export function getFeature(key: string): FeatureDefinition | undefined {
  return byKey.get(key as FeatureKey);
}

/** True when the deployed code contains the module's handlers. */
export function isImplemented(key: string, phase = CURRENT_PHASE): boolean {
  const def = getFeature(key);
  return !!def && def.phase <= phase;
}

/** Features that are switched on AND implemented: the only ones a UI may offer. */
export function usableFeatures(enabled: Iterable<string>, phase = CURRENT_PHASE): Set<string> {
  const out = new Set<string>();
  for (const key of enabled) if (isImplemented(key, phase)) out.add(key);
  return out;
}

/** Keys that list `key` as a dependency (directly). Used to warn before disabling. */
export function dependents(key: string): FeatureKey[] {
  return FEATURES.filter((d) => d.dependsOn.includes(key as FeatureKey)).map((d) => d.key);
}
