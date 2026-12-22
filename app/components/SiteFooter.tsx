import { Link, useParams } from "react-router";
import { IntaShieldBadge } from "@intastellar/shield-react";
import { useTranslation } from "react-i18next";
import { type Locale } from "../lib/i18n";
import { legalCopy } from "../lib/legal-copy";
import { SHIELD_SITE_KEY } from "../lib/shield";
import { Logo } from "./Logo";
import { socialLinks } from "./SocialIcons";

export function SiteFooter() {
  const { locale } = useParams();
  const { t } = useTranslation();
  const lng = (locale ?? "da") as Locale;
  const base = `/${lng}`;
  const year = new Date().getFullYear();

  return (
    <footer className="site-footer">
      <div className="site-footer__inner">
        <div className="site-footer__brand">
          <Logo />
          <p className="site-footer__tagline">{t("footer.tagline")}</p>
        </div>

        <nav className="site-footer__nav" aria-label="Footer">
          <Link to={`${base}/photography`}>{t("nav.photography")}</Link>
          <Link to={`${base}/about`}>{t("nav.about")}</Link>
          <Link to={`${base}/contact`}>{t("nav.contact")}</Link>
          <Link to={`${base}/account`}>{t("nav.account")}</Link>
        </nav>

        <div className="site-footer__social">
          {socialLinks.map(({ name, href, Icon }) => (
            <a
              key={href}
              href={href}
              target="_blank"
              rel="noreferrer"
              aria-label={name}
              className="site-footer__social-link"
            >
              <Icon className="site-footer__social-icon" />
            </a>
          ))}
        </div>
      </div>

      <div className="site-footer__bottom">
        <div className="site-footer__bottom-inner">
          <div className="site-footer__legal">
            <p>
              © {year} Felix A. Schultz. {t("footer.rights")}.{" "}
              <Link to={`${base}/imprint`}>{legalCopy(lng, "imprint").title}</Link> ·{" "}
              <Link to={`${base}/privacy`}>{legalCopy(lng, "privacy").title}</Link> ·{" "}
              <Link to={`${base}/terms`}>{legalCopy(lng, "terms").title}</Link>
            </p>
            {/* "Protected by Intastellar Shield": the form and the email addresses on this site are protected from spam. */}
            <IntaShieldBadge siteKey={SHIELD_SITE_KEY} className="site-footer__shield" />
          </div>
          <a
            href="https://www.intastellar.eu"
            target="_blank"
            rel="noreferrer"
            aria-label="Intastellar Solutions"
            className="site-footer__company-mark"
          >
            <img
              src="https://www.intastellar-consents.com/assets/icons/intastellar-logo-white.svg"
              alt="Intastellar"
              loading="lazy"
            />
          </a>
        </div>
      </div>
    </footer>
  );
}
