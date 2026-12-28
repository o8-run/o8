export const BRAND_ASSET_PATHS = {
  developmentIconComposerProject: "assets/dev/app-icon.icon",
  developmentIosIconPng: "assets/dev/blueprint-ios-1024.png",
  developmentUniversalIconPng: "assets/o8/o8-universal-1024.png",

  productionIconComposerProject: "assets/prod/app-icon.icon",
  productionIosIconPng: "assets/prod/black-ios-1024.png",
  productionMacIconPng: "assets/o8/o8-macos-1024.png",
  productionLinuxIconPng: "assets/o8/o8-universal-1024.png",
  productionWindowsIconIco: "assets/o8/o8-windows.ico",
  productionWebFaviconIco: "assets/o8/o8-web-favicon.ico",
  productionWebFavicon16Png: "assets/o8/o8-web-favicon-16x16.png",
  productionWebFavicon32Png: "assets/o8/o8-web-favicon-32x32.png",
  productionWebAppleTouchIconPng: "assets/o8/o8-web-apple-touch-180.png",
  productionWebIcon192Png: "assets/o8/o8-web-icon-192x192.png",
  productionWebIcon512Png: "assets/o8/o8-web-icon-512x512.png",

  nightlyIconComposerProject: "assets/nightly/app-icon.icon",
  nightlyIosIconPng: "assets/nightly/nightly-ios-1024.png",
  nightlyMacIconPng: "assets/o8/o8-macos-1024.png",
  nightlyLinuxIconPng: "assets/o8/o8-universal-1024.png",
  nightlyWindowsIconIco: "assets/o8/o8-windows.ico",
  nightlyWebFaviconIco: "assets/o8/o8-web-favicon.ico",
  nightlyWebFavicon16Png: "assets/o8/o8-web-favicon-16x16.png",
  nightlyWebFavicon32Png: "assets/o8/o8-web-favicon-32x32.png",
  nightlyWebAppleTouchIconPng: "assets/o8/o8-web-apple-touch-180.png",
  nightlyWebIcon192Png: "assets/o8/o8-web-icon-192x192.png",
  nightlyWebIcon512Png: "assets/o8/o8-web-icon-512x512.png",

  developmentDesktopIconPng: "assets/o8/o8-macos-1024.png",
  developmentWindowsIconIco: "assets/o8/o8-windows.ico",
  developmentWebFaviconIco: "assets/o8/o8-web-favicon.ico",
  developmentWebFavicon16Png: "assets/o8/o8-web-favicon-16x16.png",
  developmentWebFavicon32Png: "assets/o8/o8-web-favicon-32x32.png",
  developmentWebAppleTouchIconPng: "assets/o8/o8-web-apple-touch-180.png",
  developmentWebIcon192Png: "assets/o8/o8-web-icon-192x192.png",
  developmentWebIcon512Png: "assets/o8/o8-web-icon-512x512.png",

  // oper8's own build.
  o8MacIconPng: "assets/o8/o8-macos-1024.png",
  o8LinuxIconPng: "assets/o8/o8-universal-1024.png",
  o8WindowsIconIco: "assets/o8/o8-windows.ico",
  o8WebFaviconIco: "assets/o8/o8-web-favicon.ico",
  o8WebFavicon16Png: "assets/o8/o8-web-favicon-16x16.png",
  o8WebFavicon32Png: "assets/o8/o8-web-favicon-32x32.png",
  o8WebAppleTouchIconPng: "assets/o8/o8-web-apple-touch-180.png",
  o8WebIcon192Png: "assets/o8/o8-web-icon-192x192.png",
  o8WebIcon512Png: "assets/o8/o8-web-icon-512x512.png",
} as const;

export type WebAssetBrand = "development" | "nightly" | "production" | "oper8";

export const WEB_ASSET_CHANNELS = ["latest", "nightly"] as const;

export type WebAssetChannel = (typeof WEB_ASSET_CHANNELS)[number];

export function resolveWebAssetBrandForChannel(channel: WebAssetChannel): WebAssetBrand {
  return channel === "nightly" ? "nightly" : "production";
}

export interface IconOverride {
  readonly sourceRelativePath: string;
  readonly targetRelativePath: string;
}

const WEB_ICON_TARGET_FILENAMES = {
  faviconIco: "favicon.ico",
  favicon16Png: "favicon-16x16.png",
  favicon32Png: "favicon-32x32.png",
  appleTouchIconPng: "apple-touch-icon.png",
  icon192Png: "icon-192x192.png",
  icon512Png: "icon-512x512.png",
} as const;

const WEB_ICON_SOURCE_PATHS_BY_BRAND = {
  development: {
    faviconIco: BRAND_ASSET_PATHS.developmentWebFaviconIco,
    favicon16Png: BRAND_ASSET_PATHS.developmentWebFavicon16Png,
    favicon32Png: BRAND_ASSET_PATHS.developmentWebFavicon32Png,
    appleTouchIconPng: BRAND_ASSET_PATHS.developmentWebAppleTouchIconPng,
    icon192Png: BRAND_ASSET_PATHS.developmentWebIcon192Png,
    icon512Png: BRAND_ASSET_PATHS.developmentWebIcon512Png,
  },
  nightly: {
    faviconIco: BRAND_ASSET_PATHS.nightlyWebFaviconIco,
    favicon16Png: BRAND_ASSET_PATHS.nightlyWebFavicon16Png,
    favicon32Png: BRAND_ASSET_PATHS.nightlyWebFavicon32Png,
    appleTouchIconPng: BRAND_ASSET_PATHS.nightlyWebAppleTouchIconPng,
    icon192Png: BRAND_ASSET_PATHS.nightlyWebIcon192Png,
    icon512Png: BRAND_ASSET_PATHS.nightlyWebIcon512Png,
  },
  production: {
    faviconIco: BRAND_ASSET_PATHS.productionWebFaviconIco,
    favicon16Png: BRAND_ASSET_PATHS.productionWebFavicon16Png,
    favicon32Png: BRAND_ASSET_PATHS.productionWebFavicon32Png,
    appleTouchIconPng: BRAND_ASSET_PATHS.productionWebAppleTouchIconPng,
    icon192Png: BRAND_ASSET_PATHS.productionWebIcon192Png,
    icon512Png: BRAND_ASSET_PATHS.productionWebIcon512Png,
  },
  oper8: {
    faviconIco: BRAND_ASSET_PATHS.o8WebFaviconIco,
    favicon16Png: BRAND_ASSET_PATHS.o8WebFavicon16Png,
    favicon32Png: BRAND_ASSET_PATHS.o8WebFavicon32Png,
    appleTouchIconPng: BRAND_ASSET_PATHS.o8WebAppleTouchIconPng,
    icon192Png: BRAND_ASSET_PATHS.o8WebIcon192Png,
    icon512Png: BRAND_ASSET_PATHS.o8WebIcon512Png,
  },
} as const satisfies Record<WebAssetBrand, Record<keyof typeof WEB_ICON_TARGET_FILENAMES, string>>;

export function resolveWebIconOverrides(
  brand: WebAssetBrand,
  targetDirectory: string,
): ReadonlyArray<IconOverride> {
  const sourcePaths = WEB_ICON_SOURCE_PATHS_BY_BRAND[brand];
  return [
    {
      sourceRelativePath: sourcePaths.faviconIco,
      targetRelativePath: `${targetDirectory}/${WEB_ICON_TARGET_FILENAMES.faviconIco}`,
    },
    {
      sourceRelativePath: sourcePaths.favicon16Png,
      targetRelativePath: `${targetDirectory}/${WEB_ICON_TARGET_FILENAMES.favicon16Png}`,
    },
    {
      sourceRelativePath: sourcePaths.favicon32Png,
      targetRelativePath: `${targetDirectory}/${WEB_ICON_TARGET_FILENAMES.favicon32Png}`,
    },
    {
      sourceRelativePath: sourcePaths.appleTouchIconPng,
      targetRelativePath: `${targetDirectory}/${WEB_ICON_TARGET_FILENAMES.appleTouchIconPng}`,
    },
    {
      sourceRelativePath: sourcePaths.icon192Png,
      targetRelativePath: `${targetDirectory}/${WEB_ICON_TARGET_FILENAMES.icon192Png}`,
    },
    {
      sourceRelativePath: sourcePaths.icon512Png,
      targetRelativePath: `${targetDirectory}/${WEB_ICON_TARGET_FILENAMES.icon512Png}`,
    },
  ];
}

export const DEVELOPMENT_ICON_OVERRIDES = resolveWebIconOverrides("development", "dist/client");

export const DEVELOPMENT_PUBLIC_ICON_OVERRIDES = resolveWebIconOverrides(
  "development",
  "apps/web/public",
);
