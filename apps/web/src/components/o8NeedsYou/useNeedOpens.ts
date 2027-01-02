import { scopeThreadRef } from "@oper8/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";

import { buildThreadRouteParams } from "../../threadRoutes";
import type { ReviewOpens } from "../o8/O8ReviewsList";

/** Where something that waits leads: its chat or its change. */
export function useNeedOpens(): ReviewOpens {
  const navigate = useNavigate();
  return {
    onOpenThread: (environmentId, threadId) =>
      void navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)),
      }),
    onOpenPullRequest: ({ environmentId, projectId, host, repository, number }) =>
      void navigate({
        to: "/pull-requests",
        search: {
          involvement: "all",
          state: "all",
          repository,
          number,
          selectedHost: host,
          selectedProjectId: projectId,
          selectedEnvironmentId: environmentId,
        },
      }),
  };
}
