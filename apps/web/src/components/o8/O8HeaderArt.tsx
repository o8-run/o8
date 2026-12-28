import type { EnvironmentIdentificationMode } from "@oper8/contracts/settings";
import { msg } from "gt-react";

import { useClientSettings } from "../../hooks/useSettings";
import type { SidebarStageBackdropVariant } from "../SidebarStageBackdrop";

/** oper8 draws its own header, so the Dev and Nightly artwork shows nowhere. */
export function o8StageBackdropVariant(
  _mode: EnvironmentIdentificationMode,
): SidebarStageBackdropVariant | null {
  return null;
}

export const O8_HEADER_OPTIONS: ReadonlyArray<readonly [EnvironmentIdentificationMode, string]> = [
  ["artwork", msg("oper8 rings")],
  ["pill", msg("Version pill")],
  ["none", msg("None")],
];

const RINGS = [
  { r: 26, opacity: 0.2 },
  { r: 48, opacity: 0.15 },
  { r: 76, opacity: 0.11 },
  { r: 110, opacity: 0.08 },
  { r: 150, opacity: 0.055 },
  { r: 196, opacity: 0.035 },
];

/** oper8's mark sending its signal across the sidebar's header: rings around it, one dot riding out. */
export function O8HeaderArt() {
  // The setting itself: the rings suit every theme, unlike the art themes switch to a pill.
  const mode = useClientSettings((settings) => settings.environmentIdentificationMode);
  if (mode === "pill" || mode === "none") return null;
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute inset-x-0 top-0 z-0 h-28 overflow-hidden text-foreground select-none"
      style={{ maskImage: "linear-gradient(180deg, black 35%, transparent)" }}
    >
      <svg
        className="absolute left-[calc(var(--workspace-titlebar-content-left)+0.625rem)] top-[calc(var(--workspace-topbar-height)/2)] size-100 -translate-x-1/2 -translate-y-1/2"
        fill="none"
        viewBox="-200 -200 400 400"
      >
        <radialGradient id="o8-header-glow">
          {/* oxlint-disable-next-line shadcn/no-raw-colors -- oper8's brand orange in every theme. */}
          <stop stopColor="#FF5A1F" className="[stop-opacity:0.16] dark:[stop-opacity:0.3]" />
          {/* oxlint-disable-next-line shadcn/no-raw-colors -- oper8's brand orange in every theme. */}
          <stop offset="1" stopColor="#FF5A1F" stopOpacity="0" />
        </radialGradient>
        <circle cx="8" cy="-8" r="130" fill="url(#o8-header-glow)" />
        {RINGS.map(({ r, opacity }) => (
          <circle key={r} r={r} stroke="currentColor" strokeOpacity={opacity} strokeWidth="1.25" />
        ))}
        {/* oxlint-disable-next-line shadcn/no-raw-colors -- oper8's brand orange in every theme. */}
        <circle cx="109.6" cy="-9.6" r="2.5" fill="#FF5A1F" />
      </svg>
    </div>
  );
}
