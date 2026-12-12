import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, test } from "node:test";
import { MiniAuthError, verifyInitData } from "../../src/lib/mini/auth";
import { menuWithCalendar } from "../../src/lib/telegram/menus";

const TOKEN = "123456:TEST-token";

/** Signs initData the way Telegram does. */
function sign(fields: Record<string, string>, token = TOKEN): string {
  const check = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join("\n");
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  const hash = createHmac("sha256", secret).update(check).digest("hex");
  return new URLSearchParams({ ...fields, hash }).toString();
}

describe("Mini App initData", () => {
  const now = new Date("2026-12-12T08:00:00Z");
  const authDate = String(Math.floor(now.getTime() / 1000) - 60);
  const user = JSON.stringify({ id: 42, first_name: "سارا" });

  test("authentic, fresh data gives the Telegram user id", () => {
    assert.equal(verifyInitData(sign({ auth_date: authDate, user, query_id: "AAE" }), TOKEN, now), 42);
  });
  test("tampered, foreign, expired or missing data is refused", () => {
    const good = sign({ auth_date: authDate, user });
    const tampered = good.replace("42", "43");
    const reject = (v: string | null, t = TOKEN) => assert.throws(() => verifyInitData(v, t, now), MiniAuthError);
    reject(tampered);
    reject(good, "999:other-bot");
    reject(sign({ auth_date: String(Math.floor(now.getTime() / 1000) - 2 * 86400), user }));
    reject(null);
    reject("");
    reject(sign({ auth_date: authDate }));
  });
});

describe("Mini App menu button", () => {
  const base = { inline_keyboard: [[{ text: "x", callback_data: "x" }]] };
  const on = new Set(["content_calendar"]);
  test("first row opens the Mini App for calendar editors", () => {
    const k = menuWithCalendar(base, { canEdit: true, appUrl: "https://milad.test/", enabled: on });
    assert.deepEqual(k.inline_keyboard[0], [{ text: "🗓 تقویم سوشال مدیا", web_app: { url: "https://milad.test/m" } }]);
    assert.equal(k.inline_keyboard.length, 2);
  });
  test("no button without permission, module or https", () => {
    assert.equal(menuWithCalendar(base, { canEdit: false, appUrl: "https://milad.test", enabled: on }), base);
    assert.equal(menuWithCalendar(base, { canEdit: true, appUrl: "https://milad.test", enabled: new Set() }), base);
    assert.equal(menuWithCalendar(base, { canEdit: true, appUrl: "http://localhost:3000", enabled: on }), base);
  });
});
