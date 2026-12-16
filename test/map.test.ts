import assert from "node:assert/strict";
import test from "node:test";
import { convertSchema, mapResultToOriginal } from "../src/index.ts";
import type { JsonSchema } from "../src/index.ts";

test("map: removes null values for optional properties from a strict-mode result", () => {
  const original: JsonSchema = {
    type: "object",
    properties: {
      name: { type: "string" },
      age: { type: "integer" },
      nickname: { type: "string" },
    },
    required: ["name"],
  };
  const { schema } = convertSchema(original, "openai-strict");
  assert.ok(schema.required instanceof Array);
  assert.equal((schema.required as unknown[]).length, 3);

  const result = mapResultToOriginal({ name: "Ada", age: 36, nickname: null }, original);
  assert.deepEqual(result, { name: "Ada", age: 36 });
});

test("map: keeps null for required properties that allow null", () => {
  const original: JsonSchema = {
    type: "object",
    properties: {
      name: { type: ["string", "null"] },
      note: { type: ["string", "null"] },
    },
    required: ["name"],
  };

  const result = mapResultToOriginal({ name: null, note: null }, original);
  assert.deepEqual(result, { name: null });
});

test("map: recurses into nested objects, arrays, $refs and anyOf branches", () => {
  const original: JsonSchema = {
    $defs: {
      Pet: {
        type: "object",
        properties: {
          species: { type: "string" },
          toy: { type: "string" },
        },
        required: ["species"],
      },
    },
    type: "object",
    properties: {
      owner: { type: "string" },
      pet: { $ref: "#/$defs/Pet" },
      pets: { type: "array", items: { $ref: "#/$defs/Pet" } },
      choice: { anyOf: [{ type: "string" }, { type: "integer" }] },
    },
    required: ["owner"],
  };

  const result = mapResultToOriginal(
    {
      owner: "Ada",
      pet: { species: "cat", toy: null },
      pets: [{ species: "dog", toy: "ball" }, { species: "fish", toy: null }],
      choice: null,
    },
    original,
  );

  assert.deepEqual(result, {
    owner: "Ada",
    pet: { species: "cat" },
    pets: [{ species: "dog", toy: "ball" }, { species: "fish" }],
  });
});

test("map: throws on non-object schemas", () => {
  assert.throws(
    () => mapResultToOriginal({}, "not a schema" as never),
    /must be a JSON object/,
  );
});
