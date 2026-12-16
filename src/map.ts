import type { JsonSchema } from "./types.ts";
import { SchemaConversionError } from "./types.ts";
import { dereference } from "./deref.ts";
import { cloneJson, isPlainObject, Reporter } from "./util.ts";

/**
 * Maps a provider result back to the shape of the original schema.
 *
 * Optional object properties that the provider returned as `null` (for example
 * OpenAI strict mode requires every property and marks optionals nullable) are
 * removed again. Required properties, and properties whose original schema
 * allows `null`, keep their value.
 */
export function mapResultToOriginal(value: unknown, originalSchema: JsonSchema): unknown {
  if (!isPlainObject(originalSchema)) {
    throw new SchemaConversionError("Schema must be a JSON object.");
  }
  const schema = dereference(cloneJson(originalSchema), new Reporter());
  return mapValue(cloneJson(value), schema);
}

function mapValue(value: unknown, schema: JsonSchema): unknown {
  if (value === null || value === undefined) {
    return value;
  }

  const branch = selectBranch(value, schema);
  if (branch) {
    return mapValue(value, branch);
  }

  if (Array.isArray(value)) {
    if (isPlainObject(schema.items)) {
      return value.map((item) => mapValue(item, schema.items as JsonSchema));
    }
    return value;
  }

  if (isPlainObject(value) && isPlainObject(schema.properties)) {
    const properties = schema.properties as Record<string, unknown>;
    const required = new Set<string>(
      Array.isArray(schema.required)
        ? (schema.required as unknown[]).filter((key): key is string => typeof key === "string")
        : [],
    );
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (item === null && key in properties && !required.has(key)) {
        continue;
      }
      const propSchema = properties[key];
      out[key] = isPlainObject(propSchema) ? mapValue(item, propSchema) : item;
    }
    return out;
  }

  return value;
}

function selectBranch(value: unknown, schema: JsonSchema): JsonSchema | null {
  for (const keyword of ["anyOf", "oneOf"] as const) {
    const branches = schema[keyword];
    if (!Array.isArray(branches)) {
      continue;
    }
    for (const branch of branches) {
      if (isPlainObject(branch) && matchesType(value, branch)) {
        return branch;
      }
    }
  }
  return null;
}

function matchesType(value: unknown, schema: JsonSchema): boolean {
  if (value === null) {
    return schema.type === "null";
  }
  if (Array.isArray(value)) {
    return schema.type === undefined || schema.type === "array";
  }
  if (isPlainObject(value)) {
    return (
      schema.type === undefined ||
      schema.type === "object" ||
      isPlainObject(schema.properties) ||
      isPlainObject(schema.additionalProperties)
    );
  }
  switch (typeof value) {
    case "string":
      return schema.type === undefined || schema.type === "string";
    case "boolean":
      return schema.type === undefined || schema.type === "boolean";
    case "number":
      return (
        schema.type === undefined ||
        schema.type === "number" ||
        schema.type === "integer"
      );
    default:
      return false;
  }
}
