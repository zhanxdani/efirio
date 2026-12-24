// Telegram Bot API helper (retry on 429) and the Tg interface the bot logic talks to.

export class TelegramError extends Error {
  constructor(public status: number, public description: string) {
    super(`Telegram ${status}: ${description}`);
  }
  /** 403: the user blocked the bot (SPEC F-53). */
  get isBlocked(): boolean {
    return this.status === 403;
  }
}

interface ApiResponse<T> {
  ok: boolean;
  result?: T;
  error_code?: number;
  description?: string;
  parameters?: { retry_after?: number };
}

export interface CallOptions {
  token?: string;
  maxRetries?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function callBot<T>(method: string, params: Record<string, unknown>, opts: CallOptions = {}): Promise<T> {
  const token = opts.token ?? Deno.env.get("BOT_TOKEN");
  if (!token) throw new Error("BOT_TOKEN is not set");
  const doFetch = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? defaultSleep;
  const maxRetries = opts.maxRetries ?? 3;

  for (let attempt = 0;; attempt++) {
    const res = await doFetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
    });
    const body = (await res.json()) as ApiResponse<T>;
    if (body.ok) return body.result as T;
    const status = body.error_code ?? res.status;
    if (status === 429 && attempt < maxRetries) {
      await sleep(((body.parameters?.retry_after ?? 1) + 0.2) * 1000);
      continue;
    }
    throw new TelegramError(status, body.description ?? "unknown error");
  }
}

export interface InlineButton {
  text: string;
  url?: string;
  callback_data?: string;
  /** Opens the page inside Telegram as a Mini App (private chats only). */
  web_app?: { url: string };
}
export type InlineKeyboard = { inline_keyboard: InlineButton[][] };

/** What the bot logic needs from Telegram. */
export interface Tg {
  sendMessage(chatId: number, text: string, keyboard?: InlineKeyboard): Promise<void>;
  answerCallback(callbackId: string, text?: string): Promise<void>;
}

export function liveTg(token?: string): Tg {
  return {
    async sendMessage(chatId, text, keyboard) {
      await callBot("sendMessage", { chat_id: chatId, text, ...(keyboard ? { reply_markup: keyboard } : {}) }, { token });
    },
    async answerCallback(callbackId, text) {
      await callBot("answerCallbackQuery", { callback_query_id: callbackId, ...(text ? { text } : {}) }, { token });
    },
  };
}

/** SERVICES_MODE=mock: nothing leaves the machine. */
export function mockTg(log: (line: string) => void = () => {}): Tg {
  return {
    sendMessage(chatId, text) {
      log(`[mock tg] -> ${chatId}: ${text}`);
      return Promise.resolve();
    },
    answerCallback(callbackId) {
      log(`[mock tg] callback ${callbackId}`);
      return Promise.resolve();
    },
  };
}
