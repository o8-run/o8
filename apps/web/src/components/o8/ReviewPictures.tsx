import { describeO8Pictures, type O8PictureSide } from "@oper8/client-runtime/o8-reviews";
import type { EnvironmentId } from "@oper8/contracts/baseSchemas";
import type { O8ReviewLoop } from "@oper8/contracts/o8ReviewLoop";
import { useGT } from "gt-react";
import { CameraIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { cn } from "~/lib/utils";
import { useAssetUrls, useAssetUrlState, useShownImageAssetUrlState } from "../../assets/assetUrls";
import { ExpandedImageDialog } from "../chat/ExpandedImageDialog";

interface Taken {
  readonly file: O8PictureSide["file"];
  readonly label: string;
  readonly name: string;
}

function useSideLabel() {
  const gt = useGT();
  return (side: O8PictureSide["side"]) => {
    switch (side) {
      case "before":
        return gt`Before`;
      case "after":
        return gt`After`;
      case "removed":
        return gt`Removed`;
      case "new":
        return gt`New`;
    }
  };
}

function Shot(props: {
  readonly environmentId: EnvironmentId;
  readonly taken: Taken;
  /** Width over height, the same for both sides of a pair. */
  readonly shape: number;
  readonly onOpen: () => void;
}) {
  const { environmentId, taken } = props;
  const gt = useGT();
  const { file } = taken;
  const asset = useShownImageAssetUrlState(
    environmentId,
    file,
    useAssetUrlState(environmentId, file),
  );
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const url = asset._tag === "Success" ? asset.url : null;
  const failed = asset._tag === "Failure" || (url !== null && url === failedUrl);
  return (
    <figure className="min-w-0">
      <button
        type="button"
        aria-label={gt`Enlarge ${{ picture: taken.name }}`}
        disabled={url === null || failed}
        className="flex max-h-60 w-full items-center justify-center overflow-hidden rounded-md border border-border bg-muted/50 enabled:cursor-zoom-in"
        style={{ aspectRatio: props.shape }}
        onClick={props.onOpen}
      >
        {failed ? (
          <span className="px-3 text-xs text-muted-foreground">{gt`Unable to load image.`}</span>
        ) : url === null ? null : (
          <img
            src={url}
            alt=""
            draggable={false}
            className="size-full object-cover object-top"
            onError={() => setFailedUrl(url)}
          />
        )}
      </button>
      <figcaption className="mt-1 text-xs text-muted-foreground">{taken.label}</figcaption>
    </figure>
  );
}

function Viewer(props: {
  readonly environmentId: EnvironmentId;
  readonly taken: ReadonlyArray<Taken>;
  readonly index: number;
  readonly onClose: () => void;
}) {
  const { environmentId, taken } = props;
  const files = taken.map(({ file }) => file);
  const urls = useAssetUrls(environmentId, files);
  return (
    <ExpandedImageDialog
      preview={{
        index: props.index,
        images: taken.map(({ name }, index) => {
          const src = urls[index] ?? null;
          return {
            src,
            name,
            mimeType: "image/png",
            actionsSource: {
              kind: "image",
              name,
              src,
              asset: { environmentId, resource: files[index]! },
            },
          };
        }),
      }}
      onClose={props.onClose}
    />
  );
}

function Line(props: { readonly children: ReactNode }) {
  return (
    <p className="flex gap-2 leading-5 text-muted-foreground">
      <CameraIcon aria-hidden className="mt-0.75 size-3.5 shrink-0" />
      <span className="min-w-0 break-words" dir="auto">
        {props.children}
      </span>
    </p>
  );
}

/** What a passed change looks like before and after, as its reviewer saw it. */
export function ReviewPictures(props: {
  readonly environmentId: EnvironmentId;
  readonly loop: O8ReviewLoop;
  readonly className?: string;
}) {
  const { environmentId, loop } = props;
  const gt = useGT();
  const labelOf = useSideLabel();
  const [viewed, setViewed] = useState<number | null>(null);
  const [all, setAll] = useState(false);
  const pictures = describeO8Pictures(loop);
  if (pictures === null) return null;
  const box = cn("flex flex-col gap-3 text-sm", props.className);
  if (pictures.state === "taking")
    return (
      <div className={box}>
        <Line>{gt`Pictures of the change are on their way. You don't have to wait for them.`}</Line>
      </div>
    );
  if (pictures.state === "none")
    return (
      <div className={box}>
        <Line>{gt`No pictures: ${{ reason: pictures.why }}`}</Line>
      </div>
    );
  const { pairs, note } = pictures;
  const shown = pairs.map((pair) => ({
    pair,
    sides: pair.sides.map(({ side, file }): Taken => {
      const label = labelOf(side);
      return { file, label, name: `${label}: ${pair.shows}` };
    }),
  }));
  const taken = shown.flatMap(({ sides }) => sides);
  const rest = pairs.length - 1;
  return (
    <div className={box}>
      {(all ? shown : shown.slice(0, 1)).map(({ pair, sides }) => (
        <div key={sides[0]?.file.path ?? pair.shows}>
          <p className="mb-1.5 leading-5" dir="auto">
            {pair.shows}
          </p>
          <div className="grid grid-cols-2 gap-2">
            {sides.map((side) => (
              <Shot
                key={side.file.path}
                environmentId={environmentId}
                taken={side}
                shape={pair.shape}
                onOpen={() => setViewed(taken.indexOf(side))}
              />
            ))}
          </div>
        </div>
      ))}
      {all || rest === 0 ? null : (
        <button
          type="button"
          className="cursor-pointer self-start text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          onClick={() => setAll(true)}
        >
          {gt`Show ${{ count: rest }} more`}
        </button>
      )}
      {note === null ? null : (
        <p className="text-xs leading-4 text-muted-foreground" dir="auto">
          {note}
        </p>
      )}
      {viewed === null ? null : (
        <Viewer
          environmentId={environmentId}
          taken={taken}
          index={viewed}
          onClose={() => setViewed(null)}
        />
      )}
    </div>
  );
}
