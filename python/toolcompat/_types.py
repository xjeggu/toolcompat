from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any

JsonSchema = dict[str, Any]
Target = str

TARGETS: tuple[Target, ...] = ("anthropic", "gemini", "openai-strict")


class SchemaConversionError(Exception):
    """Raised when a schema cannot be converted for the requested target."""


@dataclass(frozen=True)
class Change:
    """One rewrite made by a conversion rule."""

    path: str
    rule: str
    action: str
    message: str

    def to_dict(self) -> dict[str, str]:
        return asdict(self)
