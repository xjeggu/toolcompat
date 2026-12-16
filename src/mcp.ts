import type { Change, JsonSchema, Target } from "./types.ts";
import { SchemaConversionError } from "./types.ts";
import { convertSchema, TARGETS } from "./convert.ts";
import { isPlainObject } from "./util.ts";

/** Tool definition as exposed by a Model Context Protocol server. */
export interface McpTool {
  name: string;
  description?: string;
  inputSchema: JsonSchema;
  [key: string]: unknown;
}

/**
 * Converts MCP tool definitions into provider tool definitions.
 *
 * - `anthropic`: returns Messages API tool objects with `input_schema` and `strict: true`.
 * - `gemini`: returns function declarations for `tools[].functionDeclarations`.
 * - `openai-strict`: returns chat completion tool objects with `strict: true`.
 */
export function convertMcpTools(
  tools: McpTool[],
  target: Target,
): { tools: JsonSchema[]; changes: Change[] } {
  if (!TARGETS.includes(target)) {
    throw new SchemaConversionError(`Unknown target "${String(target)}".`);
  }
  if (!Array.isArray(tools)) {
    throw new SchemaConversionError("Tools must be an array.");
  }

  const changes: Change[] = [];
  const converted: JsonSchema[] = [];

  tools.forEach((tool, index) => {
    if (!isPlainObject(tool)) {
      throw new SchemaConversionError(`Tool at index ${index} must be a JSON object.`);
    }
    if (typeof tool.name !== "string" || tool.name.length === 0) {
      throw new SchemaConversionError(`Tool at index ${index} needs a non-empty string "name".`);
    }
    if (!isPlainObject(tool.inputSchema)) {
      throw new SchemaConversionError(
        `Tool "${tool.name}" needs an object "inputSchema".`,
      );
    }

    const prefix = `$.tools[${index}].inputSchema`;
    const result = convertSchema(tool.inputSchema, target);
    for (const change of result.changes) {
      changes.push({
        ...change,
        path: change.path === "$" ? prefix : `${prefix}${change.path.slice(1)}`,
      });
    }

    converted.push(toProviderTool(tool, result.schema, target));
  });

  return { tools: converted, changes };
}

function toProviderTool(tool: McpTool, parameters: JsonSchema, target: Target): JsonSchema {
  const description = typeof tool.description === "string" ? tool.description : undefined;

  if (target === "gemini") {
    const out: JsonSchema = { name: tool.name };
    if (description !== undefined) {
      out.description = description;
    }
    out.parameters = parameters;
    return out;
  }

  if (target === "anthropic") {
    const out: JsonSchema = { name: tool.name };
    if (description !== undefined) {
      out.description = description;
    }
    out.input_schema = parameters;
    out.strict = true;
    return out;
  }

  const fn: JsonSchema = { name: tool.name };
  if (description !== undefined) {
    fn.description = description;
  }
  fn.parameters = parameters;
  fn.strict = true;
  return { type: "function", function: fn };
}
