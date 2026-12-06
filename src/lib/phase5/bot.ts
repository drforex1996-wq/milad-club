/**
 * Phase 5 bot handlers: idea bank (members) and the AI management
 * assistant (admins).
 */
import { askAssistant } from "../ai/assistant";
import { DomainError } from "../errors";
import { listPlatforms } from "../repo/catalog";
import { contentTypes } from "../repo/content";
import {
  answerClarification, cancelIdea, ideaStatusLabel, IDEA_STATUSES, myIdeas, ownDraftIdea, setIdeaFields, startIdea, submitIdea,
} from "../repo/ideas";
import { mediaOf } from "../repo/media";
import { answer, send, show, type Ctx } from "../telegram/context";
import { cb, packId, unpackId } from "../telegram/ids";
import { clearState, setState, type BotState } from "../telegram/session";
import { escapeHtml as esc } from "../telegram/texts";
import type { InlineButton, InlineKeyboard, TgMessage } from "../telegram/types";
import { dateLabel, type View } from "../telegram/views";

const HOME: InlineButton = { text: "🏠 منوی اصلی", callback_data: "menu" };
const kb = (rows: InlineButton[][]): InlineKeyboard => ({ inline_keyboard: rows.filter((r) => r.length) });
const pair = <T>(xs: T[]) => xs.reduce<T[][]>((a, x, i) => (i % 2 ? a[a.length - 1].push(x) : a.push([x]), a), []);
const idOf = (packed: string | undefined) => {
  const v = packed ? unpackId(packed) : null;
  if (!v) throw new DomainError("داده نامعتبر است.");
  return v;
};
const reply = async (ctx: Ctx, v: View) => (ctx.callback ? show(ctx, v) : void (await send(ctx, v.text, v.keyboard)));

// ------------------------------------------------------------------ ideas
export async function onIdeaStart(ctx: Ctx) {
  await setState(ctx.db, ctx.member.userId, { kind: "idea_title" });
  await answer(ctx);
  await show(ctx, {
    text: "💡 <b>ثبت ایده</b>\n\nعنوان ایده را در یک خط بنویس.\n\nبعد از آن توضیحات، پلتفرم پیشنهادی، نوع محتوا و فایل یا لینک مرتبط (اختیاری) را می‌پرسم.",
    keyboard: kb([[{ text: "📋 ایده‌های من", callback_data: "il" }], [HOME]]),
  });
}

async function platformStep(ctx: Ctx, ideaId: string) {
  const p = packId(ideaId);
  const platforms = await listPlatforms(ctx.db, false);
  await reply(ctx, {
    text: "📱 پلتفرم پیشنهادی برای این ایده؟",
    keyboard: kb([
      ...pair(platforms.map((x) => ({ text: x.name, callback_data: cb("ix", p, "p", packId(x.id)) }))),
      [{ text: "مشخص نیست", callback_data: cb("ix", p, "p", "-") }],
      [{ text: "❌ لغو", callback_data: cb("ix", p, "x") }],
    ]),
  });
}

async function typeStep(ctx: Ctx, ideaId: string) {
  const p = packId(ideaId);
  const types = await contentTypes(ctx.db);
  await reply(ctx, {
    text: "🎞 نوع محتوا؟",
    keyboard: kb([
      ...pair(types.map((t) => ({ text: t.name, callback_data: cb("ix", p, "t", packId(t.id)) }))),
      [{ text: "مشخص نیست", callback_data: cb("ix", p, "t", "-") }],
      [{ text: "❌ لغو", callback_data: cb("ix", p, "x") }],
    ]),
  });
}

async function attachStep(ctx: Ctx, ideaId: string) {
  await setState(ctx.db, ctx.member.userId, { kind: "idea_link", ideaId });
  const p = packId(ideaId);
  await reply(ctx, {
    text: "📎 اگر فایل یا لینک مرتبطی داری همین‌جا بفرست (یک فایل یا یک لینک).\nدر غیر این صورت «ثبت نهایی» را بزن.\n\nفایل روی سرور ذخیره نمی‌شود؛ فقط شناسه تلگرامی آن نگه داشته می‌شود.",
    keyboard: kb([[{ text: "✅ ثبت نهایی", callback_data: cb("ix", p, "s") }], [{ text: "❌ لغو", callback_data: cb("ix", p, "x") }]]),
  });
}

async function finish(ctx: Ctx, ideaId: string) {
  const idea = await submitIdea(ctx.db, ideaId, ctx.member.userId);
  await clearState(ctx.db, ctx.member.userId);
  await reply(ctx, {
    text: `✅ ایده «${esc(idea.title)}» ثبت شد و برای بررسی مدیر ارسال شد.\nنتیجه بررسی را همین‌جا خبر می‌دهم.`,
    keyboard: kb([[{ text: "💡 ایده دیگر", callback_data: "idea" }, { text: "📋 ایده‌های من", callback_data: "il" }], [HOME]]),
  });
}

/** ix:<idea>:<step>[:<value>] */
export async function onIdeaStep(ctx: Ctx, a: string[]) {
  const ideaId = idOf(a[0]);
  const step = a[1];
  await answer(ctx);
  if (step === "x") {
    await cancelIdea(ctx.db, ideaId, ctx.member.userId);
    await clearState(ctx.db, ctx.member.userId);
    return show(ctx, { text: "ثبت ایده لغو شد.", keyboard: kb([[HOME]]) });
  }
  await ownDraftIdea(ctx.db, ideaId, ctx.member.userId);
  switch (step) {
    case "d":
      await clearState(ctx.db, ctx.member.userId);
      return platformStep(ctx, ideaId);
    case "p":
      await setIdeaFields(ctx.db, ideaId, ctx.member.userId, { platformId: a[2] === "-" ? null : idOf(a[2]) });
      return typeStep(ctx, ideaId);
    case "t":
      await setIdeaFields(ctx.db, ideaId, ctx.member.userId, { contentTypeId: a[2] === "-" ? null : idOf(a[2]) });
      return attachStep(ctx, ideaId);
    case "s":
      return finish(ctx, ideaId);
    default:
      throw new DomainError("داده نامعتبر است.");
  }
}

export async function onMyIdeas(ctx: Ctx) {
  const rows = await myIdeas(ctx.db, ctx.member.userId);
  const emoji = (s: string) => IDEA_STATUSES.find((x) => x.value === s)?.emoji ?? "•";
  await answer(ctx);
  await show(ctx, {
    text: rows.length
      ? "📋 <b>ایده‌های من</b>\n\n" + rows.map((r) => `${emoji(r.status)} ${esc(r.title)}\n   ${ideaStatusLabel(r.status)} · ${dateLabel(r.created_at.slice(0, 10))}${r.status === "needs_info" && r.admin_note ? `\n   ❓ ${esc(r.admin_note)}` : ""}`).join("\n")
      : "هنوز ایده‌ای ثبت نکرده‌ای.",
    keyboard: kb([
      ...rows.filter((r) => r.status === "needs_info").slice(0, 3).map((r) => [{ text: `✍️ پاسخ: ${r.title.slice(0, 30)}`, callback_data: cb("ir", packId(r.id)) }]),
      [{ text: "💡 ثبت ایده", callback_data: "idea" }], [HOME],
    ]),
  });
}

export async function onIdeaReplyStart(ctx: Ctx, a: string[]) {
  const ideaId = idOf(a[0]);
  await setState(ctx.db, ctx.member.userId, { kind: "idea_reply", ideaId });
  await answer(ctx);
  await show(ctx, { text: "✍️ توضیح تکمیلی را بنویس و بفرست.", keyboard: kb([[HOME]]) });
}

export async function onIdeaInput(ctx: Ctx, state: BotState | null, msg: TgMessage): Promise<boolean> {
  if (!state || !state.kind.startsWith("idea_") || !ctx.enabled.has("idea_bank")) return false;
  const text = (msg.text ?? "").trim();
  switch (state.kind) {
    case "idea_title": {
      if (!text) { await send(ctx, "عنوان ایده را به‌صورت متن بفرست."); return true; }
      const ideaId = await startIdea(ctx.db, ctx.member.userId, text);
      await setState(ctx.db, ctx.member.userId, { kind: "idea_description", ideaId });
      const p = packId(ideaId);
      await send(ctx, "📝 توضیحات ایده را بنویس (هدف، مخاطب، ایده اجرا…).", kb([[{ text: "⏭ بدون توضیح", callback_data: cb("ix", p, "d") }], [{ text: "❌ لغو", callback_data: cb("ix", p, "x") }]]));
      return true;
    }
    case "idea_description": {
      if (!text) { await send(ctx, "توضیحات را به‌صورت متن بفرست یا «بدون توضیح» را بزن."); return true; }
      await setIdeaFields(ctx.db, state.ideaId, ctx.member.userId, { description: text });
      await clearState(ctx.db, ctx.member.userId);
      await platformStep(ctx, state.ideaId);
      return true;
    }
    case "idea_link": {
      const media = mediaOf(msg);
      if (media) {
        await setIdeaFields(ctx.db, state.ideaId, ctx.member.userId, { media: { fileId: media.file_id, type: media.type } });
      } else {
        const url = /https?:\/\/\S+/.exec(text)?.[0];
        if (!url) { await send(ctx, "⚠️ لینک معتبر پیدا نشد. یک لینک (http/https) یا یک فایل بفرست، یا «ثبت نهایی» را بزن."); return true; }
        await setIdeaFields(ctx.db, state.ideaId, ctx.member.userId, { link: url });
      }
      await finish(ctx, state.ideaId);
      return true;
    }
    case "idea_reply": {
      if (!text) { await send(ctx, "توضیح را به‌صورت متن بفرست."); return true; }
      await answerClarification(ctx.db, state.ideaId, ctx.member.userId, text);
      await clearState(ctx.db, ctx.member.userId);
      await send(ctx, "✅ توضیح شما برای مدیر ارسال شد.", kb([[HOME]]));
      return true;
    }
    default:
      return false;
  }
}

// --------------------------------------------------------------- assistant
export const AI_EXAMPLES = [
  "چرا محتوای فردا هنوز آماده نیست؟",
  "این هفته چند محتوا منتشر کردیم؟",
  "وضعیت اینستاگرام نسبت به هفته قبل چگونه بوده؟",
  "چه وظایفی عقب افتاده‌اند؟",
  "چه محتواهایی منتظر تأیید هستند؟",
  "گلوگاه اصلی تیم چیست؟",
  "چه افرادی به کمک نیاز دارند؟",
  "برای هفته آینده چه اولویت‌هایی پیشنهاد می‌کنی؟",
];

export async function onAiStart(ctx: Ctx) {
  await setState(ctx.db, ctx.member.userId, { kind: "ai_question" });
  await answer(ctx);
  await show(ctx, {
    text: "🤖 <b>دستیار مدیریتی</b>\n\nسؤالت را بنویس یا یکی از نمونه‌ها را انتخاب کن.\n\nپاسخ‌ها فقط بر پایه داده‌های ثبت‌شده در سیستم است و دستیار هیچ تغییری در سیستم اعمال نمی‌کند.",
    keyboard: kb([...AI_EXAMPLES.map((q, i) => [{ text: q, callback_data: cb("ai", i) }]), [HOME]]),
  });
}

async function respond(ctx: Ctx, question: string) {
  await ctx.tg.call("sendChatAction", { chat_id: ctx.chatId, action: "typing" }).catch(() => undefined);
  const r = await askAssistant(ctx.db, ctx.member.userId, question, ctx.now);
  await setState(ctx.db, ctx.member.userId, { kind: "ai_question" });
  const body = r.ok
    ? `❓ ${esc(question)}\n\n${esc(r.text).slice(0, 3600)}\n\n<i>پیشنهاد دستیار مبنای تصمیم قطعی نیست؛ اعداد را در پنل بررسی کنید.</i>`
    : `⚠️ ${esc(r.message)}`;
  await send(ctx, body, kb([[{ text: "🔁 سؤال دیگر", callback_data: "a_ai" }], [HOME]]));
}

export async function onAiExample(ctx: Ctx, a: string[]) {
  const q = AI_EXAMPLES[Number(a[0])];
  if (!q) throw new DomainError("داده نامعتبر است.");
  await answer(ctx, "در حال بررسی داده‌ها…");
  await respond(ctx, q);
}

export async function onAiInput(ctx: Ctx, state: BotState | null, msg: TgMessage): Promise<boolean> {
  if (state?.kind !== "ai_question" || ctx.member.role !== "ADMIN" || !ctx.enabled.has("ai_assistant")) return false;
  const text = (msg.text ?? "").trim();
  if (!text) { await send(ctx, "سؤال را به‌صورت متن بفرست."); return true; }
  await respond(ctx, text);
  return true;
}
