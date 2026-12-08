# PantryRun Alexa skill

"Alexa, ask Pantry Run to add two cartons of eggs and milk" adds the items to
the family's PantryRun list, and every phone in the family sees them within a
second or two. The skill can also read the list ("what's on my list") and
check items off ("check off bread").

## How it works

1. **Account linking** uses the relay's existing OAuth endpoints
   (`/oauth/authorize`, `/oauth/token`). The linking page shows a code and an
   "Open PantryRun" button; the app seals the family key to the voice-assistant
   public key and the relay hands Alexa an access token.
2. **Requests** go from Alexa to an AWS Lambda function (`lambda/index.js`). It
   fetches the family's encrypted lists from the relay, unseals the family key
   with `ASSISTANT_PRIVATE_KEY`, adds the items in one Yjs transaction, and posts
   the encrypted update back. The relay never sees plaintext.
3. The list logic is shared with the Google/Home Assistant webhook
   (`google-assistant-webhook/index.js`); `lambda/core.js` loads it, and
   `npm run package` copies it into the Lambda zip.

## Layout

```
skill-package/skill.json                       skill manifest (name, phrases, locales)
skill-package/interactionModels/custom/*.json  interaction model (same for en-US/CA/GB)
lambda/index.js                                Alexa request handler
lambda/core.js                                 loads the shared voice logic
lambda/scripts/package.sh                      builds dist/pantryrun-alexa.zip
lambda/test/                                   node:test suites (run in CI)
```

## Develop

```
cd alexa-skill/lambda
npm ci
npm test          # unit + end-to-end against a fake relay, plus model checks
npm run package   # → dist/pantryrun-alexa.zip for Lambda
```

Setting it up in Amazon's console and AWS: see [SETUP.md](SETUP.md).
