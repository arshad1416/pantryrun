# Setting up the PantryRun Alexa skill

These steps need your Amazon developer account, an AWS account and the Pi.
Budget about 30 minutes. Nothing here costs money at family scale: Alexa skills
are free, and Lambda's free tier covers millions of requests a month.

You need the voice-assistant keypair made by `node relay-server/assistant-keygen.js`.
The public half is already on the relay (`relay-server/keys/assistant-public-key.pem`)
if Google Home linking works; the private half is
`assistant-private-key.WEBHOOK-ONLY.pem` wherever you ran the script. Never put
the private key on the Pi or in the repo.

## 1. Create the skill (Alexa developer console)

1. Go to <https://developer.amazon.com/alexa/console/ask> → **Create Skill**.
2. Name **PantryRun**, primary locale **English (CA)**. Type **Other** → **Custom**
   model → hosting **Provision your own** → template **Start from scratch**.
3. **Interaction Model → JSON Editor**: paste the whole of
   `skill-package/interactionModels/custom/en-US.json` → **Save** → **Build skill**.
4. Copy the **Skill ID** (top of the page, `amzn1.ask.skill....`). You need it in step 2.
5. Optional, for family in the US or UK: **Language settings** → add English (US)
   and English (UK), and paste the same JSON into each.

## 2. Create the Lambda function (AWS console)

1. On your computer: `cd alexa-skill/lambda && npm ci && npm run package`.
   This makes `dist/pantryrun-alexa.zip`.
2. In <https://console.aws.amazon.com/lambda>, switch the region to
   **US East (N. Virginia) us-east-1** (Alexa's North America region; Canada uses it too).
3. **Create function** → Author from scratch → name `pantryrun-alexa`, runtime
   **Node.js 22.x**, architecture arm64 or x86_64.
4. **Code → Upload from → .zip file** → pick `dist/pantryrun-alexa.zip`.
   Handler stays `index.handler`.
5. **Configuration → General**: timeout **10 s**, memory **512 MB**.
6. **Configuration → Environment variables**:
   - `ASSISTANT_PRIVATE_KEY` = the full contents of the private key PEM, header
     lines included (it fits under Lambda's 4 KB limit)
   - `RELAY_BASE_URL` = `https://relay.pantryrun.app`
   - `ALEXA_SKILL_ID` = the Skill ID from step 1.4
7. **Add trigger → Alexa** (Alexa Skills Kit) → skill ID verification on → paste the Skill ID.
8. Copy the function **ARN** (top right).

## 3. Connect the skill to Lambda and the relay

Back in the Alexa console:

1. **Endpoint** → AWS Lambda ARN → paste the ARN into Default Region → **Save**.
2. **Account Linking** → turn on "Do you allow users to create an account or
   link to an existing account with you?" and fill in:
   - Authorization grant type: **Auth Code Grant**
   - Your Web Authorization URI: `https://relay.pantryrun.app/oauth/authorize`
   - Access Token URI: `https://relay.pantryrun.app/oauth/token`
   - Your Client ID: `pantryrun-alexa`
   - Your Secret: any long random string (the relay does not check it yet)
   - Your Authentication Scheme: **HTTP Basic**
   - Scope: `lists`
   - **Save**.
3. At the bottom of that page, **Alexa Redirect URLs** lists three addresses ending in
   `/api/skill/link/<something>`. That last part is your **Vendor ID**. Copy it.

## 4. Let the relay accept Alexa (on the Pi)

1. Pull the latest `main`.
2. In the relay's `.env`, check `ASSISTANT_INTEGRATION=true` and add
   `ALEXA_VENDOR_ID=<the Vendor ID from step 3.3>`.
3. `docker compose --profile hosted up -d --build relay`

## 5. Try it

1. Alexa app → **More → Skills & Games → Your Skills → Dev** → PantryRun → **Enable to use**.
2. A page with a code and an **Open PantryRun** button appears. Tap it, confirm in
   PantryRun, and the Alexa app says the account is linked.
3. "Alexa, ask pantry run to add milk." Alexa answers "Added milk." and it shows
   on your phone. Also try "Alexa, ask pantry run to add two cartons of eggs and bread",
   "Alexa, ask pantry run what's on my list" and "Alexa, ask pantry run to check off milk".

You can also type those phrases in the console's **Test** tab (set it to Development).

## If something goes wrong

- **"Can't link yet" page**: the Vendor ID on the Pi doesn't match. Run
  `docker logs groceryapp-relay 2>&1 | grep oauth` to see the exact address Alexa sent.
- **Alexa says it couldn't reach PantryRun**: open the Lambda's **Monitor → View
  CloudWatch logs**. A key error means `ASSISTANT_PRIVATE_KEY` isn't the private half
  of the relay's public key.
- **Alexa asks you to link again**: the relay no longer knows the token (for
  example after its data volume was reset). Disable and re-enable the skill.

## Good to know

- Always say "ask pantry run". Plain "Alexa, add milk" goes to Amazon's own list,
  and newer Alexa+ devices sometimes answer by themselves instead of calling skills.
- In Development the skill works only on Echo devices signed in to your Amazon
  account. Letting other households use it means submitting it for certification
  (privacy policy, testing instructions, a test account), which is a later step.
- Linking gives the Lambda a sealed copy of your family key so it can add items.
  The relay still only stores ciphertext.
