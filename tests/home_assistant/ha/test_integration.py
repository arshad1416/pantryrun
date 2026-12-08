"""End to end: a real relay, the config flow, and the to-do entity.

Starts relay-server/server.js with ASSISTANT_INTEGRATION=true, links Home
Assistant through the config flow while playing the app's part (fetch the
session's key, seal the family key, /api/oauth/pair), then drives the to-do
list through HA services and Assist and reads the result back off the relay.
"""

from __future__ import annotations

import base64
import os
import secrets
import shutil
import socket
import subprocess
import time
from pathlib import Path

import aiohttp
import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding
from homeassistant import config_entries
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.helpers import intent
from homeassistant.setup import async_setup_component
from pycrdt import Doc, Map

from custom_components.pantryrun import api
from custom_components.pantryrun.const import CONF_RELAY_URL, DOMAIN

RELAY_DIR = Path(__file__).resolve().parents[3] / "relay-server"
pytestmark = pytest.mark.skipif(
    shutil.which("node") is None or not (RELAY_DIR / "node_modules").exists(),
    reason="node + relay-server/node_modules needed",
)

LIST_ID = "list_e2e"
FAMILY_ID = "fam_e2e"


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture
def relay(tmp_path):
    port = _free_port()
    env = {
        **os.environ,
        "RELAY_PORT": str(port),
        "POOL_PORT": str(_free_port()),
        "RELAY_STATE_FILE": str(tmp_path / "state.json"),
        "RELAY_DATA_DIR": str(tmp_path),
        "ASSISTANT_INTEGRATION": "true",
    }
    proc = subprocess.Popen(
        ["node", "server.js"], cwd=RELAY_DIR, env=env,
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    deadline = time.time() + 10
    while time.time() < deadline:
        try:
            socket.create_connection(("127.0.0.1", port), timeout=0.2).close()
            break
        except OSError:
            time.sleep(0.1)
    yield f"http://127.0.0.1:{port}"
    proc.kill()
    proc.wait()


async def _app_pairs(base: str, code: str, master_key: bytes) -> None:
    """What the PantryRun app does when the user types the code."""
    async with aiohttp.ClientSession() as s:
        async with s.get(f"{base}/api/assistant/public-key?code={code}") as r:
            assert r.status == 200
            public = serialization.load_pem_public_key((await r.text()).encode())
        sealed = public.encrypt(
            master_key,
            padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None),
        )
        async with s.post(
            f"{base}/api/oauth/pair",
            json={"pairingCode": code, "familyId": FAMILY_ID,
                  "encryptedMasterKey": base64.b64encode(sealed).decode()},
        ) as r:
            assert r.status == 200


def _seed_doc() -> Doc:
    doc = Doc()
    meta = doc.get("meta", type=Map)
    with doc.transaction():
        for k, v in {"id": LIST_ID, "familyId": FAMILY_ID, "name": "Weekly Groceries",
                     "isActive": True, "isDeleted": False, "version": 1}.items():
            meta[k] = v
    api.add_item(doc, "Eggs")
    return doc


async def _relay_items(base: str, token: str, key: bytes) -> dict[str, dict]:
    async with aiohttp.ClientSession() as s:
        client = api.PantryRunClient(s, base, token)
        docs, failures = api.build_docs(await client.fetch_updates(), key)
    assert failures == 0
    return {i["name"]: i for i in api.list_items(docs[LIST_ID])}


async def test_link_then_use_the_list(hass: HomeAssistant, relay: str) -> None:
    master_key = secrets.token_bytes(32)
    assert await async_setup_component(hass, "intent", {})

    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": config_entries.SOURCE_USER}
    )
    assert result["type"] is FlowResultType.FORM and result["step_id"] == "user"
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_RELAY_URL: relay + "/", "name": "Kitchen HA"}
    )
    assert result["type"] is FlowResultType.FORM and result["step_id"] == "link"
    code = result["description_placeholders"]["code"]
    assert f"code={code}" in result["description_placeholders"]["link"]

    # Submit before the app paired: friendly error, same step.
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {})
    assert result["errors"] == {"base": "not_linked"}

    await _app_pairs(relay, code, master_key)
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {})
    assert result["type"] is FlowResultType.CREATE_ENTRY
    entry = result["result"]
    assert entry.unique_id == FAMILY_ID
    assert base64.b64decode(entry.data["master_key"]) == master_key
    await hass.async_block_till_done()
    token = entry.data["access_token"]

    # The family creates a list in the app; it shows up as a to-do entity.
    async with aiohttp.ClientSession() as s:
        doc = _seed_doc()
        await api.PantryRunClient(s, relay, token).submit_update(
            LIST_ID, api.encrypt_update(doc.get_update(), LIST_ID, master_key)
        )
    await entry.runtime_data.async_refresh()
    await hass.async_block_till_done()
    state = hass.states.get("todo.weekly_groceries")
    assert state is not None and state.state == "1"

    # Add through the service, check off, then Assist, then remove.
    await hass.services.async_call(
        "todo", "add_item",
        {"item": "Milk", "description": "Brand: Natrel"},
        target={"entity_id": "todo.weekly_groceries"}, blocking=True,
    )
    await hass.services.async_call(
        "todo", "update_item", {"item": "Eggs", "status": "completed"},
        target={"entity_id": "todo.weekly_groceries"}, blocking=True,
    )
    response = await intent.async_handle(
        hass, "test", "HassListAddItem",
        {"item": {"value": "bananas"}, "name": {"value": "Weekly Groceries"}},
    )
    assert response.response_type == intent.IntentResponseType.ACTION_DONE

    items = await _relay_items(relay, token, master_key)
    assert items["Milk"]["notes"] == "Brand: Natrel" and items["Milk"]["addedBy"] == "home-assistant"
    assert items["Eggs"]["isChecked"] is True
    assert "bananas" in items

    await hass.services.async_call(
        "todo", "remove_item", {"item": "Milk"},
        target={"entity_id": "todo.weekly_groceries"}, blocking=True,
    )
    items = await _relay_items(relay, token, master_key)
    assert "Milk" not in items
    assert hass.states.get("todo.weekly_groceries").state == "1"  # bananas; eggs done

    # Deleting the integration unlinks it on the relay.
    assert await hass.config_entries.async_remove(entry.entry_id)
    async with aiohttp.ClientSession() as s:
        with pytest.raises(api.AuthError):
            await api.PantryRunClient(s, relay, token).fetch_updates()


async def test_old_app_sealed_to_the_wrong_key(hass: HomeAssistant, relay: str) -> None:
    """An app build without ?code= seals to the relay's global key: clear abort."""
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": config_entries.SOURCE_USER}
    )
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_RELAY_URL: relay, "name": "HA"}
    )
    code = result["description_placeholders"]["code"]
    _, other_public = api.generate_keypair()
    public = serialization.load_pem_public_key(other_public.encode())
    sealed = public.encrypt(
        secrets.token_bytes(32),
        padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None),
    )
    async with aiohttp.ClientSession() as s:
        async with s.post(
            f"{relay}/api/oauth/pair",
            json={"pairingCode": code, "familyId": FAMILY_ID,
                  "encryptedMasterKey": base64.b64encode(sealed).decode()},
        ) as r:
            assert r.status == 200
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {})
    assert result["type"] is FlowResultType.ABORT and result["reason"] == "app_update_needed"


async def test_relay_unreachable(hass: HomeAssistant) -> None:
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": config_entries.SOURCE_USER}
    )
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_RELAY_URL: f"http://127.0.0.1:{_free_port()}", "name": "HA"}
    )
    assert result["errors"] == {"base": "cannot_connect"}
    result = await hass.config_entries.flow.async_configure(
        result["flow_id"], {CONF_RELAY_URL: "not a url", "name": "HA"}
    )
    assert result["errors"] == {"relay_url": "invalid_url"}
