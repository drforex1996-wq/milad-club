/**
 * Registers the bot handlers, job composers and planners of every phase.
 * Imported by the webhook and the cron route so both see the same modules.
 */
export const LOADED_PHASES = [1, 2] as const;
