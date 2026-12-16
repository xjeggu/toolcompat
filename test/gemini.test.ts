import assert from "node:assert/strict";
import test from "node:test";
import { convertSchema } from "../src/index.ts";
import type { Change, JsonSchema } from "../src/index.ts";

function hasRule(changes: Change[], rule: string): boolean {
  return changes.some((change) => change.rule === rule);
}

test("gemini: moves default, constraints and unsupported formats into description", () => {
  const input: JsonSchema = {
    type: "object",
    properties: {
      name: {
        type: "string",
        minLength: 1,
        pattern: "^[a-z]+$",
        default: "bob",
        format: "uuid",
        description: "User name",
      },
    },
    required: ["name"],
    additionalProperties: false,
  };

  const { schema, changes } = convertSchema(input, "gemini");
  assert.deepEqual(schema, {
    type: "object",
    properties: {
      name: {
        type: "string",
        description: 'User name (Default: "bob") (minLength: 1) (pattern: "^[a-z]+$") (format: "uuid")',
      },
    },
    required: ["name"],
  });
  assert.equal((schema as JsonSchema).additionalProperties, undefined);
  assert.ok(hasRule(changes, "move-default-to-description"));
  assert.ok(hasRule(changes, "move-constraint-to-description"));
  assert.ok(hasRule(changes, "move-format-to-description"));
  assert.ok(hasRule(changes, "remove-additionalProperties"));
});

test("gemini: converts type arrays to nullable or anyOf", () => {
  const input: JsonSchema = {
    type: "object",
    properties: {
      a: { type: ["string", "null"] },
      b: { type: ["string", "number"] },
    },
    required: ["a", "b"],
  };

  const { schema, changes } = convertSchema(input, "gemini");
  const props = (schema.properties as Record<string, JsonSchema>);
  assert.deepEqual(props.a, { type: "string", nullable: true });
  assert.deepEqual(props.b, { anyOf: [{ type: "string" }, { type: "number" }] });
  assert.ok(hasRule(changes, "type-array-to-nullable"));
  assert.ok(hasRule(changes, "type-array-to-anyOf"));
});

test("gemini: collapses anyOf with a null branch into nullable", () => {
  const input: JsonSchema = {
    type: "object",
    properties: {
      nickname: {
        anyOf: [{ type: "string" }, { type: "null" }],
        description: "Nickname",
      },
    },
    required: ["nickname"],
  };

  const { schema, changes } = convertSchema(input, "gemini");
  const props = (schema.properties as Record<string, JsonSchema>);
  assert.deepEqual(props.nickname, {
    type: "string",
    nullable: true,
    description: "Nickname",
  });
  assert.ok(hasRule(changes, "anyOf-null-to-nullable"));
  assert.ok(hasRule(changes, "flatten-single-anyOf"));
});

test("gemini: distributes sibling keywords into anyOf branches", () => {
  const input: JsonSchema = {
    type: "object",
    properties: {
      value: {
        anyOf: [
          { type: "string", description: "A string" },
          { type: "number" },
        ],
        description: "Value",
        nullable: true,
      },
    },
    required: ["value"],
  };

  const { schema, changes } = convertSchema(input, "gemini");
  const props = (schema.properties as Record<string, JsonSchema>);
  assert.deepEqual(props.value, {
    anyOf: [
      { description: "A string", nullable: true, type: "string" },
      { description: "Value", nullable: true, type: "number" },
    ],
  });
  assert.ok(hasRule(changes, "distribute-anyOf-siblings"));
});

test("gemini: converts oneOf to anyOf and const to enum", () => {
  const input: JsonSchema = {
    type: "object",
    properties: {
      id: { oneOf: [{ type: "string" }, { type: "integer" }] },
      kind: { const: "user" },
    },
    required: ["id", "kind"],
  };

  const { schema, changes } = convertSchema(input, "gemini");
  const props = (schema.properties as Record<string, JsonSchema>);
  assert.deepEqual(props.id, {
    anyOf: [{ type: "string" }, { type: "integer" }],
  });
  assert.deepEqual(props.kind, { enum: ["user"] });
  assert.ok(hasRule(changes, "oneOf-to-anyOf"));
  assert.ok(hasRule(changes, "const-to-enum"));
});

test("gemini: replaces empty object schemas with a string schema", () => {
  const input: JsonSchema = {
    type: "object",
    properties: {
      meta: {
        type: "object",
        additionalProperties: true,
        description: "Freeform",
      },
    },
    required: ["meta"],
  };

  const { schema, changes } = convertSchema(input, "gemini");
  const props = (schema.properties as Record<string, JsonSchema>);
  assert.deepEqual(props.meta, {
    type: "string",
    description: "Freeform (Free-form object; represented as a string for Gemini.)",
  });
  assert.ok(hasRule(changes, "empty-object-to-string"));
});

test("gemini: inlines local refs and removes $defs and $schema", () => {
  const input: JsonSchema = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $defs: {
      Address: {
        type: "object",
        properties: { city: { type: "string" } },
        required: ["city"],
        additionalProperties: false,
      },
    },
    type: "object",
    properties: {
      address: { $ref: "#/$defs/Address" },
    },
    required: ["address"],
    additionalProperties: false,
  };

  const { schema, changes } = convertSchema(input, "gemini");
  assert.equal(schema.$defs, undefined);
  assert.equal(schema.$schema, undefined);
  const props = (schema.properties as Record<string, JsonSchema>);
  assert.deepEqual(props.address, {
    type: "object",
    properties: { city: { type: "string" } },
    required: ["city"],
  });
  assert.ok(hasRule(changes, "dereference-$ref"));
  assert.ok(hasRule(changes, "remove-definitions"));
});

test("gemini: throws on circular refs and does not mutate the input", () => {
  const input: JsonSchema = {
    type: "object",
    properties: {
      name: { type: "string", default: "bob" },
    },
  };
  const snapshot = structuredClone(input);
  convertSchema(input, "gemini");
  assert.deepEqual(input, snapshot);

  const circular: JsonSchema = {
    $defs: {
      Node: {
        type: "object",
        properties: { next: { $ref: "#/$defs/Node" } },
      },
    },
    $ref: "#/$defs/Node",
  };
  assert.throws(
    () => convertSchema(circular, "gemini"),
    /Circular \$ref/,
  );
});
