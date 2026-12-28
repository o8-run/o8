import { initializeGT } from "gt-react";

import { loadOptionalChunk } from "../lib/chunkReloadGuard";
import {
  DEFAULT_LOCALE,
  GT_SOURCE_LOCALE,
  isEnglishLocale,
  SUPPORTED_LOCALES,
  toGtLocale,
} from "./locales";

async function loadTranslations(locale: string): Promise<unknown> {
  if (locale === GT_SOURCE_LOCALE) return {};
  const catalog = isEnglishLocale(locale) ? DEFAULT_LOCALE : locale;
  const module: { default: unknown } = await loadOptionalChunk(
    () => import(`./translations/${catalog}.json`),
  );
  return module.default;
}

initializeGT({
  defaultLocale: GT_SOURCE_LOCALE,
  locales: [GT_SOURCE_LOCALE, ...SUPPORTED_LOCALES.map(toGtLocale)],
  loadTranslations,
});
