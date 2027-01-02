import {
  beginAttachmentAddition,
  endAttachmentAddition,
} from "@oper8/client-runtime/state/attachments";
import { PROVIDER_SEND_TURN_MAX_IMAGE_BYTES } from "@oper8/contracts/chatAttachment";
import { getMessages, msg } from "gt-react";

import { type ComposerImageAttachment, useComposerDraftStore } from "../../composerDraftStore";
import { readResizeImageAttachments } from "../../hooks/useResizeImageAttachments";
import { dispatchSnapShotComposerFocus } from "../../lib/desktopSnapShot";
import { randomUUID } from "../../lib/utils";
import type { CaptureTarget } from "../desktop/SnapShotCoordinator";

/** Adds the movie, which uploads from the message box, and the words behind what is already there. */
export async function putMovieInMessageBox(
  target: CaptureTarget,
  movie: Blob,
  name: string,
  text: string,
): Promise<void> {
  const m = await getMessages();
  const file = new File([movie], `${name}.mp4`, { type: "video/mp4" });
  const addition = beginAttachmentAddition();
  try {
    const store = useComposerDraftStore.getState();
    const { addedIds } = store.addFiles(
      target,
      [
        {
          type: "file",
          id: randomUUID(),
          name: file.name,
          mimeType: file.type,
          sizeBytes: file.size,
          file,
        },
      ],
      { addition, appendReference: true },
    );
    if (addedIds.length === 0) throw new Error(m(msg("Remove an attachment, then try again.")));
    addWords(target, text);
  } finally {
    endAttachmentAddition(addition);
  }
  dispatchSnapShotComposerFocus();
}

function addWords(target: CaptureTarget, text: string) {
  if (!text) return;
  const store = useComposerDraftStore.getState();
  const before = store.getComposerDraft(target)?.prompt.trimEnd();
  store.setPrompt(target, before ? `${before}\n\n${text}` : text);
}

/** Adds the pictures and the words behind whatever is already in the chat's message box. */
export async function putInMessageBox(
  target: CaptureTarget,
  pictures: ReadonlyArray<Uint8Array<ArrayBuffer>>,
  pictureName: string,
  text: string,
): Promise<void> {
  const m = await getMessages();
  const { compressImageToByteLimit, readFileAsDataUrl } =
    await import("../../lib/imageCompression");
  const addition = beginAttachmentAddition();
  const add = async () => {
    const images: Array<ComposerImageAttachment> = [];
    for (const [index, picture] of pictures.entries()) {
      const drawn = new File([picture], `${pictureName}-${index + 1}.png`, { type: "image/png" });
      const fitted = await compressImageToByteLimit(drawn, PROVIDER_SEND_TURN_MAX_IMAGE_BYTES, {
        resize: readResizeImageAttachments(),
      });
      if (!fitted.ok) throw new Error(m(msg("A picture of the screen is too large to attach.")));
      const { file } = fitted;
      images.push({
        type: "image",
        id: randomUUID(),
        name: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        previewUrl: await readFileAsDataUrl(file),
        file,
      });
    }
    const store = useComposerDraftStore.getState();
    const accepted = store.addImages(target, images, { addition });
    if (accepted.length < images.length)
      throw new Error(m(msg("Remove an attachment, then try again.")));
    addWords(target, text);
    await store.appendPersistedAttachments(
      target,
      images,
      images.map(({ id, name, mimeType, sizeBytes, previewUrl }) => ({
        id,
        name,
        mimeType,
        sizeBytes,
        dataUrl: previewUrl,
      })),
    );
  };
  await add().finally(() => endAttachmentAddition(addition));
  dispatchSnapShotComposerFocus();
}

/** Presses Send in the open chat, so queueing, checks and errors stay the message box's own. */
export function sendMessageBox() {
  requestAnimationFrame(() =>
    document.querySelector<HTMLFormElement>('[data-chat-composer-form="true"]')?.requestSubmit(),
  );
}
