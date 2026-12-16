import type { Change, ChangeAction, JsonSchema } from "./types.ts";

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function childPath(path: string, key: string | number): string {
  return `${path}.${String(key)}`;
}

export function appendDescription(schema: JsonSchema, note: string): void {
  const current = typeof schema.description === "string" ? schema.description : "";
  schema.description = current ? `${current} (${note})` : note;
}

export function cloneJson<T>(value: T): T {
  return structuredClone(value);
}

export class Reporter {
  readonly changes: Change[] = [];

  add(path: string, rule: string, action: ChangeAction, message: string): void {
    this.changes.push({ path, rule, action, message });
  }
}
