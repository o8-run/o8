import {
  SymonCallFailed,
  type SymonCallFailure,
  type SymonCallLine,
} from "@oper8/client-runtime/voice-input";
import type { EnvironmentSymonLiveSession } from "@oper8/contracts/speech";

import { chooseRecordingMicrophone } from "../../speech/browserMicrophones";
import { requestMicrophone } from "../../speech/requestMicrophone";

const ANSWER_MOST_MS = 15_000;

export async function openCallMicrophone(): Promise<MediaStream> {
  try {
    return await requestMicrophone(await chooseRecordingMicrophone());
  } catch {
    throw new SymonCallFailed({ reason: "microphone" });
  }
}

/** A live call: sound goes between this computer and OpenAI directly. */
export async function openSymonLiveLine(input: {
  readonly session: typeof EnvironmentSymonLiveSession.Type;
  readonly onOpen: () => void;
  readonly onEvent: (event: Record<string, unknown>) => void;
  readonly onFail: (reason: SymonCallFailure) => void;
}): Promise<SymonCallLine> {
  const microphone = await openCallMicrophone();
  const peer = new RTCPeerConnection();
  const channel = peer.createDataChannel("oai-events");
  const speaker = new Audio();
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    channel.close();
    peer.close();
    for (const track of microphone.getTracks()) track.stop();
    speaker.srcObject = null;
  };
  const drop = () => {
    if (!closed) input.onFail("dropped");
  };

  peer.addEventListener("track", ({ streams }) => {
    speaker.srcObject = streams[0] ?? null;
    void speaker.play().catch(() => undefined);
  });
  peer.addEventListener("connectionstatechange", () => {
    if (peer.connectionState === "failed") drop();
  });
  channel.addEventListener("open", input.onOpen);
  channel.addEventListener("close", drop);
  channel.addEventListener("message", ({ data }: MessageEvent<string>) => {
    if (closed) return;
    try {
      input.onEvent(JSON.parse(data) as Record<string, unknown>);
    } catch {
      // Not an event.
    }
  });

  try {
    for (const track of microphone.getTracks()) {
      peer.addTrack(track, microphone);
      track.addEventListener("ended", () => {
        if (!closed) input.onFail("microphone");
      });
    }
    await peer.setLocalDescription();
    const answer = await fetch(
      `${input.session.callsUrl}?model=${encodeURIComponent(input.session.model)}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${input.session.clientSecret}`,
          "Content-Type": "application/sdp",
        },
        body: peer.localDescription?.sdp ?? "",
        signal: AbortSignal.timeout(ANSWER_MOST_MS),
      },
    );
    if (!answer.ok) throw new Error(`OpenAI did not take the call (${answer.status}).`);
    await peer.setRemoteDescription({ type: "answer", sdp: await answer.text() });
  } catch (error) {
    close();
    throw error;
  }

  return {
    send: (event) => {
      if (channel.readyState === "open") channel.send(JSON.stringify(event));
    },
    levels: async () => {
      if (closed) return null;
      let mic = 0;
      let symon = 0;
      for (const report of (await peer.getStats()).values()) {
        const { type, audioLevel } = report as { type: string; audioLevel?: number };
        if (audioLevel === undefined) continue;
        if (type === "media-source") mic = Math.max(mic, audioLevel);
        else if (type === "inbound-rtp") symon = Math.max(symon, audioLevel);
      }
      return { mic, symon };
    },
    setMicEnabled: (enabled) => {
      for (const track of microphone.getTracks()) track.enabled = enabled;
    },
    close,
  };
}
