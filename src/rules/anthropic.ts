import type { JsonSchema } from "../types.ts";
import { SchemaConversionError } from "../types.ts";
import { dereference } from "../deref.ts";
import {
  appendDescription,
  childPath,
  cloneJson,
  isPlainObject,
  Reporter,
} from "../util.ts";

const REMOVED_KEYWORDS = ["$schema", "$id", "$comment"];

const CONSTRAINT_KEYWORDS = [
  "minLength",
  "maxLength",
  "pattern",
  "minimum",
  "maximum",
  "exclusiveMinimum",
  "exclusiveMaximum",
  "multipleOf",
  "minItems",
  "maxItems",
  "uniqueItems",
  "minProperties",
  "maxProperties",
];

const SUPPORTED_FORMATS = new Set([
  "date-time",
  "time",
  "date",
  "duration",
  "email",
  "hostname",
  "uri",
  "ipv4",
  "ipv6",
  "uuid",
]);

export function convertAnthropicSchema(input: JsonSchema, report: Reporter): JsonSchema {
  const resolved = dereference(cloneJson(input), report);
  const converted = convertNode(resolved, "$", report);
  if (!isPlainObject(converted)) {
    throw new SchemaConversionError("Schema root must be a JSON object.");
  }
  for (const key of ["anyOf", "oneOf", "allOf"]) {
    if (key in converted) {
      throw new SchemaConversionError(
        `Anthropic tool input_schema does not support "${key}" at the top level.`,
      );
    }
  }
  const rootType = converted.type;
  const isObjectRoot =
    rootType === "object" ||
    (Array.isArray(rootType) && (rootType as unknown[]).includes("object"));
  if (!isObjectRoot) {
    if (rootType === undefined && isPlainObject(converted.properties)) {
      converted.type = "object";
      report.add(
        "$",
        "root-object-type",
        "added",
        'Added "type": "object" at the root for Anthropic tool input_schema.',
      );
    } else {
      throw new SchemaConversionError(
        "Anthropic tool input_schema must be an object schema at the root.",
      );
    }
  }
  return converted;
}

function convertNode(node: unknown, path: string, report: Reporter): unknown {
  if (typeof node === "boolean") {
    report.add(
      path,
      "boolean-schema",
      "rewritten",
      `Boolean schema ${String(node)} replaced with an empty schema.`,
    );
    return {};
  }
  if (!isPlainObject(node)) {
    return node;
  }
  const s: JsonSchema = { ...node };

  for (const key of REMOVED_KEYWORDS) {
    if (key in s) {
      delete s[key];
      report.add(path, `remove-${key}`, "removed", `Removed keyword "${key}".`);
    }
  }

  for (const key of CONSTRAINT_KEYWORDS) {
    if (key in s) {
      const value = s[key];
      delete s[key];
      appendDescription(s, `${key}: ${JSON.stringify(value)}`);
      report.add(
        path,
        "move-constraint-to-description",
        "moved-to-description",
        `Moved constraint "${key}" into the description; Anthropic strict tools do not enforce it.`,
      );
    }
  }

  if (typeof s.format === "string" && !SUPPORTED_FORMATS.has(s.format)) {
    const format = s.format;
    delete s.format;
    appendDescription(s, `format: ${JSON.stringify(format)}`);
    report.add(
      path,
      "move-format-to-description",
      "moved-to-description",
      `Moved unsupported format "${format}" into the description.`,
    );
  }

  if (isPlainObject(s.properties)) {
    const props: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(s.properties)) {
      props[key] = convertNode(
        value,
        childPath(childPath(path, "properties"), key),
        report,
      );
    }
    s.properties = props;
  }

  if ("items" in s) {
    s.items = convertNode(s.items, childPath(path, "items"), report);
  }

  if (Array.isArray(s.oneOf)) {
    const branches = (s.oneOf as unknown[]).map((branch, index) =>
      convertNode(branch, `${path}.oneOf[${index}]`, report),
    );
    delete s.oneOf;
    const existing = Array.isArray(s.anyOf) ? (s.anyOf as unknown[]) : [];
    s.anyOf = [...existing, ...branches];
    report.add(
      path,
      "oneOf-to-anyOf",
      "rewritten",
      "Converted oneOf to anyOf; Anthropic strict tools only support anyOf.",
    );
  }

  for (const keyword of ["anyOf", "allOf"] as const) {
    if (Array.isArray(s[keyword])) {
      s[keyword] = (s[keyword] as unknown[]).map((branch, index) =>
        convertNode(branch, `${path}.${keyword}[${index}]`, report),
      );
    }
  }

  const isObject =
    s.type === "object" ||
    (Array.isArray(s.type) && (s.type as unknown[]).includes("object")) ||
    isPlainObject(s.properties);

  if (isObject) {
    if (!isPlainObject(s.properties)) {
      s.properties = {};
      report.add(
        path,
        "empty-object-properties",
        "added",
        'Added empty "properties" to object schema for Anthropic strict tool use.',
      );
    }
    if (s.additionalProperties !== false) {
      const had = s.additionalProperties !== undefined;
      s.additionalProperties = false;
      report.add(
        path,
        "additionalProperties-false",
        had ? "rewritten" : "added",
        'Set "additionalProperties": false for Anthropic strict tool use.',
      );
    }
  }

  return s;
}
