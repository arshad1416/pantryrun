# PantryRun for Home Assistant

The PantryRun integration shows every PantryRun list in Home Assistant as a
to-do list. You can add, check off, rename and remove items from Home
Assistant, its voice assistant (Assist), dashboards and automations. Changes
reach everyone's phones within a few seconds, and changes made in the app show
up in Home Assistant within 30 seconds.

## What you can say and do

- **Assist / voice satellites:** "Add milk to Weekly Groceries", "Add eggs to
  Costco". Use the list's name as it appears in PantryRun. Assist's built-in
  shopping-list sentences work with any to-do list, so nothing else needs
  setting up.
- **Dashboards:** add a To-do list card and pick the list.
- **Automations:** call the `todo.add_item` action, for example:

  ```yaml
  action: todo.add_item
  target:
    entity_id: todo.weekly_groceries
  data:
    item: Coffee
    description: "Brand: Kicking Horse"
  ```

Each list becomes an entity named after the list, such as
`todo.weekly_groceries`. Lists you create later in the app appear on their own.
An item whose quantity isn't 1 shows it in brackets, such as "Milk (2 L)".
The description is the item's note in PantryRun.

## Privacy

PantryRun lists are end-to-end encrypted. When you link, Home Assistant makes
its own encryption key and keeps it. The app then hands Home Assistant a copy of
your family key, locked so only that key can open it. PantryRun's server passes
the locked copy along but can't open it, and it still can't read your lists.
No cloud service is involved in reading or changing your lists.

Anyone with access to your Home Assistant configuration can read your lists,
the same as anyone holding a family member's unlocked phone.

## Before you start

- **PantryRun server:** the server your family uses must have the voice
  assistant feature turned on (`ASSISTANT_INTEGRATION=true`) and must be running
  a version that includes Home Assistant linking. The hosted server at
  `relay.pantryrun.app` will have it once this release is deployed.
- **PantryRun app:** a build that includes Home Assistant linking. Older builds
  lock the key for the wrong recipient, and Home Assistant tells you to update
  the app.
- **Home Assistant:** 2025.1 or newer.

## Install

**With HACS (recommended):**

1. In HACS, open the menu (⋮) → **Custom repositories**.
2. Add `https://github.com/arshad1416/pantryrun` with category **Integration**.
3. Find **PantryRun** in HACS, download it, and restart Home Assistant.

**By hand:** copy the `custom_components/pantryrun` folder from this repository
into your Home Assistant `config/custom_components/` folder and restart.

## Link your family

1. In Home Assistant go to **Settings → Devices & services → Add integration**
   and pick **PantryRun**.
2. Leave the server address as is, unless your family runs its own PantryRun
   server. Submit.
3. Home Assistant shows an 8-letter code.
4. On your phone, open PantryRun → **Family** → **Connect** on the Google Home
   card. Type the code in the pairing code box, tap **Link**, and confirm.
   If PantryRun is on the phone you're using, you can tap the link Home
   Assistant shows instead.
5. When the app says it's linked, go back to Home Assistant and press
   **Submit**.

The code works for 10 minutes. One link covers the whole family, and any
family member can do it.

## Troubleshooting

- **"PantryRun hasn't linked yet":** enter the code in the app first, wait for
  the "linked" message, then press Submit again.
- **"Couldn't reach the PantryRun server":** check the address, and that the
  server has `ASSISTANT_INTEGRATION=true`.
- **"Your PantryRun app is too old":** update the app on the phone you linked
  from, then add the integration again.
- **"The code expired":** a new code is shown. Enter that one.
- **A list is missing:** lists that were deleted in the app are hidden. New
  lists appear within 30 seconds.

## Unlinking

Deleting the integration in Home Assistant also deletes its access on the
PantryRun server. Home Assistant's copy of the family key goes with the
integration. If you think the Home Assistant configuration was copied
somewhere, set up a new family in the app to change the key.

## For developers

- Integration code: `custom_components/pantryrun/` (`api.py` holds the relay
  client, crypto and list model and has no Home Assistant imports).
- Relay endpoints used: `POST /api/link/start`, `POST /api/link/claim`,
  `GET /api/assistant/public-key?code=`, `GET /api/assistant/list-data`,
  `POST /api/assistant/submit-update`, `POST /api/assistant/revoke`. See the
  voice-assistant comment block in `relay-server/server.js`.
- Tests: `tests/home_assistant/test_api.py` checks the wire format both ways
  against the app's own JavaScript libraries, and `tests/home_assistant/ha/`
  runs the config flow and to-do entity on a real Home Assistant against a real
  relay process. CI runs both, and `hassfest` validates the manifest.
