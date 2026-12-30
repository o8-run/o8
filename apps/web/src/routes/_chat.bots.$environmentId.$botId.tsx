import { EnvironmentId } from "@oper8/contracts/baseSchemas";
import { O8BotId } from "@oper8/contracts/o8Bots";
import { createFileRoute } from "@tanstack/react-router";

import { BotPage } from "../components/o8Bots/BotPage";

function BotRoute() {
  const { environmentId, botId } = Route.useParams();
  return (
    <BotPage
      key={`${environmentId}:${botId}`}
      environmentId={EnvironmentId.make(environmentId)}
      botId={O8BotId.make(botId)}
    />
  );
}

export const Route = createFileRoute("/_chat/bots/$environmentId/$botId")({
  component: BotRoute,
});
