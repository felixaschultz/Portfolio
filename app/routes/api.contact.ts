import type { Route } from "./+types/api.contact";
import { verifyShield } from "../lib/shield.server";

/** The mail script that has always delivered the contact form. It sees the message only after Shield passes it. */
const CONTACT_SEND_URL = "https://www.intastellarsolutions.com/contact/send.php";
const FIELDS = ["name", "email", "message"] as const;

/**
 * The contact form posts here: Intastellar Shield checks the token and the text,
 * then the message goes on to send.php. If Shield can't be reached the message
 * goes through (fail open), so an outage never costs a real enquiry.
 */
export async function action({ request }: Route.ActionArgs) {
  if (request.method !== "POST") return Response.json({ error: "Method not allowed" }, { status: 405 });

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return Response.json({ error: "invalid form" }, { status: 400 });
  }
  const fields = Object.fromEntries(FIELDS.map((key) => [key, String(form.get(key) ?? "").trim()]));
  if (FIELDS.some((key) => !fields[key])) return Response.json({ error: "missing fields" }, { status: 400 });

  // Only the fields worth checking go to Shield: name, email, message.
  const check = await verifyShield(form, fields);
  if (check && !check.success) {
    console.warn("contact: Shield rejected a message", check.verdict, check["error-codes"], check.reasons);
    return Response.json({ error: "spam-check-failed" }, { status: 400 });
  }
  if (!check) console.warn("contact: INTA_SHIELD_SECRET is not set, so the message was not checked for spam");

  const forward = new FormData();
  for (const key of FIELDS) forward.set(key, fields[key]);
  try {
    const res = await fetch(CONTACT_SEND_URL, { method: "POST", body: forward, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) {
      console.error("contact: send.php answered", res.status);
      return Response.json({ error: "send-failed" }, { status: 502 });
    }
  } catch (err) {
    console.error("contact: send.php unreachable", err);
    return Response.json({ error: "send-failed" }, { status: 502 });
  }
  return Response.json({ ok: true });
}
