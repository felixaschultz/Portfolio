/**
 * Intastellar Shield, shared by server and browser code.
 * The site key is public (it ends up on every page); the secret lives in INTA_SHIELD_SECRET.
 */
export const SHIELD_SITE_KEY = "shk_981958d4c8570c122b70a0a5446449f6";

/** Where an email address or phone number sits in copy: "Contact [[email]]." */
export const CONTACT_PLACEHOLDER = /\[\[([a-zA-Z0-9_-]+)\]\]/g;

/**
 * An address on its way to the page. Sealed, the page only carries Shield's
 * sealed value and the widget reveals it to people. Plain is the fallback when
 * sealing isn't possible (no secret, Shield unreachable), so the page still works.
 */
export type ContactRef =
  | { kind: "sealed"; type: "email" | "phone"; sealed: string; siteKey: string }
  | { kind: "plain"; type: "email" | "phone"; value: string };

export type ContactRefs = Record<string, ContactRef>;
