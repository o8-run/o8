/**
 * oper8's map of the code: a project's parts as blocks, who uses whom, where agents are working,
 * and how the person laid it out. The server draws it up by rule from the files, one folder at a
 * time, so what goes over the wire stays small however large the project is.
 */
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  EnvironmentAuthorizationError,
} from "./auth.ts";
import {
  IsoDateTime,
  NonNegativeInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";

/** From the project's folder. `packages/provider-*` stands for every folder that starts so. */
const PartPath = Schema.String.check(Schema.isMaxLength(4096));

export const O8CodeMapPart = Schema.Struct({
  path: PartPath,
  name: Schema.String,
  kind: Schema.Literals(["folder", "family", "file"]),
  lines: NonNegativeInt,
  files: NonNegativeInt,
  /** How many folders a family has. */
  parts: Schema.optionalKey(NonNegativeInt),
  /** Its largest parts, to show what it holds before anyone goes in. */
  inside: Schema.Array(
    Schema.Struct({ path: PartPath, name: Schema.String, lines: NonNegativeInt }),
  ),
  about: Schema.optionalKey(Schema.String),
  /** The files that go with this one, such as its tests. */
  with: Schema.optionalKey(Schema.Array(PartPath)),
});
export type O8CodeMapPart = typeof O8CodeMapPart.Type;

export const O8CodeMapArea = Schema.Struct({
  path: PartPath,
  kind: Schema.Literals(["folder", "main", "files", "rest"]),
  name: Schema.String,
  parts: Schema.Array(O8CodeMapPart),
  /** How many smaller parts are not shown. */
  more: Schema.optionalKey(NonNegativeInt),
});
export type O8CodeMapArea = typeof O8CodeMapArea.Type;

/** How many files of one part use another. */
export const O8CodeMapLink = Schema.Struct({
  from: PartPath,
  to: PartPath,
  files: NonNegativeInt,
});
export type O8CodeMapLink = typeof O8CodeMapLink.Type;

export const O8CodeMapStep = Schema.Struct({ path: PartPath, name: Schema.String });
export type O8CodeMapStep = typeof O8CodeMapStep.Type;

/** A chat whose agent is working, by the files it changed since it was last asked something. */
export const O8CodeMapWorker = Schema.Struct({
  threadId: ThreadId,
  title: Schema.String,
  /** The parts shown, and the ones inside them, that it changed. Empty when it works elsewhere. */
  parts: Schema.Array(PartPath),
  files: NonNegativeInt,
});
export type O8CodeMapWorker = typeof O8CodeMapWorker.Type;

export const O8CodeMapPlace = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  w: Schema.Finite,
  h: Schema.Finite,
  /** The area it was dropped on. Empty when it stands by itself. */
  area: Schema.NullOr(PartPath),
});
export type O8CodeMapPlace = typeof O8CodeMapPlace.Type;

const PartName = TrimmedNonEmptyString.check(Schema.isMaxLength(60));

/** What the person changed, for everyone who opens this project's map. */
export const O8CodeMapArrangement = Schema.Struct({
  /** By part, once anything in this folder was moved. */
  places: Schema.Record(Schema.String, O8CodeMapPlace),
  names: Schema.Record(Schema.String, PartName),
  tucked: Schema.Array(Schema.Struct({ path: PartPath, name: Schema.String })),
});
export type O8CodeMapArrangement = typeof O8CodeMapArrangement.Type;

export const O8CodeMapView = Schema.Struct({
  path: PartPath,
  /** The folders on the way here, this one last. */
  trail: Schema.Array(O8CodeMapStep),
  areas: Schema.Array(O8CodeMapArea),
  /** The strongest first. */
  links: Schema.Array(O8CodeMapLink),
  lines: NonNegativeInt,
  files: NonNegativeInt,
  workers: Schema.Array(O8CodeMapWorker),
  arrangement: O8CodeMapArrangement,
  /** The code is being read for the first time, so there is nothing to show yet. */
  reading: Schema.Boolean,
});
export type O8CodeMapView = typeof O8CodeMapView.Type;

export const O8CodeMapChat = Schema.Struct({
  threadId: ThreadId,
  title: Schema.String,
  /** How many files of the part it changed, and when it last did. */
  files: NonNegativeInt,
  at: IsoDateTime,
});
export type O8CodeMapChat = typeof O8CodeMapChat.Type;

export const O8CodeMapChange = Schema.Union([
  /** Where every block of a folder lies, saved whole so the rest stays put when one is moved. */
  Schema.TaggedStruct("place", {
    path: PartPath,
    places: Schema.Record(PartPath, O8CodeMapPlace).check(Schema.isMaxProperties(200)),
  }),
  /** Puts one folder's blocks back where the map lays them itself. */
  Schema.TaggedStruct("arrange", { path: PartPath }),
  Schema.TaggedStruct("rename", { path: PartPath, name: Schema.NullOr(PartName) }),
  Schema.TaggedStruct("tuck", { path: PartPath, name: Schema.String, away: Schema.Boolean }),
]);
export type O8CodeMapChange = typeof O8CodeMapChange.Type;

export class O8CodeMapError extends Schema.TaggedError<O8CodeMapError>()("O8CodeMapError", {
  message: Schema.String,
}) {}

export const O8_CODE_MAP_WS_METHODS = {
  subscribe: "o8CodeMap.subscribe",
  chats: "o8CodeMap.chats",
  change: "o8CodeMap.change",
} as const;

export const O8CodeMapInput = Schema.Struct({ projectId: ProjectId, path: PartPath });
export type O8CodeMapInput = typeof O8CodeMapInput.Type;

export const O8CodeMapChangeInput = Schema.Struct({
  projectId: ProjectId,
  change: O8CodeMapChange,
});
export type O8CodeMapChangeInput = typeof O8CodeMapChangeInput.Type;

const RpcError = Schema.Union([O8CodeMapError, EnvironmentAuthorizationError]);

export const O8CodeMapRpcs = [
  Rpc.make(O8_CODE_MAP_WS_METHODS.subscribe, {
    payload: O8CodeMapInput,
    success: O8CodeMapView,
    error: RpcError,
    stream: true,
  }),
  /** The chats that changed a part, the newest first. */
  Rpc.make(O8_CODE_MAP_WS_METHODS.chats, {
    payload: O8CodeMapInput,
    success: Schema.Struct({ chats: Schema.Array(O8CodeMapChat) }),
    error: RpcError,
  }),
  Rpc.make(O8_CODE_MAP_WS_METHODS.change, {
    payload: O8CodeMapChangeInput,
    success: Schema.Struct({}),
    error: RpcError,
  }),
] as const;

/** Clients check these before offering the action; the server checks every request. */
export const O8_CODE_MAP_CLIENT_GUARDED_RPC_SCOPES = {
  [O8_CODE_MAP_WS_METHODS.change]: AuthOrchestrationOperateScope,
} as const;

export const O8_CODE_MAP_RPC_SCOPES = {
  ...O8_CODE_MAP_CLIENT_GUARDED_RPC_SCOPES,
  [O8_CODE_MAP_WS_METHODS.subscribe]: AuthOrchestrationReadScope,
  [O8_CODE_MAP_WS_METHODS.chats]: AuthOrchestrationReadScope,
} as const;
