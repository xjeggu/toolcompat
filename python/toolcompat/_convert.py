from __future__ import annotations

from typing import Any

from ._types import TARGETS, JsonSchema, SchemaConversionError, Target
from ._util import Reporter, clone_json, is_plain_object
from .rules.gemini import convert_gemini_schema
from .rules.openai_strict import convert_openai_strict_schema


def convert_schema(schema: Any, target: Target) -> dict[str, Any]:
    """Convert a JSON Schema for the given provider target.

    Returns ``{"schema": converted_schema, "changes": [...]}``.
    """
    if not is_plain_object(schema):
        raise SchemaConversionError("Schema must be a JSON object.")
    report = Reporter()
    source = clone_json(schema)

    if target == "gemini":
        output = convert_gemini_schema(source, report)
    elif target == "openai-strict":
        output = convert_openai_strict_schema(source, report)
    else:
        raise SchemaConversionError(f'Unknown target "{target}".')

    return {
        "schema": output,
        "changes": [change.to_dict() for change in report.changes],
    }


__all__ = ["TARGETS", "convert_schema"]
