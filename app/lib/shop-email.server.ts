import type { Locale } from "./i18n";
import { shopT } from "./shop-i18n.server";
import { normalizeShopEmail } from "./shop-email";
import { buildShopDownloadEmail } from "./shop-email-template.server";
import { isMailConfigured, sendMail } from "./mail.server";

export function isShopEmailConfigured(): boolean {
  return isMailConfigured();
}

export async function sendShopDownloadEmail(options: {
  to: string;
  galleryTitle: string;
  imageCount: number;
  downloadUrl: string;
  locale: Locale;
}): Promise<{ ok: true } | { error: string }> {
  if (!isMailConfigured()) {
    return { error: shopT(options.locale, "errors.emailNotConfigured") };
  }

  const to = normalizeShopEmail(options.to);
  if (!to) {
    return { error: shopT(options.locale, "errors.invalidEmail") };
  }

  const { subject, html, text } = buildShopDownloadEmail({
    locale: options.locale,
    galleryTitle: options.galleryTitle,
    imageCount: options.imageCount,
    downloadUrl: options.downloadUrl,
  });

  const sent = await sendMail({ to, subject, html, text }, "shop-email");
  return sent ? { ok: true } : { error: shopT(options.locale, "errors.emailSendFailed") };
}
