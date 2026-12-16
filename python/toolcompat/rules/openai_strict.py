from __future__ import annotations

import json
from typing import Any

from .._types import JsonSchema, SchemaConversionError
from .._util import Reporter, append_description, child_path, clone_json, is_plain_object
from .._deref import dereference

REMOVED_KEYWORDS = ["$schema", "$id", "$comment"]

SUPPORTED_FORMATS = {
    "date-time",
    "time",
    "date",
    "duration",
    "email",
    "hostname",
    "ipv4",
    "ipv6",
    "uuid",
}


def convert_openai_strict_schema(schema: JsonSchema, report: Reporter) -> JsonSchema:
    resolved = dereference(clone_json(schema), report)
    converted = _convert_node(resolved, "$", report)
    if not is_plain_object(converted):
        raise SchemaConversionError("Schema root must be a JSON object.")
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

    if isinstance(s.get("format"), str) and s["format"] not in SUPPORTED_FORMATS:
        fmt = s["format"]
        del s["format"]
        append_description(s, f"format: {json.dumps(fmt)}")
        report.add(
            path,
            "move-format-to-description",
            "moved-to-description",
            f'Moved unsupported format "{fmt}" into the description.',
        )

    original_required = {
        key
        for key in (s.get("required") if isinstance(s.get("required"), list) else [])
        if isinstance(key, str)
    }

    if "items" in s:
        s["items"] = _convert_node(s["items"], child_path(path, "items"), report)
    for keyword in ("anyOf", "oneOf", "allOf"):
        if isinstance(s.get(keyword), list):
            s[keyword] = [
                _convert_node(branch, f"{path}.{keyword}[{index}]", report)
                for index, branch in enumerate(s[keyword])
            ]
    if isinstance(s.get("oneOf"), list):
        branches = s["oneOf"]
        del s["oneOf"]
        existing = s["anyOf"] if isinstance(s.get("anyOf"), list) else []
        s["anyOf"] = [*existing, *branches]
        report.add(
            path,
            "oneOf-to-anyOf",
            "rewritten",
            "Converted oneOf to anyOf; OpenAI strict mode does not permit oneOf.",
        )

    if is_plain_object(s.get("properties")):
        props: dict[str, Any] = {}
        for key, value in s["properties"].items():
            prop_path = child_path(child_path(path, "properties"), key)
            converted = _convert_node(value, prop_path, report)
            if key not in original_required:
                converted = _make_nullable(converted, prop_path, report)
            props[key] = converted
        s["properties"] = props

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
                'Added empty "properties" to object schema for strict mode.',
            )
        if s.get("additionalProperties") is not False:
            had = "additionalProperties" in s
            s["additionalProperties"] = False
            report.add(
                path,
                "additionalProperties-false",
                "rewritten" if had else "added",
                'Set "additionalProperties": false for OpenAI strict mode.',
            )
        keys = list(s["properties"].keys())
        if s.get("required") != keys:
            s["required"] = keys
            report.add(
                path,
                "required-all-properties",
                "rewritten",
                "Listed every property in required for OpenAI strict mode.",
            )

    return s


def _has_null_branch(branches: list[Any]) -> bool:
    return any(
        is_plain_object(branch) and branch.get("type") == "null" and len(branch) == 1
        for branch in branches
    )


def _make_nullable(schema: Any, path: str, report: Reporter) -> Any:
    if not is_plain_object(schema):
        return schema
    s: JsonSchema = {**schema}

    if isinstance(s.get("anyOf"), list):
        branches = s["anyOf"]
        if not _has_null_branch(branches):
            s["anyOf"] = [*branches, {"type": "null"}]
    elif isinstance(s.get("oneOf"), list):
        branches = s["oneOf"]
        if not _has_null_branch(branches):
            s["oneOf"] = [*branches, {"type": "null"}]
    elif isinstance(s.get("type"), str):
        if s["type"] != "null":
            s["type"] = [s["type"], "null"]
        if isinstance(s.get("enum"), list) and None not in s["enum"]:
            s["enum"] = [*s["enum"], None]
    elif isinstance(s.get("type"), list):
        if "null" not in s["type"]:
            s["type"] = [*s["type"], "null"]
        if isinstance(s.get("enum"), list) and None not in s["enum"]:
            s["enum"] = [*s["enum"], None]
    elif isinstance(s.get("enum"), list):
        if None not in s["enum"]:
            s["enum"] = [*s["enum"], None]
    else:
        inner: JsonSchema = {**s}
        description = inner.get("description")
        if isinstance(description, str):
            del inner["description"]
        wrapped: JsonSchema = {"anyOf": [inner, {"type": "null"}]}
        if isinstance(description, str):
            wrapped["description"] = description
        report.add(
            path,
            "optional-nullable",
            "rewritten",
            "Made optional property nullable for OpenAI strict mode.",
        )
        return wrapped

    report.add(
        path,
        "optional-nullable",
        "rewritten",
        "Made optional property nullable for OpenAI strict mode.",
    )
    return s
