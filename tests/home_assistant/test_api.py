"""Tests for custom_components/pantryrun/api.py (no Home Assistant needed).

The interop tests build a list with the app's own libraries (JS Yjs +
libsodium, tests/home_assistant/interop) and check both directions: Python
reads what the app writes, and the app reads what Python writes. They need
node and `npm ci` in interop/; without those they are skipped.
"""

from __future__ import annotations

import ast
import base64
import importlib.util
import json
import shutil
import subprocess
import sys
from pathlib import Path

import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding

ROOT = Path(__file__).resolve().parents[2]
API_PATH = ROOT / "custom_components" / "pantryrun" / "api.py"
INTEROP = Path(__file__).resolve().parent / "interop"

# Load api.py by path: importing the package would import Home Assistant.
_spec = importlib.util.spec_from_file_location("pantryrun_api", API_PATH)
api = importlib.util.module_from_spec(_spec)
sys.modules["pantryrun_api"] = api
_spec.loader.exec_module(api)

HAVE_NODE = shutil.which("node") is not None and (INTEROP / "node_modules" / "yjs").exists()
needs_node = pytest.mark.skipif(not HAVE_NODE, reason="node + interop/node_modules needed")


@pytest.fixture(scope="module")
def fixture(tmp_path_factory) -> dict:
    if not HAVE_NODE:
        pytest.skip("node + interop/node_modules needed")
    out = tmp_path_factory.mktemp("fx") / "fixture.json"
    subprocess.run(["node", str(INTEROP / "make_fixture.js"), str(out)], check=True)
    data = json.loads(out.read_text())
    data["path"] = str(out)
    data["key"] = base64.b64decode(data["masterKey"])
    return data


def _node_items(fixture: dict, envelopes: list[dict]) -> dict:
    result = subprocess.run(
        ["node", str(INTEROP / "verify_update.js")],
        input=json.dumps(
            {
                "fixturePath": fixture["path"],
                "masterKey": fixture["masterKey"],
                "listId": fixture["listId"],
                "envelopes": envelopes,
            }
        ),
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(result.stdout)


def test_api_module_does_not_import_home_assistant():
    tree = ast.parse(API_PATH.read_text())
    names = [
        alias.name
        for node in ast.walk(tree)
        if isinstance(node, ast.Import)
        for alias in node.names
    ] + [node.module or "" for node in ast.walk(tree) if isinstance(node, ast.ImportFrom)]
    assert not [n for n in names if n.startswith("homeassistant")]


def test_seal_and_unseal_round_trip():
    private_pem, public_pem = api.generate_keypair()
    public = serialization.load_pem_public_key(public_pem.encode())
    assert public.key_size == 3072
    master = bytes(range(32))
    sealed = public.encrypt(
        master,
        padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None),
    )
    assert api.unseal_master_key(private_pem, base64.b64encode(sealed).decode()) == master


def test_unseal_with_the_wrong_key_raises():
    _, public_pem = api.generate_keypair()
    other_private, _ = api.generate_keypair()
    public = serialization.load_pem_public_key(public_pem.encode())
    sealed = public.encrypt(
        bytes(32),
        padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None),
    )
    with pytest.raises(api.WrongKeyError):
        api.unseal_master_key(other_private, base64.b64encode(sealed).decode())


def test_envelope_round_trip_and_aad_binding():
    key = bytes(range(32))
    env = api.encrypt_update(b"hello", "list_a", key)
    assert set(env) == {"ciphertext", "iv", "tag"}
    assert base64.b64decode(env["iv"]) and len(base64.b64decode(env["iv"])) == 24
    assert api.decrypt_update(env, "list_a", key) == b"hello"
    with pytest.raises(ValueError):
        api.decrypt_update(env, "list_b", key)
    with pytest.raises(ValueError):
        api.decrypt_update(env, "list_a", bytes(32))


def test_b64decode_accepts_both_alphabets():
    raw = bytes([0xFB, 0xFF, 0xBF])
    assert api.b64decode(base64.b64encode(raw).decode()) == raw
    assert api.b64decode(base64.urlsafe_b64encode(raw).decode().rstrip("=")) == raw


def _empty_list_doc():
    from pycrdt import Doc, Map

    doc = Doc()
    meta = doc.get("meta", type=Map)
    with doc.transaction():
        meta["id"] = "list_x"
        meta["familyId"] = "fam"
        meta["name"] = "Costco"
        meta["isDeleted"] = False
        meta["version"] = 1
    return doc


def test_mutators_in_python():
    doc = _empty_list_doc()
    item_id, update = api.add_item(doc, "  Milk ", quantity=2, notes="2%")
    assert update
    [item] = api.list_items(doc)
    assert item["id"] == item_id and item["name"] == "Milk" and item["quantity"] == 2
    assert item["listId"] == "list_x" and item["familyId"] == "fam"
    assert item["notes"] == "2%" and item["isChecked"] is False and item["addedBy"] == "home-assistant"

    assert api.update_item(doc, item_id, checked=True, name="Oat milk")
    [item] = api.list_items(doc)
    assert item["isChecked"] is True and item["name"] == "Oat milk" and item["version"] == 2

    assert api.update_item(doc, "item_missing", checked=True) is None
    assert api.delete_items(doc, ["item_missing"]) is None
    assert api.delete_items(doc, [item_id])
    assert api.list_items(doc) == []
    assert api.active_lists({"list_x": doc}) == {
        "list_x": {"id": "list_x", "name": "Costco", "isDeleted": False}
    }


def test_build_docs_skips_family_doc_and_bad_envelopes():
    key = bytes(range(32))
    doc = _empty_list_doc()
    good = api.encrypt_update(doc.get_update(), "list_x", key)
    bad = api.encrypt_update(doc.get_update(), "list_x", bytes(32))
    docs, failures = api.build_docs(
        {"list_x": [good, bad, {"iv": "!!"}], "__family__": [good]}, key
    )
    assert list(docs) == ["list_x"] and failures == 2
    assert api.list_info(docs["list_x"])["name"] == "Costco"


@needs_node
def test_reads_a_list_written_by_the_app(fixture):
    docs, failures = api.build_docs(fixture["updates"], fixture["key"])
    assert failures == 1  # the envelope under another family's key
    assert list(docs) == [fixture["listId"]]  # __family__ skipped
    assert api.active_lists(docs)[fixture["listId"]]["name"] == "Weekly Groceries"
    items = {i["name"]: i for i in api.list_items(docs[fixture["listId"]])}
    assert set(items) == {"Milk", "Eggs"}  # deleted item hidden
    assert items["Milk"]["quantity"] == 2 and items["Milk"]["notes"] == "Brand: Natrel"
    assert items["Eggs"]["isChecked"] is True


@needs_node
def test_unseals_a_key_sealed_by_node(fixture):
    assert api.unseal_master_key(fixture["privateKey"], fixture["sealedMasterKey"]) == fixture["key"]


@needs_node
def test_the_app_reads_what_python_writes(fixture):
    docs, _ = api.build_docs(fixture["updates"], fixture["key"])
    doc = docs[fixture["listId"]]
    list_id = fixture["listId"]
    envelopes = []

    new_id, update = api.add_item(doc, "Bananas", quantity=6)
    envelopes.append(api.encrypt_update(update, list_id, fixture["key"]))
    envelopes.append(
        api.encrypt_update(api.update_item(doc, "item_milk", checked=True), list_id, fixture["key"])
    )
    envelopes.append(
        api.encrypt_update(api.delete_items(doc, ["item_eggs"]), list_id, fixture["key"])
    )

    seen = _node_items(fixture, envelopes)
    items = {i["id"]: i for i in seen["items"]}
    assert items[new_id]["name"] == "Bananas" and items[new_id]["quantity"] == 6
    assert items[new_id]["familyId"] == "fam_fixture" and items[new_id]["listId"] == list_id
    assert items["item_milk"]["isChecked"] is True and items["item_milk"]["version"] == 2
    assert items["item_eggs"]["isDeleted"] is True and items["item_eggs"]["syncStatus"] == "deleted"
    # Every number arrives as a JS number (not BigInt), which the app's
    # `version + 1` arithmetic needs.
    assert set(seen["types"]) == {"number"}
    assert seen["meta"]["version"] == 4
