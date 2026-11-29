import { useEffect, useState, type ComponentType } from "react";
import { useTranslation } from "react-i18next";

type AccountSignInProps = {
  clientId: string;
  type?: "signin" | "signup";
  email?: string;
  invite?: string;
  label?: string;
  variant?: "primary" | "ghost";
};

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
      <button type="button" className={props.variant === "ghost" ? "btn-ghost" : "btn-primary"} disabled aria-busy="true">
        {props.label ?? t("account.signIn")}
      </button>
    );
  }

  return <SignIn {...props} />;
}
