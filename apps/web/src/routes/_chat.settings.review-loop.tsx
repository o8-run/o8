import { createFileRoute } from "@tanstack/react-router";

import { O8SettingsPage } from "../components/o8/O8SettingsPage";

export const Route = createFileRoute("/_chat/settings/review-loop")({
  component: () => <O8SettingsPage page="/settings/review-loop" />,
});
