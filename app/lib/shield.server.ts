import { seal, verify, type VerifyResult } from "@intastellar/shield-react/server";
import { LEGAL_EMAIL } from "./legal-info";
import type { ContactRef, ContactRefs } from "./shield";

export function getShieldSecret(): string | null {
  return process.env.INTA_SHIELD_SECRET?.trim() || null;
}

const contactType = (value: string): "email" | "phone" => (value.includes("@") ? "email" : "phone");

/** After Shield fails, don't make every page wait on it again for a minute. */
let sealBlockedUntil = 0;

/**
 * Seal addresses for a page: name → sealed reference. The raw values never go
 * to the browser unless sealing fails, in which case they come back as plain
 * links. seal() caches per server process, so this costs one request per address.
 */
export async function protectContacts(contacts: Record<string, string | null | undefined>): Promise<ContactRefs> {
  const entries = Object.entries(contacts)
    .map(([key, value]) => [key, value?.trim() ?? ""] as const)
    .filter(([, value]) => value);
  const plain = (value: string): ContactRef => ({ kind: "plain", type: contactType(value), value });

  const secret = getShieldSecret();
  let sealed: Awaited<ReturnType<typeof seal>> = {};
  if (secret && entries.length > 0 && Date.now() >= sealBlockedUntil) {
    try {
      sealed = await seal(
        secret,
        entries.map(([, value]) => value),
        { timeoutMs: 2500 },
      );
    } catch (err) {
      sealBlockedUntil = Date.now() + 60_000;
      console.warn(err instanceof Error ? err.message : err);
    }
  }

  return Object.fromEntries(
    entries.map(([key, value]) => {
      const hit = sealed[value];
      const ref: ContactRef = hit
        ? { kind: "sealed", type: hit.type, sealed: hit.sealed, siteKey: hit.siteKey }
        : plain(value);
      return [key, ref];
    }),
  );
}

/** The addresses written into the legal copy as [[email]] (imprint, privacy, terms). */
export function protectLegalContacts(): Promise<ContactRefs> {
  return protectContacts({ email: LEGAL_EMAIL });
}

/**
 * Check a form's Shield token, and the text in `fields` for spam (send only fields worth
 * checking, never passwords or card numbers). Never throws. Fails open: if Shield can't be
 * reached the submission passes, so an outage never costs a real message.
 * Null when INTA_SHIELD_SECRET isn't set.
 */
export async function verifyShield(formData: FormData, fields: Record<string, string>): Promise<VerifyResult | null> {
  const secret = getShieldSecret();
  if (!secret) return null;
  return verify({ secret, formData, fields, failOpen: true });
}
