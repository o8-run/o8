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
import { makeGlide, type MoodSource, toneOf } from "./groundMood";

interface Scene {
  readonly shader: string;
  readonly uniforms: ShaderMountUniforms;
  readonly colors: ReadonlyArray<string>;
  /** It has a page of its own under its colours. */
  readonly back?: true;
  /** Shader time per second of real time. */
  readonly speed: number;
  /** Its grain shows as squares when it is drawn small. */
  readonly grainy?: true;
  /** Lets its water rise, from 0 to 1. Without it only the colours deepen. */
  readonly tide?: (height: number) => ShaderMountUniforms;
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
    back: true,
    uniforms: {
      ...sizing(1.3),
      u_softness: 0.9,
      u_intensity: 0.4,
      u_noise: 0.32,
      u_shape: GrainGradientShapes.wave,
      u_noiseTexture: getShaderNoiseTexture(),
    },
    tide: (height) => ({ u_offsetY: (0.5 - height) * 0.3 }),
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
    tide: (height) => ({ u_proportion: 0.35 + height * 0.3 }),
  }),
};

/** The full amber is heavy on a pale page. On a dark one it turns brown, so there it is a rose. */
const warm = (page: Rgba) =>
  page[1] > 0.5 ? "color-mix(in oklab, var(--warning) 62%, white)" : "oklch(0.56 0.21 5)";
/** Around the hue circle, so the way from a blue page to a warm corner is rose and not grey. */
const WARM_EDGE = `color-mix(in oklch, var(--warning) 34%, ${PAGE})`;
const LIGHT = `oklch(from ${PAGE} calc(l + 0.12) c h)`;
const LAST_LINE = "fragColor = vec4(color, opacity);";

/** The same shader with a warm corner and a passing light over it, and its time set with the rest. */
function withMood(shader: string): string {
  const paper = shader.includes("float grainDist") ? "grainDist" : "0.";
  return shader
    .replaceAll("u_time", "u_now")
    .replace(
      "out vec4 fragColor;",
      `out vec4 fragColor;
${shader.includes("u_resolution") ? "" : "uniform mediump vec2 u_resolution;"}
uniform mediump float u_light;
uniform vec4 u_lightColor;
uniform float u_warm;
uniform vec4 u_warmColor;
uniform vec4 u_warmEdge;`,
    )
    .replace(
      LAST_LINE,
      `mediump vec2 at = gl_FragCoord.xy / u_resolution;
  mediump vec2 corner = at * vec2(1.8, 2.1);
  float glow = clamp(exp(-dot(corner, corner)) + .12 * ${paper}, 0., 1.) * u_warm;
  color = mix(color, u_warmEdge.rgb, .3 * smoothstep(0., .5, glow));
  color = mix(color, u_warmColor.rgb, .5 * smoothstep(.05, .95, glow));
  mediump float beam = (at.x + .35 * at.y - u_light) / .16;
  color = mix(color, u_lightColor.rgb, u_light > -1. ? .62 * exp(-beam * beam) : 0.);
  ${LAST_LINE}`,
    );
}

/** So slow that more frames would look the same, and soft enough to be drawn small. */
const FRAME_MS = 80;
/** With no agent at work it hardly moves, so it is drawn this many times less often. */
const RESTING_FRAMES = 3;
const MOST_PIXELS = 960 * 540;
const MOST_GRAINY_PIXELS = 1600 * 1000;
/** The first frames are close to one flat colour. */
const START = 40_000;
/** Where the light is before it enters and after it has left. */
const LIGHT_FROM = -0.4;
const LIGHT_TO = 1.75;
const LIGHT_MS = 6_500;
const NO_LIGHT = -2;

/**
 * Draws the ground in `parent` until `signal` ends it. It drifts only in the window in use, and
 * shows a change in how the agents are doing in any window that can be seen.
 *
 * Idea: @dhh's desktop that shows how his agents are doing, https://x.com/dhh/status/2098745379806179587
 */
export async function drawMovingGround(
  parent: HTMLElement,
  ground: MovingGround,
  mood: MoodSource,
  signal: AbortSignal,
): Promise<void> {
  const { shader, uniforms, speed, grainy, colors, back, tide } = SCENES[ground]();
  const texture = uniforms.u_noiseTexture;
  if (texture instanceof HTMLImageElement) await texture.decode();
  if (signal.aborted) return;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  const paint = paintOn(parent);
  const read = () => {
    const page = paint(PAGE);
    return {
      page,
      colors: colors.map(paint),
      themed: {
        ...(back ? { u_colorBack: page } : {}),
        u_warmColor: paint(warm(page)),
        u_warmEdge: paint(WARM_EDGE),
        u_lightColor: paint(LIGHT),
      },
    };
  };
  let painted = read();
  const glide = makeGlide(toneOf(mood.get()));
  let finished = mood.get()?.finished ?? Infinity;
  let light = NO_LIGHT;
  const toned = (): ShaderMountUniforms => {
    const { depth, tide: height, warm } = glide.now;
    return {
      u_colors: painted.colors.map((color) =>
        color.map((part, index) => {
          const page = painted.page[index] ?? 1;
          return page + (part - page) * depth;
        }),
      ),
      u_warm: warm,
      u_light: light,
      ...tide?.(still.matches ? 0.5 : height),
    };
  };
  let frame = START;
  const now = () => ({ u_now: frame / 1_000 });
  const mount = new ShaderMount(
    parent,
    withMood(shader),
    { ...uniforms, u_colorsCount: colors.length, ...painted.themed, ...toned(), ...now() },
    undefined,
    0,
    0,
    1,
    grainy ? MOST_GRAINY_PIXELS : MOST_PIXELS,
  );

  let timer: number | undefined;
  let skipped = 0;
  const changes = () => !glide.settled || light !== NO_LIGHT;
  const update = () => {
    const drifts = document.hasFocus() && !still.matches;
    const moves = !document.hidden && (drifts || changes());
    if (moves === (timer !== undefined)) return;
    window.clearInterval(timer);
    timer = moves ? window.setInterval(draw, FRAME_MS) : undefined;
  };
  // One draw a frame: every number goes in with the time.
  const draw = () => {
    const changing = changes();
    skipped += 1;
    if (!changing && glide.now.pace < 0.5 && skipped < RESTING_FRAMES) return;
    if (!still.matches) frame += FRAME_MS * skipped * speed * glide.now.pace;
    skipped = 0;
    if (!changing) return mount.setUniforms(now());
    glide.step(FRAME_MS);
    if (light !== NO_LIGHT) {
      light += (FRAME_MS / LIGHT_MS) * (LIGHT_TO - LIGHT_FROM);
      if (light > LIGHT_TO) light = NO_LIGHT;
    }
    mount.setUniforms({ ...now(), ...toned() });
    update();
  };
  const follow = () => {
    const next = mood.get();
    glide.to(toneOf(next));
    if (next && next.finished > finished && light === NO_LIGHT && !still.matches) {
      light = LIGHT_FROM;
    }
    // Turned off, it misses what finishes, and does not show it late.
    finished = next?.finished ?? Infinity;
    update();
  };
  window.addEventListener("focus", update, { signal });
  window.addEventListener("blur", update, { signal });
  document.addEventListener("visibilitychange", update, { signal });
  still.addEventListener("change", update, { signal });
  const theme = new MutationObserver(() => {
    painted = read();
    mount.setUniforms({ ...painted.themed, ...toned() });
  });
  theme.observe(document.documentElement, { attributes: true });
  const leave = mood.subscribe(follow);
  signal.addEventListener("abort", () => {
    leave();
    theme.disconnect();
    window.clearInterval(timer);
    mount.dispose();
  });
  follow();
}
