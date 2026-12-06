/** Phase 5 registration: idea bank and AI assistant handlers, AI report analysis. */
import { analyseReport } from "../ai/assistant";
import { registerAiAnalysis } from "../phase4/reports";
import { registerHandlers, registerPermissions } from "../telegram/bot";
import type { Ctx } from "../telegram/context";
import type { BotState } from "../telegram/session";
import type { TgMessage } from "../telegram/types";
import * as h from "./bot";

registerPermissions({
  idea: { any: ["idea_bank"] }, ix: { any: ["idea_bank"] }, il: { any: ["idea_bank"] }, ir: { any: ["idea_bank"] },
  a_ai: { any: ["ai_assistant"], admin: true }, ai: { any: ["ai_assistant"], admin: true },
});

registerHandlers(
  {
    idea: (ctx) => h.onIdeaStart(ctx),
    ix: (ctx, a) => h.onIdeaStep(ctx, a),
    il: (ctx) => h.onMyIdeas(ctx),
    ir: (ctx, a) => h.onIdeaReplyStart(ctx, a),
    a_ai: (ctx) => h.onAiStart(ctx),
    ai: (ctx, a) => h.onAiExample(ctx, a),
  },
  async (ctx: Ctx, state: BotState | null, msg: TgMessage) => (await h.onIdeaInput(ctx, state, msg)) || h.onAiInput(ctx, state, msg),
);

registerAiAnalysis((db, data) => analyseReport(db, data));
