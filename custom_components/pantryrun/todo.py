"""Each PantryRun list as a Home Assistant to-do list."""

from __future__ import annotations

import asyncio
from collections.abc import Callable

from homeassistant.components.todo import (
    TodoItem,
    TodoItemStatus,
    TodoListEntity,
    TodoListEntityFeature,
)
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.update_coordinator import CoordinatorEntity
from pycrdt import Doc

from . import PantryRunConfigEntry
from .api import (
    PantryRunError,
    active_lists,
    add_item,
    delete_items,
    encrypt_update,
    list_items,
    update_item,
)
from .const import CONF_FAMILY_ID, DOMAIN
from .coordinator import PantryRunCoordinator


async def async_setup_entry(
    hass: HomeAssistant,
    entry: PantryRunConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Add one entity per list, and more as lists are created in the app."""
    coordinator = entry.runtime_data
    family_id = entry.data[CONF_FAMILY_ID]
    known: set[str] = set()

    @callback
    def _add_new_lists() -> None:
        lists = active_lists(coordinator.data.docs) if coordinator.data else {}
        new = [list_id for list_id in lists if list_id not in known]
        known.update(new)
        if new:
            async_add_entities(
                PantryRunTodoList(coordinator, family_id, list_id) for list_id in new
            )

    _add_new_lists()
    entry.async_on_unload(coordinator.async_add_listener(_add_new_lists))


class PantryRunTodoList(CoordinatorEntity[PantryRunCoordinator], TodoListEntity):
    """A PantryRun list. Its name is the list's name, so Assist can target it."""

    _attr_supported_features = (
        TodoListEntityFeature.CREATE_TODO_ITEM
        | TodoListEntityFeature.UPDATE_TODO_ITEM
        | TodoListEntityFeature.DELETE_TODO_ITEM
        | TodoListEntityFeature.SET_DESCRIPTION_ON_ITEM
    )

    def __init__(
        self, coordinator: PantryRunCoordinator, family_id: str, list_id: str
    ) -> None:
        super().__init__(coordinator)
        self._list_id = list_id
        self._lock = asyncio.Lock()
        self._attr_unique_id = f"{family_id}_{list_id}"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, family_id)},
            name="PantryRun",
            manufacturer="PantryRun",
            entry_type=DeviceEntryType.SERVICE,
        )

    @property
    def _info(self) -> dict | None:
        return active_lists(self.coordinator.data.docs).get(self._list_id)

    @property
    def available(self) -> bool:
        return super().available and self._info is not None

    @property
    def name(self) -> str:
        info = self._info
        return info["name"] if info else "PantryRun"

    @property
    def todo_items(self) -> list[TodoItem] | None:
        doc = self.coordinator.data.docs.get(self._list_id)
        if doc is None:
            return None
        return [
            TodoItem(
                uid=item["id"],
                summary=_summary(item),
                description=item.get("notes") or None,
                status=TodoItemStatus.COMPLETED
                if item.get("isChecked")
                else TodoItemStatus.NEEDS_ACTION,
            )
            for item in list_items(doc)
        ]

    async def _write(self, mutate: Callable[[Doc], bytes | None]) -> None:
        """Mutate a fresh copy of the list, encrypt the delta, send it."""
        async with self._lock:
            await self.coordinator.async_refresh()
            doc = self.coordinator.fresh_doc(self._list_id)
            update = await self.hass.async_add_executor_job(mutate, doc)
            if update is None:
                raise HomeAssistantError("That item is no longer on the list")
            envelope = await self.hass.async_add_executor_job(
                encrypt_update, update, self._list_id, self.coordinator.master_key
            )
            try:
                await self.coordinator.client.submit_update(self._list_id, envelope)
            except PantryRunError as err:
                raise HomeAssistantError(f"PantryRun didn't accept the change: {err}") from err
            await self.coordinator.async_refresh()

    async def async_create_todo_item(self, item: TodoItem) -> None:
        """Add an item (HA Assist "add milk to <list>", todo.add_item)."""
        name = (item.summary or "").strip()
        if not name:
            raise HomeAssistantError("An item needs a name")
        await self._write(lambda doc: add_item(doc, name, notes=item.description)[1])

    async def async_update_todo_item(self, item: TodoItem) -> None:
        """Rename, change notes, or check off / uncheck an item."""
        current = next((i for i in self.todo_items or [] if i.uid == item.uid), None)
        name = item.summary
        if current is not None and name == current.summary:
            name = None  # unchanged; keep the quantity the summary shows out of the name
        checked = None if item.status is None else item.status == TodoItemStatus.COMPLETED
        await self._write(
            lambda doc: update_item(
                doc, item.uid, name=name, notes=item.description, checked=checked
            )
        )

    async def async_delete_todo_items(self, uids: list[str]) -> None:
        """Remove items (soft delete, like the app)."""
        await self._write(lambda doc: delete_items(doc, uids))


def _summary(item: dict) -> str:
    """Show the quantity when it isn't one, e.g. "Milk (2)"."""
    name = item.get("name") or ""
    quantity = item.get("quantity", 1)
    if quantity and quantity != 1:
        unit = item.get("unit")
        unit_text = f" {unit}" if unit and unit != "each" else ""
        return f"{name} ({quantity}{unit_text})"
    return name
