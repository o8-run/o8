import { useId, type SVGProps } from "react";

/** oper8's mark: a ring with a signal dot set into its upper right. */
export function O8Mark(props: SVGProps<SVGSVGElement>) {
  const mask = useId();
  return (
    <svg {...props} viewBox="0 0 512 512" xmlns="http://www.w3.org/2000/svg">
      <mask id={mask}>
        {/* oxlint-disable-next-line shadcn/no-raw-colors -- A mask reads luminance, not theme colour. */}
        <rect width="512" height="512" fill="white" />
        {/* oxlint-disable-next-line shadcn/no-raw-colors -- A mask reads luminance, not theme colour. */}
        <circle cx="396" cy="116" r="70" fill="black" />
      </mask>
      <path
        mask={`url(#${mask})`}
        fillRule="evenodd"
        fill="currentColor"
        d="M256 0a256 256 0 1 0 0 512a256 256 0 1 0 0-512ZM256 115a141 141 0 1 1 0 282a141 141 0 1 1 0-282Z"
      />
      {/* oxlint-disable-next-line shadcn/no-raw-colors -- The signal dot is oper8's brand orange in every theme. */}
      <circle cx="396" cy="116" r="47" fill="#FF5A1F" />
    </svg>
  );
}

/** Symon's glyph, the same shape as the phone's tab icon. */
export function SymonMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="0 0 28 28" xmlns="http://www.w3.org/2000/svg">
      <circle cx="14" cy="14" r="10.6" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M5.6 15.3 Q 13.4 9 22.4 12.4 Q 13.6 12.9 5.6 15.3 Z" fill="currentColor" />
    </svg>
  );
}
