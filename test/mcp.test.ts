import assert from "node:assert/strict";
import test from "node:test";
import { convertMcpTools } from "../src/index.ts";
import type { Change, JsonSchema, McpTool } from "../src/index.ts";

function hasRule(changes: Change[], rule: string): boolean {
  return changes.some((change) => change.rule === rule);
}

const tools: McpTool[] = [
  {
    name: "get_weather",
    description: "Get the weather for a city",
    inputSchema: {
      type: "object",
      properties: {
        city: { type: "string", default: "Berlin" },
        units: { type: "string", enum: ["celsius", "fahrenheit"] },
      },
      required: ["city"],
    },
  },
];

test("mcp: converts tools to OpenAI strict function definitions", () => {
  const { tools: converted, changes } = convertMcpTools(tools, "openai-strict");
  assert.deepEqual(converted, [
    {
      type: "function",
      function: {
        name: "get_weather",
        description: "Get the weather for a city",
        strict: true,
        parameters: {
          type: "object",
          additionalProperties: false,
          required: ["city", "units"],
          properties: {
            city: { type: "string", default: "Berlin" },
            units: { type: ["string", "null"], enum: ["celsius", "fahrenheit", null] },
          },
        },
      },
    },
  ]);
  assert.ok(hasRule(changes, "optional-nullable"));
  assert.ok(changes.some((change) => change.path === "$.tools[0].inputSchema.properties.units"));
});

test("mcp: converts tools to Gemini function declarations", () => {
  const { tools: converted, changes } = convertMcpTools(tools, "gemini");
  assert.deepEqual(converted, [
    {
      name: "get_weather",
      description: "Get the weather for a city",
      parameters: {
        type: "object",
        properties: {
          city: {
            type: "string",
            description: 'Default: "Berlin"',
          },
          units: { type: "string", enum: ["celsius", "fahrenheit"] },
        },
        required: ["city"],
      },
    },
  ]);
  assert.ok(hasRule(changes, "move-default-to-description"));
});

test("mcp: converts tools to Anthropic tool definitions", () => {
  const { tools: converted, changes } = convertMcpTools(tools, "anthropic");
  assert.deepEqual(converted, [
    {
      name: "get_weather",
      description: "Get the weather for a city",
      strict: true,
      input_schema: {
        type: "object",
        additionalProperties: false,
        required: ["city"],
        properties: {
          city: { type: "string", default: "Berlin" },
          units: { type: "string", enum: ["celsius", "fahrenheit"] },
        },
      },
    },
  ]);
  assert.ok(hasRule(changes, "additionalProperties-false"));
});

test("mcp: rejects invalid tool lists", () => {
  assert.throws(
    () => convertMcpTools([{ name: "", inputSchema: {} }], "gemini"),
    /non-empty string "name"/,
  );
  assert.throws(
    () => convertMcpTools([{ name: "x", inputSchema: "bad" as unknown as JsonSchema }], "gemini"),
    /object "inputSchema"/,
  );
  assert.throws(
    () => convertMcpTools(tools, "unknown" as never),
    /Unknown target/,
  );
});
