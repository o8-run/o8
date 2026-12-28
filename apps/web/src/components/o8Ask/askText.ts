import type { O8Ask, O8AskReach } from "@oper8/contracts/o8Ask";
import { useGT } from "gt-react";

/** The answers as the server knows them; what people read is translated. */
const ALLOW = "Allow this once";
const NOT_NOW = "Not now";

export function useAskWords() {
  const gt = useGT();
  return {
    reach: (reach: O8AskReach) => {
      switch (reach) {
        case "here":
          return gt`Stays on this computer`;
        case "outside":
          return gt`Leaves this computer`;
        case "access":
          return gt`Lets someone in`;
        case "spend":
          return gt`Costs money`;
      }
    },
    answer: (label: string) =>
      label === ALLOW ? gt`Allow this once` : label === NOT_NOW ? gt`Not now` : label,
    answerHelp: (label: string) =>
      label === ALLOW
        ? gt`This one action, one time.`
        : label === NOT_NOW
          ? gt`The agent leaves it.`
          : null,
    /** What came of an ask that no longer waits. */
    outcome: ({ status, answeredIn, withoutCard, reply, result }: O8Ask) => {
      if (withoutCard === true && status === "allowed") {
        return gt`Can be undone, so it went ahead. The agent has not said what came of it.`;
      }
      if (withoutCard === true && status === "closed") {
        return result ?? gt`The agent never said what came of it.`;
      }
      switch (status) {
        case "waiting":
        case "allowed":
          return gt`You allowed it. The agent has not said what came of it.`;
        case "replied":
          return gt`You answered: ${{ reply: reply ?? "" }}`;
        case "refused":
          return gt`You said not now.`;
        case "undoing":
          return gt`The agent is undoing it.`;
        case "closed":
          return result ?? gt`Closed without an answer.`;
        case "done":
        case "failed":
        case "undone":
          return answeredIn === "chat"
            ? gt`${{ result: result ?? "" }} The agent says you allowed it in the chat.`
            : (result ?? "");
      }
    },
  };
}
