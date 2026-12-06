/**
 * Thin Telegram Bot API client. No token ever appears in errors or logs.
 */

export class TelegramApiError extends Error {
  constructor(
    readonly method: string,
    readonly errorCode: number,
    readonly description: string,
    readonly retryAfter?: number,
  ) {
    super(`Telegram ${method} failed (${errorCode}): ${description}`);
    this.name = "TelegramApiError";
  }

  /** The user blocked the bot or deleted their account. */
  get isBlocked(): boolean {
    return this.errorCode === 403;
  }

  /** Editing a message to identical content. Harmless. */
  get isNotModified(): boolean {
    return this.errorCode === 400 && this.description.includes("message is not modified");
  }

  get isRateLimited(): boolean {
    return this.errorCode === 429;
  }
}

export interface TelegramClient {
  call<T = unknown>(method: string, params: Record<string, unknown>): Promise<T>;
}

export interface ClientOptions {
  fetchImpl?: typeof fetch;
  /** Longest wait honoured inside a request for a 429 retry_after. Webhooks must answer fast. */
  maxRetryWaitMs?: number;
  apiBase?: string;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function createTelegramClient(token: string, opts: ClientOptions = {}): TelegramClient {
  if (!/^\d+:[A-Za-z0-9_-]{20,}$/.test(token)) throw new Error("TELEGRAM_BOT_TOKEN has an invalid format");
  const fetchImpl = opts.fetchImpl ?? fetch;
  const base = `${opts.apiBase ?? "https://api.telegram.org"}/bot${token}`;
  const maxWait = opts.maxRetryWaitMs ?? 3000;
  const sleep = opts.sleep ?? defaultSleep;

  async function once<T>(method: string, params: Record<string, unknown>): Promise<T> {
    let res: Response;
    try {
      res = await fetchImpl(`${base}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(params),
        signal: AbortSignal.timeout(10_000),
      });
    } catch (err) {
      // Network error: do not include the URL (it contains the token).
      throw new TelegramApiError(method, 0, err instanceof Error ? err.name : "network error");
    }
    let body: { ok: boolean; result?: T; error_code?: number; description?: string; parameters?: { retry_after?: number } };
    try {
      body = await res.json();
    } catch {
      throw new TelegramApiError(method, res.status, "invalid JSON response");
    }
    if (!body.ok) {
      throw new TelegramApiError(method, body.error_code ?? res.status, body.description ?? "unknown error", body.parameters?.retry_after);
    }
    return body.result as T;
  }

  return {
    async call<T>(method: string, params: Record<string, unknown>): Promise<T> {
      try {
        return await once<T>(method, params);
      } catch (err) {
        if (err instanceof TelegramApiError && err.isRateLimited && err.retryAfter !== undefined && err.retryAfter * 1000 <= maxWait) {
          await sleep(err.retryAfter * 1000);
          return once<T>(method, params);
        }
        throw err;
      }
    },
  };
}
