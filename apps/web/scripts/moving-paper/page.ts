import {
  defaultObjectSizing,
  getShaderNoiseTexture,
  grainGradientFragmentShader,
  GrainGradientShapes,
  ShaderFitOptions,
  ShaderMount,
} from "@paper-design/shaders";

interface Paint {
  readonly id: string;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly page: string;
  readonly ink: string;
  readonly accent: string;
  /** Shader time of each picture. */
  readonly frames: ReadonlyArray<number>;
}

declare global {
  interface Window {
    paint(request: Paint): void;
    ReactNativeWebView?: { postMessage(message: string): void };
  }
}

const post = (message: object) => window.ReactNativeWebView?.postMessage(JSON.stringify(message));

/** The page shows through at the strength the desktop uses. */
const STRENGTH = 0.6;
const QUALITY = 0.82;

const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
function rgba(color: string): [number, number, number, number] {
  probe.clearRect(0, 0, 1, 1);
  probe.fillStyle = color;
  probe.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0] = probe.getImageData(0, 0, 1, 1).data;
  return [r / 255, g / 255, b / 255, 1];
}

let current = "";

async function run(request: Paint) {
  const { id, width, height, scale, page, frames } = request;
  const mix = (color: string, percent: number) =>
    rgba(`color-mix(in oklab, ${color} ${percent}%, ${page})`);
  const accent = `oklch(from ${request.accent} min(l, 0.5) c h)`;
  const noise = getShaderNoiseTexture()!;
  await noise.decode();
  const host = document.createElement("div");
  host.style.cssText = `position:absolute;left:0;top:0;width:${width}px;height:${height}px`;
  document.body.replaceChildren(host);
  const mount = new ShaderMount(
    host,
    grainGradientFragmentShader,
    {
      u_fit: ShaderFitOptions.cover,
      u_scale: 1.3,
      u_rotation: defaultObjectSizing.rotation,
      u_offsetX: defaultObjectSizing.offsetX,
      u_offsetY: defaultObjectSizing.offsetY,
      u_originX: defaultObjectSizing.originX,
      u_originY: defaultObjectSizing.originY,
      u_worldWidth: defaultObjectSizing.worldWidth,
      u_worldHeight: defaultObjectSizing.worldHeight,
      u_softness: 0.9,
      u_intensity: 0.4,
      u_noise: 0.32,
      u_shape: GrainGradientShapes.wave,
      u_noiseTexture: noise,
      u_colorBack: rgba(page),
      u_colors: [mix(request.ink, 26), mix(request.ink, 7), mix(accent, 38)],
      u_colorsCount: 3,
    },
    undefined,
    0,
    frames[0],
    1,
    width * height * scale * scale,
  );
  const shader = host.querySelector("canvas")!;
  const picture = document.createElement("canvas");
  picture.width = Math.round(width * scale);
  picture.height = Math.round(height * scale);
  const context = picture.getContext("2d")!;
  // The player sizes its canvas from an observer, after the first layout.
  for (let tries = 0; shader.width < picture.width / 2 && tries < 100; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  for (const [index, frame] of frames.entries()) {
    if (current !== id) break;
    mount.setFrame(frame);
    context.globalAlpha = 1;
    context.fillStyle = page;
    context.fillRect(0, 0, picture.width, picture.height);
    context.globalAlpha = STRENGTH;
    context.drawImage(shader, 0, 0, picture.width, picture.height);
    post({ id, index, jpeg: picture.toDataURL("image/jpeg", QUALITY).split(",", 2)[1] });
    // Lets the phone's own work in between two pictures.
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  mount.dispose();
}

window.paint = (request) => {
  current = request.id;
  run(request).catch((error) => post({ id: request.id, error: String(error) }));
};
post({ ready: true });
