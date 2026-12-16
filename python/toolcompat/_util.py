from __future__ import annotations

import copy
from typing import Any

from ._types import Change, JsonSchema


def is_plain_object(value: Any) -> bool:
    return isinstance(value, dict)


def child_path(path: str, key: str | int) -> str:
    return f"{path}.{key}"


def append_description(schema: JsonSchema, note: str) -> None:
    current = schema.get("description")
    if not isinstance(current, str):
        current = ""
    schema["description"] = f"{current} ({note})" if current else note


def clone_json(value: Any) -> Any:
    return copy.deepcopy(value)


class Reporter:
    def __init__(self) -> None:
        self.changes: list[Change] = []

    def add(self, path: str, rule: str, action: str, message: str) -> None:
        self.changes.append(Change(path=path, rule=rule, action=action, message=message))
