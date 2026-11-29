import { useState } from "react";
import { useFetcher } from "react-router";
import { useTranslation } from "react-i18next";
import { useIntastellar } from "@intastellar/signin-sdk-react";

type AccountSignInProps = { clientId: string };

/**
 * Opens the Intastellar sign-in popup; the token it returns goes to the account route's action,
 * which verifies it with Intastellar and sets the session cookie.
 */
export function AccountSignIn({ clientId }: AccountSignInProps) {
  const { t } = useTranslation();
  const fetcher = useFetcher<{ error?: string }>();
  const [popupError, setPopupError] = useState<string | null>(null);

  const { signin, error: sdkError } = useIntastellar({
    appName: "Felix A. Schultz",
    clientId,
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
      fetcher.submit({ intent: "signin", token: account.token, name: displayName }, { method: "post" });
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
        className="btn-primary"
        disabled={busy}
        onClick={() => {
          setPopupError(null);
          signin().catch(() => setPopupError(t("account.popupBlocked")));
        }}
      >
        {busy ? t("account.signingIn") : t("account.signIn")}
      </button>
      {error ? (
        <p role="alert" className="text-sm text-[var(--color-accent)]">
          {error}
        </p>
      ) : null}
    </div>
  );
}
