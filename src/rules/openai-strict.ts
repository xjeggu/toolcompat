import type { JsonSchema } from "../types.ts";
import { SchemaConversionError } from "../types.ts";
import { dereference } from "../deref.ts";
import { appendDescription, childPath, cloneJson, isPlainObject, Reporter } from "../util.ts";

const REMOVED_KEYWORDS = ["$schema", "$id", "$comment"];

const SUPPORTED_FORMATS = new Set([
  "date-time",
  "time",
  "date",
  "duration",
  "email",
  "hostname",
  "ipv4",
  "ipv6",
  "uuid",
]);

export function convertOpenAIStrictSchema(input: JsonSchema, report: Reporter): JsonSchema {
  const resolved = dereference(cloneJson(input), report);
  const converted = convertNode(resolved, "$", report);
  if (!isPlainObject(converted)) {
    throw new SchemaConversionError("Schema root must be a JSON object.");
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

  const originalRequired = new Set<string>(
    Array.isArray(s.required)
      ? (s.required as unknown[]).filter((v): v is string => typeof v === "string")
      : [],
  );

  if ("items" in s) {
    s.items = convertNode(s.items, childPath(path, "items"), report);
  }
  for (const keyword of ["anyOf", "oneOf", "allOf"] as const) {
    if (Array.isArray(s[keyword])) {
      s[keyword] = (s[keyword] as unknown[]).map((branch, index) =>
        convertNode(branch, `${path}.${keyword}[${index}]`, report),
      );
    }
  }
  if (Array.isArray(s.oneOf)) {
    const branches = s.oneOf as unknown[];
    delete s.oneOf;
    const existing = Array.isArray(s.anyOf) ? (s.anyOf as unknown[]) : [];
    s.anyOf = [...existing, ...branches];
    report.add(
      path,
      "oneOf-to-anyOf",
      "rewritten",
      "Converted oneOf to anyOf; OpenAI strict mode does not permit oneOf.",
    );
  }

  if (isPlainObject(s.properties)) {
    const props: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(s.properties)) {
      const propPath = childPath(childPath(path, "properties"), key);
      let converted = convertNode(value, propPath, report);
      if (!originalRequired.has(key)) {
        converted = makeNullable(converted, propPath, report);
      }
      props[key] = converted;
    }
    s.properties = props;
  }

  const isObject =
    s.type === "object" ||
    Array.isArray(s.type) && (s.type as unknown[]).includes("object") ||
    isPlainObject(s.properties);

  if (isObject) {
    if (!isPlainObject(s.properties)) {
      s.properties = {};
      report.add(
        path,
        "empty-object-properties",
        "added",
        'Added empty "properties" to object schema for strict mode.',
      );
    }
    if (s.additionalProperties !== false) {
      const had = s.additionalProperties !== undefined;
      s.additionalProperties = false;
      report.add(
        path,
        "additionalProperties-false",
        had ? "rewritten" : "added",
        'Set "additionalProperties": false for OpenAI strict mode.',
      );
    }
    const keys = Object.keys(s.properties as JsonSchema);
    if (JSON.stringify(s.required) !== JSON.stringify(keys)) {
      s.required = keys;
      report.add(
        path,
        "required-all-properties",
        "rewritten",
        "Listed every property in required for OpenAI strict mode.",
      );
    }
  }

  return s;
}

function hasNullBranch(branches: unknown[]): boolean {
  return branches.some(
    (branch) =>
      isPlainObject(branch) &&
      branch.type === "null" &&
      Object.keys(branch).length === 1,
  );
}

function makeNullable(schema: unknown, path: string, report: Reporter): unknown {
  if (!isPlainObject(schema)) {
    return schema;
  }
  const s: JsonSchema = { ...schema };

  if (Array.isArray(s.anyOf)) {
    const branches = s.anyOf as unknown[];
    if (!hasNullBranch(branches)) {
      s.anyOf = [...branches, { type: "null" }];
    }
  } else if (Array.isArray(s.oneOf)) {
    const branches = s.oneOf as unknown[];
    if (!hasNullBranch(branches)) {
      s.oneOf = [...branches, { type: "null" }];
    }
  } else if (typeof s.type === "string") {
    if (s.type !== "null") {
      s.type = [s.type, "null"];
    }
    if (Array.isArray(s.enum) && !s.enum.includes(null)) {
      s.enum = [...s.enum, null];
    }
  } else if (Array.isArray(s.type)) {
    if (!(s.type as unknown[]).includes("null")) {
      s.type = [...(s.type as unknown[]), "null"];
    }
    if (Array.isArray(s.enum) && !s.enum.includes(null)) {
      s.enum = [...s.enum, null];
    }
  } else if (Array.isArray(s.enum)) {
    if (!s.enum.includes(null)) {
      s.enum = [...s.enum, null];
    }
  } else {
    const inner: JsonSchema = { ...s };
    const description = typeof inner.description === "string" ? inner.description : undefined;
    if (description !== undefined) {
      delete inner.description;
    }
    const wrapped: JsonSchema = { anyOf: [inner, { type: "null" }] };
    if (description !== undefined) {
      wrapped.description = description;
    }
    report.add(
      path,
      "optional-nullable",
      "rewritten",
      "Made optional property nullable for OpenAI strict mode.",
    );
    return wrapped;
  }

  report.add(
    path,
    "optional-nullable",
    "rewritten",
    "Made optional property nullable for OpenAI strict mode.",
  );
  return s;
}
