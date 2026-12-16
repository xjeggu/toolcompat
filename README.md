# toolcompat

**One JSON Schema for every LLM provider.** Write your tool / function-calling schema once and use it with OpenAI (strict mode), Gemini (Google AI and Vertex), Anthropic and MCP, without the 400 errors.

> Status: early development (v0.2.0).

## The problem

Each provider accepts a different subset of JSON Schema:

- **Gemini** rejects `anyOf` next to other keywords, `$ref`/`$defs`, type arrays like `["string", "null"]`, `default` values and empty objects, and Google AI and Vertex differ from each other.
- **OpenAI strict mode** requires `additionalProperties: false`, every property in `required`, and optional fields expressed as nullable. It rejects `oneOf` and accepts only a small set of formats.
- **Anthropic** strict tools require `additionalProperties: false`, reject top-level combinators, and do not enforce numeric, string or array constraints.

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
- [x] CLI
- [x] Python package from the same rules
- [x] MCP adapter
- [x] Compatibility matrix site, verified against the real APIs
- [x] Anthropic strict tool target

## Install

```sh
npm install toolcompat   # TypeScript / JavaScript, Node >= 22.18, includes the CLI
pip install toolcompat   # Python >= 3.10
```

## Usage

```ts
import { convertSchema, mapResultToOriginal } from "toolcompat";

const { schema, changes } = convertSchema(mySchema, "gemini");
// schema: valid for Gemini, changes: list of every rewrite

// Map a provider result back: optional fields that came back as null are removed.
const restored = mapResultToOriginal(result, mySchema);
```

MCP tools can be converted in one call:

```ts
import { convertMcpTools } from "toolcompat";

const { tools, changes } = convertMcpTools(mcpTools, "openai-strict");
// tools: OpenAI chat completion tool objects with strict: true
// For "gemini": function declarations for tools[].functionDeclarations
// For "anthropic": Messages API tool objects with input_schema and strict: true
```

Supported targets: `anthropic`, `gemini`, `openai-strict`.

### CLI

```sh
toolcompat check schema.json --target gemini
toolcompat convert schema.json --target openai-strict
toolcompat map result.json schema.json
```

Use `-` as the file name to read from stdin.

### Verified compatibility matrix

The site at <https://xjeggu.github.io/toolcompat/> shows which corpus schemas the real provider APIs accept before and after conversion. Each schema is sent twice per provider as a tool definition for a forced tool call.

```sh
npm run matrix   # probes the APIs, writes site/matrix.json (needs API keys)
npm run site     # builds site/index.html from site/matrix.json
```

The matrix script reads `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` and `GEMINI_API_KEY` from the environment or a local `.env` file. Set `OPENAI_MODEL`, `ANTHROPIC_MODEL` and `GEMINI_MODEL` to override the default cheap models. The GitHub Actions workflow `.github/workflows/matrix.yml` uses the same values from repository secrets and deploys the page to GitHub Pages.

### Python

```python
from toolcompat import convert_schema, map_result_to_original

result = convert_schema(my_schema, "gemini")
schema = result["schema"]
changes = result["changes"]
restored = map_result_to_original(response, my_schema)
```

## Development

Requires Node >= 22.18 (runs TypeScript natively).

```sh
npm install
npm test
npm run typecheck
npm run build   # compiles src/ to dist/ (runs automatically before npm pack/publish)
node src/cli.ts --help
```

Python (>= 3.10):

```sh
PYTHONPATH=python python3 -m unittest discover -s python/tests
```

## Contributing

Provider rules are small and self-contained, so they make good first issues. Found a schema a provider rejects? Open an issue with the schema and the error message.

## License

MIT
