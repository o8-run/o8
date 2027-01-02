import { setGround } from "./components/o8Split/canvasGround";
import { persistClientSettingsUpdate } from "./hooks/useSettings";
import { setAppearanceMode, setTheme } from "./hooks/useTheme";
import symon from "./o8SymonTheme.json";
import { installCustomTheme, parseThemeFile } from "./themePalette";

const STOCK_GLASS_OPACITY = 80;
const GLASS_OPACITY = 40;

/**
 * Dresses a brand-new oper8 desktop app: Symon in light, paper moving behind it, clearer glass.
 * index.html marks that launch, so nobody who has opened the app before is changed. All of it is
 * stored as an ordinary choice that Appearance can undo.
 */
export function dressFirstLaunch(): void {
  const root = document.documentElement;
  if (root.dataset.o8FirstLaunch === undefined) return;
  delete root.dataset.o8FirstLaunch;
  setGround("waves");
  void persistClientSettingsUpdate((settings) =>
    settings.glassOpacity === STOCK_GLASS_OPACITY
      ? { ...settings, glassOpacity: GLASS_OPACITY }
      : settings,
  ).catch(() => undefined);
  try {
    const theme = installCustomTheme(parseThemeFile(symon));
    if (setTheme(theme.id)) setAppearanceMode("light");
  } catch {
    // Storage is blocked: the app opens in the stock colours.
  }
}
