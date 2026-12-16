# toolcompat

**One JSON Schema for every LLM provider.** Write your tool / function-calling schema once and use it with OpenAI (strict mode), Gemini (Google AI and Vertex), Anthropic and MCP, without the 400 errors.

> Status: early development (v0.1.0). Nothing is published to npm or PyPI yet.

## The problem

Each provider accepts a different subset of JSON Schema:

- **Gemini** rejects `anyOf` next to other keywords, `$ref`/`$defs`, type arrays like `["string", "null"]`, `default` values and empty objects, and Google AI and Vertex differ from each other.
- **OpenAI strict mode** requires `additionalProperties: false`, every property in `required`, and optional fields expressed as nullable.
- **Anthropic** is permissive, but not identical.

So schemas from MCP servers, Pydantic or Zod break as soon as you switch models, and every framework ships its own partial patch.

## What toolcompat does

1. **Converts** one schema into a valid schema for each target.
2. **Maps results back.** If OpenAI strict mode returns `null` for a field that was optional in your schema, toolcompat removes it, so your own validation keeps working.
3. **Never drops things silently.** Constraints a target can't express (`minLength`, `pattern`, …) move into the `description`, and every change is reported.
4. **Checks** schemas from the command line: `toolcompat check schema.json --target gemini`.
5. **Verified compatibility matrix.** CI runs a schema corpus against the real APIs and publishes the results.

## Roadmap

- [x] Rule engine and test corpus (TypeScript): Gemini and OpenAI strict first
- [x] Mapping results back to the original shape
- [ ] CLI
- [ ] Python package from the same rules
- [ ] Compatibility matrix site, verified against the real APIs
- [ ] MCP adapter

## Usage

```ts
import { convertSchema, mapResultToOriginal } from "toolcompat";

const { schema, changes } = convertSchema(mySchema, "gemini");
// schema: valid for Gemini, changes: list of every rewrite

// Map a provider result back: optional fields that came back as null are removed.
const restored = mapResultToOriginal(result, mySchema);
```

Supported targets: `gemini`, `openai-strict`.

## Development

Requires Node >= 22.18 (runs TypeScript natively).

```sh
npm install
npm test
npm run typecheck
```

## Contributing

Provider rules are small and self-contained, so they make good first issues. Found a schema a provider rejects? Open an issue with the schema and the error message.

## License

MIT
