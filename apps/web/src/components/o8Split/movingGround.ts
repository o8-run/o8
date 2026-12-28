import {
  defaultObjectSizing,
  getShaderNoiseTexture,
  grainGradientFragmentShader,
  GrainGradientShapes,
  meshGradientFragmentShader,
  ShaderFitOptions,
  ShaderMount,
  type ShaderMountUniforms,
  warpFragmentShader,
  WarpPatterns,
} from "@paper-design/shaders";

import type { MovingGround } from "./canvasGround";

interface Scene {
  readonly shader: string;
  readonly uniforms: ShaderMountUniforms;
  readonly colors: ReadonlyArray<string>;
  readonly back?: string;
  /** Shader time per second of real time. */
  readonly speed: number;
  /** Its grain shows as squares when it is drawn small. */
  readonly grainy?: true;
}

type Rgba = [number, number, number, number];
type Paint = (color: string) => Rgba;

/** Any CSS colour as numbers, with the theme's own names meaning what they do on `element`. */
function paintOn(element: HTMLElement): Paint {
  const context = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true });
  return (color) => {
    element.style.color = color;
    if (!context) return [0, 0, 0, 1];
    context.clearRect(0, 0, 1, 1);
    context.fillStyle = getComputedStyle(element).color;
    context.fillRect(0, 0, 1, 1);
    const [r = 0, g = 0, b = 0] = context.getImageData(0, 0, 1, 1).data;
    return [r / 255, g / 255, b / 255, 1];
  };
}

const PAGE = "var(--app-chrome-background)";
/** Some themes have a pale accent, which would wash the page out and take the text with it. */
const ACCENT = "oklch(from var(--primary) min(l, 0.5) c h)";
const accent = (percent: number) => `color-mix(in oklab, ${ACCENT} ${percent}%, ${PAGE})`;
const text = (percent: number) => `color-mix(in oklab, var(--foreground) ${percent}%, ${PAGE})`;

const sizing = (scale: number) => ({
  u_fit: ShaderFitOptions.cover,
  u_scale: scale,
  u_rotation: defaultObjectSizing.rotation,
  u_offsetX: defaultObjectSizing.offsetX,
  u_offsetY: defaultObjectSizing.offsetY,
  u_originX: defaultObjectSizing.originX,
  u_originY: defaultObjectSizing.originY,
  u_worldWidth: defaultObjectSizing.worldWidth,
  u_worldHeight: defaultObjectSizing.worldHeight,
});

/** The first oper8's own motion for these, in the colours of the theme in use. */
const SCENES: Readonly<Record<MovingGround, () => Scene>> = {
  waves: () => ({
    shader: grainGradientFragmentShader,
    speed: 0.05,
    grainy: true,
    colors: [text(26), text(7), accent(38)],
    back: PAGE,
    uniforms: {
      ...sizing(1.3),
      u_softness: 0.9,
      u_intensity: 0.4,
      u_noise: 0.32,
      u_shape: GrainGradientShapes.wave,
      u_noiseTexture: getShaderNoiseTexture(),
    },
  }),
  aurora: () => ({
    shader: meshGradientFragmentShader,
    speed: 0.2,
    colors: [PAGE, accent(10), accent(26), accent(44), accent(72), PAGE],
    uniforms: {
      ...sizing(1.15),
      u_distortion: 0.8,
      u_swirl: 0.66,
      u_grainMixer: 0,
      u_grainOverlay: 0,
    },
  }),
  ink: () => ({
    shader: warpFragmentShader,
    speed: 0.06,
    colors: [PAGE, accent(24), accent(62)],
    uniforms: {
      ...sizing(1.2),
      u_proportion: 0.5,
      u_softness: 0.9,
      u_distortion: 0.2,
      u_swirl: 0.7,
      u_swirlIterations: 8,
      u_shapeScale: 0.1,
      u_shape: WarpPatterns.edge,
      u_noiseTexture: getShaderNoiseTexture(),
    },
  }),
};

/** So slow that more frames would look the same, and soft enough to be drawn small. */
const FRAME_MS = 80;
const MOST_PIXELS = 960 * 540;
const MOST_GRAINY_PIXELS = 1600 * 1000;
/** The first frames are close to one flat colour. */
const START = 40_000;

/**
 * Draws the ground in `parent` until `signal` ends it. It stands still while the window is not the
 * one in use.
 */
export async function drawMovingGround(
  parent: HTMLElement,
  ground: MovingGround,
  signal: AbortSignal,
): Promise<void> {
  const { shader, uniforms, speed, grainy, colors, back } = SCENES[ground]();
  const texture = uniforms.u_noiseTexture;
  if (texture instanceof HTMLImageElement) await texture.decode();
  if (signal.aborted) return;
  const paint = paintOn(parent);
  const themed = (): ShaderMountUniforms => ({
    u_colors: colors.map(paint),
    u_colorsCount: colors.length,
    ...(back ? { u_colorBack: paint(back) } : {}),
  });
  const all = { ...uniforms, ...themed() };
  const most = grainy ? MOST_GRAINY_PIXELS : MOST_PIXELS;
  const mount = new ShaderMount(parent, shader, all, undefined, 0, START, 1, most);
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  let frame = START;
  let timer: number | undefined;
  const update = () => {
    const moves = document.hasFocus() && !document.hidden && !still.matches;
    if (moves === (timer !== undefined)) return;
    window.clearInterval(timer);
    timer = moves
      ? window.setInterval(() => mount.setFrame((frame += FRAME_MS * speed)), FRAME_MS)
      : undefined;
  };
  window.addEventListener("focus", update, { signal });
  window.addEventListener("blur", update, { signal });
  document.addEventListener("visibilitychange", update, { signal });
  still.addEventListener("change", update, { signal });
  const theme = new MutationObserver(() => mount.setUniforms(themed()));
  theme.observe(document.documentElement, { attributes: true });
  signal.addEventListener("abort", () => {
    theme.disconnect();
    window.clearInterval(timer);
    mount.dispose();
  });
  update();
}
