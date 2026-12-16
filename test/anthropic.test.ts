import assert from "node:assert/strict";
import test from "node:test";
import { convertSchema } from "../src/index.ts";
import type { Change, JsonSchema } from "../src/index.ts";

function hasRule(changes: Change[], rule: string): boolean {
  return changes.some((change) => change.rule === rule);
}

test("anthropic: moves unsupported constraints and formats into description", () => {
  const input: JsonSchema = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties: {
      name: {
        type: "string",
        minLength: 1,
        maxLength: 50,
        pattern: "^[a-z]+$",
        format: "uri-template",
        description: "User name",
      },
      age: { type: "integer", minimum: 0, maximum: 120 },
    },
    required: ["name"],
    additionalProperties: false,
  };

  const { schema, changes } = convertSchema(input, "anthropic");
  assert.equal(schema.$schema, undefined);
  const props = schema.properties as Record<string, JsonSchema>;
  assert.deepEqual(props.name, {
    type: "string",
    description:
      'User name (minLength: 1) (maxLength: 50) (pattern: "^[a-z]+$") (format: "uri-template")',
  });
  assert.deepEqual(props.age, {
    type: "integer",
    description: "minimum: 0 (maximum: 120)",
  });
  assert.ok(hasRule(changes, "move-constraint-to-description"));
  assert.ok(hasRule(changes, "move-format-to-description"));
  assert.ok(hasRule(changes, "remove-$schema"));
});

test("anthropic: sets additionalProperties false and converts oneOf to anyOf", () => {
  const input: JsonSchema = {
    type: "object",
    properties: {
      id: { oneOf: [{ type: "string" }, { type: "integer" }] },
      nested: {
        type: "object",
        properties: { flag: { type: "boolean", default: true } },
      },
      free: { type: "object" },
      nullable: { type: ["string", "null"] },
    },
    required: ["id"],
    additionalProperties: true,
  };

  const { schema, changes } = convertSchema(input, "anthropic");
  const props = schema.properties as Record<string, JsonSchema>;
  assert.deepEqual(props.id, {
    anyOf: [{ type: "string" }, { type: "integer" }],
  });
  assert.deepEqual(props.nested, {
    type: "object",
    properties: { flag: { type: "boolean", default: true } },
    additionalProperties: false,
  });
  assert.deepEqual(props.free, {
    type: "object",
    properties: {},
    additionalProperties: false,
  });
  assert.deepEqual(props.nullable, { type: ["string", "null"] });
  assert.equal(schema.additionalProperties, false);
  assert.ok(hasRule(changes, "oneOf-to-anyOf"));
  assert.ok(hasRule(changes, "empty-object-properties"));
  assert.ok(hasRule(changes, "additionalProperties-false"));
});

test("anthropic: adds the root object type and rejects non-object roots", () => {
  const input: JsonSchema = {
    properties: { name: { type: "string" } },
    required: ["name"],
  };
  const { schema, changes } = convertSchema(input, "anthropic");
  assert.deepEqual(schema, {
    type: "object",
    properties: { name: { type: "string" } },
    required: ["name"],
    additionalProperties: false,
  });
  assert.ok(hasRule(changes, "root-object-type"));

  assert.throws(
    () => convertSchema({ type: "string" }, "anthropic"),
    /must be an object schema at the root/,
  );
  assert.throws(
    () =>
      convertSchema(
        { anyOf: [{ type: "object" }, { type: "object" }] },
        "anthropic",
      ),
    /does not support "anyOf" at the top level/,
  );
});

test("anthropic: inlines local refs and leaves the input unchanged", () => {
  const input: JsonSchema = {
    $defs: {
      Address: {
        type: "object",
        properties: { city: { type: "string", minLength: 1 } },
        required: ["city"],
      },
    },
    type: "object",
    properties: { address: { $ref: "#/$defs/Address" } },
    required: ["address"],
  };
  const snapshot = structuredClone(input);
  const { schema, changes } = convertSchema(input, "anthropic");
  assert.deepEqual(input, snapshot);
  assert.equal(schema.$defs, undefined);
  const props = schema.properties as Record<string, JsonSchema>;
  assert.deepEqual(props.address, {
    type: "object",
    properties: {
      city: { type: "string", description: "minLength: 1" },
    },
    required: ["city"],
    additionalProperties: false,
  });
  assert.ok(hasRule(changes, "dereference-$ref"));
});
