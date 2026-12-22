import { Fragment } from "react";
import { ProtectedContact as ShieldContact } from "@intastellar/shield-react";
import { CONTACT_PLACEHOLDER, type ContactRef, type ContactRefs } from "../lib/shield";

type ContactLinkProps = {
  contact: ContactRef;
  /** Shown until Shield reveals the address. With keepText it stays, and a click opens the address. */
  text?: string;
  keepText?: boolean;
  className?: string;
};

/** An email address or phone number that people see and scrapers don't (Intastellar Shield). */
export function ContactLink({ contact, text, keepText, className }: ContactLinkProps) {
  if (contact.kind === "sealed") {
    return (
      <ShieldContact
        siteKey={contact.siteKey}
        sealed={contact.sealed}
        text={text}
        keepText={keepText}
        className={className}
      />
    );
  }
  const href = contact.type === "email" ? `mailto:${contact.value}` : `tel:${contact.value.replace(/[^\d+]/g, "")}`;
  return (
    <a href={href} className={className}>
      {keepText && text ? text : contact.value}
    </a>
  );
}

/** Copy with [[name]] placeholders, each replaced by the protected address of that name. */
export function ContactText({ text, contacts }: { text: string; contacts?: ContactRefs }) {
  const parts = text.split(CONTACT_PLACEHOLDER);
  if (parts.length === 1) return <>{text}</>;
  // split() with a capture group alternates: text, name, text, name, …
  return (
    <>
      {parts.map((part, i) => {
        if (i % 2 === 0) return <Fragment key={i}>{part}</Fragment>;
        const contact = contacts?.[part];
        return contact ? <ContactLink key={i} contact={contact} /> : null;
      })}
    </>
  );
}
