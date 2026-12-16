#!/usr/bin/env node
import { readFileSync } from "node:fs";
import process from "node:process";
import { convertSchema, mapResultToOriginal, TARGETS } from "./index.ts";
import type { JsonSchema, Target } from "./types.ts";

const USAGE = `Usage: toolcompat <command> [options]

Commands:
  check <schema.json> --target <target>   Validate a schema for a target and list changes
  convert <schema.json> --target <target> Print the converted schema as JSON
  map <result.json> <schema.json>         Map a provider result back to the original schema

Targets: ${TARGETS.join(", ")}

Use "-" as file name to read from stdin.
Options:
  --target <target>  Target provider (required for check and convert)
  --compact          Print JSON on a single line
  -h, --help         Show this help
  -v, --version      Show the version
`;

interface Options {
  command?: string;
  target?: string;
  files: string[];
  compact: boolean;
  help: boolean;
  version: boolean;
}

function parseArgs(argv: string[]): Options {
  const options: Options = {
    files: [],
    compact: false,
    help: false,
    version: false,
  };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "-h" || arg === "--help") {
      options.help = true;
    } else if (arg === "-v" || arg === "--version") {
      options.version = true;
    } else if (arg === "--compact") {
      options.compact = true;
    } else if (arg === "--target") {
      const value = argv[++index];
      if (value === undefined) {
        throw new Error('Missing value for "--target".');
      }
      options.target = value;
    } else if (arg.startsWith("--target=")) {
      options.target = arg.slice("--target=".length);
    } else if (arg.startsWith("-") && arg !== "-") {
      throw new Error(`Unknown option "${arg}".`);
    } else if (options.command === undefined) {
      options.command = arg;
    } else {
      options.files.push(arg);
    }
  }
  return options;
}

function readText(path: string): string {
  if (path === "-") {
    return readFileSync(0, "utf8");
  }
  return readFileSync(path, "utf8");
}

function readJson(path: string, label: string): unknown {
  const text = readText(path);
  try {
    return JSON.parse(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid JSON in ${label}: ${message}`);
  }
}

function readSchema(path: string): JsonSchema {
  const value = readJson(path, `schema "${path}"`);
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`Schema "${path}" must be a JSON object.`);
  }
  return value as JsonSchema;
}

function requireTarget(value: string | undefined): Target {
  if (value === undefined) {
    throw new Error('Missing "--target".');
  }
  if (!TARGETS.includes(value as Target)) {
    throw new Error(
      `Unknown target "${value}". Supported targets: ${TARGETS.join(", ")}.`,
    );
  }
  return value as Target;
}

function stringify(value: unknown, compact: boolean): string {
  return compact ? JSON.stringify(value) : JSON.stringify(value, null, 2);
}

function readVersion(): string {
  try {
    const raw = readFileSync(new URL("../package.json", import.meta.url), "utf8");
    const parsed = JSON.parse(raw) as { version?: string };
    return parsed.version ?? "unknown";
  } catch {
    return "unknown";
  }
}

function main(argv: string[]): number {
  try {
    const options = parseArgs(argv);
    if (options.version) {
      console.log(readVersion());
      return 0;
    }
    if (options.help) {
      console.log(USAGE);
      return 0;
    }
    if (options.command === undefined) {
      console.error(USAGE);
      return 2;
    }

    switch (options.command) {
      case "check": {
        const file = options.files[0];
        if (file === undefined) {
          throw new Error('Missing schema file. See "toolcompat --help".');
        }
        const target = requireTarget(options.target);
        const { changes } = convertSchema(readSchema(file), target);
        console.log(
          `${target}: schema is valid (${changes.length} ${changes.length === 1 ? "change" : "changes"})`,
        );
        for (const change of changes) {
          console.log(`  [${change.action}] ${change.path} (${change.rule}): ${change.message}`);
        }
        return 0;
      }
      case "convert": {
        const file = options.files[0];
        if (file === undefined) {
          throw new Error('Missing schema file. See "toolcompat --help".');
        }
        const target = requireTarget(options.target);
        const { schema } = convertSchema(readSchema(file), target);
        console.log(stringify(schema, options.compact));
        return 0;
      }
      case "map": {
        const [resultFile, schemaFile] = options.files;
        if (resultFile === undefined || schemaFile === undefined) {
          throw new Error('Usage: toolcompat map <result.json> <schema.json>');
        }
        const result = readJson(resultFile, `result "${resultFile}"`);
        const mapped = mapResultToOriginal(result, readSchema(schemaFile));
        console.log(stringify(mapped, options.compact));
        return 0;
      }
      default:
        throw new Error(`Unknown command "${options.command}". See "toolcompat --help".`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Error: ${message}`);
    return 1;
  }
}

process.exitCode = main(process.argv.slice(2));
