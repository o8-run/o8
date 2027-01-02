import { msg, part, plural } from "gt-i18n";
import type { M } from "gt-i18n";

import type { ChangeFold, ChangeNote, FileHeadline, SignatureChange } from "./changeStory.ts";

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const APART = " · ";

function movedWords(
  count: number,
  what: Extract<ChangeFold["what"], { readonly kind: "moved" }>,
  resolve: M,
) {
  const { direction, line, lost, reindented } = what;
  const file = baseName(what.path);
  const words = [
    direction === "from"
      ? line === null
        ? msg`${{ count }} lines moved here from ${{ file }}`
        : msg`${{ count }} lines moved here from line ${{ line }}`
      : line === null
        ? msg`${{ count }} lines moved to ${{ file }}`
        : msg`${{ count }} lines moved to line ${{ line }}`,
    ...(reindented ? [msg("Indentation changed")] : []),
    ...(lost > 0
      ? [
          msg`${plural(
            { count: lost },
            {
              one: part`${{ count: lost }} line was removed on the way`,
              other: part`${{ count: lost }} lines were removed on the way`,
            },
          )}`,
        ]
      : []),
  ];
  return words.map((word) => resolve(word)).join(APART);
}

/** What happened to lines that were left out. */
export function foldWords({ lines: count, what }: ChangeFold, resolve: M): string {
  switch (what.kind) {
    case "moved":
      return movedWords(count, what, resolve);
    case "renamed":
      return what.names
        .map(({ from, to, places }) =>
          resolve(
            places > 1
              ? msg`Renamed ${{ from }} to ${{ to }}, in ${{ count: places }} places`
              : msg`Renamed ${{ from }} to ${{ to }}`,
          ),
        )
        .join(APART);
    case "spacing":
      return resolve(
        count > 1 ? msg`Only spacing changed, in ${{ count }} lines` : msg("Only spacing changed"),
      );
    case "comments":
      return resolve(
        count > 1
          ? msg`Only comments changed, in ${{ count }} lines`
          : msg("Only comments changed"),
      );
  }
}

function signatureWords(change: SignatureChange, resolve: M) {
  const { name, added, dropped, renamed, altered, reordered, gives } = change;
  const list = (names: ReadonlyArray<string>) => names.join(", ");
  const words = [
    ...(added.length > 0 ? [msg`now also takes ${{ names: list(added) }}`] : []),
    ...(dropped.length > 0 ? [msg`no longer takes ${{ names: list(dropped) }}`] : []),
    ...renamed.map(({ from, to }) => msg`${{ from }} is now called ${{ to }}`),
    ...(altered.length > 0 ? [msg`takes ${{ names: list(altered) }} in another form`] : []),
    ...(reordered ? [msg("takes the same things in another order")] : []),
    ...(gives ? [msg`gives back ${{ to: gives.to }} instead of ${{ from: gives.from }}`] : []),
  ];
  return `${name}: ${words.map((word) => resolve(word)).join(APART)}`;
}

/** What is said about lines that stay. */
export function noteWords(note: ChangeNote, resolve: M): string {
  return note.kind === "signature"
    ? signatureWords(note.change, resolve)
    : resolve(msg`Split into ${{ files: note.paths.map(baseName).join(", ") }}`);
}

/** How many real changes a file has, or the one thing that happened to it. */
export function headlineWords(headline: FileHeadline, resolve: M): string {
  if (headline.kind === "real") {
    const { count } = headline;
    return resolve(
      msg`${plural(
        { count },
        {
          one: part`${{ count }} real change`,
          other: part`${{ count }} real changes`,
        },
      )}`,
    );
  }
  switch (headline.what) {
    case "moved":
      return resolve(msg("Only moved"));
    case "renamed":
      return resolve(msg("Only renamed"));
    case "spacing":
      return resolve(msg("Only spacing changed"));
    case "comments":
      return resolve(msg("Only comments changed"));
    case null:
      return resolve(msg("No real changes"));
  }
}
