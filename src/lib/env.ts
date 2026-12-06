/** Server-side configuration. Values are read lazily so builds do not need secrets. */

function required(name: string): string {
  const v = process.env[name];
  if (!v || !v.trim()) throw new Error(`Missing environment variable ${name}`);
  return v.trim();
}

function optional(name: string): string | null {
  const v = process.env[name];
  return v && v.trim() ? v.trim() : null;
}

export const env = {
  get databaseUrl() { return required("DATABASE_URL"); },
  get telegramBotToken() { return required("TELEGRAM_BOT_TOKEN"); },
  get telegramWebhookSecret() { return required("TELEGRAM_WEBHOOK_SECRET"); },
  /** Bot username without @, used to build invitation links. */
  get telegramBotUsername() { return optional("TELEGRAM_BOT_USERNAME")?.replace(/^@/, "") ?? null; },
  /** Public base URL of this deployment, e.g. https://milad-club.vercel.app */
  get appUrl() {
    const explicit = optional("APP_URL");
    if (explicit) return explicit.replace(/\/+$/, "");
    const vercel = optional("VERCEL_PROJECT_PRODUCTION_URL");
    return vercel ? `https://${vercel}` : null;
  },
  /** Shared secret for /api/cron/tick (Vercel Cron sends it as a Bearer token). */
  get cronSecret() { return optional("CRON_SECRET"); },
  /** Anthropic API key for the optional AI modules. Without it no AI call is ever made. */
  get anthropicApiKey() { return optional("ANTHROPIC_API_KEY"); },
  get isProduction() { return process.env.NODE_ENV === "production"; },
};
