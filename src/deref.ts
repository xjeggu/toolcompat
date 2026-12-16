import type { JsonSchema } from "./types.ts";
import { SchemaConversionError } from "./types.ts";
import { cloneJson, isPlainObject, Reporter } from "./util.ts";

function decodePointerToken(token: string): string {
  return token.replace(/~1/g, "/").replace(/~0/g, "~");
}

/**
 * Inlines all local `$ref` pointers (e.g. `#/$defs/Address`) and removes the
 * root `$defs` / `definitions` containers. Throws on remote, unresolvable or
 * circular references.
 */
export function dereference(root: JsonSchema, report: Reporter): JsonSchema {
  const document = cloneJson(root);

  function resolveRef(ref: string, path: string, stack: string[]): unknown {
    if (!ref.startsWith("#/")) {
      throw new SchemaConversionError(
        `Unsupported $ref "${ref}" at ${path}: only local JSON Pointer refs are supported.`,
      );
    }
    if (stack.includes(ref)) {
      throw new SchemaConversionError(
        `Circular $ref "${ref}" at ${path} cannot be inlined.`,
      );
    }
    const tokens = ref.slice(2).split("/").map(decodePointerToken);
    let target: unknown = document;
    for (const token of tokens) {
      if (isPlainObject(target) && token in target) {
        target = target[token];
      } else {
        throw new SchemaConversionError(`Unresolvable $ref "${ref}" at ${path}.`);
      }
    }
    const resolved = resolveNode(cloneJson(target), path, [...stack, ref], false);
    report.add(path, "dereference-$ref", "rewritten", `Inlined local $ref "${ref}".`);
    return resolved;
  }

  function resolveNode(
    node: unknown,
    path: string,
    stack: string[],
    isRoot: boolean,
  ): unknown {
    if (Array.isArray(node)) {
      return node.map((item, index) => resolveNode(item, `${path}[${index}]`, stack, false));
    }
    if (!isPlainObject(node)) {
      return node;
    }
    if (typeof node.$ref === "string") {
      const resolved = resolveRef(node.$ref, path, stack);
      const siblings: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(node)) {
        if (key !== "$ref") {
          siblings[key] = resolveNode(value, `${path}.${key}`, stack, false);
        }
      }
      if (Object.keys(siblings).length === 0) {
        return resolved;
      }
      if (!isPlainObject(resolved)) {
        throw new SchemaConversionError(
          `$ref with sibling keywords at ${path} did not resolve to an object schema.`,
        );
      }
      report.add(
        path,
        "merge-$ref-siblings",
        "rewritten",
        "Merged keywords next to $ref into the inlined schema.",
      );
      return { ...resolved, ...siblings };
    }
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) {
      if (isRoot && (key === "$defs" || key === "definitions")) {
        continue;
      }
      out[key] = resolveNode(value, `${path}.${key}`, stack, false);
    }
    return out;
  }

  const result = resolveNode(document, "$", [], true);
  if (!isPlainObject(result)) {
    throw new SchemaConversionError("Schema root must be a JSON object.");
  }
  for (const defsKey of ["$defs", "definitions"]) {
    if (defsKey in root) {
      report.add(
        "$",
        "remove-definitions",
        "removed",
        `Removed "${defsKey}" after resolving references.`,
      );
    }
  }
  return result as JsonSchema;
}
