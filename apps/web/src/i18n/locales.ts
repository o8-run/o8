import { resolveLocale } from "@oper8/client-runtime/locales";

import gtConfig from "../../gt.config.json";

export const DEFAULT_LOCALE = gtConfig.defaultLocale;
export const SUPPORTED_LOCALES: ReadonlyArray<string> = [DEFAULT_LOCALE, ...gtConfig.locales];

// oper8 has its own words for English (scripts/lib/o8-words.ts), and GT only loads a catalog for a locale
// that differs from the source's. So the source text gets a region of its own, one that writes dates
// and numbers as the US does, for the messages oper8 leaves as they are.
export const GT_SOURCE_LOCALE = "en-AS";
const GT_ENGLISH_LOCALE = "en-US";

export function toGtLocale(locale: string): string {
  return locale === DEFAULT_LOCALE ? GT_ENGLISH_LOCALE : locale;
}

export function isEnglishLocale(locale: string): boolean {
  return locale === DEFAULT_LOCALE || locale === GT_ENGLISH_LOCALE || locale === GT_SOURCE_LOCALE;
}

export function resolveWebLocaleSelection(
  language: string,
  browserLocales: ReadonlyArray<string>,
  // Packaged desktop pins `navigator.languages` to en-US; the OS list matches the native menus.
  systemLocales: ReadonlyArray<string> = [],
) {
  const catalogLocale = resolveLocale(
    language,
    systemLocales.length > 0 ? systemLocales : browserLocales,
    SUPPORTED_LOCALES,
    DEFAULT_LOCALE,
  );
  // Undefined formats with the host locale: "system", and English over a regional English browser.
  const keepEnglishRegion =
    language === DEFAULT_LOCALE && /^en(?:-|$)/i.test(browserLocales[0] ?? "");
  const formattingLocale = language === catalogLocale && !keepEnglishRegion ? language : undefined;
  return { catalogLocale, formattingLocale };
}
