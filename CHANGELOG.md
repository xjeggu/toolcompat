# Changelog

## Unreleased

## v0.2.0 (2026-12-16)

- TypeScript scaffold with rule engine and tests for Gemini and OpenAI strict mode.
- `mapResultToOriginal` maps provider results back to the original schema shape.
- CLI with `check`, `convert` and `map` commands.
- MCP adapter (`convertMcpTools`) for OpenAI strict and Gemini.
- Python package with the same rules, mapping and tests.
- Anthropic strict tool target (TypeScript and Python, also in the MCP adapter): moves constraints that strict tools do not enforce into descriptions, sets `additionalProperties: false`, converts `oneOf` to `anyOf`, and requires an object root.
- Schema corpus (`corpus/`), live API verification script (`npm run matrix`) and generated compatibility matrix page (`npm run site`, `site/index.html`), deployed to GitHub Pages by `.github/workflows/matrix.yml`.
- OpenAI strict target: convert `oneOf` to `anyOf` and move formats outside its supported list into descriptions. Found by live API verification.
- Packaging for the first release: the npm package ships compiled JavaScript and type declarations from `dist/`, the Python package has PyPI metadata, a README, the license file and a `py.typed` marker.

## v0.1.0 (2026-12-14)

- Project started: README with problem, plan and roadmap, MIT license.
