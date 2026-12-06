/**
 * Registers the bot handlers, queue deliverers and planners of every phase.
 * Imported by the webhook and the cron route so both see the same modules.
 */
import "./phase3/register";
import "./phase4/register";
import "./phase5/register";

export const LOADED_PHASES = [1, 2, 3, 4, 5] as const;
