from __future__ import annotations

from typing import Any

from ._deref import dereference
from ._types import JsonSchema, SchemaConversionError
from ._util import Reporter, clone_json, is_plain_object


def map_result_to_original(value: Any, original_schema: Any) -> Any:
    """Map a provider result back to the shape of the original schema.

    Optional object properties that the provider returned as ``None`` are
    removed again. Required properties, and properties whose original schema
    allows ``null``, keep their value.
    """
    if not is_plain_object(original_schema):
        raise SchemaConversionError("Schema must be a JSON object.")
    schema = dereference(clone_json(original_schema), Reporter())
    return _map_value(clone_json(value), schema)


def _map_value(value: Any, schema: JsonSchema) -> Any:
    if value is None:
        return value

    branch = _select_branch(value, schema)
    if branch is not None:
        return _map_value(value, branch)

    if isinstance(value, list):
        items = schema.get("items")
        if is_plain_object(items):
            return [_map_value(item, items) for item in value]
        return value

    if is_plain_object(value) and is_plain_object(schema.get("properties")):
        properties = schema["properties"]
        required = {
            key
            for key in (schema.get("required") if isinstance(schema.get("required"), list) else [])
            if isinstance(key, str)
        }
        out: dict[str, Any] = {}
        for key, item in value.items():
            if item is None and key in properties and key not in required:
                continue
            prop_schema = properties.get(key)
            out[key] = _map_value(item, prop_schema) if is_plain_object(prop_schema) else item
        return out

    return value


def _select_branch(value: Any, schema: JsonSchema) -> JsonSchema | None:
    for keyword in ("anyOf", "oneOf"):
        branches = schema.get(keyword)
        if not isinstance(branches, list):
            continue
        for branch in branches:
            if is_plain_object(branch) and _matches_type(value, branch):
                return branch
    return None


def _matches_type(value: Any, schema: JsonSchema) -> bool:
    schema_type = schema.get("type")
    if value is None:
        return schema_type == "null"
    if isinstance(value, list):
        return schema_type is None or schema_type == "array"
    if isinstance(value, dict):
        return (
            schema_type is None
            or schema_type == "object"
            or is_plain_object(schema.get("properties"))
            or is_plain_object(schema.get("additionalProperties"))
        )
    if isinstance(value, bool):
        return schema_type is None or schema_type == "boolean"
    if isinstance(value, str):
        return schema_type is None or schema_type == "string"
    if isinstance(value, (int, float)):
        return schema_type is None or schema_type in ("number", "integer")
    return False
