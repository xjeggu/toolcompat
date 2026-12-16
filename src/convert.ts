import type { ConversionResult, JsonSchema, Target } from "./types.ts";
import { SchemaConversionError } from "./types.ts";
import { cloneJson, isPlainObject, Reporter } from "./util.ts";
import { convertAnthropicSchema } from "./rules/anthropic.ts";
import { convertGeminiSchema } from "./rules/gemini.ts";
import { convertOpenAIStrictSchema } from "./rules/openai-strict.ts";

export const TARGETS: readonly Target[] = ["anthropic", "gemini", "openai-strict"];

export function convertSchema(schema: JsonSchema, target: Target): ConversionResult {
  if (!isPlainObject(schema)) {
    throw new SchemaConversionError("Schema must be a JSON object.");
  }
  const report = new Reporter();
  const input = cloneJson(schema);
  let output: JsonSchema;

  switch (target) {
    case "anthropic":
      output = convertAnthropicSchema(input, report);
      break;
    case "gemini":
      output = convertGeminiSchema(input, report);
      break;
    case "openai-strict":
      output = convertOpenAIStrictSchema(input, report);
      break;
    default:
      throw new SchemaConversionError(`Unknown target "${String(target)}".`);
  }

  return { schema: output, changes: report.changes };
}
