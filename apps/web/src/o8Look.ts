/**
 * oper8's desktop look: a glass window and a workspace card, with adjusters on the
 * Appearance page. The values are a per-device preference, kept in localStorage and applied
 * as attributes and CSS variables on the root element (index.html applies them before paint).
 */
export type O8Look = {
  readonly glass: boolean;
  /** The workspace card floats 4px inside the window; off, it docks to the window's edges. */
  readonly float: boolean;
  /** oper8's lighter type: weight 300 text, nothing heavier than 500. Off keeps the stock weights. */
  readonly lightType: boolean;
  /** The other open chats, as a small deck after the chat's title. */
  readonly deck: boolean;
  /** A bar at the window's left edge while the chat list is away, for the pointer to bring out. */
  readonly bar: boolean;
  /** The moving background shows how the agents are doing. */
  readonly mood: boolean;
  /** How cards on the open canvas leave it on the left, where the chat list is. */
  readonly edge: CanvasEdge;
  /** How strongly the page tints the window glass, 20 to 100. */
  readonly veil: number;
  /** How strongly the workspace card tints what is behind it, 0 to 100. */
  readonly card: number;
};

/** Cards fade out, slide under a list of glass, or have the whole width while the list is away. */
export const CANVAS_EDGES = ["fade", "glass", "away"] as const;
export type CanvasEdge = (typeof CANVAS_EDGES)[number];

export const O8_LOOK_STORAGE_KEY = "o8:look";
export const DEFAULT_O8_LOOK: O8Look = {
  glass: true,
  float: true,
  lightType: true,
  deck: true,
  bar: true,
  mood: true,
  edge: "fade",
  veil: 100,
  card: 0,
};
export const O8_LOOK_RANGES = {
  veil: { min: 20, max: 100, step: 2 },
  card: { min: 0, max: 100, step: 2 },
} as const;

const listeners = new Set<() => void>();
let current: O8Look | undefined;

const within = (value: unknown, key: keyof typeof O8_LOOK_RANGES, fallback: number) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(O8_LOOK_RANGES[key].max, Math.max(O8_LOOK_RANGES[key].min, value))
    : fallback;

function read(): O8Look {
  try {
    const raw = localStorage.getItem(O8_LOOK_STORAGE_KEY);
    const stored = raw ? (JSON.parse(raw) as Partial<O8Look>) : {};
    return {
      glass: stored.glass !== false,
      float: stored.float !== false,
      lightType: stored.lightType !== false,
      deck: stored.deck !== false,
      bar: stored.bar !== false,
      mood: stored.mood !== false,
      edge: CANVAS_EDGES.find((edge) => edge === stored.edge) ?? DEFAULT_O8_LOOK.edge,
      veil: within(stored.veil, "veil", DEFAULT_O8_LOOK.veil),
      card: within(stored.card, "card", DEFAULT_O8_LOOK.card),
    };
  } catch {
    return DEFAULT_O8_LOOK;
  }
}

export const o8Look = () => (current ??= read());
export function subscribeO8Look(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** True where the oper8 build's look is active; index.html decides this at boot. */
export const o8LookActive = () =>
  typeof document !== "undefined" && document.documentElement.dataset.o8Look !== undefined;
/** Glass needs the Mac window material; other platforms keep the solid look. */
export const o8GlassAvailable = () =>
  typeof navigator !== "undefined" && /Mac/.test(navigator.platform);

export function applyO8Look(look: O8Look) {
  const root = document.documentElement;
  root.dataset.o8Look = look.glass && o8GlassAvailable() ? "glass" : "solid";
  if (look.float) root.dataset.o8Float = "";
  else delete root.dataset.o8Float;
  if (look.lightType) root.dataset.o8Type = "";
  else delete root.dataset.o8Type;
  root.style.setProperty("--o8-veil", String(look.veil / 100));
  root.style.setProperty("--o8-card", String(look.card / 100));
}

export function setO8Look(patch: Partial<O8Look>) {
  current = { ...o8Look(), ...patch };
  try {
    localStorage.setItem(O8_LOOK_STORAGE_KEY, JSON.stringify(current));
  } catch {
    /* The look still applies for this session. */
  }
  applyO8Look(current);
  for (const listener of listeners) listener();
}
