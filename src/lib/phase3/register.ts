import { recordGroup } from "../repo/media";
import { registerDeliverer } from "../scheduler/worker";
import { registerPlanner } from "../scheduler/tick";
import { registerGroupHook, registerHandlers, registerPermissions } from "../telegram/bot";
import type { Ctx } from "../telegram/context";
import type { BotState } from "../telegram/session";
import type { TgMessage } from "../telegram/types";
import * as h from "./bot";
import { deliverApprovalReminder, deliverApprovalRequest, deliverMediaCopy, planApprovalReminders } from "./scheduler";

const MEDIA = ["smart_media_distribution", "content_approval"];
const APPROVAL = ["content_approval"];

registerPermissions({
  media: { any: ["smart_media_distribution"] },
  md: { any: MEDIA }, mc: { any: MEDIA }, mn: { any: APPROVAL }, mt: { any: ["smart_media_distribution"] },
  mj: { any: ["smart_media_distribution"] }, mg: { any: ["smart_media_distribution"] }, mu: { any: ["smart_media_distribution"] },
  ms: { any: ["smart_media_distribution"] }, mo: { any: ["smart_media_distribution"] }, mk: { any: ["smart_media_distribution"] },
  a_approval: { any: APPROVAL }, au: { any: APPROVAL }, ar: { any: ["manager_approval_reminders", "content_approval"] },
  av: { any: APPROVAL }, ad: { any: APPROVAL }, an: { any: APPROVAL }, aq: { any: ["quality_scoring"] },
});

registerHandlers(
  {
    media: (ctx) => h.onMediaMenu(ctx),
    md: (ctx, a) => h.onDraftAction(ctx, a),
    mc: (ctx, a) => h.onDraftLink(ctx, a),
    mn: (ctx, a) => h.onVersionNoNote(ctx, a),
    mt: (ctx, a) => h.onAudience(ctx, a),
    mj: (ctx, a) => h.onPickJobTitle(ctx, a),
    mg: (ctx, a) => h.onPickGroup(ctx, a),
    mu: (ctx, a) => h.onTogglePerson(ctx, a),
    ms: (ctx, a) => h.onPeopleDone(ctx, a),
    mo: (ctx, a) => h.onConfirmDistribution(ctx, a),
    mk: (ctx, a) => h.onAcknowledge(ctx, a),
    a_approval: (ctx) => h.onApprovalList(ctx),
    au: (ctx) => h.onApprovalUrgent(ctx),
    ar: (ctx) => h.onRemindLater(ctx),
    av: (ctx, a) => h.onApprovalOpen(ctx, a),
    ad: (ctx, a) => h.onApprovalDecision(ctx, a),
    an: (ctx, a) => h.onRejectNoComment(ctx, a),
    aq: (ctx, a) => h.onScore(ctx, a),
  },
  async (ctx: Ctx, state: BotState | null, msg: TgMessage) => (await h.onApprovalComment(ctx, state, msg)) || h.onMediaInput(ctx, state, msg),
);

registerDeliverer("media.copy", (db, tg, job) => deliverMediaCopy(db, tg, job));
registerDeliverer("approval.request", (db, tg, job) => deliverApprovalRequest(db, tg, job));
registerDeliverer("approval.reminder", (db, tg, job, now) => deliverApprovalReminder(db, tg, job, now));
registerPlanner(planApprovalReminders);
registerGroupHook(async (db, chatId, title, status, addedBy) => recordGroup(db, chatId, title, status, addedBy));
