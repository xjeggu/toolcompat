from __future__ import annotations

import copy
import unittest

from toolcompat import SchemaConversionError, convert_schema, map_result_to_original


def has_rule(changes: list[dict], rule: str) -> bool:
    return any(change["rule"] == rule for change in changes)


class GeminiTests(unittest.TestCase):
    def test_moves_default_constraints_and_formats_into_description(self) -> None:
        schema = {
            "type": "object",
            "properties": {
                "name": {
                    "type": "string",
                    "minLength": 1,
                    "pattern": "^[a-z]+$",
                    "default": "bob",
                    "format": "uuid",
                    "description": "User name",
                }
            },
            "required": ["name"],
            "additionalProperties": False,
        }
        result = convert_schema(schema, "gemini")
        self.assertEqual(
            result["schema"],
            {
                "type": "object",
                "properties": {
                    "name": {
                        "type": "string",
                        "description": 'User name (Default: "bob") (minLength: 1) (pattern: "^[a-z]+$") (format: "uuid")',
                    }
                },
                "required": ["name"],
            },
        )
        self.assertTrue(has_rule(result["changes"], "move-default-to-description"))
        self.assertTrue(has_rule(result["changes"], "move-constraint-to-description"))
        self.assertTrue(has_rule(result["changes"], "move-format-to-description"))
        self.assertTrue(has_rule(result["changes"], "remove-additionalProperties"))

    def test_converts_type_arrays_to_nullable_or_anyof(self) -> None:
        schema = {
            "type": "object",
            "properties": {
                "a": {"type": ["string", "null"]},
                "b": {"type": ["string", "number"]},
            },
            "required": ["a", "b"],
        }
        result = convert_schema(schema, "gemini")
        props = result["schema"]["properties"]
        self.assertEqual(props["a"], {"type": "string", "nullable": True})
        self.assertEqual(props["b"], {"anyOf": [{"type": "string"}, {"type": "number"}]})
        self.assertTrue(has_rule(result["changes"], "type-array-to-nullable"))
        self.assertTrue(has_rule(result["changes"], "type-array-to-anyOf"))

    def test_collapses_null_anyof_branch_and_handles_oneof_const(self) -> None:
        schema = {
            "type": "object",
            "properties": {
                "nickname": {
                    "anyOf": [{"type": "string"}, {"type": "null"}],
                    "description": "Nickname",
                },
                "id": {"oneOf": [{"type": "string"}, {"type": "integer"}]},
                "kind": {"const": "user"},
            },
            "required": ["nickname", "id", "kind"],
        }
        result = convert_schema(schema, "gemini")
        props = result["schema"]["properties"]
        self.assertEqual(
            props["nickname"],
            {"type": "string", "nullable": True, "description": "Nickname"},
        )
        self.assertEqual(props["id"], {"anyOf": [{"type": "string"}, {"type": "integer"}]})
        self.assertEqual(props["kind"], {"enum": ["user"]})
        self.assertTrue(has_rule(result["changes"], "anyOf-null-to-nullable"))
        self.assertTrue(has_rule(result["changes"], "oneOf-to-anyOf"))
        self.assertTrue(has_rule(result["changes"], "const-to-enum"))

    def test_replaces_empty_object_with_string(self) -> None:
        schema = {
            "type": "object",
            "properties": {
                "meta": {
                    "type": "object",
                    "additionalProperties": True,
                    "description": "Freeform",
                }
            },
            "required": ["meta"],
        }
        result = convert_schema(schema, "gemini")
        self.assertEqual(
            result["schema"]["properties"]["meta"],
            {
                "type": "string",
                "description": "Freeform (Free-form object; represented as a string for Gemini.)",
            },
        )
        self.assertTrue(has_rule(result["changes"], "empty-object-to-string"))

    def test_inlines_refs_and_does_not_mutate_input(self) -> None:
        schema = {
            "$schema": "https://json-schema.org/draft/2020-12/schema",
            "$defs": {
                "Address": {
                    "type": "object",
                    "properties": {"city": {"type": "string"}},
                    "required": ["city"],
                    "additionalProperties": False,
                }
            },
            "type": "object",
            "properties": {"address": {"$ref": "#/$defs/Address"}},
            "required": ["address"],
            "additionalProperties": False,
        }
        snapshot = copy.deepcopy(schema)
        result = convert_schema(schema, "gemini")
        self.assertEqual(schema, snapshot)
        self.assertNotIn("$defs", result["schema"])
        self.assertNotIn("$schema", result["schema"])
        self.assertEqual(
            result["schema"]["properties"]["address"],
            {
                "type": "object",
                "properties": {"city": {"type": "string"}},
                "required": ["city"],
            },
        )
        self.assertTrue(has_rule(result["changes"], "dereference-$ref"))
        self.assertTrue(has_rule(result["changes"], "remove-definitions"))

    def test_throws_on_circular_refs(self) -> None:
        circular = {
            "$defs": {"Node": {"type": "object", "properties": {"next": {"$ref": "#/$defs/Node"}}}},
            "$ref": "#/$defs/Node",
        }
        with self.assertRaisesRegex(SchemaConversionError, r"Circular \$ref"):
            convert_schema(circular, "gemini")


class OpenAIStrictTests(unittest.TestCase):
    def test_requires_all_properties_and_makes_optionals_nullable(self) -> None:
        schema = {
            "type": "object",
            "properties": {
                "name": {"type": "string"},
                "age": {"type": "integer", "minimum": 0},
                "nickname": {"type": "string", "enum": ["a", "b"]},
            },
            "required": ["name"],
        }
        result = convert_schema(schema, "openai-strict")
        self.assertEqual(
            result["schema"],
            {
                "type": "object",
                "additionalProperties": False,
                "required": ["name", "age", "nickname"],
                "properties": {
                    "name": {"type": "string"},
                    "age": {"type": ["integer", "null"], "minimum": 0},
                    "nickname": {"type": ["string", "null"], "enum": ["a", "b", None]},
                },
            },
        )
        self.assertTrue(has_rule(result["changes"], "additionalProperties-false"))
        self.assertTrue(has_rule(result["changes"], "required-all-properties"))
        self.assertTrue(has_rule(result["changes"], "optional-nullable"))

    def test_converts_oneof_and_moves_unsupported_formats(self) -> None:
        schema = {
            "type": "object",
            "properties": {
                "id": {"oneOf": [{"type": "string"}, {"type": "integer"}]},
                "template": {"type": "string", "format": "uri-template", "description": "URI template"},
                "link": {"type": "string", "format": "uri"},
                "mail": {"type": "string", "format": "email"},
                "tag": {"type": "string", "format": "uuid"},
            },
            "required": ["id", "template", "link", "mail", "tag"],
        }
        result = convert_schema(schema, "openai-strict")
        props = result["schema"]["properties"]
        self.assertEqual(props["id"], {"anyOf": [{"type": "string"}, {"type": "integer"}]})
        self.assertEqual(
            props["template"],
            {"type": "string", "description": 'URI template (format: "uri-template")'},
        )
        self.assertEqual(props["link"], {"type": "string", "description": 'format: "uri"'})
        self.assertEqual(props["mail"], {"type": "string", "format": "email"})
        self.assertEqual(props["tag"], {"type": "string", "format": "uuid"})
        self.assertTrue(has_rule(result["changes"], "oneOf-to-anyOf"))
        self.assertTrue(has_rule(result["changes"], "move-format-to-description"))

    def test_wraps_untyped_optional_and_rejects_invalid_input(self) -> None:
        schema = {
            "type": "object",
            "properties": {"anything": {"description": "Anything goes"}},
        }
        result = convert_schema(schema, "openai-strict")
        self.assertEqual(
            result["schema"]["properties"]["anything"],
            {"anyOf": [{}, {"type": "null"}], "description": "Anything goes"},
        )
        with self.assertRaisesRegex(SchemaConversionError, "Unknown target"):
            convert_schema({"type": "object"}, "unknown")
        with self.assertRaisesRegex(SchemaConversionError, "must be a JSON object"):
            convert_schema("not a schema", "openai-strict")


class AnthropicTests(unittest.TestCase):
    def test_moves_unsupported_constraints_and_formats(self) -> None:
        schema = {
            "$schema": "https://json-schema.org/draft/2020-12/schema",
            "type": "object",
            "properties": {
                "name": {
                    "type": "string",
                    "minLength": 1,
                    "pattern": "^[a-z]+$",
                    "format": "uri-template",
                    "description": "User name",
                },
                "age": {"type": "integer", "minimum": 0, "maximum": 120},
            },
            "required": ["name"],
            "additionalProperties": False,
        }
        result = convert_schema(schema, "anthropic")
        self.assertNotIn("$schema", result["schema"])
        props = result["schema"]["properties"]
        self.assertEqual(
            props["name"],
            {
                "type": "string",
                "description": 'User name (minLength: 1) (pattern: "^[a-z]+$") (format: "uri-template")',
            },
        )
        self.assertEqual(
            props["age"],
            {"type": "integer", "description": "minimum: 0 (maximum: 120)"},
        )
        self.assertTrue(has_rule(result["changes"], "move-constraint-to-description"))
        self.assertTrue(has_rule(result["changes"], "move-format-to-description"))

    def test_enforces_objects_and_converts_oneof(self) -> None:
        schema = {
            "type": "object",
            "properties": {
                "id": {"oneOf": [{"type": "string"}, {"type": "integer"}]},
                "nested": {
                    "type": "object",
                    "properties": {"flag": {"type": "boolean"}},
                },
                "free": {"type": "object"},
                "nullable": {"type": ["string", "null"]},
            },
            "required": ["id"],
            "additionalProperties": True,
        }
        result = convert_schema(schema, "anthropic")
        props = result["schema"]["properties"]
        self.assertEqual(props["id"], {"anyOf": [{"type": "string"}, {"type": "integer"}]})
        self.assertEqual(
            props["nested"],
            {
                "type": "object",
                "properties": {"flag": {"type": "boolean"}},
                "additionalProperties": False,
            },
        )
        self.assertEqual(
            props["free"],
            {"type": "object", "properties": {}, "additionalProperties": False},
        )
        self.assertEqual(props["nullable"], {"type": ["string", "null"]})
        self.assertFalse(result["schema"]["additionalProperties"])
        self.assertTrue(has_rule(result["changes"], "oneOf-to-anyOf"))
        self.assertTrue(has_rule(result["changes"], "additionalProperties-false"))

    def test_adds_root_object_type_and_rejects_bad_roots(self) -> None:
        schema = {"properties": {"name": {"type": "string"}}, "required": ["name"]}
        result = convert_schema(schema, "anthropic")
        self.assertEqual(
            result["schema"],
            {
                "type": "object",
                "properties": {"name": {"type": "string"}},
                "required": ["name"],
                "additionalProperties": False,
            },
        )
        self.assertTrue(has_rule(result["changes"], "root-object-type"))
        with self.assertRaisesRegex(SchemaConversionError, "object schema at the root"):
            convert_schema({"type": "string"}, "anthropic")
        with self.assertRaisesRegex(SchemaConversionError, 'does not support "anyOf"'):
            convert_schema({"anyOf": [{"type": "object"}, {"type": "object"}]}, "anthropic")

    def test_inlines_refs_and_does_not_mutate_input(self) -> None:
        schema = {
            "$defs": {
                "Address": {
                    "type": "object",
                    "properties": {"city": {"type": "string", "minLength": 1}},
                    "required": ["city"],
                }
            },
            "type": "object",
            "properties": {"address": {"$ref": "#/$defs/Address"}},
            "required": ["address"],
        }
        snapshot = copy.deepcopy(schema)
        result = convert_schema(schema, "anthropic")
        self.assertEqual(schema, snapshot)
        self.assertNotIn("$defs", result["schema"])
        self.assertEqual(
            result["schema"]["properties"]["address"],
            {
                "type": "object",
                "properties": {"city": {"type": "string", "description": "minLength: 1"}},
                "required": ["city"],
                "additionalProperties": False,
            },
        )
        self.assertTrue(has_rule(result["changes"], "dereference-$ref"))


class MapTests(unittest.TestCase):
    def test_removes_null_optional_properties(self) -> None:
        original = {
            "type": "object",
            "properties": {
                "name": {"type": "string"},
                "age": {"type": "integer"},
                "nickname": {"type": "string"},
            },
            "required": ["name"],
        }
        converted = convert_schema(original, "openai-strict")["schema"]
        self.assertEqual(len(converted["required"]), 3)
        self.assertEqual(
            map_result_to_original({"name": "Ada", "age": 36, "nickname": None}, original),
            {"name": "Ada", "age": 36},
        )

    def test_keeps_null_for_required_nullable_and_recurses(self) -> None:
        original = {
            "$defs": {
                "Pet": {
                    "type": "object",
                    "properties": {"species": {"type": "string"}, "toy": {"type": "string"}},
                    "required": ["species"],
                }
            },
            "type": "object",
            "properties": {
                "name": {"type": ["string", "null"]},
                "pet": {"$ref": "#/$defs/Pet"},
                "pets": {"type": "array", "items": {"$ref": "#/$defs/Pet"}},
            },
            "required": ["name"],
        }
        result = map_result_to_original(
            {
                "name": None,
                "pet": {"species": "cat", "toy": None},
                "pets": [{"species": "dog", "toy": "ball"}, {"species": "fish", "toy": None}],
            },
            original,
        )
        self.assertEqual(
            result,
            {
                "name": None,
                "pet": {"species": "cat"},
                "pets": [{"species": "dog", "toy": "ball"}, {"species": "fish"}],
            },
        )

    def test_throws_on_non_object_schema(self) -> None:
        with self.assertRaisesRegex(SchemaConversionError, "must be a JSON object"):
            map_result_to_original({}, "not a schema")


if __name__ == "__main__":
    unittest.main()
