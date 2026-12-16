from __future__ import annotations

from typing import Any

from ._types import JsonSchema, SchemaConversionError
from ._util import Reporter, clone_json, is_plain_object


def _decode_pointer_token(token: str) -> str:
    return token.replace("~1", "/").replace("~0", "~")


def dereference(root: JsonSchema, report: Reporter) -> JsonSchema:
    """Inline all local $ref pointers and remove root $defs / definitions."""
    document = clone_json(root)

    def resolve_ref(ref: str, path: str, stack: list[str]) -> Any:
        if not ref.startswith("#/"):
            raise SchemaConversionError(
                f'Unsupported $ref "{ref}" at {path}: only local JSON Pointer refs are supported.'
            )
        if ref in stack:
            raise SchemaConversionError(
                f'Circular $ref "{ref}" at {path} cannot be inlined.'
            )
        tokens = [_decode_pointer_token(token) for token in ref[2:].split("/")]
        target: Any = document
        for token in tokens:
            if is_plain_object(target) and token in target:
                target = target[token]
            else:
                raise SchemaConversionError(f'Unresolvable $ref "{ref}" at {path}.')
        resolved = resolve_node(clone_json(target), path, [*stack, ref], False)
        report.add(path, "dereference-$ref", "rewritten", f'Inlined local $ref "{ref}".')
        return resolved

    def resolve_node(node: Any, path: str, stack: list[str], is_root: bool) -> Any:
        if isinstance(node, list):
            return [
                resolve_node(item, f"{path}[{index}]", stack, False)
                for index, item in enumerate(node)
            ]
        if not is_plain_object(node):
            return node
        if isinstance(node.get("$ref"), str):
            resolved = resolve_ref(node["$ref"], path, stack)
            siblings: dict[str, Any] = {}
            for key, value in node.items():
                if key != "$ref":
                    siblings[key] = resolve_node(value, f"{path}.{key}", stack, False)
            if not siblings:
                return resolved
            if not is_plain_object(resolved):
                raise SchemaConversionError(
                    f"$ref with sibling keywords at {path} did not resolve to an object schema."
                )
            report.add(
                path,
                "merge-$ref-siblings",
                "rewritten",
                "Merged keywords next to $ref into the inlined schema.",
            )
            return {**resolved, **siblings}
        out: dict[str, Any] = {}
        for key, value in node.items():
            if is_root and key in ("$defs", "definitions"):
                continue
            out[key] = resolve_node(value, f"{path}.{key}", stack, False)
        return out

    result = resolve_node(document, "$", [], True)
    if not is_plain_object(result):
        raise SchemaConversionError("Schema root must be a JSON object.")
    for defs_key in ("$defs", "definitions"):
        if defs_key in root:
            report.add(
                "$",
                "remove-definitions",
                "removed",
                f'Removed "{defs_key}" after resolving references.',
            )
    return result
