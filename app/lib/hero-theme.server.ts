import sharp from "sharp";
import { fetchHomeHeroCover } from "./home-page.server";
import { isPreviewMode } from "./preview.server";

/**
 * Each page's mood follows its hero photo (home, gallery overview, categories, albums, contact,
 * account); pages without one use the home hero's. A 16 px blurred colour wash of the photo glows
 * behind the page, and the dark theme is tinted toward its dominant hue (an autumn photo gives
 * amber accents on warm brown-blacks, a winter one icy blue on cool blacks). Neutral (grey,
 * black-and-white) photos keep the default brass theme from app.css, but still glow.
 */

export type HeroTheme = Record<`--color-${string}`, string>;

export type HeroMood = {
  theme: HeroTheme | null;
  /** 16 px colour wash of the hero as a data URI (<1 KB) — too blurred to show anything but colour. */
  glow: string | null;
};

/** Any page hero: the tiny blur placeholder is plenty for a colour read and much cheaper to fetch. */
export type MoodImage = { src?: string | null; blurSrc?: string | null };

const HOME_CACHE_MS = 10 * 60_000;
/** A URL always shows the same picture, so its mood can be kept much longer. */
const IMAGE_CACHE_MS = 6 * 60 * 60_000;
const IMAGE_CACHE_MAX = 300;
const HUE_BUCKETS = 36;
/** Below this weighted saturation the photo reads as neutral and the default theme stays. */
const MIN_COLORFULNESS = 0.05;

const imageCache = new Map<string, { at: number; mood: Promise<HeroMood | null> }>();

/** Mood of a page's hero image, cached per image. Null when there's no image or it can't be read. */
export function moodForImage(image: MoodImage | null | undefined): Promise<HeroMood | null> {
  const url = image?.blurSrc || image?.src;
  if (!url) return Promise.resolve(null);
  const cached = imageCache.get(url);
  if (cached && Date.now() - cached.at < IMAGE_CACHE_MS) return cached.mood;
  const mood = readMood(url).catch((err) => {
    console.error("[hero-theme]", url.slice(0, 120), err);
    imageCache.delete(url);
    return null;
  });
  imageCache.set(url, { at: Date.now(), mood });
  if (imageCache.size > IMAGE_CACHE_MAX) imageCache.delete(imageCache.keys().next().value!);
  return mood;
}

/** Preview can show a home hero from a private album, so preview and public resolve it apart. */
const homeCache = new Map<"preview" | "public", { at: number; mood: Promise<HeroMood | null> }>();

/** Mood of the home hero this visitor sees — the fallback for pages without their own hero. */
export function getHomeHeroMood(): Promise<HeroMood | null> {
  const mode = isPreviewMode() ? "preview" : "public";
  const cached = homeCache.get(mode);
  if (cached && Date.now() - cached.at < HOME_CACHE_MS) return cached.mood;
  const mood = fetchHomeHeroCover()
    .then(moodForImage)
    .catch((err) => {
      console.error("[hero-theme] home hero", err);
      return null;
    });
  homeCache.set(mode, { at: Date.now(), mood });
  return mood;
}

async function readMood(url: string): Promise<HeroMood> {
  const image = sharp(await imageBytes(url));
  const [{ data }, glow] = await Promise.all([
    image.clone().resize(48, 48, { fit: "inside" }).removeAlpha().raw().toBuffer({ resolveWithObject: true }),
    image.clone().resize(16, 16, { fit: "inside" }).blur(3).webp({ quality: 50 }).toBuffer(),
  ]);
  const mood = dominantHue(data);
  return {
    theme: mood ? themeFor(mood.hue, mood.saturation) : null,
    glow: `data:image/webp;base64,${glow.toString("base64")}`,
  };
}

/** Sanity's blur placeholders are inline data URIs; everything else is fetched. */
async function imageBytes(url: string): Promise<Buffer> {
  const inline = /^data:image\/[\w+.-]+;base64,(.+)$/.exec(url);
  if (inline) return Buffer.from(inline[1], "base64");
  const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/** Hue (0–360) and saturation (0–1) of the strongest colour, weighted toward vivid mid-tones. */
function dominantHue(rgb: Buffer): { hue: number; saturation: number } | null {
  const weight = new Array<number>(HUE_BUCKETS).fill(0);
  const sinSum = new Array<number>(HUE_BUCKETS).fill(0);
  const cosSum = new Array<number>(HUE_BUCKETS).fill(0);
  const satSum = new Array<number>(HUE_BUCKETS).fill(0);
  let totalWeight = 0;
  let pixels = 0;

  for (let i = 0; i + 2 < rgb.length; i += 3) {
    const [h, s, l] = rgbToHsl(rgb[i], rgb[i + 1], rgb[i + 2]);
    pixels++;
    // Near-black and near-white pixels say little about the mood.
    const w = s * (1 - Math.abs(2 * l - 1));
    if (w <= 0) continue;
    const bucket = Math.floor((h / 360) * HUE_BUCKETS) % HUE_BUCKETS;
    const rad = (h * Math.PI) / 180;
    weight[bucket] += w;
    sinSum[bucket] += Math.sin(rad) * w;
    cosSum[bucket] += Math.cos(rad) * w;
    satSum[bucket] += s * w;
    totalWeight += w;
  }
  if (!pixels || totalWeight / pixels < MIN_COLORFULNESS) return null;

  // Strongest bucket together with its neighbours, so a hue split across a boundary still wins.
  let best = 0;
  let bestScore = -1;
  for (let b = 0; b < HUE_BUCKETS; b++) {
    const score = [b - 1, b, b + 1].reduce((sum, n) => sum + weight[(n + HUE_BUCKETS) % HUE_BUCKETS], 0);
    if (score > bestScore) [best, bestScore] = [b, score];
  }
  let sin = 0;
  let cos = 0;
  let sat = 0;
  for (const n of [best - 1, best, best + 1]) {
    const b = (n + HUE_BUCKETS) % HUE_BUCKETS;
    sin += sinSum[b];
    cos += cosSum[b];
    sat += satSum[b];
  }
  const hue = ((Math.atan2(sin, cos) * 180) / Math.PI + 360) % 360;
  return { hue: Math.round(hue), saturation: sat / bestScore };
}

function themeFor(hue: number, saturation: number): HeroTheme {
  // Strong enough that the whole page takes on the photo's mood (autumn → olive-brown and gold,
  // winter → blue-black and ice); muted photos are lifted to the same floor.
  const accentSat = clamp(saturation * 1.5, 0.5, 0.65);
  const tint = clamp(saturation * 0.7, 0.18, 0.3);
  const hsl = (s: number, l: number) => `hsl(${hue} ${Math.round(s * 100)}% ${l}%)`;
  return {
    "--color-bg": hsl(tint, 6),
    "--color-surface": hsl(tint * 0.9, 8.5),
    "--color-surface-elevated": hsl(tint * 0.85, 11.5),
    "--color-border": hsl(tint * 0.7, 18),
    "--color-text": hsl(0.3, 93),
    "--color-muted": hsl(0.16, 60),
    "--color-accent": hsl(accentSat, 61),
    "--color-accent-soft": `hsl(${hue} ${Math.round(accentSat * 100)}% 61% / 0.12)`,
  };
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d === 0) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [(h * 60 + 360) % 360, s, l];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
