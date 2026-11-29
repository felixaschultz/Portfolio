import { useState } from "react";
import { useFetcher } from "react-router";
import { useTranslation } from "react-i18next";
import { IntastellarAPI, useIntastellar } from "@intastellar/signin-sdk-react";

// The SDK (≤1.1.304) builds sign-up links with "/Signup/"; Intastellar's page is "/SignUp/".
// Remove once the SDK ships the corrected path.
const buildLoginUrl = IntastellarAPI.buildLoginUrl.bind(IntastellarAPI);
IntastellarAPI.buildLoginUrl = (config) =>
  buildLoginUrl(config).replace("intastellaraccounts.com/Signup/", "intastellaraccounts.com/SignUp/");

type AccountSignInProps = {
  clientId: string;
  /** "signup" opens Intastellar's create-account flow; both end in the same signed-in session. */
  type?: "signin" | "signup";
  /** Prefills the Intastellar form (album invites know the address). */
  email?: string;
  /** Album slug from an invite link — the action opens that album after signing in. */
  invite?: string;
  label?: string;
  variant?: "primary" | "ghost";
};

/**
 * Opens the Intastellar sign-in popup; the token it returns goes to the account route's action,
 * which verifies it with Intastellar and sets the session cookie.
 */
export function AccountSignIn({ clientId, type = "signin", email, invite, label, variant = "primary" }: AccountSignInProps) {
  const { t } = useTranslation();
  const fetcher = useFetcher<{ error?: string }>();
  const [popupError, setPopupError] = useState<string | null>(null);

  const { signin, error: sdkError } = useIntastellar({
    appName: "Felix A. Schultz",
    clientId,
    type,
    scopes: "profile,email",
    loginCallback: (account) => {
      const name = account.user?.name as unknown as
        | string
        | { firstName?: string; lastName?: string; first?: string; last?: string }
        | undefined;
      const displayName =
        typeof name === "string"
          ? name
          : [name?.firstName ?? name?.first, name?.lastName ?? name?.last].filter(Boolean).join(" ");
      fetcher.submit(
        { intent: "signin", token: account.token, name: displayName, ...(invite ? { invite } : {}) },
        { method: "post" },
      );
    },
  });

  const busy = fetcher.state !== "idle";
  const sdkMessage = sdkError
    ? t(/popup/i.test(sdkError) ? "account.popupBlocked" : "account.signInFailed")
    : null;
  const error = popupError ?? fetcher.data?.error ?? sdkMessage;

  return (
    <div className="flex flex-col items-start gap-3">
      <button
        type="button"
        className={variant === "ghost" ? "btn-ghost" : "btn-primary"}
        disabled={busy}
        onClick={() => {
          setPopupError(null);
          signin(email).catch(() => setPopupError(t("account.popupBlocked")));
        }}
      >
        {busy ? t("account.signingIn") : (label ?? t("account.signIn"))}
      </button>
      {error ? (
        <p role="alert" className="text-sm text-[var(--color-accent)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}
