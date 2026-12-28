import { createFileRoute } from "@tanstack/react-router";

import { NeedsYouPage } from "../components/o8NeedsYou/NeedsYouPage";

export const Route = createFileRoute("/_chat/needs-you")({
  component: NeedsYouPage,
});
