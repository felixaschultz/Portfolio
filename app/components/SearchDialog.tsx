import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useTranslation } from "react-i18next";
import type { Locale } from "../lib/i18n";
import { prepareSearchIndex, searchIndex, type SearchIndexItem } from "../lib/search";
import { Modal } from "./Modal";

type SearchDialogProps = {
  locale: Locale;
  open: boolean;
  onClose: () => void;
};

export function SearchDialog({ locale, open, onClose }: SearchDialogProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [items, setItems] = useState<SearchIndexItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    setItems([]);
    setLoadError(false);
  }, [locale]);

  useEffect(() => {
    if (!open || items.length > 0) return;

    let cancelled = false;
    setLoading(true);
    setLoadError(false);

    void fetch(`/api/search/${locale}`)
      .then((res) => {
        if (!res.ok) throw new Error("search index failed");
        return res.json() as Promise<SearchIndexItem[]>;
      })
      .then((data) => {
        if (!cancelled) setItems(data);
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, locale, items.length]);

  const prepared = useMemo(() => prepareSearchIndex(items), [items]);
  const groups = useMemo(() => searchIndex(prepared, query), [prepared, query]);
  const flat = useMemo(() => groups.flatMap((group) => group.items), [groups]);

  const goTo = useCallback(
    (item: SearchIndexItem) => {
      navigate(item.href);
      onClose();
      setQuery("");
    },
    [navigate, onClose],
  );

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  // Keep the keyboard selection in view.
  useEffect(() => {
    listRef.current?.querySelector(`[data-result-index="${activeIndex}"]`)?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((i) => Math.min(i + 1, Math.max(0, flat.length - 1)));
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((i) => Math.max(i - 1, 0));
      }
      if (e.key === "Enter" && flat[activeIndex]) {
        e.preventDefault();
        goTo(flat[activeIndex]);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, flat, activeIndex, goTo]);

  const formatDate = (iso: string) => {
    const date = new Date(iso);
    return Number.isNaN(date.getTime())
      ? ""
      : date.toLocaleDateString(locale, { month: "long", year: "numeric", timeZone: "UTC" });
  };

  const metaLine = (item: SearchIndexItem) => {
    const parts: string[] = [];
    if (item.type === "album") {
      if (item.date) parts.push(formatDate(item.date));
      if (item.count) parts.push(t("search.photoCount", { count: item.count }));
      if (item.excerpt) parts.push(item.excerpt);
    } else if (item.type === "category" || item.type === "tag") {
      if (item.count) parts.push(t("search.albumCount", { count: item.count }));
      if (item.excerpt) parts.push(item.excerpt);
    } else if (item.type === "photo") {
      if (item.excerpt) parts.push(item.excerpt);
      if (item.date) parts.push(formatDate(item.date));
    } else if (item.excerpt) {
      parts.push(item.excerpt);
    }
    return parts.filter(Boolean).join(" · ");
  };

  let index = -1;

  return (
    <Modal
      open={open}
      onClose={onClose}
      ariaLabel={t("search.title")}
      positionClassName="modal-overlay--responsive"
      panelClassName="search-dialog max-w-2xl overflow-hidden rounded-t-2xl border border-[var(--color-border)] bg-[var(--color-surface-elevated)] shadow-2xl sm:rounded-2xl"
    >
      <div className="flex items-center gap-3 border-b border-[var(--color-border)] px-4 py-3">
        <span className="text-[var(--color-muted)]" aria-hidden>
          ⌕
        </span>
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("search.placeholder")}
          className="min-h-11 flex-1 bg-transparent text-base text-[var(--color-text)] outline-none placeholder:text-[var(--color-muted)]"
          autoComplete="off"
          spellCheck={false}
          aria-controls="search-results"
          aria-activedescendant={flat[activeIndex] ? `search-result-${activeIndex}` : undefined}
        />
        <kbd className="hidden rounded border border-[var(--color-border)] px-1.5 py-0.5 text-xs text-[var(--color-muted)] sm:inline">
          esc
        </kbd>
        <button
          type="button"
          onClick={onClose}
          className="min-h-11 shrink-0 px-2 text-sm text-[var(--color-muted)] hover:text-[var(--color-text)] sm:hidden"
        >
          {t("search.close")}
        </button>
      </div>

      <div ref={listRef} id="search-results" role="listbox" className="search-dialog__results">
        {loading ? (
          <p className="search-dialog__status">{t("search.loading")}</p>
        ) : loadError ? (
          <p className="search-dialog__status">{t("search.loadError")}</p>
        ) : flat.length === 0 ? (
          <p className="search-dialog__status">{t("search.noResults")}</p>
        ) : (
          groups.map((group) => (
            <section key={group.type} className="search-dialog__group" aria-label={t(`search.groups.${group.type}`)}>
              <h3 className="search-dialog__group-title">
                {!query.trim() && group.type === "album" ? t("search.latest") : t(`search.groups.${group.type}`)}
              </h3>
              <ul>
                {group.items.map((item) => {
                  index += 1;
                  const i = index;
                  const active = i === activeIndex;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        id={`search-result-${i}`}
                        role="option"
                        aria-selected={active}
                        data-result-index={i}
                        onClick={() => goTo(item)}
                        onMouseMove={() => setActiveIndex(i)}
                        className={`search-result search-result--${item.type}${active ? " is-active" : ""}`}
                      >
                        {item.thumb ? (
                          <img className="search-result__thumb" src={item.thumb} alt="" loading="lazy" decoding="async" />
                        ) : (
                          <span className="search-result__thumb search-result__thumb--empty" aria-hidden>
                            {item.type === "tag" ? "#" : "→"}
                          </span>
                        )}
                        <span className="search-result__text">
                          <span className="search-result__title">{item.title}</span>
                          {metaLine(item) ? (
                            <span className="search-result__meta">{metaLine(item)}</span>
                          ) : null}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        )}
      </div>
    </Modal>
  );
}
