const AROUND_IT = new Set(
  "ok okay alright right well great perfect cool nice thanks thank you so much very that's thats that is all it for now then symon simon and i'm im done have a good one".split(
    " ",
  ),
);
const FAREWELL =
  /^(good ?bye|bye( bye)*|by (symon|simon)|good ?night|hang up|end (the |this )?call|(see|talk to|speak to) (you|ya)( (later|soon|tomorrow))?|talk (later|soon))$/;

/**
 * Whether these words only say goodbye, "Okay, thanks, bye Symon", so a call without a screen can
 * be ended by voice. "Say bye to Lisl" asks him for something and is not one.
 */
export function isGoodbye(said: string): boolean {
  const words = said
    .toLowerCase()
    .replaceAll("’", "'")
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
  for (let from = 0; from < words.length; from++) {
    for (let to = words.length; to > from; to--) {
      if (
        FAREWELL.test(words.slice(from, to).join(" ")) &&
        [...words.slice(0, from), ...words.slice(to)].every((word) => AROUND_IT.has(word))
      )
        return true;
    }
  }
  return false;
}
