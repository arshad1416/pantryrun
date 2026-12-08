"""Constants for the PantryRun integration."""

from datetime import timedelta

DOMAIN = "pantryrun"

CONF_RELAY_URL = "relay_url"
CONF_ACCESS_TOKEN = "access_token"
CONF_FAMILY_ID = "family_id"
CONF_MASTER_KEY = "master_key"

DEFAULT_RELAY_URL = "https://relay.pantryrun.app"
DEFAULT_NAME = "Home Assistant"

UPDATE_INTERVAL = timedelta(seconds=30)
