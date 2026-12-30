import { useEffect } from "react";
import { create } from "zustand";

import { isHeicImageFile, prepareImageForAttachment } from "../../lib/imageCompression";
import { randomUUID } from "../../lib/utils";
import { itemsOf, useStacks } from "./mediaStacks";

/**
 * Photos and videos on the canvas. The bytes stay in this browser's IndexedDB, since they are too
 * large for the localStorage the layout is kept in; a pane's id names its record.
 */
const DATABASE_NAME = "o8:canvas-media";
const STORE_NAME = "media";
const PREFIX = "media:";

interface StoredMedia {
  readonly file: File;
  readonly kind: "image" | "video";
  /** Natural width over height. */
  readonly aspect: number;
}

interface CanvasMedia extends Omit<StoredMedia, "file"> {
  readonly name: string;
  readonly src: string;
}

/** Null once a read found nothing under the id. */
const useMediaStore = create<Readonly<Record<string, CanvasMedia | null>>>(() => ({}));

/** Draws again once a photo has been read. */
export const useLoadedMedia = () => useMediaStore();

export const newMediaPane = () => `${PREFIX}${randomUUID()}`;
export const isMediaPane = (id: string) => id.startsWith(PREFIX);
/** The photo or video a pane shows: its own, or the one on top of its stack. */
export const mediaOf = (id: string) => mediaItem(itemsOf(id)[0] ?? id);
/** One of those in a stack, by its own id. */
export const mediaItem = (id: string) => useMediaStore.getState()[id];
export const mediaAspect = (id: string) => mediaOf(id)?.aspect;

/** Whether a drag holds only files the canvas can show. Names are hidden until the drop. */
export function holdsMedia(transfer: DataTransfer): boolean {
  const files = [...transfer.items].filter((item) => item.kind === "file");
  return files.length > 0 && files.every((item) => isShownType(item.type));
}
const isShownType = (type: string) => /^(image|video)\//.test(type);
export const isShownFile = (file: File) => isShownType(file.type) || isHeicImageFile(file);

const MAX_HEIC_BYTES = 50 * 1024 * 1024;
/** An iPhone's own photo format as a JPEG, since most browsers cannot draw it. */
export async function drawable(file: File): Promise<File> {
  if (!isHeicImageFile(file)) return file;
  const converted = await prepareImageForAttachment(file, MAX_HEIC_BYTES, { resize: false });
  if (!converted.ok) throw new Error(converted.reason);
  return converted.file;
}

let database: Promise<IDBDatabase> | undefined;

function openDatabase() {
  return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.addEventListener("upgradeneeded", () => request.result.createObjectStore(STORE_NAME));
    request.addEventListener("success", () => {
      const db = request.result;
      const forget = () => {
        database = undefined;
        db.close();
      };
      db.addEventListener("close", forget);
      db.addEventListener("versionchange", forget);
      resolve(db);
    });
    request.addEventListener("error", () => {
      database = undefined;
      reject(request.error);
    });
  }));
}

async function withStore<A>(
  mode: IDBTransactionMode,
  use: (store: IDBObjectStore) => IDBRequest<A>,
): Promise<A> {
  const transaction = (await openDatabase()).transaction(STORE_NAME, mode);
  const request = use(transaction.objectStore(STORE_NAME));
  await new Promise<void>((resolve, reject) => {
    transaction.addEventListener("complete", () => resolve());
    transaction.addEventListener("abort", () => reject(transaction.error));
    transaction.addEventListener("error", () => reject(transaction.error));
  });
  return request.result;
}

const measure = (src: string, kind: StoredMedia["kind"]) =>
  new Promise<number>((resolve, reject) => {
    const settle = (width: number, height: number) =>
      width > 0 && height > 0 ? resolve(width / height) : reject(new Error("It has no size."));
    if (kind === "image") {
      const image = new Image();
      image.addEventListener("load", () => settle(image.naturalWidth, image.naturalHeight));
      image.addEventListener("error", () => reject(new Error("It could not be read.")));
      image.src = src;
      return;
    }
    const video = document.createElement("video");
    video.preload = "metadata";
    video.addEventListener("loadedmetadata", () => settle(video.videoWidth, video.videoHeight));
    video.addEventListener("error", () => reject(new Error("It could not be read.")));
    video.src = src;
  });

/** Keeps a dropped photo or video under a pane's id. Rejects when it cannot be shown or saved. */
export async function saveMedia(id: string, source: File): Promise<void> {
  const file = await drawable(source);
  const kind = file.type.startsWith("video/") ? "video" : "image";
  const src = URL.createObjectURL(file);
  try {
    const aspect = await measure(src, kind);
    const stored: StoredMedia = { file, kind, aspect };
    await withStore("readwrite", (store) => store.put(stored, id));
    const replaced = mediaItem(id)?.src;
    useMediaStore.setState({ [id]: { kind, aspect, name: file.name, src } });
    if (replaced) URL.revokeObjectURL(replaced);
  } catch (cause) {
    URL.revokeObjectURL(src);
    throw cause;
  }
}

export function forgetMedia(id: string): void {
  const src = useMediaStore.getState()[id]?.src;
  if (src) URL.revokeObjectURL(src);
  useMediaStore.setState({ [id]: null });
  // A record that stays behind only takes space.
  void withStore("readwrite", (store) => store.delete(id)).catch(() => undefined);
}

const readStored = (id: string) =>
  withStore<StoredMedia | undefined>("readonly", (store) => store.get(id)).catch(() => undefined);

export const readMediaFile = async (id: string) => (await readStored(id))?.file;

export async function readMedia(id: string): Promise<void> {
  const stored = await readStored(id);
  if (useMediaStore.getState()[id] !== undefined) return;
  useMediaStore.setState({
    [id]: stored
      ? {
          kind: stored.kind,
          aspect: stored.aspect,
          name: stored.file.name,
          src: URL.createObjectURL(stored.file),
        }
      : null,
  });
}

/** What a pane shows. Undefined while it is read. */
export const useMedia = (id: string) =>
  useMediaItem(useStacks((state) => state.stacks[id]?.[0] ?? id));

export function useMediaItem(id: string): CanvasMedia | null | undefined {
  const media = useMediaStore((state) => state[id]);
  const unread = media === undefined;
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- reads the pane's bytes from IndexedDB once
  useEffect(() => {
    if (unread) void readMedia(id);
  }, [id, unread]);
  return media;
}
