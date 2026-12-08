"""Config flow: link Home Assistant to a PantryRun family with a pairing code."""

from __future__ import annotations

import base64
from collections.abc import Mapping
from typing import Any
from urllib.parse import urlparse

import voluptuous as vol
from homeassistant.config_entries import SOURCE_REAUTH, ConfigFlow, ConfigFlowResult
from homeassistant.const import CONF_NAME
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .api import (
    CannotConnect,
    LinkExpired,
    PantryRunClient,
    WrongKeyError,
    generate_keypair,
    unseal_master_key,
)
from .const import (
    CONF_ACCESS_TOKEN,
    CONF_FAMILY_ID,
    CONF_MASTER_KEY,
    CONF_RELAY_URL,
    DEFAULT_NAME,
    DEFAULT_RELAY_URL,
    DOMAIN,
)


def _valid_url(url: str) -> bool:
    parsed = urlparse(url)
    return parsed.scheme in ("http", "https") and bool(parsed.netloc)


class PantryRunConfigFlow(ConfigFlow, domain=DOMAIN):
    """Two steps: choose the relay, then type the shown code into the app."""

    VERSION = 1

    def __init__(self) -> None:
        self._relay_url = DEFAULT_RELAY_URL
        self._name = DEFAULT_NAME
        self._private_pem: str | None = None
        self._code: str | None = None
        self._secret: str | None = None

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Ask which relay the family uses."""
        errors: dict[str, str] = {}
        if user_input is not None:
            url = user_input[CONF_RELAY_URL].strip().rstrip("/")
            if not _valid_url(url):
                errors[CONF_RELAY_URL] = "invalid_url"
            else:
                self._relay_url = url
                self._name = user_input.get(CONF_NAME, DEFAULT_NAME).strip() or DEFAULT_NAME
                error = await self._start_link()
                if error is None:
                    return await self.async_step_link()
                errors["base"] = error

        return self.async_show_form(
            step_id="user",
            data_schema=vol.Schema(
                {
                    vol.Required(CONF_RELAY_URL, default=self._relay_url): str,
                    vol.Optional(CONF_NAME, default=self._name): str,
                }
            ),
            errors=errors,
        )

    async def _start_link(self) -> str | None:
        """Make a key pair and get a pairing code. Returns an error key or None."""
        private_pem, public_pem = await self.hass.async_add_executor_job(generate_keypair)
        client = PantryRunClient(async_get_clientsession(self.hass), self._relay_url)
        try:
            started = await client.start_link(public_pem, self._name)
        except CannotConnect:
            return "cannot_connect"
        self._private_pem = private_pem
        self._code = started["pairingCode"]
        self._secret = started["claimSecret"]
        return None

    async def async_step_link(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Show the code; on Submit, check whether the app has paired."""
        errors: dict[str, str] = {}
        if user_input is not None:
            client = PantryRunClient(async_get_clientsession(self.hass), self._relay_url)
            try:
                link = await client.claim(self._code, self._secret)
            except LinkExpired:
                # Start over with a fresh code on the same relay.
                error = await self._start_link()
                errors["base"] = error or "code_expired"
                link = None
            except CannotConnect:
                errors["base"] = "cannot_connect"
                link = None
            else:
                if link is None:
                    errors["base"] = "not_linked"

            if link is not None:
                try:
                    master_key = await self.hass.async_add_executor_job(
                        unseal_master_key, self._private_pem, link.encrypted_master_key
                    )
                except WrongKeyError:
                    return self.async_abort(reason="app_update_needed")
                return await self._finish(link.family_id, link.access_token, master_key)

        return self.async_show_form(
            step_id="link",
            data_schema=vol.Schema({}),
            errors=errors,
            description_placeholders={
                "code": self._code or "",
                "link": f"pantryrun://link-voice?code={self._code}",
            },
        )

    async def _finish(
        self, family_id: str, access_token: str, master_key: bytes
    ) -> ConfigFlowResult:
        data = {
            CONF_RELAY_URL: self._relay_url,
            CONF_ACCESS_TOKEN: access_token,
            CONF_FAMILY_ID: family_id,
            CONF_MASTER_KEY: base64.b64encode(master_key).decode(),
        }
        await self.async_set_unique_id(family_id)
        if self.source == SOURCE_REAUTH:
            self._abort_if_unique_id_mismatch(reason="wrong_family")
            return self.async_update_reload_and_abort(
                self._get_reauth_entry(), data=data
            )
        self._abort_if_unique_id_configured()
        return self.async_create_entry(title="PantryRun", data=data)

    async def async_step_reauth(
        self, entry_data: Mapping[str, Any]
    ) -> ConfigFlowResult:
        """The relay forgot our token: link again with a new code."""
        self._relay_url = entry_data.get(CONF_RELAY_URL, DEFAULT_RELAY_URL)
        return await self.async_step_reauth_confirm()

    async def async_step_reauth_confirm(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Confirm, then show a fresh pairing code."""
        errors: dict[str, str] = {}
        if user_input is not None:
            error = await self._start_link()
            if error is None:
                return await self.async_step_link()
            errors["base"] = error
        return self.async_show_form(
            step_id="reauth_confirm", data_schema=vol.Schema({}), errors=errors
        )
