/**
 * Google Assistant Webhook Handler — GroceryApp (E2EE Version)
 *
 * Designed for deployment on Google Cloud Functions (Node.js).
 * Receives intents from Dialogflow (Google Assistant custom conversational action)
 * and interacts with the Zero-Knowledge Relay.
 */

const Y = require('yjs');
const crypto = require('crypto');

// ─── Configuration ───────────────────────────────────────────────────────────

const RELAY_BASE_URL = process.env.RELAY_BASE_URL || 'https://relay.groceryapp.local';
const API_TIMEOUT = 5000;

// ─── Cryptographic Helpers ───────────────────────────────────────────────────

/**
 * Decrypt the family master key using the assistant's RSA private key.
 */
function decryptFamilyKey(encryptedFamilyKeyB64) {
  const privateKeyPem = process.env.ASSISTANT_PRIVATE_KEY;
  if (!privateKeyPem) {
    throw new Error('Assistant private key not configured on Cloud Function (ASSISTANT_PRIVATE_KEY)');
  }
  
  return crypto.privateDecrypt(
    {
      key: privateKeyPem,
      padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
      oaepHash: 'sha256',
    },
    Buffer.from(encryptedFamilyKeyB64, 'base64')
  );
}

/**
 * Derive the sync key from the family master key using libsodium's KDF.
 */
async function getSyncKey(familyMasterKey) {
  const sodium = require('libsodium-wrappers');
  await sodium.ready;
  return sodium.crypto_kdf_derive_from_key(
    32, // KEY_LENGTH_BYTES
    0,  // subKeyIndex
    'yjs-sync',
    familyMasterKey
  );
}

/**
 * Decrypt an encrypted Yjs update using listId as AAD (Additional Authenticated Data).
 */
async function decryptUpdate(encryptedUpdate, listId, syncKey) {
  const sodium = require('libsodium-wrappers');
  await sodium.ready;
  
  const nonce = sodium.from_base64(encryptedUpdate.iv);
  const tag = sodium.from_base64(encryptedUpdate.tag);
  const ciphertext = sodium.from_base64(encryptedUpdate.ciphertext);

  const cipherWithTag = new Uint8Array(ciphertext.length + tag.length);
  cipherWithTag.set(ciphertext);
  cipherWithTag.set(tag, ciphertext.length);

  const additionalData = new TextEncoder().encode(listId);

  return sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(
    null,
    cipherWithTag,
    additionalData,
    nonce,
    syncKey
  );
}

/**
 * Encrypt a raw Yjs update using listId as AAD.
 */
async function encryptUpdate(updateUint8Array, listId, syncKey) {
  const sodium = require('libsodium-wrappers');
  await sodium.ready;
  
  const nonce = sodium.randombytes_buf(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES);
  const additionalData = new TextEncoder().encode(listId);

  const cipherWithTag = sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(
    updateUint8Array,
    additionalData,
    null,
    nonce,
    syncKey
  );

  const abytes = sodium.crypto_aead_xchacha20poly1305_ietf_ABYTES;
  const ciphertext = cipherWithTag.slice(0, cipherWithTag.length - abytes);
  const tag = cipherWithTag.slice(cipherWithTag.length - abytes);

  return {
    ciphertext: sodium.to_base64(ciphertext),
    iv: sodium.to_base64(nonce),
    tag: sodium.to_base64(tag)
  };
}

// ─── HTTP Helper: Call relay server ──────────────────────────────────────────

async function callRelay(endpoint, method, payload, accessToken) {
  const https = require('https');
  const http = require('http');
  const transport = RELAY_BASE_URL.startsWith('https') ? https : http;

  return new Promise((resolve, reject) => {
    const url = new URL(`${RELAY_BASE_URL}${endpoint}`);
    const data = payload ? JSON.stringify(payload) : null;

    const options = {
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: url.pathname + url.search,
      method: method,
      headers: {
        'Content-Type': 'application/json',
        ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}),
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      timeout: API_TIMEOUT,
    };

    const req = transport.request(options, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => {
        try {
          resolve(JSON.parse(body));
        } catch {
          resolve({ success: false, error: 'Invalid response format' });
        }
      });
    });

    req.on('error', (err) =>
      reject(new Error(`Relay call failed: ${err.message}`)),
    );
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Relay call timed out'));
    });

    if (data) {
      req.write(data);
    }
    req.end();
  });
}

// ─── Yjs List Resolution ─────────────────────────────────────────────────────

async function getActiveList(listData, syncKey) {
  let activeListId = null;
  let activeDoc = null;

  if (!listData.updates) {
    return { activeListId, activeDoc };
  }

  for (const [listId, updates] of Object.entries(listData.updates)) {
    const doc = new Y.Doc();
    for (const update of updates) {
      try {
        const decrypted = await decryptUpdate(update, listId, syncKey);
        Y.applyUpdate(doc, decrypted);
      } catch (err) {
        console.error(`Failed to decrypt update for list ${listId}:`, err.message);
      }
    }

    const meta = doc.getMap('meta');
    const isActive = meta.get('isActive');
    const isDeleted = meta.get('isDeleted');

    if (isActive && !isDeleted) {
      activeListId = listId;
      activeDoc = doc;
      break;
    }
  }

  return { activeListId, activeDoc };
}

function createNewListDoc(familyId) {
  const doc = new Y.Doc();
  const listId = 'list_' + Math.random().toString(36).substring(2, 11);
  
  doc.transact(() => {
    const meta = doc.getMap('meta');
    meta.set('id', listId);
    meta.set('familyId', familyId);
    meta.set('name', 'Groceries');
    meta.set('isActive', true);
    meta.set('isDeleted', false);
    meta.set('version', 1);
    meta.set('createdAt', Date.now());
    meta.set('updatedAt', Date.now());
  });
  
  return { listId, doc };
}

// ─── Intent Fulfillment Logic ───────────────────────────────────────────────

async function handleAddItem(parameters, listData, syncKey, accessToken) {
  const itemName = parameters.ItemName;
  const quantity = parseInt(parameters.Quantity, 10) || 1;
  const unit = parameters.Unit || 'each';

  if (!itemName) {
    return "I didn't catch the item name. What would you like to add?";
  }

  let { activeListId, activeDoc } = await getActiveList(listData, syncKey);
  let listId = activeListId;
  let doc = activeDoc;

  if (!listId) {
    const newList = createNewListDoc(listData.familyId || 'family');
    listId = newList.listId;
    doc = newList.doc;
  }

  const itemsArr = doc.getArray('items');
  let existingItem = null;
  for (let i = 0; i < itemsArr.length; i++) {
    const yItem = itemsArr.get(i);
    if (
      yItem.get('name')?.toLowerCase() === itemName.toLowerCase() &&
      !yItem.get('isDeleted') &&
      !yItem.get('isChecked')
    ) {
      existingItem = yItem;
      break;
    }
  }

  doc.transact(() => {
    if (existingItem) {
      const currentQty = existingItem.get('quantity') || 0;
      existingItem.set('quantity', currentQty + quantity);
      existingItem.set('updatedAt', Date.now());
      existingItem.set('version', (existingItem.get('version') || 1) + 1);
    } else {
      const yItem = new Y.Map();
      const itemId = 'item_' + Math.random().toString(36).substring(2, 11);
      yItem.set('id', itemId);
      yItem.set('listId', listId);
      yItem.set('familyId', listData.familyId || 'family');
      yItem.set('name', itemName);
      yItem.set('quantity', quantity);
      yItem.set('unit', unit);
      yItem.set('category', 'other');
      yItem.set('isChecked', false);
      yItem.set('isDeleted', false);
      yItem.set('version', 1);
      yItem.set('createdAt', Date.now());
      yItem.set('updatedAt', Date.now());
      yItem.set('sortOrder', itemsArr.length);
      itemsArr.push([yItem]);
    }

    const meta = doc.getMap('meta');
    meta.set('version', (meta.get('version') || 1) + 1);
    meta.set('updatedAt', Date.now());
  });

  const stateUpdate = Y.encodeStateAsUpdate(doc);
  const encrypted = await encryptUpdate(stateUpdate, listId, syncKey);

  await callRelay('/api/assistant/submit-update', 'POST', {
    listId,
    payload: encrypted
  }, accessToken);

  const quantityText = quantity > 1 ? `${quantity} ${unit} of ` : '';
  return `Added ${quantityText}${itemName} to your list.`;
}

async function handleGetList(listData, syncKey) {
  const { activeDoc } = await getActiveList(listData, syncKey);
  if (!activeDoc) {
    return 'Your grocery list is empty.';
  }

  const itemsArr = activeDoc.getArray('items');
  const items = [];
  for (let i = 0; i < itemsArr.length; i++) {
    const yItem = itemsArr.get(i);
    if (!yItem.get('isDeleted') && !yItem.get('isChecked')) {
      items.push({
        name: yItem.get('name'),
        quantity: yItem.get('quantity') || 1,
        unit: yItem.get('unit') || 'each'
      });
    }
  }

  if (items.length === 0) {
    return 'Your grocery list is empty.';
  }

  const itemList = items
    .slice(0, 10)
    .map((item) => `${item.name} (${item.quantity} ${item.unit})`)
    .join(', ');
  
  return `Your grocery list has ${items.length} items: ${itemList}.`;
}

async function handleCheckOff(parameters, listData, syncKey, accessToken) {
  const itemName = parameters.ItemName;
  if (!itemName) {
    return 'Which item would you like to check off?';
  }

  const { activeListId, activeDoc } = await getActiveList(listData, syncKey);
  if (!activeDoc) {
    return `Sorry, I couldn't find ${itemName} on your list.`;
  }

  const itemsArr = activeDoc.getArray('items');
  let targetItem = null;
  for (let i = 0; i < itemsArr.length; i++) {
    const yItem = itemsArr.get(i);
    if (
      yItem.get('name')?.toLowerCase() === itemName.toLowerCase() &&
      !yItem.get('isDeleted') &&
      !yItem.get('isChecked')
    ) {
      targetItem = yItem;
      break;
    }
  }

  if (!targetItem) {
    return `Sorry, I couldn't find ${itemName} on your list.`;
  }

  activeDoc.transact(() => {
    targetItem.set('isChecked', true);
    targetItem.set('updatedAt', Date.now());
    targetItem.set('version', (targetItem.get('version') || 1) + 1);

    const meta = activeDoc.getMap('meta');
    meta.set('version', (meta.get('version') || 1) + 1);
    meta.set('updatedAt', Date.now());
  });

  const stateUpdate = Y.encodeStateAsUpdate(activeDoc);
  const encrypted = await encryptUpdate(stateUpdate, activeListId, syncKey);

  await callRelay('/api/assistant/submit-update', 'POST', {
    listId: activeListId,
    payload: encrypted
  }, accessToken);

  return `Marked ${itemName} as done.`;
}

// ─── Modern Smart-Home / Google Home Routine NLP Helpers ───────────────────

const CATEGORY_HINTS = [
  ['dairy', /\b(milk|egg|eggs|cheese|butter|yogurt|cream|cheddar|mozzarella)\b/i],
  ['produce', /\b(apple|banana|tomato|lettuce|carrot|potato|onion|avocado|grape|berry|berries|spinach|broccoli)\b/i],
  ['meat', /\b(chicken|beef|pork|bacon|salmon|turkey|steak|sausage|fish|shrimp)\b/i],
  ['bakery', /\b(bread|bagel|croissant|tortilla|bun|muffin|roll|baguette)\b/i],
  ['frozen', /\b(frozen|ice cream|pizza|fries|nuggets)\b/i],
  ['beverages', /\b(water|juice|coffee|tea|soda|pop|cola|sparkling)\b/i],
  ['pantry', /\b(rice|pasta|oil|salt|pepper|flour|sugar|cereal|beans|soup|sauce|oats)\b/i],
];

function inferItemCategory(name) {
  for (const [category, re] of CATEGORY_HINTS) {
    if (re.test(name)) return category;
  }
  return 'other';
}

function splitSpokenItems(rawText) {
  const cleaned = String(rawText || '')
    .replace(/^(?:add|put|buy|get)\s+/i, '')
    .replace(/\s+(?:to|on)\s+(?:my\s+|the\s+)?(?:grocery|shopping)?\s*list$/i, '')
    .trim();
  if (!cleaned) return [];
  return cleaned
    .split(/\s*(?:,|;|\band\b)\s*/i)
    .map((part) => part.trim())
    .filter(Boolean);
}

function parseSpokenItem(phrase) {
  const m = phrase.match(/^(\d+(?:\.\d+)?)\s*(?:(kg|g|lb|lbs|oz|l|ml|pack|packs|pk|carton|cartons|dozen|bottle|bottles|can|cans|bag|bags|box|boxes|loaf|loaves|bunch|bunches)\s+(?:of\s+)?)?(.+)$/i);
  if (m) {
    const qty = parseFloat(m[1]);
    const unit = (m[2] || 'pcs').toLowerCase();
    const name = m[3].trim();
    if (name && Number.isFinite(qty) && qty > 0) {
      return { name, quantity: qty, unit };
    }
  }
  return { name: phrase.trim(), quantity: 1, unit: 'pcs' };
}

/**
 * Add one or more spoken items ("milk and 2 cartons of organic eggs") in a
 * single E2EE Yjs CRDT transaction so every connected family device syncs at once.
 */
async function handleAddSpokenItems(rawItemText, preferredListName, listData, syncKey, accessToken, explicitQty, explicitUnit) {
  const phrases = splitSpokenItems(rawItemText);
  if (phrases.length === 0) {
    return { speech: 'What item would you like to add to your grocery list?', items: [] };
  }

  const parsedItems = phrases.map((p) => {
    const parsed = parseSpokenItem(p);
    if (phrases.length === 1 && explicitQty && Number(explicitQty) > 0) {
      parsed.quantity = Number(explicitQty);
    }
    if (phrases.length === 1 && explicitUnit) {
      parsed.unit = String(explicitUnit);
    }
    return parsed;
  });

  const { activeListId, activeDoc } = await getActiveList(listData, syncKey);
  const listId = activeListId || 'default-list';
  const doc = activeDoc || new Y.Doc();

  doc.transact(() => {
    const itemsArr = doc.getArray('items');
    for (const item of parsedItems) {
      let existingItem = null;
      for (let i = 0; i < itemsArr.length; i++) {
        const yItem = itemsArr.get(i);
        if (
          yItem.get('name')?.toLowerCase() === item.name.toLowerCase() &&
          !yItem.get('isDeleted') &&
          !yItem.get('isChecked')
        ) {
          existingItem = yItem;
          break;
        }
      }

      if (existingItem) {
        const currentQty = existingItem.get('quantity') || 1;
        existingItem.set('quantity', currentQty + item.quantity);
        existingItem.set('updatedAt', Date.now());
        existingItem.set('version', (existingItem.get('version') || 1) + 1);
      } else {
        const yItem = new Y.Map();
        const itemId = 'item_' + crypto.randomBytes(6).toString('hex');
        yItem.set('id', itemId);
        yItem.set('listId', listId);
        yItem.set('familyId', listData.familyId || 'family');
        yItem.set('name', item.name);
        yItem.set('quantity', item.quantity);
        yItem.set('unit', item.unit);
        yItem.set('category', inferItemCategory(item.name));
        yItem.set('isChecked', false);
        yItem.set('isDeleted', false);
        yItem.set('addedBy', 'google-home');
        yItem.set('version', 1);
        yItem.set('createdAt', Date.now());
        yItem.set('updatedAt', Date.now());
        yItem.set('sortOrder', itemsArr.length);
        itemsArr.push([yItem]);
      }
    }

    const meta = doc.getMap('meta');
    if (preferredListName && !meta.get('name')) meta.set('name', preferredListName);
    meta.set('version', (meta.get('version') || 1) + 1);
    meta.set('updatedAt', Date.now());
  });

  const stateUpdate = Y.encodeStateAsUpdate(doc);
  const encrypted = await encryptUpdate(stateUpdate, listId, syncKey);

  await callRelay('/api/assistant/submit-update', 'POST', {
    listId,
    payload: encrypted
  }, accessToken);

  const summary = parsedItems
    .map((i) => (i.quantity > 1 ? `${i.quantity} ${i.unit} of ${i.name}` : i.name))
    .join(', ');
  return {
    speech: `Added ${summary} to your PantryRun list and synced to your family devices.`,
    items: parsedItems,
    listId,
  };
}

/**
 * Normalize either a legacy Dialogflow payload OR a modern Google Home Routine /
 * Smart Home JSON webhook payload:
 *   { "action": "add", "item": "milk and organic eggs", "listName": "Weekly Groceries" }
 *   { "action": "list" }
 *   { "action": "check", "item": "milk" }
 */
function parseIncomingCommand(body) {
  if (!body || typeof body !== 'object') return null;

  // 1. Legacy Dialogflow payload
  const dialogflowIntent = body.queryResult?.intent?.displayName;
  if (dialogflowIntent) {
    return {
      format: 'dialogflow',
      intent: dialogflowIntent,
      parameters: body.queryResult.parameters || {},
    };
  }

  // 2. Modern Google Home Routine / Smart Home webhook JSON payload
  const rawAction = String(body.action || (body.item || body.text ? 'add' : '')).toLowerCase().trim();
  if (rawAction === 'add' || rawAction === 'add_item' || rawAction === 'create_item') {
    return {
      format: 'smart-home',
      intent: 'AddItemIntent',
      parameters: {
        ItemName: body.item || body.text || body.name || '',
        Quantity: body.quantity,
        Unit: body.unit,
        ListName: body.listName || body.list,
      },
    };
  }
  if (rawAction === 'list' || rawAction === 'get_list' || rawAction === 'read') {
    return { format: 'smart-home', intent: 'GetListIntent', parameters: {} };
  }
  if (rawAction === 'check' || rawAction === 'check_off' || rawAction === 'complete') {
    return {
      format: 'smart-home',
      intent: 'CheckOffIntent',
      parameters: { ItemName: body.item || body.name || '' },
    };
  }

  return null;
}

// ─── Main Express/Cloud Function Entry Point ───────────────────────────────

exports.fulfillment = async (req, res) => {
  try {
    // 1. Authenticate Request
    const authHeader = req.headers['authorization'];
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Missing account linking Bearer token' });
    }
    const accessToken = authHeader.slice('Bearer '.length).trim();

    // 2. Parse either Dialogflow or modern Google Home Routine / Smart Home webhook JSON
    const command = parseIncomingCommand(req.body);
    if (!command) {
      return res.status(400).json({
        error: 'Malformed request body: provide { "action": "add", "item": "milk" } or a Dialogflow queryResult',
      });
    }

    // 3. Fetch E2EE list data from relay
    const listData = await callRelay('/api/assistant/list-data', 'GET', null, accessToken);
    if (listData.error || !listData.encryptedMasterKey) {
      console.error('[GoogleAssistant] Config error:', listData.error);
      return res.status(command.format === 'smart-home' ? 409 : 200).json({
        ok: false,
        fulfillmentText: 'Sorry, your family account is not correctly configured.'
      });
    }

    // 4. Decrypt keys
    const masterKey = decryptFamilyKey(listData.encryptedMasterKey);
    const syncKey = await getSyncKey(masterKey);

    // 5. Route to handler
    let speechResponse = '';
    let extra = {};
    if (command.intent === 'AddItemIntent') {
      const result = await handleAddSpokenItems(
        command.parameters.ItemName,
        command.parameters.ListName,
        listData,
        syncKey,
        accessToken,
        command.parameters.Quantity,
        command.parameters.Unit,
      );
      speechResponse = result.speech;
      extra = { synced: true, listId: result.listId, items: result.items };
    } else if (command.intent === 'GetListIntent') {
      speechResponse = await handleGetList(listData, syncKey);
    } else if (command.intent === 'CheckOffIntent') {
      speechResponse = await handleCheckOff(command.parameters, listData, syncKey, accessToken);
    } else {
      speechResponse = "Sorry, I don't know how to handle that intent.";
    }

    // 6. Return response (compatible with both Dialogflow & Google Home Routine webhooks)
    return res.json({
      ok: true,
      ...extra,
      speech: speechResponse,
      fulfillmentText: speechResponse,
      fulfillmentMessages: [
        {
          text: {
            text: [speechResponse]
          }
        }
      ]
    });
  } catch (err) {
    console.error('[GoogleAssistant] Error in fulfillment webhook:', err);
    return res.status(500).json({
      ok: false,
      fulfillmentText: 'Sorry, I encountered an error. Please try again.'
    });
  }
};

exports.parseIncomingCommand = parseIncomingCommand;
exports.splitSpokenItems = splitSpokenItems;
exports.parseSpokenItem = parseSpokenItem;
exports.inferItemCategory = inferItemCategory;
