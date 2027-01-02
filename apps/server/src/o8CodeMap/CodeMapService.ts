/**
 * oper8's map of the code. A project is read while someone looks at its map and for a while after;
 * agents' work and a new visit are what make it look again.
 */
import { ProjectId, ThreadId } from "@oper8/contracts/baseSchemas";
import {
  type O8CodeMapChangeInput,
  type O8CodeMapChat,
  O8CodeMapError,
  type O8CodeMapInput,
  type O8CodeMapView,
} from "@oper8/contracts/o8CodeMap";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as RcMap from "effect/RcMap";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as ServerConfig from "../config.ts";
import { makeJsonStore } from "../o8/jsonStore.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectService from "../project/ProjectService.ts";
import {
  ARRANGEMENTS_FILE,
  arrangementOf,
  changeMap,
  inProject,
  SavedMaps,
  UNTOUCHED,
  type Working,
  workersOn,
} from "./codeMapRules.ts";
import { type Known, makeCodeReader } from "./codeReader.ts";
import { parentOf } from "./codeIndex.ts";
import { type CodeTree, type CodeView, viewOf } from "./codeView.ts";

export class CodeMapService extends Context.Service<
  CodeMapService,
  {
    readonly subscribe: (input: O8CodeMapInput) => Stream.Stream<O8CodeMapView, O8CodeMapError>;
    readonly chats: (
      input: O8CodeMapInput,
    ) => Effect.Effect<{ readonly chats: ReadonlyArray<O8CodeMapChat> }, O8CodeMapError>;
    readonly change: (input: O8CodeMapChangeInput) => Effect.Effect<{}, O8CodeMapError>;
  }
>()("oper8/o8CodeMap/CodeMapService") {}

const refuse = (message: string) => new O8CodeMapError({ message });

/** An agent changes many files in a row, and each look asks git. */
const LOOK_EVERY = "2 seconds";
const KEEP_FOR = "10 minutes";
const MOST_CHATS = 12;
/** A turn each, the newest first: enough to know who worked where lately. */
const TURNS_BACK = 3000;

const NOTHING: Pick<CodeView, "trail" | "areas" | "links" | "lines" | "files"> = {
  trail: [],
  areas: [],
  links: [],
  lines: 0,
  files: 0,
};

/** One reading of the code, with the folders already drawn from it. */
interface Reading {
  readonly tree: CodeTree;
  readonly views: Map<string, CodeView>;
}

/** The folder asked for, or the nearest one above it that is still there. */
function lookAt({ tree, views }: Reading, asked: string): CodeView | null {
  for (let path = asked; ; path = parentOf(path)) {
    const view = views.get(path) ?? viewOf(tree, path);
    if (view) {
      views.set(path, view);
      return view;
    }
    if (path === "") return null;
  }
}

const make = Effect.gen(function* () {
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  const sql = yield* SqlClient.SqlClient;
  const projects = yield* ProjectService.ProjectService;
  const engine = yield* Orchestrator.OrchestratorV2;
  const reader = yield* makeCodeReader(path.join(stateDir, "o8-code-maps"));
  const store = yield* makeJsonStore<SavedMaps, unknown>({
    stateDir,
    fileName: ARRANGEMENTS_FILE,
    schema: SavedMaps,
    empty: { projects: {} },
  });

  const rootOf = Effect.fn("O8CodeMap.rootOf")(function* (projectId: ProjectId) {
    const project = yield* projects
      .getById(projectId)
      .pipe(Effect.mapError(() => refuse("This project could not be read.")));
    if (Option.isNone(project)) return yield* refuse("This project is no longer here.");
    return project.value.workspaceRoot;
  });

  /** The files each chat that is working now has changed in this turn. */
  const workingIn = Effect.fn("O8CodeMap.workingIn")(function* (
    projectId: ProjectId,
    root: string,
  ) {
    const rows = yield* sql<{
      readonly threadId: string;
      readonly title: string;
      readonly checkout: string | null;
      readonly file: string;
    }>`
      SELECT DISTINCT
        thread.thread_id AS "threadId",
        thread.title AS "title",
        json_extract(thread.payload_json, '$.worktreePath') AS "checkout",
        COALESCE(
          json_extract(change.value, '$.path'),
          json_extract(item.payload_json, '$.fileName')
        ) AS "file"
      FROM orchestration_v2_projection_threads AS thread
      JOIN orchestration_v2_projection_runs AS run
        ON run.thread_id = thread.thread_id AND run.status IN ('starting', 'running', 'waiting')
      JOIN orchestration_v2_projection_turn_items AS item
        ON item.run_id = run.run_id AND item.type = 'file_change'
      LEFT JOIN json_each(item.payload_json, '$.changes') AS change
      WHERE thread.project_id = ${projectId} AND thread.deleted_at IS NULL
    `;
    const chats = new Map<string, { title: string; files: Array<string> }>();
    for (const row of rows) {
      const file = inProject(row.file, [row.checkout, root]);
      if (file === null) continue;
      const chat = chats.get(row.threadId);
      if (chat) chat.files.push(file);
      else chats.set(row.threadId, { title: row.title, files: [file] });
    }
    return Array.from(chats, ([threadId, chat]): Working => ({
      threadId: ThreadId.make(threadId),
      ...chat,
    }));
  });

  const open = Effect.fn("O8CodeMap.open")(function* (projectId: ProjectId) {
    const root = yield* rootOf(projectId);
    const reading = yield* SubscriptionRef.make<Reading | null>(null);
    const working = yield* SubscriptionRef.make<ReadonlyArray<Working>>([]);
    const looks = yield* Queue.sliding<void>(1);
    let known: Known = yield* reader.recall(projectId);

    const show = Effect.fnUntraced(function* (files: Known) {
      const tree = yield* reader.draw(files);
      yield* SubscriptionRef.set(reading, { tree, views: new Map() });
    });
    const readCode = Effect.gen(function* () {
      const now = yield* reader.read(root, known);
      if (now === known && (yield* SubscriptionRef.get(reading)) !== null) return;
      yield* show(now);
      known = now;
      yield* reader.keep(projectId, now);
    });
    const readWork = Effect.flatMap(workingIn(projectId, root), (now) =>
      SubscriptionRef.set(working, now),
    );
    const logged = <E, R>(effect: Effect.Effect<void, E, R>) =>
      effect.pipe(
        Effect.catchCause((cause) => Effect.logWarning("oper8 code map could not look", { cause })),
      );

    yield* Effect.gen(function* () {
      if (known.size > 0) yield* logged(show(known));
      return yield* Effect.forever(
        Queue.take(looks).pipe(
          Effect.andThen(Effect.all([logged(readWork), logged(readCode)], { concurrency: 2 })),
          Effect.andThen(Effect.sleep(LOOK_EVERY)),
        ),
      );
    }).pipe(Effect.forkScoped);
    yield* engine.streamReactorEvents("withTurnItems").pipe(
      Stream.filter(
        (event) =>
          event.type === "run.updated" ||
          (event.type === "turn-item.updated" && event.payload.type === "file_change"),
      ),
      Stream.runForEach(() => Queue.offer(looks, undefined)),
      Effect.catchCause((cause) =>
        Effect.logWarning("oper8 code map stopped following the chats", { cause }),
      ),
      Effect.forkScoped,
    );
    return { reading, working, look: Queue.offer(looks, undefined) };
  });

  const maps = yield* RcMap.make({ lookup: open, idleTimeToLive: KEEP_FOR });

  const subscribe: CodeMapService["Service"]["subscribe"] = ({ projectId, path: asked }) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const map = yield* RcMap.get(maps, projectId);
        yield* map.look;
        return Stream.zipLatestAll(
          SubscriptionRef.changes(map.reading),
          SubscriptionRef.changes(map.working),
          store.changes.pipe(
            Stream.map((state) => state.projects[projectId] ?? UNTOUCHED),
            Stream.changes,
          ),
        ).pipe(
          Stream.map(([reading, working, saved]): O8CodeMapView => {
            const view = reading === null ? null : lookAt(reading, asked);
            return {
              ...(view ?? { ...NOTHING, path: asked }),
              workers: view === null ? [] : workersOn(view, working),
              arrangement: arrangementOf(saved, view?.path ?? asked),
              reading: view === null,
            };
          }),
        );
      }),
    );

  const chats: CodeMapService["Service"]["chats"] = Effect.fn("O8CodeMap.chats")(
    function* ({ projectId, path: part }) {
      // Every folder of a family starts the same way, and every file of a folder does too.
      const start = part.endsWith("-*") ? part.slice(0, -1) : part === "" ? "" : `${part}/`;
      const rows = yield* sql<{
        readonly threadId: string;
        readonly title: string;
        readonly files: number;
        readonly at: string;
      }>`
        SELECT
          turn.thread_id AS "threadId",
          thread.title AS "title",
          COUNT(DISTINCT json_extract(file.value, '$.path')) AS "files",
          MAX(turn.captured_at) AS "at"
        FROM (
          SELECT checkpoint.thread_id, checkpoint.captured_at, checkpoint.payload_json
          FROM orchestration_v2_projection_checkpoints AS checkpoint
          JOIN orchestration_v2_projection_threads AS owner
            ON owner.thread_id = checkpoint.thread_id
          WHERE owner.project_id = ${projectId}
            AND owner.deleted_at IS NULL
            AND checkpoint.status = 'ready'
          ORDER BY checkpoint.captured_at DESC
          LIMIT ${TURNS_BACK}
        ) AS turn
        JOIN orchestration_v2_projection_threads AS thread ON thread.thread_id = turn.thread_id
        JOIN json_each(turn.payload_json, '$.files') AS file
        WHERE json_extract(file.value, '$.path') = ${part}
          OR substr(json_extract(file.value, '$.path'), 1, ${start.length}) = ${start}
        GROUP BY turn.thread_id
        ORDER BY MAX(turn.captured_at) DESC
        LIMIT ${MOST_CHATS}
      `;
      return {
        chats: rows.map(({ threadId, ...chat }) => ({
          threadId: ThreadId.make(threadId),
          ...chat,
        })),
      };
    },
    Effect.mapError(() => refuse("The chats could not be read.")),
  );

  const change: CodeMapService["Service"]["change"] = Effect.fn("O8CodeMap.change")(
    function* ({ projectId, change: made }) {
      yield* store.modify((state) =>
        Effect.succeed({
          projects: {
            ...state.projects,
            [projectId]: changeMap(state.projects[projectId] ?? UNTOUCHED, made),
          },
        }),
      );
      return {};
    },
    Effect.mapError(() => refuse("The map could not be saved.")),
  );

  return CodeMapService.of({ subscribe, chats, change });
});

export const layer = Layer.effect(CodeMapService, make);
