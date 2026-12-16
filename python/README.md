# toolcompat

**One JSON Schema for every LLM provider.** Write your tool / function-calling schema once and use it with OpenAI (strict mode), Gemini (Google AI and Vertex) and Anthropic, without the 400 errors.

This is the Python package. A TypeScript package with the same rules, a CLI and an MCP adapter is available on npm as [`toolcompat`](https://www.npmjs.com/package/toolcompat).

## Install

```sh
pip install toolcompat
```

Requires Python >= 3.10. No dependencies.

## Usage

```python
from toolcompat import convert_schema, map_result_to_original

result = convert_schema(my_schema, "gemini")
schema = result["schema"]    # valid for Gemini
changes = result["changes"]  # list of every rewrite

# Map a provider result back: optional fields that came back as None are removed.
restored = map_result_to_original(response, my_schema)
```

Supported targets: `anthropic`, `gemini`, `openai-strict`.

Constraints a target can't express (`minLength`, `pattern`, …) move into the `description`, and every change is reported. Schemas that cannot be converted raise `SchemaConversionError`.

## Links

- Source, issues and full documentation: <https://github.com/xjeggu/toolcompat>
- Compatibility matrix verified against the real APIs: <https://xjeggu.github.io/toolcompat/>

## License

MIT
