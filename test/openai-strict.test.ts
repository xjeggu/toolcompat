import assert from "node:assert/strict";
import test from "node:test";
import { convertSchema } from "../src/index.ts";
import type { Change, JsonSchema } from "../src/index.ts";

function hasRule(changes: Change[], rule: string): boolean {
  return changes.some((change) => change.rule === rule);
}

test("openai-strict: requires all properties and makes optionals nullable", () => {
  const input: JsonSchema = {
    type: "object",
    properties: {
      name: { type: "string" },
      age: { type: "integer", minimum: 0 },
      nickname: { type: "string", enum: ["a", "b"] },
    },
    required: ["name"],
  };

  const { schema, changes } = convertSchema(input, "openai-strict");
  assert.deepEqual(schema, {
    type: "object",
    additionalProperties: false,
    required: ["name", "age", "nickname"],
    properties: {
      name: { type: "string" },
      age: { type: ["integer", "null"], minimum: 0 },
      nickname: { type: ["string", "null"], enum: ["a", "b", null] },
    },
  });
  assert.ok(hasRule(changes, "additionalProperties-false"));
  assert.ok(hasRule(changes, "required-all-properties"));
  assert.ok(hasRule(changes, "optional-nullable"));
});

test("openai-strict: recurses into nested objects, refs and optional anyOf", () => {
  const input: JsonSchema = {
    $defs: {
      Pet: {
        type: "object",
        properties: { species: { type: "string" } },
        required: ["species"],
      },
    },
    type: "object",
    properties: {
      owner: { type: "string" },
      pet: { $ref: "#/$defs/Pet" },
      choice: { anyOf: [{ type: "string" }, { type: "integer" }] },
    },
    required: ["owner"],
  };

  const { schema } = convertSchema(input, "openai-strict");
  assert.deepEqual(schema, {
    type: "object",
    additionalProperties: false,
    required: ["owner", "pet", "choice"],
    properties: {
      owner: { type: "string" },
      pet: {
        type: ["object", "null"],
        additionalProperties: false,
        required: ["species"],
        properties: {
          species: { type: "string" },
        },
      },
      choice: {
        anyOf: [{ type: "string" }, { type: "integer" }, { type: "null" }],
      },
    },
  });
});

test("openai-strict: converts oneOf to anyOf and moves unsupported formats into description", () => {
  const input: JsonSchema = {
    type: "object",
    properties: {
      id: { oneOf: [{ type: "string" }, { type: "integer" }] },
      template: { type: "string", format: "uri-template", description: "URI template" },
      link: { type: "string", format: "uri" },
      mail: { type: "string", format: "email" },
      tag: { type: "string", format: "uuid" },
    },
    required: ["id", "template", "link", "mail", "tag"],
  };

  const { schema, changes } = convertSchema(input, "openai-strict");
  const props = schema.properties as Record<string, JsonSchema>;
  assert.deepEqual(props.id, {
    anyOf: [{ type: "string" }, { type: "integer" }],
  });
  assert.deepEqual(props.template, {
    type: "string",
    description: 'URI template (format: "uri-template")',
  });
  assert.deepEqual(props.link, {
    type: "string",
    description: 'format: "uri"',
  });
  assert.deepEqual(props.mail, { type: "string", format: "email" });
  assert.deepEqual(props.tag, { type: "string", format: "uuid" });
  assert.ok(hasRule(changes, "oneOf-to-anyOf"));
  assert.ok(hasRule(changes, "move-format-to-description"));
});

test("openai-strict: leaves non-object schemas without additionalProperties", () => {
  const input: JsonSchema = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "string",
  };

  const { schema, changes } = convertSchema(input, "openai-strict");
  assert.deepEqual(schema, { type: "string" });
  assert.ok(hasRule(changes, "remove-$schema"));
});

test("openai-strict: wraps untyped optional properties in anyOf with null", () => {
  const input: JsonSchema = {
    type: "object",
    properties: {
      anything: { description: "Anything goes" },
    },
  };

  const { schema } = convertSchema(input, "openai-strict");
  assert.deepEqual(schema, {
    type: "object",
    additionalProperties: false,
    required: ["anything"],
    properties: {
      anything: {
        anyOf: [{}, { type: "null" }],
        description: "Anything goes",
      },
    },
  });
});

test("openai-strict: rejects unknown targets and non-object schemas", () => {
  assert.throws(
    () => convertSchema({ type: "object" }, "unknown" as never),
    /Unknown target/,
  );
  assert.throws(
    () => convertSchema("not a schema" as never, "openai-strict"),
    /must be a JSON object/,
  );
});
