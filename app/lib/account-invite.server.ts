import { createHmac, timingSafeEqual } from "node:crypto";
import type { Locale } from "./i18n";
import { fetchSharedLibraryAlbum } from "./photo-library.server";
import { SITE_NAME } from "./seo";
import { normalizeShopEmail } from "./shop-email";
import { BRAND, brandedEmailHtml, escapeHtml } from "./shop-email-template.server";
import { siteOriginForLocale } from "./site-domains";

/**
 * Album invites: when an album in the photo library is shared with someone, the library asks the
 * site (signed with PHOTO_LIBRARY_INVITE_SECRET) to email them. The site re-checks with the library
 * that each address is on the album's share list before sending, so a leaked secret can't be used
 * to mail arbitrary people.
 */

const SIGNATURE_MAX_AGE_S = 300;
const MAX_INVITES_PER_REQUEST = 50;

/** Returns null when the request is genuine, otherwise why not (shown in the library dashboard). */
export function librarySignatureProblem(body: string, header: string | null): string | null {
  const secret = process.env.PHOTO_LIBRARY_INVITE_SECRET?.trim().replace(/^["']|["']$/g, "");
  if (!secret || secret.length < 32) {
    return "PHOTO_LIBRARY_INVITE_SECRET isn’t set on the site (or is shorter than 32 characters) — add it in Vercel and redeploy";
  }
  const match = /^t=(\d+),s=([a-f0-9]{64})$/.exec(header?.trim() ?? "");
  if (!match) return "the request wasn’t signed — update lib/library.php on the photo library";
  const timestamp = Number(match[1]);
  const skew = Math.round(Date.now() / 1000 - timestamp);
  if (Math.abs(skew) > SIGNATURE_MAX_AGE_S) return `the library’s clock is ${skew}s off from the site’s`;
  const expected = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest();
  const given = Buffer.from(match[2], "hex");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return "invite_secret in config.php and PHOTO_LIBRARY_INVITE_SECRET on the site don’t match";
  }
  return null;
}

const COPY = {
  da: {
    subject: "{{owner}} har delt albummet “{{album}}” med dig",
    tagline: "Delt album",
    heading: "Du har fået adgang til “{{album}}”",
    intro:
      "Jeg har delt et privat album med dig. Du ser det på min hjemmeside, når du logger ind med Intastellar Accounts med denne e-mailadresse: {{email}}",
    noAccount:
      "Har du ikke en Intastellar-konto endnu? Den er gratis og tager et minut at oprette. Brug den samme e-mailadresse, så dukker albummet op med det samme.",
    cta: "Åbn albummet",
    fallback: "Virker knappen ikke? Kopiér dette link ind i din browser:",
  },
  en: {
    subject: "{{owner}} shared the album “{{album}}” with you",
    tagline: "Shared album",
    heading: "You now have access to “{{album}}”",
    intro:
      "I’ve shared a private album with you. You can see it on my website after signing in with Intastellar Accounts using this email address: {{email}}",
    noAccount:
      "Don’t have an Intastellar account yet? It’s free and takes a minute to create. Use this same email address and the album shows up right away.",
    cta: "Open the album",
    fallback: "Button not working? Copy this link into your browser:",
  },
  de: {
    subject: "{{owner}} hat das Album „{{album}}“ mit dir geteilt",
    tagline: "Geteiltes Album",
    heading: "Du hast jetzt Zugriff auf „{{album}}“",
    intro:
      "Ich habe ein privates Album mit dir geteilt. Du siehst es auf meiner Website, wenn du dich mit Intastellar Accounts und dieser E-Mail-Adresse anmeldest: {{email}}",
    noAccount:
      "Noch kein Intastellar-Konto? Es ist kostenlos und in einer Minute erstellt. Nutze dieselbe E-Mail-Adresse, dann erscheint das Album sofort.",
    cta: "Album öffnen",
    fallback: "Der Button funktioniert nicht? Kopiere diesen Link in deinen Browser:",
  },
} satisfies Record<Locale, Record<string, string>>;

function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => values[key] ?? "");
}

/** Where the invite lands: the account page, which offers "create account" and then opens the album. */
export function albumInviteUrl(locale: Locale, albumSlug: string, email: string): string {
  const params = new URLSearchParams({ invite: albumSlug, email });
  return `${siteOriginForLocale(locale)}/${locale}/account?${params}`;
}

export function buildAlbumInviteEmail(options: {
  locale: Locale;
  albumTitle: string;
  albumSlug: string;
  email: string;
}): { subject: string; html: string; text: string } {
  const { locale, albumTitle, albumSlug, email } = options;
  const copy = COPY[locale];
  const values = { owner: SITE_NAME, album: albumTitle, email };
  const url = albumInviteUrl(locale, albumSlug, email);
  const subject = fill(copy.subject, values);
  const heading = fill(copy.heading, values);
  const intro = fill(copy.intro, values);

  const body = `          <!-- Body -->
          <tr>
            <td class="email-pad" style="padding:32px 32px 8px;">
              <p style="margin:0 0 16px;font-size:18px;font-weight:600;line-height:1.35;color:${BRAND.text};">${escapeHtml(heading)}</p>
              <p style="margin:0 0 16px;font-size:16px;line-height:1.55;color:${BRAND.text};">${escapeHtml(intro)}</p>
              <p style="margin:0 0 28px;font-size:15px;line-height:1.55;color:${BRAND.muted};">${escapeHtml(copy.noAccount)}</p>
              <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 28px;">
                <tr>
                  <td align="center" bgcolor="${BRAND.buttonBg}" style="border-radius:8px;background-color:${BRAND.buttonBg};">
                    <a href="${escapeHtml(url)}" target="_blank" style="display:inline-block;padding:14px 28px;font-size:16px;font-weight:600;line-height:1.2;color:${BRAND.buttonText};background-color:${BRAND.buttonBg};border-radius:8px;text-decoration:none;">
                      <span style="color:${BRAND.buttonText};">${escapeHtml(copy.cta)}</span>
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 8px;font-size:14px;line-height:1.5;color:${BRAND.muted};">${escapeHtml(copy.fallback)}</p>
              <p style="margin:0 0 24px;font-size:13px;line-height:1.5;word-break:break-all;">
                <a href="${escapeHtml(url)}" style="color:${BRAND.link};text-decoration:underline;">${escapeHtml(url)}</a>
              </p>
            </td>
          </tr>
`;

  const html = brandedEmailHtml({ locale, subject, preheader: intro, tagline: copy.tagline, body });
  const text = [heading, "", intro, "", copy.noAccount, "", `${copy.cta}: ${url}`, "", `— ${SITE_NAME}`].join("\n");
  return { subject, html, text };
}

async function sendEmail(to: string, content: { subject: string; html: string; text: string }): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.SHOP_EMAIL_FROM?.trim();
  if (!apiKey || !from) {
    console.error("[account-invite] email not configured (RESEND_API_KEY / SHOP_EMAIL_FROM)");
    return false;
  }
  const replyTo = process.env.DELIVERY_CONTACT_EMAIL?.trim();
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [to], ...content, ...(replyTo?.includes("@") ? { reply_to: replyTo } : {}) }),
    });
    if (!res.ok) {
      console.error("[account-invite] Resend error:", res.status, await res.text());
      return false;
    }
    return true;
  } catch (err) {
    console.error("[account-invite] send failed:", err);
    return false;
  }
}

/** Emails each address the album is really shared with; returns how many went out. */
export async function sendAlbumInvites(
  albumSlug: string,
  emails: unknown[],
  locale: Locale,
): Promise<{ sent: number; skipped: number; failed: number }> {
  const result = { sent: 0, skipped: 0, failed: 0 };
  const addresses = [...new Set(emails.map((e) => normalizeShopEmail(String(e ?? ""))).filter(Boolean))] as string[];

  for (const email of addresses.slice(0, MAX_INVITES_PER_REQUEST)) {
    const album = await fetchSharedLibraryAlbum(albumSlug, email);
    if (!album) {
      result.skipped++;
      continue;
    }
    const ok = await sendEmail(email, buildAlbumInviteEmail({ locale, albumTitle: album.title, albumSlug, email }));
    if (ok) result.sent++;
    else result.failed++;
  }
  return result;
}
