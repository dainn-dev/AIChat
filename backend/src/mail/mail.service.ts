import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MailConfig } from '../config/configuration';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

const RESEND_URL = 'https://api.resend.com/emails';

/**
 * Sends transactional email (verification, password reset). Without
 * `RESEND_API_KEY` it only logs the subject and the recipient's domain: links
 * are credentials and never reach the log.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly cfg: MailConfig;

  constructor(config: ConfigService) {
    this.cfg = config.getOrThrow<MailConfig>('mail');
  }

  /** Throws when the provider refuses the message. */
  async send(message: MailMessage): Promise<void> {
    if (this.cfg.provider === 'log' || !this.cfg.apiKey) {
      this.logger.log(
        `mail (not sent, no RESEND_API_KEY): "${message.subject}" to *@${message.to.split('@')[1] ?? '?'}`,
      );
      return;
    }
    const res = await fetch(RESEND_URL, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.cfg.apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        from: this.cfg.from,
        to: [message.to],
        subject: message.subject,
        text: message.text,
        html: message.html,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`mail provider ${res.status}: ${detail.slice(0, 200)}`);
    }
  }
}

const escape = (s: string) =>
  s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A plain email with one call-to-action link. */
export function linkEmail(input: {
  to: string;
  subject: string;
  intro: string;
  action: string;
  url: string;
  outro: string;
}): MailMessage {
  const { to, subject, intro, action, url, outro } = input;
  return {
    to,
    subject,
    text: `${intro}\n\n${action}: ${url}\n\n${outro}\n\n— Chippi Assistant`,
    html:
      `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#1f2328;max-width:480px">` +
      `<p>${escape(intro)}</p>` +
      `<p><a href="${escape(url)}" style="display:inline-block;background:#f59e0b;color:#1f2328;` +
      `padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600">${escape(action)}</a></p>` +
      `<p style="color:#57606a;font-size:13px">${escape(outro)}<br>If the button does not work, open: ${escape(url)}</p>` +
      `<p style="color:#57606a;font-size:13px">— Chippi Assistant</p></div>`,
  };
}
