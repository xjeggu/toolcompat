import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

function runCli(args: string[], input?: string) {
  return spawnSync(process.execPath, [cli, ...args], { input, encoding: "utf8" });
}

test("cli: check reads a schema from stdin and lists changes", () => {
  const schema = {
    type: "object",
    properties: { name: { type: "string", default: "bob" } },
    required: ["name"],
  };
  const result = runCli(["check", "-", "--target", "gemini"], JSON.stringify(schema));
  assert.equal(result.status, 0);
  assert.match(result.stdout, /gemini: schema is valid \(1 change\)/);
  assert.match(result.stdout, /move-default-to-description/);
});

test("cli: convert prints a strict-mode schema as JSON", () => {
  const schema = {
    type: "object",
    properties: { name: { type: "string" }, note: { type: "string" } },
    required: ["name"],
  };
  const result = runCli(["convert", "-", "--target", "openai-strict", "--compact"], JSON.stringify(schema));
  assert.equal(result.status, 0);
  const output = JSON.parse(result.stdout);
  assert.equal(output.additionalProperties, false);
  assert.deepEqual(output.required, ["name", "note"]);
  assert.deepEqual(output.properties.note.type, ["string", "null"]);
});

test("cli: map reads result and schema files", () => {
  const dir = mkdtempSync(join(tmpdir(), "toolcompat-"));
  const schemaFile = join(dir, "schema.json");
  const resultFile = join(dir, "result.json");
  writeFileSync(
    schemaFile,
    JSON.stringify({
      type: "object",
      properties: { name: { type: "string" }, note: { type: "string" } },
      required: ["name"],
    }),
  );
  writeFileSync(resultFile, JSON.stringify({ name: "Ada", note: null }));

  const result = runCli(["map", resultFile, schemaFile]);
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout), { name: "Ada" });
});

test("cli: reports errors with a nonzero exit code", () => {
  const unknownTarget = runCli(["check", "-", "--target", "nope"], "{}");
  assert.equal(unknownTarget.status, 1);
  assert.match(unknownTarget.stderr, /Unknown target "nope"/);

  const invalidJson = runCli(["check", "-", "--target", "gemini"], "{not json");
  assert.equal(invalidJson.status, 1);
  assert.match(invalidJson.stderr, /Invalid JSON/);

  const missingFile = runCli(["check"]);
  assert.equal(missingFile.status, 1);
  assert.match(missingFile.stderr, /Missing schema file/);
});

test("cli: prints help and version", () => {
  const help = runCli(["--help"]);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage: toolcompat/);

  const version = runCli(["--version"]);
  assert.equal(version.status, 0);
  assert.equal(version.stdout.trim(), "0.2.0");
});
