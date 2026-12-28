import type { AssetResource } from "@oper8/contracts/assets";
import type { EnvironmentId, ThreadId } from "@oper8/contracts/baseSchemas";
import {
  type O8ReviewLoop,
  type O8ReviewPicture,
  type O8ReviewPicturePair,
  o8ReviewPicturesNow,
} from "@oper8/contracts/o8ReviewLoop";
import { useGT } from "gt-react";
import { CameraIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { cn } from "~/lib/utils";
import { useAssetUrls, useAssetUrlState, useShownImageAssetUrlState } from "../../assets/assetUrls";
import { ExpandedImageDialog } from "../chat/ExpandedImageDialog";

interface Taken {
  readonly picture: O8ReviewPicture;
  readonly label: string;
  readonly name: string;
}

const fileOf = (threadId: ThreadId, { path }: O8ReviewPicture): AssetResource => ({
  _tag: "media-file",
  threadId,
  path,
});

/** The sides of a pair that exist, and what each one is called. */
function useSides() {
  const gt = useGT();
  return ({ shows, before, after }: O8ReviewPicturePair): ReadonlyArray<Taken> => {
    const taken = (picture: O8ReviewPicture | null, label: string) =>
      picture === null ? [] : [{ picture, label, name: `${label}: ${shows}` }];
    return [
      ...taken(before, after === null ? gt`Removed` : gt`Before`),
      ...taken(after, before === null ? gt`New` : gt`After`),
    ];
  };
}

function Shot(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly taken: Taken;
  /** Width over height, the same for both sides of a pair. */
  readonly shape: number;
  readonly onOpen: () => void;
}) {
  const { environmentId, taken } = props;
  const gt = useGT();
  const file = fileOf(props.threadId, taken.picture);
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
  readonly threadId: ThreadId;
  readonly taken: ReadonlyArray<Taken>;
  readonly index: number;
  readonly onClose: () => void;
}) {
  const { environmentId, taken } = props;
  const files = taken.map(({ picture }) => fileOf(props.threadId, picture));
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

const shapeOf = ({ width, height }: O8ReviewPicture) => width / height;

/** What a passed change looks like before and after, as its reviewer saw it. */
export function ReviewPictures(props: {
  readonly environmentId: EnvironmentId;
  readonly loop: O8ReviewLoop;
  readonly className?: string;
}) {
  const { environmentId, loop } = props;
  const gt = useGT();
  const sidesOf = useSides();
  const [viewed, setViewed] = useState<number | null>(null);
  const [all, setAll] = useState(false);
  const pictures = o8ReviewPicturesNow(loop);
  const threadId = loop.reviewerThreadId;
  if (pictures === null || threadId === null) return null;
  const { pairs, note, endedAt } = pictures;
  const box = cn("flex flex-col gap-3 text-sm", props.className);
  if (endedAt === null)
    return loop.status === "awaiting-approval" ? (
      <div className={box}>
        <Line>{gt`Pictures of the change are on their way. You don't have to wait for them.`}</Line>
      </div>
    ) : null;
  if (pairs.length === 0)
    return note === null ? null : (
      <div className={box}>
        <Line>{gt`No pictures: ${{ reason: note }}`}</Line>
      </div>
    );
  const shown = pairs.map((pair) => ({ pair, sides: sidesOf(pair) }));
  const taken = shown.flatMap(({ sides }) => sides);
  const rest = pairs.length - 1;
  return (
    <div className={box}>
      {(all ? shown : shown.slice(0, 1)).map(({ pair, sides }) => (
        <div key={sides[0]?.picture.path ?? pair.shows}>
          <p className="mb-1.5 leading-5" dir="auto">
            {pair.shows}
          </p>
          <div className="grid grid-cols-2 gap-2">
            {sides.map((side) => (
              <Shot
                key={side.picture.path}
                environmentId={environmentId}
                threadId={threadId}
                taken={side}
                shape={Math.max(...sides.map(({ picture }) => shapeOf(picture)))}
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
          threadId={threadId}
          taken={taken}
          index={viewed}
          onClose={() => setViewed(null)}
        />
      )}
    </div>
  );
}
