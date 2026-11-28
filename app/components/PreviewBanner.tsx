import { useLocation } from "react-router";

/** Shown while site preview mode is on (drafts + private Flickr albums visible). */
export function PreviewBanner() {
  const { pathname, search } = useLocation();
  const exitHref = `/preview/exit?redirect=${encodeURIComponent(pathname + search)}`;

  return (
    <div
      role="status"
      className="fixed bottom-4 left-4 z-[1000] flex max-w-[calc(100vw-2rem)] items-center gap-3 rounded-full border border-[var(--color-accent)] bg-[var(--color-surface-elevated)] py-2 pl-4 pr-2 text-sm text-[var(--color-text)] shadow-lg"
    >
      <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--color-accent)]" aria-hidden />
      <span>
        <strong className="font-semibold">Preview</strong>
        <span className="text-[var(--color-muted)]"> · drafts and private albums visible</span>
      </span>
      <a
        href={exitHref}
        className="rounded-full bg-[var(--color-accent-soft)] px-3 py-1 font-medium text-[var(--color-accent)] hover:bg-[var(--color-accent)] hover:text-[var(--color-bg)]"
      >
        Exit
      </a>
    </div>
  );
}
