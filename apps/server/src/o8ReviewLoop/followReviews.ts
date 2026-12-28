import type {
  O8ReviewLoop,
  O8ReviewLoopFollowInput,
  O8ReviewLoopState,
} from "@oper8/contracts/o8ReviewLoop";
import * as Stream from "effect/Stream";

const ended = ({ status }: O8ReviewLoop) => status === "merged" || status === "closed";

/** A change to one review keeps every other one as the same object. */
const same = (left: O8ReviewLoopState, right: O8ReviewLoopState) =>
  left.projects === right.projects &&
  left.ruleOffers === right.ruleOffers &&
  left.loops.length === right.loops.length &&
  left.loops.every((loop, index) => loop === right.loops[index]);

/**
 * The part of the reviews that a client asked for. The whole history grows to megabytes and is
 * sent again on every change, which a phone would pay for each time it opens a chat.
 */
export const followReviews = <E>(
  changes: Stream.Stream<O8ReviewLoopState, E>,
  { open, threadId }: O8ReviewLoopFollowInput,
): Stream.Stream<O8ReviewLoopState, E> => {
  if (open !== true && threadId === undefined) return changes;
  return Stream.suspend(() => {
    // What ends while the client watches stays, so a chat can say that its work went in.
    const watched = new Set<string>();
    const wanted = (loop: O8ReviewLoop) => {
      if (open === true && ended(loop)) return false;
      if (threadId === undefined || loop.reviewerThreadId === threadId) return true;
      if (loop.authorThreadId !== threadId) return false;
      if (!ended(loop)) watched.add(loop.id);
      return watched.has(loop.id);
    };
    return changes.pipe(
      Stream.map((state) => ({ ...state, loops: state.loops.filter(wanted) })),
      Stream.changesWith(same),
    );
  });
};
