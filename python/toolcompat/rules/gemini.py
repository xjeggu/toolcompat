from __future__ import annotations

import json
from typing import Any

from .._types import JsonSchema, SchemaConversionError
from .._util import Reporter, append_description, child_path, clone_json, is_plain_object
from .._deref import dereference

REMOVED_KEYWORDS = [
    "$schema",
    "$id",
    "$comment",
    "$dynamicRef",
    "$recursiveRef",
    "additionalProperties",
    "patternProperties",
    "propertyNames",
    "dependentRequired",
    "dependentSchemas",
    "if",
    "then",
    "else",
    "not",
    "examples",
    "contentEncoding",
    "contentMediaType",
    "unevaluatedProperties",
    "unevaluatedItems",
    "prefixItems",
]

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
    "date",
    "time",
    "int32",
    "int64",
    "float",
    "double",
}


def convert_gemini_schema(schema: JsonSchema, report: Reporter) -> JsonSchema:
    resolved = dereference(clone_json(schema), report)
    converted = _convert_node(resolved, "$", report)
    if not is_plain_object(converted):
        raise SchemaConversionError("Schema root must be a JSON object.")
    return converted


def _json_value(value: Any) -> str:
    return json.dumps(value)


def _is_null_branch(branch: Any) -> bool:
    if not is_plain_object(branch) or branch.get("type") != "null":
        return False
    return all(key in ("type", "description") for key in branch)


def _merge_allof_branch(
    base: JsonSchema, branch: JsonSchema, path: str, report: Reporter
) -> JsonSchema:
    out: JsonSchema = {**base}
    for key, value in branch.items():
        if key == "properties" and is_plain_object(value) and is_plain_object(out.get("properties")):
            out["properties"] = {**out["properties"], **value}
        elif key == "required" and isinstance(value, list) and isinstance(out.get("required"), list):
            merged = list(dict.fromkeys([*out["required"], *value]))
            out["required"] = merged
        elif key not in out:
            out[key] = value
        elif key != "description" and _json_value(out[key]) != _json_value(value):
            report.add(
                path,
                "allOf-conflict",
                "rewritten",
                f'allOf conflict on "{key}"; kept the first value.',
            )
    return out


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
            report.add(
                path,
                f"remove-{key}",
                "removed",
                f'Removed keyword "{key}" unsupported by Gemini.',
            )

    if "default" in s:
        value = s["default"]
        del s["default"]
        append_description(s, f"Default: {_json_value(value)}")
        report.add(
            path,
            "move-default-to-description",
            "moved-to-description",
            'Moved "default" into the description.',
        )

    for key in CONSTRAINT_KEYWORDS:
        if key in s:
            value = s[key]
            del s[key]
            append_description(s, f"{key}: {_json_value(value)}")
            report.add(
                path,
                "move-constraint-to-description",
                "moved-to-description",
                f'Moved constraint "{key}" into the description.',
            )

    if isinstance(s.get("format"), str) and s["format"] not in SUPPORTED_FORMATS:
        fmt = s["format"]
        del s["format"]
        append_description(s, f"format: {_json_value(fmt)}")
        report.add(
            path,
            "move-format-to-description",
            "moved-to-description",
            f'Moved unsupported format "{fmt}" into the description.',
        )

    if "const" in s:
        value = s["const"]
        del s["const"]
        if "enum" not in s:
            s["enum"] = [value]
            report.add(
                path,
                "const-to-enum",
                "rewritten",
                'Converted "const" to a single-value "enum".',
            )
        else:
            report.add(
                path,
                "remove-const",
                "removed",
                'Removed "const" because "enum" is already present.',
            )

    if isinstance(s.get("allOf"), list):
        branches = s["allOf"]
        del s["allOf"]
        for index, branch in enumerate(branches):
            converted = _convert_node(branch, f"{path}.allOf[{index}]", report)
            if not is_plain_object(converted):
                raise SchemaConversionError(
                    f"allOf branch at {path}.allOf[{index}] is not an object schema."
                )
            s = _merge_allof_branch(s, converted, path, report)
        report.add(
            path,
            "merge-allOf",
            "rewritten",
            "Merged allOf branches into a single schema.",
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
        items = s["items"]
        if isinstance(items, list):
            report.add(
                path,
                "tuple-items",
                "rewritten",
                "Replaced tuple-style items array with its first schema.",
            )
            s["items"] = (
                _convert_node(items[0], child_path(path, "items"), report)
                if items
                else {}
            )
        else:
            s["items"] = _convert_node(items, child_path(path, "items"), report)

    if isinstance(s.get("oneOf"), list):
        branches = s["oneOf"]
        del s["oneOf"]
        existing = s["anyOf"] if isinstance(s.get("anyOf"), list) else []
        s["anyOf"] = [*existing, *branches]
        report.add(
            path,
            "oneOf-to-anyOf",
            "rewritten",
            "Converted oneOf to anyOf; exclusivity is not enforced by Gemini.",
        )

    if isinstance(s.get("type"), list):
        types = s["type"]
        if not all(isinstance(t, str) for t in types):
            raise SchemaConversionError(f"Invalid type array at {path}.")
        nullable = "null" in types
        non_null = [t for t in types if t != "null"]
        if not non_null:
            raise SchemaConversionError(f'Type array at {path} contains only "null".')
        if len(non_null) == 1:
            s["type"] = non_null[0]
            if nullable:
                s["nullable"] = True
            suffix = ' and "nullable": true' if nullable else ""
            report.add(
                path,
                "type-array-to-nullable",
                "rewritten",
                f'Replaced type array with type "{non_null[0]}"{suffix}.',
            )
        else:
            siblings: JsonSchema = {**s}
            s.clear()
            branches = []
            for type_name in non_null:
                branch: JsonSchema = {**siblings, "type": type_name}
                if nullable:
                    branch["nullable"] = True
                branches.append(branch)
            s["anyOf"] = branches
            report.add(
                path,
                "type-array-to-anyOf",
                "rewritten",
                "Replaced multi-type array with anyOf branches.",
            )

    if isinstance(s.get("anyOf"), list):
        branches = [
            _convert_node(branch, f"{path}.anyOf[{index}]", report)
            for index, branch in enumerate(s["anyOf"])
        ]

        if any(_is_null_branch(branch) for branch in branches):
            branches = [b for b in branches if not _is_null_branch(b)]
            s["nullable"] = True
            report.add(
                path,
                "anyOf-null-to-nullable",
                "rewritten",
                'Replaced null anyOf branch with "nullable": true.',
            )

        flattened: list[Any] = []
        for branch in branches:
            if (
                is_plain_object(branch)
                and isinstance(branch.get("anyOf"), list)
                and len(branch) == 1
            ):
                flattened.extend(branch["anyOf"])
            else:
                flattened.append(branch)
        branches = flattened

        if len(branches) == 1:
            single = branches[0]
            if not is_plain_object(single):
                raise SchemaConversionError(
                    f"anyOf branch at {path} is not an object schema."
                )
            del s["anyOf"]
            s = {**s, **single}
            report.add(
                path,
                "flatten-single-anyOf",
                "rewritten",
                "Collapsed anyOf with a single branch.",
            )
        elif len(branches) > 1:
            siblings = {key: value for key, value in s.items() if key != "anyOf"}
            sibling_keys = list(siblings.keys())
            if siblings:
                distributed: list[Any] = []
                for branch in branches:
                    if not is_plain_object(branch):
                        distributed.append(branch)
                        continue
                    merged: JsonSchema = {**siblings, **branch}
                    if "description" in branch and "description" in siblings:
                        merged["description"] = branch["description"]
                    distributed.append(merged)
                s = {"anyOf": distributed}
                report.add(
                    path,
                    "distribute-anyOf-siblings",
                    "rewritten",
                    f"Moved keywords {', '.join(sibling_keys)} into each anyOf branch.",
                )
            else:
                s["anyOf"] = branches
        else:
            del s["anyOf"]

    if s.get("type") == "object":
        props = s.get("properties")
        if not is_plain_object(props) or not props:
            description = s["description"] if isinstance(s.get("description"), str) else ""
            note = "Free-form object; represented as a string for Gemini."
            nullable = s.get("nullable") is True
            s = {
                "type": "string",
                "description": f"{description} ({note})" if description else note,
            }
            if nullable:
                s["nullable"] = True
            report.add(
                path,
                "empty-object-to-string",
                "rewritten",
                "Replaced empty object schema with a string schema.",
            )

    return s
