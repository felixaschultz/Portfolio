import { useCallback, useEffect, useRef, useState } from "react";

/** Photo-library sizes are rendered on first request; the host caps concurrent PHP workers (HTTP 508). */
const LIBRARY_IMAGE_URL = /\/(media|p)\/[a-f0-9]{16}\/\d+\.(webp|jpg)/;
const MAX_RETRIES = 4;

/** Adds/replaces `r=<attempt>` so the browser refetches; the library ignores it (signatures cover e/s only). */
function withRetryParam(url: string, attempt: number): string {
  if (!LIBRARY_IMAGE_URL.test(url)) return url;
  const [path, query = ""] = url.split("?");
  const params = new URLSearchParams(query);
  params.set("r", String(attempt));
  return `${path}?${params}`;
}

function srcSetWithRetryParam(srcSet: string, attempt: number): string {
  return srcSet
    .split(",")
    .map((entry) => {
      const [url, ...descriptor] = entry.trim().split(/\s+/);
      return [withRetryParam(url, attempt), ...descriptor].join(" ");
    })
    .join(", ");
}

/**
 * Retries a photo-library image with backoff when it fails to load (e.g. a size still being
 * rendered while the host is at its PHP worker limit). Other image hosts are left alone.
 */
export function useLibraryImageRetry(src: string, srcSet?: string, fallbackSrc?: string) {
  const [attempt, setAttempt] = useState(0);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    setAttempt(0);
    return () => window.clearTimeout(timer.current);
  }, [src, srcSet]);

  const onError = useCallback(
    (event: { currentTarget: HTMLImageElement }) => {
      if (attempt > MAX_RETRIES || !LIBRARY_IMAGE_URL.test(event.currentTarget.currentSrc || src)) return;
      // Out of retries: switch to the fallback (e.g. the grid size the visitor already has) right away.
      if (attempt === MAX_RETRIES) {
        if (fallbackSrc) setAttempt(MAX_RETRIES + 1);
        return;
      }
      const delay = 1500 * 2 ** attempt + Math.random() * 1000;
      timer.current = window.setTimeout(() => setAttempt((n) => n + 1), delay);
    },
    [attempt, src, fallbackSrc],
  );

  if (attempt > MAX_RETRIES && fallbackSrc) {
    return { src: fallbackSrc, srcSet: undefined, onError };
  }
  return {
    src: attempt ? withRetryParam(src, attempt) : src,
    srcSet: attempt && srcSet ? srcSetWithRetryParam(srcSet, attempt) : srcSet,
    onError,
  };
}
