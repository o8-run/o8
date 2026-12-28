import { getMessages, msg, useGT } from "gt-react";
import { create } from "zustand";

import { toastManager } from "../ui/toast";
import { drawable, mediaItem, readMedia, saveMedia } from "./canvasMedia";

const STORAGE_KEY = "o8:canvas-ground:v1";
const STILL = ["dots", "grid", "paper", "glow", "plain", "photo"] as const;
export const MOVING = ["waves", "aurora", "ink"] as const;
const GROUNDS = [...STILL.slice(0, -1), ...MOVING, "photo"] as ReadonlyArray<Ground>;
/** The one photo kept for the canvas to be drawn on, among those that are on it. */
const PHOTO = "backdrop";
const PHOTO_MAX_EDGE = 4096;
export type StillGround = (typeof STILL)[number];
export type MovingGround = (typeof MOVING)[number];
export type Ground = StillGround | MovingGround;

export const isMovingGround = (ground: Ground): ground is MovingGround =>
  MOVING.some((name) => name === ground);

const isGround = (value: string | null): value is Ground => GROUNDS.some((name) => name === value);

function readStored(): Ground {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return isGround(stored) ? stored : "dots";
  } catch {
    return "dots";
  }
}

/** What the canvas is drawn on. o8Split.css paints the still ones, movingGround.ts the others. */
export const useGround = create<{ readonly ground: Ground; readonly hasPhoto: boolean }>(() => ({
  ground: readStored(),
  hasPhoto: false,
}));

function showPhoto(): boolean {
  const src = mediaItem(PHOTO)?.src;
  if (src) document.documentElement.style.setProperty("--o8-photo", `url("${src}")`);
  useGround.setState({ hasPhoto: src !== undefined });
  return src !== undefined;
}
void readMedia(PHOTO).then(() => {
  if (!showPhoto() && useGround.getState().ground === "photo")
    useGround.setState({ ground: "dots" });
});

export function setGround(ground: Ground): void {
  useGround.setState({ ground });
  try {
    window.localStorage.setItem(STORAGE_KEY, ground);
  } catch {
    // A full or blocked storage keeps it for this session only.
  }
}

/** One still picture, no larger than a screen can show. */
async function still(file: File): Promise<File> {
  const bitmap = await createImageBitmap(await drawable(file));
  const scale = Math.min(1, PHOTO_MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = new OffscreenCanvas(
    Math.max(1, Math.round(bitmap.width * scale)),
    Math.max(1, Math.round(bitmap.height * scale)),
  );
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await canvas.convertToBlob({ type: "image/webp", quality: 0.9 });
  return new File([blob], file.name, { type: blob.type });
}

export async function drawOnPhoto(file: File): Promise<boolean> {
  try {
    await saveMedia(PHOTO, await still(file));
    showPhoto();
    setGround("photo");
    return true;
  } catch {
    const messages = await getMessages();
    toastManager.add({
      type: "error",
      title: messages(msg`Could not add ${{ name: file.name }}`),
    });
    return false;
  }
}

/** Asks for the photo to draw the canvas on. */
export function choosePhotoGround(): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*";
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (file) void drawOnPhoto(file);
  });
  input.click();
}

export function useGrounds(): ReadonlyArray<{ readonly ground: Ground; readonly name: string }> {
  const gt = useGT();
  const hasPhoto = useGround((state) => state.hasPhoto);
  const names: Readonly<Record<Ground, string>> = {
    dots: gt`Dots`,
    grid: gt`Grid`,
    paper: gt`Paper`,
    glow: gt`Glow`,
    plain: gt`Plain`,
    waves: gt`Moving paper`,
    aurora: gt`Aurora`,
    ink: gt`Ink`,
    photo: gt`Your photo`,
  };
  return GROUNDS.filter((ground) => ground !== "photo" || hasPhoto).map((ground) => ({
    ground,
    name: names[ground],
  }));
}
