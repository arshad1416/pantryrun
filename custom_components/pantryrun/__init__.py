"""The PantryRun integration: your PantryRun lists as Home Assistant to-do lists."""

from __future__ import annotations

import base64
import logging

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .api import PantryRunClient, PantryRunError
from .const import CONF_ACCESS_TOKEN, CONF_MASTER_KEY, CONF_RELAY_URL
from .coordinator import PantryRunCoordinator

_LOGGER = logging.getLogger(__name__)

PLATFORMS = [Platform.TODO]

type PantryRunConfigEntry = ConfigEntry[PantryRunCoordinator]


def _client(hass: HomeAssistant, entry: ConfigEntry) -> PantryRunClient:
    return PantryRunClient(
        async_get_clientsession(hass),
        entry.data[CONF_RELAY_URL],
        entry.data[CONF_ACCESS_TOKEN],
    )


async def async_setup_entry(hass: HomeAssistant, entry: PantryRunConfigEntry) -> bool:
    """Set up PantryRun from a config entry."""
    coordinator = PantryRunCoordinator(
        hass,
        entry,
        _client(hass, entry),
        base64.b64decode(entry.data[CONF_MASTER_KEY]),
    )
    await coordinator.async_config_entry_first_refresh()
    entry.runtime_data = coordinator
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: PantryRunConfigEntry) -> bool:
    """Unload a config entry."""
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)


async def async_remove_entry(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Unlink on the relay when the integration is deleted (best effort)."""
    try:
        await _client(hass, entry).revoke()
    except PantryRunError as err:
        _LOGGER.debug("Could not revoke the PantryRun token: %s", err)
