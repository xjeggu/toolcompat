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

const REMOVED_KEYWORDS = [
  "$schema",
  "$id",
  "$comment",
  "$dynamicRef",
  "$recursiveRef",
  "additionalProperties",
  "patternProperties",
  "propertyNames",
  "dependentRequired",
  "dependentSchemas",
  "if",
  "then",
  "else",
  "not",
  "examples",
  "contentEncoding",
  "contentMediaType",
  "unevaluatedProperties",
  "unevaluatedItems",
  "prefixItems",
];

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
  "date",
  "time",
  "int32",
  "int64",
  "float",
  "double",
]);

export function convertGeminiSchema(input: JsonSchema, report: Reporter): JsonSchema {
  const resolved = dereference(cloneJson(input), report);
  const converted = convertNode(resolved, "$", report);
  if (!isPlainObject(converted)) {
    throw new SchemaConversionError("Schema root must be a JSON object.");
  }
  return converted;
}

function isNullBranch(branch: unknown): boolean {
  if (!isPlainObject(branch) || branch.type !== "null") {
    return false;
  }
  return Object.keys(branch).every((key) => key === "type" || key === "description");
}

function mergeAllOfBranch(
  base: JsonSchema,
  branch: JsonSchema,
  path: string,
  report: Reporter,
): JsonSchema {
  const out: JsonSchema = { ...base };
  for (const [key, value] of Object.entries(branch)) {
    if (key === "properties" && isPlainObject(value) && isPlainObject(out.properties)) {
      out.properties = { ...out.properties, ...value };
    } else if (
      key === "required" &&
      Array.isArray(value) &&
      Array.isArray(out.required)
    ) {
      out.required = Array.from(
        new Set([
          ...(out.required as unknown[]),
          ...(value as unknown[]),
        ]),
      );
    } else if (!(key in out)) {
      out[key] = value;
    } else if (
      key !== "description" &&
      JSON.stringify(out[key]) !== JSON.stringify(value)
    ) {
      report.add(
        path,
        "allOf-conflict",
        "rewritten",
        `allOf conflict on "${key}"; kept the first value.`,
      );
    }
  }
  return out;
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
  let s: JsonSchema = { ...node };

  for (const key of REMOVED_KEYWORDS) {
    if (key in s) {
      delete s[key];
      report.add(path, `remove-${key}`, "removed", `Removed keyword "${key}" unsupported by Gemini.`);
    }
  }

  if ("default" in s) {
    const value = s.default;
    delete s.default;
    appendDescription(s, `Default: ${JSON.stringify(value)}`);
    report.add(
      path,
      "move-default-to-description",
      "moved-to-description",
      'Moved "default" into the description.',
    );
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
        `Moved constraint "${key}" into the description.`,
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

  if ("const" in s) {
    const value = s.const;
    delete s.const;
    if (!("enum" in s)) {
      s.enum = [value];
      report.add(path, "const-to-enum", "rewritten", 'Converted "const" to a single-value "enum".');
    } else {
      report.add(path, "remove-const", "removed", 'Removed "const" because "enum" is already present.');
    }
  }

  if (Array.isArray(s.allOf)) {
    const branches = s.allOf as unknown[];
    delete s.allOf;
    for (const [index, branch] of branches.entries()) {
      const converted = convertNode(branch, `${path}.allOf[${index}]`, report);
      if (!isPlainObject(converted)) {
        throw new SchemaConversionError(
          `allOf branch at ${path}.allOf[${index}] is not an object schema.`,
        );
      }
      s = mergeAllOfBranch(s, converted, path, report);
    }
    report.add(path, "merge-allOf", "rewritten", "Merged allOf branches into a single schema.");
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
    if (Array.isArray(s.items)) {
      const items = s.items as unknown[];
      report.add(
        path,
        "tuple-items",
        "rewritten",
        "Replaced tuple-style items array with its first schema.",
      );
      s.items = items.length > 0
        ? convertNode(items[0], childPath(path, "items"), report)
        : {};
    } else {
      s.items = convertNode(s.items, childPath(path, "items"), report);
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
      "Converted oneOf to anyOf; exclusivity is not enforced by Gemini.",
    );
  }

  if (Array.isArray(s.type)) {
    const types = s.type as unknown[];
    if (!types.every((t) => typeof t === "string")) {
      throw new SchemaConversionError(`Invalid type array at ${path}.`);
    }
    const typeStrings = types as string[];
    const nullable = typeStrings.includes("null");
    const nonNull = typeStrings.filter((t) => t !== "null");
    if (nonNull.length === 0) {
      throw new SchemaConversionError(`Type array at ${path} contains only "null".`);
    }
    if (nonNull.length === 1) {
      s.type = nonNull[0];
      if (nullable) {
        s.nullable = true;
      }
      report.add(
        path,
        "type-array-to-nullable",
        "rewritten",
        `Replaced type array with type "${nonNull[0]}"${nullable ? ' and "nullable": true' : ""}.`,
      );
    } else {
      const siblings: JsonSchema = { ...s };
      for (const key of Object.keys(s)) {
        delete s[key];
      }
      s.anyOf = nonNull.map((type) => {
        const branch: JsonSchema = { ...siblings, type };
        if (nullable) {
          branch.nullable = true;
        }
        return branch;
      });
      report.add(
        path,
        "type-array-to-anyOf",
        "rewritten",
        "Replaced multi-type array with anyOf branches.",
      );
    }
  }

  if (Array.isArray(s.anyOf)) {
    let branches: unknown[] = (s.anyOf as unknown[]).map((branch, index) =>
      convertNode(branch, `${path}.anyOf[${index}]`, report),
    );

    if (branches.some(isNullBranch)) {
      branches = branches.filter((branch) => !isNullBranch(branch));
      s.nullable = true;
      report.add(
        path,
        "anyOf-null-to-nullable",
        "rewritten",
        'Replaced null anyOf branch with "nullable": true.',
      );
    }

    const flattened: unknown[] = [];
    for (const branch of branches) {
      if (
        isPlainObject(branch) &&
        Array.isArray(branch.anyOf) &&
        Object.keys(branch).length === 1
      ) {
        flattened.push(...(branch.anyOf as unknown[]));
      } else {
        flattened.push(branch);
      }
    }
    branches = flattened;

    if (branches.length === 1) {
      const single = branches[0];
      if (!isPlainObject(single)) {
        throw new SchemaConversionError(`anyOf branch at ${path} is not an object schema.`);
      }
      delete s.anyOf;
      s = { ...s, ...single };
      report.add(path, "flatten-single-anyOf", "rewritten", "Collapsed anyOf with a single branch.");
    } else if (branches.length > 1) {
      const siblings: JsonSchema = {};
      for (const [key, value] of Object.entries(s)) {
        if (key !== "anyOf") {
          siblings[key] = value;
        }
      }
      const siblingKeys = Object.keys(siblings);
      if (siblingKeys.length > 0) {
        const distributed = branches.map((branch) => {
          if (!isPlainObject(branch)) {
            return branch;
          }
          const merged: JsonSchema = { ...siblings, ...branch };
          if ("description" in branch && "description" in siblings) {
            merged.description = branch.description;
          }
          return merged;
        });
        s = { anyOf: distributed };
        report.add(
          path,
          "distribute-anyOf-siblings",
          "rewritten",
          `Moved keywords ${siblingKeys.join(", ")} into each anyOf branch.`,
        );
      } else {
        s.anyOf = branches;
      }
    } else {
      delete s.anyOf;
    }
  }

  if (s.type === "object") {
    const props = s.properties;
    if (!isPlainObject(props) || Object.keys(props).length === 0) {
      const description = typeof s.description === "string" ? s.description : "";
      const note = "Free-form object; represented as a string for Gemini.";
      const nullable = s.nullable === true;
      s = {
        type: "string",
        description: description ? `${description} (${note})` : note,
      };
      if (nullable) {
        s.nullable = true;
      }
      report.add(
        path,
        "empty-object-to-string",
        "rewritten",
        "Replaced empty object schema with a string schema.",
      );
    }
  }

  return s;
}
