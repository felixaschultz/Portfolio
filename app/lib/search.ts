/**
 * Site search: the index shape (built in search.server.ts) and the matching, which runs in the
 * browser so results update on every keystroke.
 */

export type SearchResultType = "album" | "photo" | "category" | "tag" | "page";

export type SearchIndexItem = {
  id: string;
  type: SearchResultType;
  title: string;
  /** Short line under the title (album location, photo's album, category description…). */
  excerpt?: string;
  href: string;
  /** Small image (~160–320 px wide) for the result row. */
  thumb?: string;
  /** ISO date the photos were taken, shown in the row and used to sort ties. */
  date?: string;
  /** Photos in an album / albums in a category or tag. */
  count?: number;
  /** Extra searchable text: tags, categories, location, year and month names… */
  keywords?: string;
};

/** Display order of the result groups. */
export const SEARCH_GROUPS: SearchResultType[] = ["album", "photo", "category", "tag", "page"];

const GROUP_LIMITS: Record<SearchResultType, number> = { album: 8, photo: 6, category: 4, tag: 4, page: 4 };

/**
 * Lowercase, accents removed and Danish/German letters spelled out, so "Gråsten", "graasten"
 * and "Grasten" (one edit away) all meet.
 */
export function foldText(value: string): string {
  return value
    .toLowerCase()
    .replace(/å/g, "aa")
    .replace(/æ/g, "ae")
    .replace(/ø/g, "oe")
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "");
}

function tokenize(value: string): string[] {
  return foldText(value).split(/[^a-z0-9]+/).filter(Boolean);
}

/** Levenshtein distance, giving up (returning max + 1) once it can't stay within `max`. */
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      rowMin = Math.min(rowMin, row[j]);
    }
    if (rowMin > max) return max + 1;
    prev = row;
  }
  return prev[b.length];
}

/** How well one query word matches one indexed word: 1 exact … 0 no match. */
function wordScore(query: string, word: string): number {
  if (word === query) return 1;
  if (word.startsWith(query)) return 0.8;
  if (query.length >= 3 && word.includes(query)) return 0.5;
  if (query.length < 4) return 0;
  // Two typos only in long words, so "fistball" doesn't turn into "football".
  const allowed = query.length >= 9 ? 2 : 1;
  if (editDistance(query, word, allowed) <= allowed) return 0.45;
  // Typos in a word still being typed ("knivsbrg" → "knivsbergfest"): compare with its start.
  for (let length = query.length - 1; length <= query.length + 1; length++) {
    if (length < word.length && editDistance(query, word.slice(0, length), allowed) <= allowed) return 0.35;
  }
  return 0;
}

type PreparedItem = { item: SearchIndexItem; fields: { words: string[]; weight: number }[] };

/** Tokenizes the index once; reuse the result for every keystroke. */
export function prepareSearchIndex(items: SearchIndexItem[]): PreparedItem[] {
  return items.map((item) => ({
    item,
    fields: [
      { words: tokenize(item.title), weight: 3 },
      { words: tokenize(item.excerpt ?? ""), weight: 1.2 },
      { words: tokenize(item.keywords ?? ""), weight: 1 },
    ],
  }));
}

function itemScore(prepared: PreparedItem, queryWords: string[]): number {
  let total = 0;
  for (const query of queryWords) {
    let best = 0;
    for (const field of prepared.fields) {
      for (const word of field.words) {
        const score = wordScore(query, word) * field.weight;
        if (score > best) best = score;
      }
    }
    // Every word of the query has to match somewhere.
    if (best === 0) return 0;
    total += best;
  }
  return total;
}

export type SearchGroup = { type: SearchResultType; items: SearchIndexItem[] };

/** Results grouped by type (albums first). An empty query lists the newest albums and the pages. */
export function searchIndex(prepared: PreparedItem[], query: string): SearchGroup[] {
  const queryWords = tokenize(query);
  const byDate = (a: SearchIndexItem, b: SearchIndexItem) => (b.date ?? "").localeCompare(a.date ?? "");

  let ranked: SearchIndexItem[];
  if (queryWords.length === 0) {
    const albums = prepared.map((p) => p.item).filter((i) => i.type === "album").sort(byDate);
    const pages = prepared.map((p) => p.item).filter((i) => i.type === "page");
    ranked = [...albums, ...pages];
  } else {
    ranked = prepared
      .map((p) => ({ item: p.item, score: itemScore(p, queryWords) }))
      .filter((r) => r.score > 0)
      .sort((a, b) => b.score - a.score || byDate(a.item, b.item))
      .map((r) => r.item);
  }

  return SEARCH_GROUPS.map((type) => ({
    type,
    items: ranked.filter((i) => i.type === type).slice(0, GROUP_LIMITS[type]),
  })).filter((group) => group.items.length > 0);
}
