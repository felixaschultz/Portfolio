import { useEffect, useState, type ComponentType } from "react";
import { useTranslation } from "react-i18next";

type AccountSignInProps = { clientId: string };

/** SSR-safe shell — the Intastellar SDK touches window/document, so it loads after mount. */
export function AccountSignIn(props: AccountSignInProps) {
  const { t } = useTranslation();
  const [SignIn, setSignIn] = useState<ComponentType<AccountSignInProps> | null>(null);

  useEffect(() => {
    void import("./AccountSignIn.client").then((mod) => {
      setSignIn(() => mod.AccountSignIn);
    });
  }, []);

  if (!SignIn) {
    return (
      <button type="button" className="btn-primary" disabled aria-busy="true">
        {t("account.signIn")}
      </button>
    );
  }

  return <SignIn {...props} />;
}
