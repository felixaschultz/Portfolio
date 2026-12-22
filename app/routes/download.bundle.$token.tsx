import type { Route } from "./+types/download.bundle.$token";
import {
  buildBundleZipResponse,
  countBundleImages,
  fetchBundleForDownload,
  MAX_SYNC_ZIP_ENTRIES,
} from "../lib/gallery-bundle-download.server";
import { getDeliveryContactEmail } from "../lib/shop.server";
import { SCRIPT_URL } from "@intastellar/shield-react";
import { protectContacts } from "../lib/shield.server";

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export async function loader({ params }: Route.LoaderArgs) {
  const token = params.token?.trim();
  if (!token) {
    throw new Response("Not found", { status: 404 });
  }

  const bundle = await fetchBundleForDownload(token);
  if (!bundle) {
    throw new Response("Not found", { status: 404 });
  }

  const totalImages = countBundleImages(bundle);
  if (totalImages > MAX_SYNC_ZIP_ENTRIES) {
    // Sealed by Intastellar Shield, as on the contact page: the page carries no address.
    const { email: contact } = await protectContacts({ email: getDeliveryContactEmail() });
    const contactHtml = !contact
      ? ""
      : contact.kind === "sealed"
        ? ` at <a href="#" class="inta-shield-contact" data-sitekey="${escapeHtml(contact.siteKey)}" data-contact="${escapeHtml(contact.sealed)}"></a>`
        : ` at <a href="mailto:${escapeHtml(contact.value)}">${escapeHtml(contact.value)}</a>`;
    const shieldScript =
      contact?.kind === "sealed"
        ? `\n  <script src="${SCRIPT_URL}" data-sitekey="${escapeHtml(contact.siteKey)}" async></script>`
        : "";
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Bundle too large for instant download</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0b0b0a; color: #f3f1ec; margin: 0; padding: 2rem; line-height: 1.5; }
    main { max-width: 32rem; margin: 0 auto; }
    a { color: #c9a876; }
  </style>${shieldScript}
</head>
<body>
  <main>
    <h1>Bundle too large for instant download</h1>
    <p>This bundle has <strong>${totalImages}</strong> photos (limit for direct download: ${MAX_SYNC_ZIP_ENTRIES}).</p>
    <p>Please contact the photographer${contactHtml} for a delivery link by email.</p>
  </main>
</body>
</html>`;
    return new Response(html, {
      status: 413,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" },
    });
  }

  return buildBundleZipResponse(bundle);
}
