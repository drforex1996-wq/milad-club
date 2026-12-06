/**
 * Registers the bot handlers, queue deliverers and planners of every phase.
 * Imported by the webhook and the cron route so both see the same modules.
 */
import "./phase3/register";

export const LOADED_PHASES = [1, 2, 3] as const;
