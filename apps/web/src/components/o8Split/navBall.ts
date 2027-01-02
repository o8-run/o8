import type { Point } from "./freeCanvas";
import type { Rect } from "./splitLayout";

/**
 * The drawing of the round map, from the navigator of the first oper8's canvas. The cards are drawn
 * flat on a square, and a shader wraps that over half a glass ball.
 */
const FLAT = 512;
/** How much of the flat square's side the area fills. */
const INNER = 0.9;
/** How far round the ball the flat drawing reaches, in radians from its middle. */
const CURVE = 1.36;
/** As long as the canvas takes itself, in `o8Split.css`. */
const GLIDE_MS = 200;

export interface BallCard {
  readonly box: Rect;
  readonly tone: BallTone;
  readonly photo: string | null;
}
export type BallTone = "main" | "chat" | "tool";

export interface BallScene {
  readonly cards: ReadonlyArray<BallCard>;
  /** The part of the canvas that faces the person. */
  readonly area: Rect;
  /** Whether the area slides to its place, as the canvas does then. */
  readonly gliding: boolean;
}

const VERTEX = `
attribute vec2 a_at;
varying vec2 v_at;
void main() {
  v_at = a_at;
  gl_Position = vec4(a_at, 0.0, 1.0);
}`;

// The colors part a little at the very rim, as they do in glass, and cards fade out there.
const FRAGMENT = `
precision highp float;
varying vec2 v_at;
uniform sampler2D u_flat;
uniform float u_curve;
vec4 flatAt(vec2 at) {
  float out_ = clamp(length(at), 0.0001, 1.0);
  float along = asin(out_ * sin(u_curve)) / u_curve;
  return texture2D(u_flat, 0.5 + 0.5 * at * (along / out_));
}
void main() {
  float out_ = length(v_at);
  if (out_ > 1.0) discard;
  vec2 split = v_at * pow(out_, 6.0) * 0.03;
  vec4 middle = flatAt(v_at);
  vec4 near = flatAt(v_at - split);
  vec4 far = flatAt(v_at + split);
  vec4 color = vec4(far.r, middle.g, near.b, (far.a + middle.a + near.a) / 3.0);
  float height = sqrt(1.0 - out_ * out_);
  color.rgb *= 0.86 + 0.14 * height;
  gl_FragColor = color * smoothstep(1.0, 0.86, out_);
}`;

function programOf(gl: WebGLRenderingContext): WebGLProgram | null {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : null;
}

const flatScale = (area: Rect) => Math.min((FLAT * INNER) / area.w, (FLAT * INNER) / area.h);

/** Cards that would fill the ball bend less, or nobody could tell what they are. */
function curveOf(cards: ReadonlyArray<BallCard>, area: Rect): number {
  const largest = Math.max(0, ...cards.map(({ box }) => Math.max(box.w, box.h)));
  return CURVE * (1 - 0.4 * Math.min(1, (largest * flatScale(area)) / FLAT));
}

/** The point of the canvas under a point of the ball, whose own middle is 0,0 and its rim 1. */
export function underBall({ cards, area }: BallScene, at: Point): Point {
  const curve = curveOf(cards, area);
  const out = Math.min(1, Math.max(0.0001, Math.hypot(at.x, at.y)));
  const by = (Math.asin(out * Math.sin(curve)) / curve / out) * (FLAT / 2 / flatScale(area));
  return { x: area.x + area.w / 2 + at.x * by, y: area.y + area.h / 2 + at.y * by };
}

function photosFor(ready: () => void): (src: string) => HTMLImageElement | null {
  const photos = new Map<string, HTMLImageElement>();
  return (src) => {
    const known = photos.get(src);
    if (known) return known.complete && known.naturalWidth > 0 ? known : null;
    const photo = new Image();
    photo.addEventListener("load", ready, { once: true });
    photo.src = src;
    photos.set(src, photo);
    return null;
  };
}

function drawFlat(
  context: CanvasRenderingContext2D,
  scene: BallScene,
  tones: Readonly<Record<BallTone, string>>,
  photoAt: (src: string) => HTMLImageElement | null,
): void {
  const { area, cards } = scene;
  const scale = flatScale(area);
  context.clearRect(0, 0, FLAT, FLAT);
  for (const { box, tone, photo } of cards) {
    const x = FLAT / 2 + (box.x - area.x - area.w / 2) * scale;
    const y = FLAT / 2 + (box.y - area.y - area.h / 2) * scale;
    const w = Math.max(8, box.w * scale);
    const h = Math.max(8, box.h * scale);
    if (x > FLAT || y > FLAT || x + w < 0 || y + h < 0) continue;
    context.save();
    context.beginPath();
    context.roundRect(x, y, w, h, Math.min(12, w * 0.2, h * 0.2));
    context.clip();
    const image = photo === null ? null : photoAt(photo);
    if (image) {
      const cover = Math.max(w / image.naturalWidth, h / image.naturalHeight);
      const [wide, high] = [image.naturalWidth * cover, image.naturalHeight * cover];
      context.drawImage(image, x + (w - wide) / 2, y + (h - high) / 2, wide, high);
    } else {
      context.fillStyle = tones[tone];
      context.fillRect(x, y, w, h);
      // Its top is a touch lighter, so a card reads as a lit pane and not as a block.
      context.fillStyle = "rgb(255 255 255 / 18%)";
      context.fillRect(x, y, w, h * 0.26);
    }
    context.restore();
  }
}

/** A map ball that fills `host`, or null where the browser has no WebGL. */
export function createBall(host: HTMLElement) {
  const canvas = document.createElement("canvas");
  const pixels = Math.round(host.clientWidth * Math.min(2, window.devicePixelRatio || 1));
  canvas.width = pixels;
  canvas.height = pixels;
  canvas.className = "size-full";
  const gl = canvas.getContext("webgl", { depth: false });
  const program = gl && programOf(gl);
  const flat = document.createElement("canvas");
  flat.width = FLAT;
  flat.height = FLAT;
  const context = flat.getContext("2d");
  if (!gl || !program || !context) return null;
  host.append(canvas);

  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const at = gl.getAttribLocation(program, "a_at");
  gl.enableVertexAttribArray(at);
  gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 1);
  const curve = gl.getUniformLocation(program, "u_curve");

  let scene: BallScene | null = null;
  let shown: Rect | null = null;
  let glide: { readonly from: Rect; readonly start: number } | null = null;
  let frame = 0;

  const draw = (now: number) => {
    frame = 0;
    if (!scene) return;
    let area = scene.area;
    if (glide) {
      const left = 1 - Math.min(1, (now - glide.start) / GLIDE_MS);
      const { from } = glide;
      const between = (key: keyof Rect) => area[key] + (from[key] - area[key]) * left ** 3;
      if (left > 0) {
        area = { x: between("x"), y: between("y"), w: between("w"), h: between("h") };
        frame = requestAnimationFrame(draw);
      } else glide = null;
    }
    shown = area;
    // The theme's colors, resolved: a canvas does not know what a CSS variable is.
    const { color, fill, stroke } = getComputedStyle(host);
    drawFlat(context, { ...scene, area }, { main: fill, chat: color, tool: stroke }, photoAt);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, flat);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.uniform1f(curve, curveOf(scene.cards, area));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  };
  const ask = () => {
    frame ||= requestAnimationFrame(draw);
  };
  const photoAt = photosFor(ask);
  const theme = new MutationObserver(ask);
  theme.observe(document.documentElement, { attributes: true });

  return {
    show: (next: BallScene) => {
      if (!next.gliding || !shown) glide = null;
      else if (next.area !== scene?.area) glide = { from: shown, start: performance.now() };
      scene = next;
      ask();
    },
    dispose: () => {
      cancelAnimationFrame(frame);
      theme.disconnect();
      gl.getExtension("WEBGL_lose_context")?.loseContext();
      canvas.remove();
    },
  };
}
