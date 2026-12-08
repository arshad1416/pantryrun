"""Polls the relay and keeps the decrypted lists."""

from __future__ import annotations

import logging
from dataclasses import dataclass

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryAuthFailed
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed
from pycrdt import Doc

from .api import AuthError, PantryRunClient, PantryRunError, build_docs
from .const import DOMAIN, UPDATE_INTERVAL

_LOGGER = logging.getLogger(__name__)


@dataclass
class PantryRunData:
    """Raw envelopes plus the docs built from them, by list id."""

    updates: dict[str, list[dict]]
    docs: dict[str, Doc]


class PantryRunCoordinator(DataUpdateCoordinator[PantryRunData]):
    """Fetch every list from the relay and decrypt it."""

    config_entry: ConfigEntry

    def __init__(
        self,
        hass: HomeAssistant,
        entry: ConfigEntry,
        client: PantryRunClient,
        master_key: bytes,
    ) -> None:
        super().__init__(
            hass,
            _LOGGER,
            config_entry=entry,
            name=DOMAIN,
            update_interval=UPDATE_INTERVAL,
        )
        self.client = client
        self.master_key = master_key
        self._warned_failures = False

    async def _async_update_data(self) -> PantryRunData:
        try:
            updates = await self.client.fetch_updates()
        except AuthError as err:
            raise ConfigEntryAuthFailed("PantryRun unlinked this Home Assistant") from err
        except PantryRunError as err:
            raise UpdateFailed(str(err)) from err
        docs, failures = await self.hass.async_add_executor_job(
            build_docs, updates, self.master_key
        )
        if failures and not self._warned_failures:
            self._warned_failures = True
            _LOGGER.warning(
                "%s PantryRun updates could not be decrypted and were skipped", failures
            )
        return PantryRunData(updates=updates, docs=docs)

    def fresh_doc(self, list_id: str) -> Doc:
        """A private copy of a list's doc to mutate (the shared one stays read-only)."""
        doc = Doc()
        source = self.data.docs.get(list_id) if self.data else None
        if source is not None:
            doc.apply_update(source.get_update())
        return doc
