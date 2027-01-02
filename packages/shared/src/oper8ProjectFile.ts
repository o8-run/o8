import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { Oper8ProjectFile, OPER8_PROJECT_FILE_SCHEMA_URL } from "@oper8/contracts/oper8ProjectFile";

import { fromLenientJson } from "./schemaJson.ts";

export const Oper8ProjectFileFromJson = fromLenientJson(Oper8ProjectFile);

const decodeOper8ProjectFile = Schema.decodeExit(Oper8ProjectFileFromJson);

export function parseOper8ProjectFile(contents: string): Oper8ProjectFile | null {
  const decoded = decodeOper8ProjectFile(contents);
  return Exit.isSuccess(decoded) ? decoded.value : null;
}

export function buildOper8ProjectFileJsonSchema(): Record<string, unknown> {
  const document = Schema.toJsonSchemaDocument(Oper8ProjectFile, { onExcessProperty: "error" });
  const jsonSchema: Record<string, unknown> = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: OPER8_PROJECT_FILE_SCHEMA_URL,
    ...document.schema,
  };
  if (document.definitions && Object.keys(document.definitions).length > 0) {
    jsonSchema.$defs = document.definitions;
  }
  return jsonSchema;
}
