import { createFileRoute } from "@tanstack/react-router";
import { O8SettingsPanel } from "../components/o8/O8SettingsPanel";

export const Route = createFileRoute("/_chat/settings/o8")({ component: O8SettingsPanel });
