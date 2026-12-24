import { readFile } from 'node:fs/promises';

export class TelegramTransportError extends Error {
  constructor(
    readonly code: string,
    readonly retryable: boolean,
    readonly retryAfterSeconds: number | null = null,
  ) {
    super(code);
  }
}

/** No token, request URL, response text or Telegram payload is ever logged. */
export class TelegramBotClient {
  constructor(
    private readonly tokenFile: string,
    private readonly http: typeof fetch = fetch,
    private readonly secretReader: (
      path: string,
      encoding: 'utf8',
    ) => Promise<string> = readFile,
  ) {}

  get configured(): boolean {
    return this.tokenFile.length > 0;
  }

  private async request(
    method:
      'getMe' | 'sendMessage' | 'sendPhoto' | 'sendDocument' | 'sendMediaGroup',
    payload?: object,
  ): Promise<Record<string, unknown>> {
    if (!this.tokenFile)
      throw new TelegramTransportError('BOT_NOT_CONFIGURED', false);
    let token: string;
    try {
      token = (await this.secretReader(this.tokenFile, 'utf8')).trim();
    } catch {
      throw new TelegramTransportError('BOT_CREDENTIAL_UNAVAILABLE', false);
    }
    if (!/^\d{5,15}:[A-Za-z0-9_-]{20,}$/.test(token))
      throw new TelegramTransportError('BOT_CREDENTIAL_INVALID', false);
    let response: Response;
    try {
      response = await this.http(
        `https://api.telegram.org/bot${token}/${method}`,
        {
          method: 'POST',
          redirect: 'error',
          ...(payload instanceof FormData
            ? { body: payload }
            : {
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload ?? {}),
              }),
          signal: AbortSignal.timeout(20000),
        },
      );
    } catch {
      // Transport timeout after Telegram accepts the send is intrinsically ambiguous.
      throw new TelegramTransportError('TELEGRAM_NETWORK_UNCERTAIN', true);
    }
    let data: unknown;
    try {
      const body = await response.text();
      if (body.length > 65_536) throw new Error('RESPONSE_TOO_LARGE');
      data = JSON.parse(body);
    } catch {
      throw new TelegramTransportError(
        'TELEGRAM_RESPONSE_INVALID',
        response.status >= 500,
      );
    }
    if (!data || typeof data !== 'object')
      throw new TelegramTransportError('TELEGRAM_RESPONSE_INVALID', true);
    const body = data as Record<string, unknown>;
    if (!response.ok || body.ok !== true) {
      const code =
        typeof body.error_code === 'number' ? body.error_code : response.status;
      const retryAfter =
        body.parameters && typeof body.parameters === 'object'
          ? (body.parameters as Record<string, unknown>).retry_after
          : null;
      throw new TelegramTransportError(
        `TELEGRAM_HTTP_${code}`,
        code === 429 || code >= 500,
        typeof retryAfter === 'number' && retryAfter >= 1 && retryAfter <= 3600
          ? retryAfter
          : null,
      );
    }
    if (!body.result || typeof body.result !== 'object')
      throw new TelegramTransportError('TELEGRAM_RESULT_MISSING', true);
    return body.result as Record<string, unknown>;
  }

  async testConnection(): Promise<{ id: string; username: string }> {
    const value = await this.request('getMe');
    if (typeof value.id !== 'number' || typeof value.username !== 'string')
      throw new TelegramTransportError('TELEGRAM_BOT_ID_INVALID', false);
    return { id: String(value.id), username: value.username };
  }

  async sendDetails(
    chatId: string,
    post: { caption: string } | { replyTo: string },
    files: Blob[],
  ): Promise<string> {
    const form = new FormData();
    form.set('chat_id', chatId);
    if ('replyTo' in post)
      form.set(
        'reply_parameters',
        JSON.stringify({
          message_id: Number(post.replyTo),
          allow_sending_without_reply: false,
        }),
      );
    const first = files[0];
    if (!first || files.length > 4)
      throw new TelegramTransportError('DETAIL_COUNT_INVALID', false);
    if (files.length === 1) {
      const pdf = first.type === 'application/pdf';
      form.set(
        pdf ? 'document' : 'photo',
        first,
        pdf ? 'statement.pdf' : 'statement.png',
      );
      if ('caption' in post) {
        form.set('caption', post.caption);
        form.set('parse_mode', 'HTML');
      }
      return this.messageId(
        await this.request(pdf ? 'sendDocument' : 'sendPhoto', form),
      );
    }
    const media = files.map((file, index) => {
      const name = 'page' + String(index + 1);
      form.set(name, file, name + '.png');
      return {
        type: 'photo',
        media: 'attach://' + name,
        ...(index === 0 && 'caption' in post
          ? { caption: post.caption, parse_mode: 'HTML' }
          : {}),
      };
    });
    form.set('media', JSON.stringify(media));
    const result = await this.request('sendMediaGroup', form);
    if (!Array.isArray(result) || result.length !== files.length)
      throw new TelegramTransportError('TELEGRAM_ALBUM_INVALID', true);
    return this.messageId(result[0] as unknown);
  }

  async send(
    chatId: string,
    text: string,
    mode: 'html' | 'plain' = 'html',
  ): Promise<string> {
    const value = await this.request('sendMessage', {
      chat_id: chatId,
      text,
      ...(mode === 'html' ? { parse_mode: 'HTML' } : {}),
      disable_web_page_preview: true,
    });
    return this.messageId(value);
  }

  private messageId(value: unknown): string {
    if (
      !value ||
      typeof value !== 'object' ||
      !('message_id' in value) ||
      typeof value.message_id !== 'number' ||
      !Number.isSafeInteger(value.message_id)
    )
      throw new TelegramTransportError('TELEGRAM_MESSAGE_ID_MISSING', true);
    return String(value.message_id);
  }
}

// Count displayed Unicode characters for the tags and entities generated by renderTelegramReport.
export function fitsStatementCaption(body: string): boolean {
  const visible = body
    .replace(/<\/?b>/g, '')
    .replace(/&(?:lt|gt|quot|#39|amp);/g, 'x');
  return Array.from(visible).length <= 1024;
}
