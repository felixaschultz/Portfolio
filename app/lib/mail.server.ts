import nodemailer, { type Transporter } from "nodemailer";

/**
 * Outgoing email over SMTP (Simply.com's mail server). Used for shop download links and album
 * invites. Configure SMTP_HOST, SMTP_PORT (587 = STARTTLS, 465 = TLS), SMTP_USER, SMTP_PASSWORD and
 * MAIL_FROM — the sender must be the SMTP mailbox (or an alias of it) or the server rejects it.
 */

type MailConfig = {
  host: string;
  port: number;
  user: string;
  password: string;
  from: string;
};

function mailConfig(): MailConfig | null {
  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const password = process.env.SMTP_PASSWORD;
  // SHOP_EMAIL_FROM is the older name for the sender, kept so existing setups keep working.
  const from = process.env.MAIL_FROM?.trim() || process.env.SHOP_EMAIL_FROM?.trim() || user;
  if (!host || !user || !password || !from?.includes("@")) return null;
  const port = Number(process.env.SMTP_PORT) || 587;
  return { host, port, user, password, from };
}

export function isMailConfigured(): boolean {
  return mailConfig() !== null;
}

let transporter: { key: string; instance: Transporter } | null = null;

function getTransporter(config: MailConfig): Transporter {
  const key = `${config.host}:${config.port}:${config.user}`;
  if (transporter?.key !== key) {
    transporter = {
      key,
      instance: nodemailer.createTransport({
        host: config.host,
        port: config.port,
        secure: config.port === 465,
        requireTLS: config.port !== 465,
        auth: { user: config.user, pass: config.password },
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000,
      }),
    };
  }
  return transporter.instance;
}

export type MailMessage = {
  to: string;
  subject: string;
  html: string;
  text: string;
};

/** Sends one email; returns false (and logs why) instead of throwing. */
export async function sendMail(message: MailMessage, label = "mail"): Promise<boolean> {
  const config = mailConfig();
  if (!config) {
    console.error(`[${label}] email not configured (SMTP_HOST / SMTP_USER / SMTP_PASSWORD / MAIL_FROM)`);
    return false;
  }
  const replyTo = process.env.DELIVERY_CONTACT_EMAIL?.trim();
  try {
    await getTransporter(config).sendMail({
      from: config.from,
      to: message.to,
      subject: message.subject,
      html: message.html,
      text: message.text,
      ...(replyTo?.includes("@") ? { replyTo } : {}),
    });
    return true;
  } catch (err) {
    console.error(`[${label}] SMTP send failed:`, err instanceof Error ? err.message : err);
    return false;
  }
}
