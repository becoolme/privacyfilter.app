import { getCollection, type CollectionEntry } from "astro:content";
import {
  localeNames,
  localeToHtmlLang,
  localeToOgLocale,
  routeToLocale
} from "./i18n.js";

export type BlogLocale =
  | "en"
  | "ja"
  | "zh-CN"
  | "zh-TW"
  | "es"
  | "de"
  | "fr"
  | "ru"
  | "pt-BR"
  | "ar"
  | "ko";

const localePathPrefix: Record<BlogLocale, string> = Object.fromEntries(
  localeNames.map((entry) => [
    entry.locale,
    entry.path === "/" ? "" : entry.path
  ])
) as Record<BlogLocale, string>;

const localeDateLocale: Record<BlogLocale, string> = {
  en: "en-US",
  ja: "ja-JP",
  "zh-CN": "zh-CN",
  "zh-TW": "zh-TW",
  es: "es-ES",
  de: "de-DE",
  fr: "fr-FR",
  ru: "ru-RU",
  "pt-BR": "pt-BR",
  ar: "ar-EG",
  ko: "ko-KR"
};

export type BlogPost = CollectionEntry<"blog">;

const idPrefixToLocale: Record<string, BlogLocale> = Object.fromEntries(
  localeNames.map((entry) => [entry.locale.toLowerCase(), entry.locale])
) as Record<string, BlogLocale>;

export function postLocale(post: BlogPost): BlogLocale {
  const head = post.id.split("/")[0].toLowerCase();
  return idPrefixToLocale[head] ?? "en";
}

export function postSlug(post: BlogPost): string {
  const parts = post.id.split("/");
  return parts.slice(1).join("/") || post.id;
}

export function blogIndexPath(locale: BlogLocale): string {
  return `${localePathPrefix[locale]}/blog/`;
}

export function blogPostPath(locale: BlogLocale, slug: string): string {
  return `${localePathPrefix[locale]}/blog/${slug}/`;
}

export function homePath(locale: BlogLocale): string {
  return locale === "en" ? "/" : `${localePathPrefix[locale]}/`;
}

export function htmlLangFor(locale: BlogLocale): string {
  return (localeToHtmlLang as Record<BlogLocale, string>)[locale];
}

export function ogLocaleFor(locale: BlogLocale): string {
  return (localeToOgLocale as Record<BlogLocale, string>)[locale];
}

export function absoluteUrl(path: string, site?: URL): string {
  const origin = site ? site.origin : "https://privacyfilter.app";
  return new URL(path, origin).toString();
}

export function formatPostDate(date: Date, locale: BlogLocale): string {
  const longMonthLocales: BlogLocale[] = [
    "ja",
    "zh-CN",
    "zh-TW",
    "es",
    "de",
    "fr",
    "ru",
    "pt-BR",
    "ar",
    "ko"
  ];
  if (longMonthLocales.includes(locale)) {
    return date.toLocaleDateString(localeDateLocale[locale], {
      year: "numeric",
      month: "long",
      day: "numeric"
    });
  }
  return date.toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric"
  });
}

export async function getPostsForLocale(locale: BlogLocale): Promise<BlogPost[]> {
  const all = await getCollection("blog", ({ data }) => !data.draft);
  return all
    .filter((post) => postLocale(post) === locale)
    .sort((a, b) => b.data.pubDate.valueOf() - a.data.pubDate.valueOf());
}

export async function getAllAlternates(slug: string): Promise<
  { locale: BlogLocale; href: string; htmlLang: string }[]
> {
  const all = await getCollection("blog", ({ data }) => !data.draft);
  const matches = all.filter((post) => postSlug(post) === slug);
  return matches.map((post) => {
    const loc = postLocale(post);
    return {
      locale: loc,
      href: blogPostPath(loc, slug),
      htmlLang: htmlLangFor(loc)
    };
  });
}

export const allBlogLocales: BlogLocale[] = localeNames.map(
  (entry) => entry.locale as BlogLocale
);

export function localeFromLangParam(lang: string): BlogLocale | null {
  if (!lang) return null;
  return ((routeToLocale as Record<string, BlogLocale>)[lang] ?? null);
}

export const localizedLangParams: { lang: string; locale: BlogLocale }[] = Object.entries(
  routeToLocale
)
  .filter(([lang]) => lang !== "")
  .map(([lang, locale]) => ({ lang, locale: locale as BlogLocale }));
