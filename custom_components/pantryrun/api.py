"""PantryRun relay client, crypto and list model.

Kept free of Home Assistant imports so it can be unit-tested on its own.

PantryRun lists are end-to-end encrypted Yjs documents. The relay only stores
opaque envelopes ``{ciphertext, iv, tag}``: XChaCha20-Poly1305-IETF with the
family master key, AAD = the list id, standard base64 with padding (see
GroceryApp/src/sync/y-websocket.ts). This integration gets the master key
sealed to its own RSA key (RSA-OAEP-SHA256) when the user types the pairing
code into the app, so neither the relay nor any cloud service can read lists.
"""

from __future__ import annotations

import base64
import binascii
import secrets
import time
from dataclasses import dataclass
from typing import Any

import aiohttp
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from nacl import bindings
from pycrdt import Array, Doc, Map

KEY_BYTES = 32
NONCE_BYTES = 24
TAG_BYTES = 16
REQUEST_TIMEOUT = aiohttp.ClientTimeout(total=20)


class PantryRunError(Exception):
    """Base error."""


class CannotConnect(PantryRunError):
    """The relay could not be reached or answered with a server error."""


class AuthError(PantryRunError):
    """The access token is unknown, expired or revoked."""


class LinkExpired(PantryRunError):
    """The pairing code expired or the relay forgot it."""


class WrongKeyError(PantryRunError):
    """The sealed family key was not sealed to our key (app too old)."""


# ─── Crypto ──────────────────────────────────────────────────────────────────


def generate_keypair() -> tuple[str, str]:
    """Return (private PKCS8 PEM, public SPKI PEM) for a fresh RSA-3072 key."""
    key = rsa.generate_private_key(public_exponent=65537, key_size=3072)
    private_pem = key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    ).decode()
    public_pem = (
        key.public_key()
        .public_bytes(
            serialization.Encoding.PEM,
            serialization.PublicFormat.SubjectPublicKeyInfo,
        )
        .decode()
    )
    return private_pem, public_pem


def unseal_master_key(private_pem: str, sealed_b64: str) -> bytes:
    """Open the RSA-OAEP-SHA256 sealed family master key."""
    key = serialization.load_pem_private_key(private_pem.encode(), password=None)
    try:
        master = key.decrypt(
            b64decode(sealed_b64),
            padding.OAEP(
                mgf=padding.MGF1(algorithm=hashes.SHA256()),
                algorithm=hashes.SHA256(),
                label=None,
            ),
        )
    except (ValueError, binascii.Error) as err:
        raise WrongKeyError("Family key was not sealed to this key") from err
    if len(master) != KEY_BYTES:
        raise WrongKeyError("Unexpected family key length")
    return master


def b64decode(value: str) -> bytes:
    """Decode standard or URL-safe base64, padded or not."""
    if not isinstance(value, str):
        raise binascii.Error("not a string")
    value = value.strip().replace("-", "+").replace("_", "/")
    return base64.b64decode(value + "=" * (-len(value) % 4), validate=True)


def b64encode(value: bytes) -> str:
    """Standard base64 with padding (libsodium ORIGINAL), as the app writes."""
    return base64.b64encode(value).decode()


def encrypt_update(update: bytes, list_id: str, key: bytes) -> dict[str, str]:
    """Encrypt a Yjs update into the app's wire envelope."""
    nonce = secrets.token_bytes(NONCE_BYTES)
    sealed = bindings.crypto_aead_xchacha20poly1305_ietf_encrypt(
        update, list_id.encode(), nonce, key
    )
    return {
        "ciphertext": b64encode(sealed[:-TAG_BYTES]),
        "iv": b64encode(nonce),
        "tag": b64encode(sealed[-TAG_BYTES:]),
    }


def decrypt_update(envelope: dict[str, Any], list_id: str, key: bytes) -> bytes:
    """Decrypt one wire envelope. Raises ValueError on any failure."""
    try:
        nonce = b64decode(envelope["iv"])
        sealed = b64decode(envelope["ciphertext"]) + b64decode(envelope["tag"])
        return bindings.crypto_aead_xchacha20poly1305_ietf_decrypt(
            sealed, list_id.encode(), nonce, key
        )
    except Exception as err:  # noqa: BLE001 - nacl raises its own CryptoError
        raise ValueError(f"Cannot decrypt update for {list_id}") from err


# ─── Relay client ────────────────────────────────────────────────────────────


@dataclass
class LinkResult:
    """What /api/link/claim returns once the app has paired."""

    access_token: str
    family_id: str
    encrypted_master_key: str


class PantryRunClient:
    """Thin async client for the relay's assistant endpoints."""

    def __init__(
        self,
        session: aiohttp.ClientSession,
        base_url: str,
        access_token: str | None = None,
    ) -> None:
        self._session = session
        self.base_url = base_url.rstrip("/")
        self.access_token = access_token

    async def _request(
        self, method: str, path: str, payload: dict | None = None, auth: bool = False
    ) -> tuple[int, Any]:
        headers = {}
        if auth:
            headers["Authorization"] = f"Bearer {self.access_token}"
        try:
            async with self._session.request(
                method,
                f"{self.base_url}{path}",
                json=payload,
                headers=headers,
                timeout=REQUEST_TIMEOUT,
            ) as resp:
                if resp.status == 401:
                    raise AuthError("Access token rejected")
                if resp.status >= 500:
                    raise CannotConnect(f"Relay error {resp.status}")
                try:
                    body = await resp.json(content_type=None)
                except ValueError:
                    body = None
                return resp.status, body
        except (aiohttp.ClientError, TimeoutError) as err:
            raise CannotConnect(str(err)) from err

    async def start_link(self, public_pem: str, name: str) -> dict[str, Any]:
        """Register our public key; returns pairingCode, claimSecret, expiresIn."""
        status, body = await self._request(
            "POST", "/api/link/start", {"publicKey": public_pem, "name": name}
        )
        if status == 404:
            raise CannotConnect("Voice assistant linking is turned off on this relay")
        if status != 200 or not isinstance(body, dict) or "pairingCode" not in body:
            raise CannotConnect(f"Unexpected answer from relay ({status})")
        return body

    async def claim(self, code: str, secret: str) -> LinkResult | None:
        """Return the link once the app has paired, or None while pending."""
        status, body = await self._request(
            "POST", "/api/link/claim", {"pairingCode": code, "claimSecret": secret}
        )
        if status == 202:
            return None
        if status == 404:
            raise LinkExpired("Pairing code expired")
        if status != 200 or not isinstance(body, dict):
            raise CannotConnect(f"Unexpected answer from relay ({status})")
        return LinkResult(
            access_token=body["access_token"],
            family_id=body["familyId"],
            encrypted_master_key=body["encryptedMasterKey"],
        )

    async def fetch_updates(self) -> dict[str, list[dict[str, Any]]]:
        """Every stored envelope for the family, keyed by list id."""
        status, body = await self._request("GET", "/api/assistant/list-data", auth=True)
        if status != 200 or not isinstance(body, dict):
            raise CannotConnect(f"Unexpected answer from relay ({status})")
        updates = body.get("updates")
        return updates if isinstance(updates, dict) else {}

    async def submit_update(self, list_id: str, envelope: dict[str, str]) -> None:
        """Store one encrypted update and relay it to the family's devices."""
        status, _ = await self._request(
            "POST",
            "/api/assistant/submit-update",
            {"listId": list_id, "payload": envelope},
            auth=True,
        )
        if status != 200:
            raise CannotConnect(f"Relay refused the update ({status})")

    async def revoke(self) -> None:
        """Delete our access token on the relay."""
        await self._request("POST", "/api/assistant/revoke", auth=True)


# ─── List model (mirrors GroceryApp/src/sync/yjs-adapter.ts) ────────────────


def build_docs(
    updates: dict[str, list[dict[str, Any]]], key: bytes
) -> tuple[dict[str, Doc], int]:
    """Decrypt and apply every update. Returns (docs by list id, failures)."""
    docs: dict[str, Doc] = {}
    failures = 0
    for list_id, envelopes in updates.items():
        if not isinstance(list_id, str) or list_id.startswith("__"):
            continue
        if not isinstance(envelopes, list):
            continue
        doc = Doc()
        for envelope in envelopes:
            try:
                doc.apply_update(decrypt_update(envelope, list_id, key))
            except Exception:  # noqa: BLE001 - one bad envelope must not hide the list
                failures += 1
        docs[list_id] = doc
    return docs, failures


def _meta(doc: Doc) -> Map:
    return doc.get("meta", type=Map)


def _items(doc: Doc) -> Array:
    return doc.get("items", type=Array)


def _num(value: Any, default: int = 0) -> int:
    """Yjs numbers come back as floats; the app treats them as integers."""
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _now_ms() -> int:
    return int(time.time() * 1000)


def list_info(doc: Doc) -> dict[str, Any]:
    """The list's id, name and deleted flag."""
    meta = _meta(doc)
    return {
        "id": meta.get("id"),
        "name": meta.get("name") or "PantryRun",
        "isDeleted": bool(meta.get("isDeleted")),
    }


def active_lists(docs: dict[str, Doc]) -> dict[str, dict[str, Any]]:
    """Lists that exist (have meta) and are not deleted, by list id."""
    result = {}
    for list_id, doc in docs.items():
        info = list_info(doc)
        if info["id"] and not info["isDeleted"]:
            result[list_id] = info
    return result


def list_items(doc: Doc) -> list[dict[str, Any]]:
    """Non-deleted items as plain dicts, in sortOrder."""
    items = []
    for y_item in _items(doc):
        if not isinstance(y_item, Map):
            continue
        item = y_item.to_py()
        if item.get("isDeleted") or not item.get("id"):
            continue
        item["quantity"] = _num(item.get("quantity"), 1)
        items.append(item)
    items.sort(key=lambda i: _num(i.get("sortOrder")))
    return items


def _find_item(doc: Doc, item_id: str) -> Map | None:
    for y_item in _items(doc):
        if isinstance(y_item, Map) and y_item.get("id") == item_id:
            return y_item
    return None


def _bump(doc: Doc, y_item: Map | None, now: int) -> None:
    if y_item is not None:
        y_item["version"] = _num(y_item.get("version"), 1) + 1
        y_item["updatedAt"] = now
    meta = _meta(doc)
    meta["version"] = _num(meta.get("version"), 1) + 1
    meta["updatedAt"] = now


def add_item(
    doc: Doc,
    name: str,
    quantity: int = 1,
    unit: str = "each",
    notes: str | None = None,
    added_by: str = "home-assistant",
) -> tuple[str, bytes]:
    """Append an item. Returns (item id, incremental Yjs update)."""
    meta = _meta(doc)
    items = _items(doc)
    state = doc.get_state()
    now = _now_ms()
    item_id = "item_" + secrets.token_hex(6)
    fields: dict[str, Any] = {
        "id": item_id,
        "listId": meta.get("id"),
        "familyId": meta.get("familyId"),
        "name": name.strip()[:120],
        "quantity": max(1, min(int(quantity), 9999)),
        "unit": unit,
        "category": "other",
        "isChecked": False,
        "addedBy": added_by,
        "sortOrder": len(items),
        "isDeleted": False,
        "deletedAt": None,
        "version": 1,
        "syncStatus": "synced",
        "createdAt": now,
        "updatedAt": now,
    }
    if notes:
        fields["notes"] = notes
    with doc.transaction():
        items.append(Map(fields))
        _bump(doc, None, now)
    return item_id, doc.get_update(state)


def update_item(
    doc: Doc,
    item_id: str,
    name: str | None = None,
    notes: str | None = None,
    checked: bool | None = None,
) -> bytes | None:
    """Change an item's name, notes or checked state. None if not found."""
    y_item = _find_item(doc, item_id)
    if y_item is None:
        return None
    state = doc.get_state()
    now = _now_ms()
    with doc.transaction():
        if name is not None and name.strip():
            y_item["name"] = name.strip()[:120]
        if notes is not None:
            y_item["notes"] = notes
        if checked is not None:
            y_item["isChecked"] = checked
        _bump(doc, y_item, now)
    return doc.get_update(state)


def delete_items(doc: Doc, item_ids: list[str]) -> bytes | None:
    """Soft-delete items, as the app does. None if none were found."""
    targets = [i for i in (_find_item(doc, item_id) for item_id in item_ids) if i]
    if not targets:
        return None
    state = doc.get_state()
    now = _now_ms()
    with doc.transaction():
        for y_item in targets:
            y_item["isDeleted"] = True
            y_item["deletedAt"] = now
            y_item["syncStatus"] = "deleted"
            y_item["version"] = _num(y_item.get("version"), 1) + 1
            y_item["updatedAt"] = now
        _bump(doc, None, now)
    return doc.get_update(state)
