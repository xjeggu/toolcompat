export type JsonSchema = Record<string, unknown>;

export type Target = "anthropic" | "gemini" | "openai-strict";

export type ChangeAction = "added" | "removed" | "rewritten" | "moved-to-description";

export interface Change {
  /** Path to the affected schema node, e.g. `$.properties.address`. */
  path: string;
  /** Identifier of the rule that made the change. */
  rule: string;
  action: ChangeAction;
  message: string;
}

export interface ConversionResult {
  schema: JsonSchema;
  changes: Change[];
}

export class SchemaConversionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SchemaConversionError";
  }
}
