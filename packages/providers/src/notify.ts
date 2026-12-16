/** Email to stores (Resend), alerts to the admin and finished work to a chat (Telegram). */
import { ProviderError } from './errors';
import { kindForStatus, requestJson, type FetchFn } from './http';
import type { AdminAlerts, Logger, Mail, Mailer, Messenger, OutgoingFile } from './types';

export class ResendMailer implements Mailer {
  constructor(private readonly opts: { apiKey: string; from: string; fetch?: FetchFn }) {}

  async send(mail: Mail): Promise<void> {
    if (mail.to.length === 0) return;
    await requestJson(
      'https://api.resend.com/emails',
      {
        method: 'POST',
        headers: { authorization: `Bearer ${this.opts.apiKey}` },
        body: { from: this.opts.from, to: mail.to, subject: mail.subject, text: mail.text, html: mail.html },
      },
      { provider: 'resend', fetch: this.opts.fetch, timeoutMs: 30_000 },
    );
  }
}

export class TelegramAlerts implements AdminAlerts {
  constructor(private readonly opts: { botToken: string; chatId: string; fetch?: FetchFn }) {}

  async send(text: string): Promise<void> {
    await requestJson(
      `https://api.telegram.org/bot${this.opts.botToken}/sendMessage`,
      {
        method: 'POST',
        // Plain text: job data must never be read as markup.
        body: { chat_id: this.opts.chatId, text: text.slice(0, 4000), disable_web_page_preview: true },
      },
      { provider: 'telegram', fetch: this.opts.fetch, timeoutMs: 15_000 },
    );
  }
}

/** Telegram's limits for one message (Bot API). */
const TELEGRAM_TEXT_MAX = 4096;
const TELEGRAM_CAPTION_MAX = 1024;
const TELEGRAM_UPLOAD_MAX = 50 * 1024 * 1024;

/**
 * Sends photos, videos and text to a Telegram chat with the bot. Files are
 * uploaded (multipart), never passed as links, so no signed URL leaves our side.
 * Error messages never include the request URL: it contains the bot token.
 */
export class TelegramMessenger implements Messenger {
  constructor(private readonly opts: { botToken: string; fetch?: FetchFn }) {}

  async sendText(chatId: string, text: string): Promise<void> {
    await requestJson(
      this.url('sendMessage'),
      {
        method: 'POST',
        // Plain text: captions are model output and must never be read as markup.
        body: { chat_id: chatId, text: text.slice(0, TELEGRAM_TEXT_MAX), disable_web_page_preview: true },
      },
      { provider: 'telegram', fetch: this.opts.fetch, timeoutMs: 15_000 },
    );
  }

  sendPhoto(chatId: string, file: OutgoingFile, caption?: string): Promise<void> {
    return this.upload('sendPhoto', 'photo', chatId, file, caption);
  }

  sendVideo(chatId: string, file: OutgoingFile, caption?: string): Promise<void> {
    return this.upload('sendVideo', 'video', chatId, file, caption, { supports_streaming: 'true' });
  }

  private url(method: string) {
    return `https://api.telegram.org/bot${this.opts.botToken}/${method}`;
  }

  private async upload(
    method: string,
    field: string,
    chatId: string,
    file: OutgoingFile,
    caption?: string,
    extra: Record<string, string> = {},
  ): Promise<void> {
    if (file.bytes.byteLength > TELEGRAM_UPLOAD_MAX) {
      throw new ProviderError(
        'telegram',
        'invalid_request',
        `${file.filename} is larger than Telegram's 50 MB limit`,
      );
    }
    const form = new FormData();
    form.set('chat_id', chatId);
    if (caption) form.set('caption', caption.slice(0, TELEGRAM_CAPTION_MAX));
    for (const [k, v] of Object.entries(extra)) form.set(k, v);
    form.set(field, new Blob([file.bytes as Uint8Array<ArrayBuffer>], { type: file.mime }), file.filename);

    const doFetch = this.opts.fetch ?? fetch;
    let res: Response;
    try {
      res = await doFetch(this.url(method), {
        method: 'POST',
        body: form,
        signal: AbortSignal.timeout(120_000),
      });
    } catch (e) {
      const timedOut = e instanceof Error && e.name === 'TimeoutError';
      throw new ProviderError(
        'telegram',
        timedOut ? 'timeout' : 'network',
        `${method}: no answer from Telegram`,
      );
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      let description = text.slice(0, 300);
      try {
        description = String((JSON.parse(text) as { description?: unknown }).description ?? description);
      } catch {
        // keep the raw text
      }
      throw new ProviderError(
        'telegram',
        kindForStatus(res.status, text),
        `${method}: HTTP ${res.status}: ${description}`,
        {
          status: res.status,
        },
      );
    }
  }
}

/** Used when no Telegram token is set (local work): what would be sent goes to the log. */
export class LogMessenger implements Messenger {
  constructor(private readonly log: Logger) {}
  async sendText(chatId: string, text: string): Promise<void> {
    this.log.info('telegram text (not sent: no TELEGRAM_BOT_TOKEN)', { chatId, chars: text.length });
  }
  async sendPhoto(chatId: string, file: OutgoingFile): Promise<void> {
    this.log.info('telegram photo (not sent: no TELEGRAM_BOT_TOKEN)', { chatId, file: file.filename });
  }
  async sendVideo(chatId: string, file: OutgoingFile): Promise<void> {
    this.log.info('telegram video (not sent: no TELEGRAM_BOT_TOKEN)', { chatId, file: file.filename });
  }
}

/** Used when no email key is set (local work): the mail goes to the log. */
export class LogMailer implements Mailer {
  constructor(private readonly log: Logger) {}
  async send(mail: Mail): Promise<void> {
    this.log.info('email (not sent: no RESEND_API_KEY)', { to: mail.to, subject: mail.subject });
  }
}

/** Used when no Telegram token is set (local work): the alert goes to the log. */
export class LogAlerts implements AdminAlerts {
  constructor(private readonly log: Logger) {}
  async send(text: string): Promise<void> {
    this.log.warn(`admin alert (not sent: no TELEGRAM_BOT_TOKEN): ${text}`);
  }
}

/** A logger that writes one JSON line per message. */
export function consoleLogger(level: 'debug' | 'info' | 'warn' | 'error' = 'info'): Logger {
  const order = { debug: 10, info: 20, warn: 30, error: 40 } as const;
  const write = (lvl: keyof typeof order) => (msg: string, data?: Record<string, unknown>) => {
    if (order[lvl] < order[level]) return;
    const line = JSON.stringify({ t: new Date().toISOString(), level: lvl, msg, ...data });
    if (lvl === 'error' || lvl === 'warn') console.error(line);
    else console.log(line);
  };
  return { debug: write('debug'), info: write('info'), warn: write('warn'), error: write('error') };
}

export const silentLogger: Logger = { debug() {}, info() {}, warn() {}, error() {} };
