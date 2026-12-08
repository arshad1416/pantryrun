"""Home Assistant test setup: make custom_components/ importable and enabled."""

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))


@pytest.fixture(autouse=True)
def auto_enable(enable_custom_integrations, socket_enabled):
    """Load custom_components/pantryrun and allow the local relay socket."""
    yield
