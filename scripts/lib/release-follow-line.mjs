// One line appended to every GitHub release body so readers know where
// the next release is announced.
export const RELEASE_FOLLOW_LINE =
  'For updates, follow [marqrainwater on X](https://x.com/marqrainwater).';

export function withReleaseFollowLine(notes) {
  return `${notes}\n\n${RELEASE_FOLLOW_LINE}`;
}
