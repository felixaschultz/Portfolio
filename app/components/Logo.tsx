import { Link, useParams } from "react-router";

type LogoProps = {
  className?: string;
};

export function Logo({ className = "" }: LogoProps) {
  const { locale } = useParams();
  const base = `/${locale ?? "da"}`;

  return (
    <Link
      to={base}
      className={`site-logo ${className}`.trim()}
      aria-label="Felix A. Schultz — home"
    >
      {/* Intastellar Solutions' planet — the same mark as on the photos. */}
      <img
        src="/assets/intastellar-planet.svg"
        alt=""
        width={64}
        height={35}
        className="site-logo__planet"
        aria-hidden
      />
      <span className="site-logo__name">Felix A. Schultz</span>
    </Link>
  );
}
