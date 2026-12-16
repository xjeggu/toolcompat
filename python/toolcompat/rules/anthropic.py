from __future__ import annotations

import json
from typing import Any

from .._deref import dereference
from .._types import JsonSchema, SchemaConversionError
from .._util import Reporter, append_description, child_path, clone_json, is_plain_object

REMOVED_KEYWORDS = ["$schema", "$id", "$comment"]

CONSTRAINT_KEYWORDS = [
    "minLength",
    "maxLength",
    "pattern",
    "minimum",
    "maximum",
    "exclusiveMinimum",
    "exclusiveMaximum",
    "multipleOf",
    "minItems",
    "maxItems",
    "uniqueItems",
    "minProperties",
    "maxProperties",
]

SUPPORTED_FORMATS = {
    "date-time",
    "time",
    "date",
    "duration",
    "email",
    "hostname",
    "uri",
    "ipv4",
    "ipv6",
    "uuid",
}


def convert_anthropic_schema(schema: JsonSchema, report: Reporter) -> JsonSchema:
    resolved = dereference(clone_json(schema), report)
    converted = _convert_node(resolved, "$", report)
    if not is_plain_object(converted):
        raise SchemaConversionError("Schema root must be a JSON object.")
    for key in ("anyOf", "oneOf", "allOf"):
        if key in converted:
            raise SchemaConversionError(
                f'Anthropic tool input_schema does not support "{key}" at the top level.'
            )
    root_type = converted.get("type")
    is_object_root = root_type == "object" or (
        isinstance(root_type, list) and "object" in root_type
    )
    if not is_object_root:
        if root_type is None and is_plain_object(converted.get("properties")):
            converted["type"] = "object"
            report.add(
                "$",
                "root-object-type",
                "added",
                'Added "type": "object" at the root for Anthropic tool input_schema.',
            )
        else:
            raise SchemaConversionError(
                "Anthropic tool input_schema must be an object schema at the root."
            )
    return converted


def _convert_node(node: Any, path: str, report: Reporter) -> Any:
    if isinstance(node, bool):
        report.add(
            path,
            "boolean-schema",
            "rewritten",
            f"Boolean schema {str(node).lower()} replaced with an empty schema.",
        )
        return {}
    if not is_plain_object(node):
        return node
    s: JsonSchema = {**node}

    for key in REMOVED_KEYWORDS:
        if key in s:
            del s[key]
            report.add(path, f"remove-{key}", "removed", f'Removed keyword "{key}".')

    for key in CONSTRAINT_KEYWORDS:
        if key in s:
            value = s[key]
            del s[key]
            append_description(s, f"{key}: {json.dumps(value)}")
            report.add(
                path,
                "move-constraint-to-description",
                "moved-to-description",
                f'Moved constraint "{key}" into the description; Anthropic strict tools do not enforce it.',
            )

    fmt = s.get("format")
    if isinstance(fmt, str) and fmt not in SUPPORTED_FORMATS:
        del s["format"]
        append_description(s, f"format: {json.dumps(fmt)}")
        report.add(
            path,
            "move-format-to-description",
            "moved-to-description",
            f'Moved unsupported format "{fmt}" into the description.',
        )

    if is_plain_object(s.get("properties")):
        props: dict[str, Any] = {}
        for key, value in s["properties"].items():
            props[key] = _convert_node(
                value,
                child_path(child_path(path, "properties"), key),
                report,
            )
        s["properties"] = props

    if "items" in s:
        s["items"] = _convert_node(s["items"], child_path(path, "items"), report)

    if isinstance(s.get("oneOf"), list):
        branches = [
            _convert_node(branch, f"{path}.oneOf[{index}]", report)
            for index, branch in enumerate(s["oneOf"])
        ]
        del s["oneOf"]
        existing = s["anyOf"] if isinstance(s.get("anyOf"), list) else []
        s["anyOf"] = [*existing, *branches]
        report.add(
            path,
            "oneOf-to-anyOf",
            "rewritten",
            "Converted oneOf to anyOf; Anthropic strict tools only support anyOf.",
        )

    for keyword in ("anyOf", "allOf"):
        if isinstance(s.get(keyword), list):
            s[keyword] = [
                _convert_node(branch, f"{path}.{keyword}[{index}]", report)
                for index, branch in enumerate(s[keyword])
            ]

    type_value = s.get("type")
    is_object = (
        type_value == "object"
        or (isinstance(type_value, list) and "object" in type_value)
        or is_plain_object(s.get("properties"))
    )

    if is_object:
        if not is_plain_object(s.get("properties")):
            s["properties"] = {}
            report.add(
                path,
                "empty-object-properties",
                "added",
                'Added empty "properties" to object schema for Anthropic strict tool use.',
            )
        if s.get("additionalProperties") is not False:
            had = "additionalProperties" in s
            s["additionalProperties"] = False
            report.add(
                path,
                "additionalProperties-false",
                "rewritten" if had else "added",
                'Set "additionalProperties": false for Anthropic strict tool use.',
            )

    return s
