import { useAtomValue } from "@effect/atom-react";
import type { ScopedThreadRef } from "@oper8/contracts/environment";
import type { O8CanvasRequest } from "@oper8/contracts/o8Canvas";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useEffectEvent } from "react";

import { randomUUID } from "../../lib/utils";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { o8Canvas } from "../../state/o8Canvas";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useGround } from "./canvasGround";
import { useOpenLayout } from "./layoutActions";
import { useSavedLayouts } from "./savedLayouts";
import { type Canvas, act, describeLayout, describePanes } from "./canvasActions";

const HOST_ID = randomUUID();
/** The last request handled: a remount sees the same one again. */
let handled: string | null = null;

interface Props {
  readonly threadRef: ScopedThreadRef | null;
  readonly mainKey: string | null;
}

/** Lets agents arrange the canvas in this window through the `o8_canvas` tool. */
export function O8CanvasControl(props: Props) {
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const environmentId = props.threadRef?.environmentId ?? primaryEnvironmentId;
  return environmentId === null ? null : (
    <Control key={environmentId} environmentId={environmentId} {...props} />
  );
}

function Control(props: Pick<Canvas, "environmentId" | "mainKey"> & Pick<Props, "threadRef">) {
  const { environmentId, mainKey, threadRef } = props;
  const navigate = useNavigate();
  const openLayout = useOpenLayout();
  const allowed = useAtomValue(o8Canvas.respond.permissionAtom(environmentId));
  const focus = useAtomCommand(o8Canvas.focus, {
    label: "oper8 canvas focus",
    reportFailure: false,
  });
  const respond = useAtomCommand(o8Canvas.respond, "oper8 canvas respond");
  const request = useEnvironmentQuery(
    allowed ? o8Canvas.requests({ environmentId, input: { hostId: HOST_ID } }) : null,
  ).data;

  // A layout can change the open chat while a request is carried out.
  const now = useEffectEvent(() => ({ environmentId, mainKey }));
  const answer = useEffectEvent(async ({ requestId, threadId, action }: O8CanvasRequest) => {
    if (requestId === handled) return;
    handled = requestId;
    const error = await act(
      {
        environmentId,
        mainKey,
        openLayout: (layout) => openLayout(layout, threadRef),
        openThread: (ref) =>
          navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) }),
      },
      threadId,
      action,
    );
    await respond({
      environmentId,
      input: {
        requestId,
        result: {
          error,
          layout: describeLayout(),
          backdrop: useGround.getState().ground,
          saved: useSavedLayouts.getState().layouts.map(({ name }) => name),
          panes: describePanes(now()),
        },
      },
    });
  });
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- carries out a request pushed by the server and answers it
  useEffect(() => {
    if (request) void answer(request);
  }, [request]);

  const used = useEffectEvent(() => {
    if (allowed) void focus({ environmentId, input: { hostId: HOST_ID } });
  });
  // oxlint-disable-next-line oper8/no-unreasoned-state-sync -- follows the browser window's focus, so agents reach the window in use
  useEffect(() => {
    const onFocus = () => used();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);
  return null;
}
