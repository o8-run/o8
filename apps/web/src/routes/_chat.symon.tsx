import { createFileRoute } from "@tanstack/react-router";

import { SymonPage } from "../components/symon/SymonPage";

export const Route = createFileRoute("/_chat/symon")({
  component: SymonPage,
});
