/**
 * Google Assistant Webhook Handler — GroceryApp (E2EE Version)
 *
 * Designed for deployment on Google Cloud Functions (Node.js).
 * Receives intents from Dialogflow (Google Assistant custom conversational action)
 * and interacts with the Zero-Knowledge Relay.
 */

let _Y = null;
function getYjs() {
  if (!_Y) _Y = require('yjs');
  return _Y;
}
const crypto = require('crypto');

// ─── Configuration ───────────────────────────────────────────────────────────

const RELAY_BASE_URL = process.env.RELAY_BASE_URL || 'https://relay.pantryrun.app';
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
 * The key the app encrypts the Yjs wire with. Today that is the family master
 * key itself: GroceryApp/src/sync/bootstrap.ts passes `encryptionKey: masterKey`
 * and the 'yjs-sync' KDF sub-key (deriveSyncKey in src/crypto/index.ts) is not
 * wired up. Deriving a sub-key here made every relay update undecryptable.
 * If the app ever switches to the sub-key, this must change with it.
 */
async function getSyncKey(familyMasterKey) {
  return new Uint8Array(familyMasterKey);
}

/**
 * Decrypt an encrypted Yjs update using listId as AAD (Additional Authenticated Data).
 */
async function decryptUpdate(encryptedUpdate, listId, syncKey) {
  const sodium = require('libsodium-wrappers');
  await sodium.ready;
  // The app writes standard base64 with padding (y-websocket.ts), not
  // libsodium-wrappers' default URL-safe variant.
  const B64 = sodium.base64_variants.ORIGINAL;

  const nonce = sodium.from_base64(encryptedUpdate.iv, B64);
  const tag = sodium.from_base64(encryptedUpdate.tag, B64);
  const ciphertext = sodium.from_base64(encryptedUpdate.ciphertext, B64);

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
    ciphertext: sodium.to_base64(ciphertext, sodium.base64_variants.ORIGINAL),
    iv: sodium.to_base64(nonce, sodium.base64_variants.ORIGINAL),
    tag: sodium.to_base64(tag, sodium.base64_variants.ORIGINAL)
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

/**
 * Post an encrypted update and fail loudly if the relay did not store it, so a
 * voice reply never says "added" for an item that never reached the list.
 */
async function submitUpdate(body, accessToken) {
  const resp = await callRelay('/api/assistant/submit-update', 'POST', body, accessToken);
  if (!resp || resp.success !== true) {
    throw new Error(`Relay rejected the update: ${(resp && resp.error) || 'unknown error'}`);
  }
  return resp;
}

// ─── Yjs List Resolution ─────────────────────────────────────────────────────

async function getActiveList(listData, syncKey, preferredListName) {
  let activeListId = null;
  let activeDoc = null;
  const targetName = typeof preferredListName === 'string' && preferredListName.trim()
    ? preferredListName.trim().toLowerCase()
    : null;

  if (!listData || !listData.updates || typeof listData.updates !== 'object') {
    return { activeListId, activeDoc };
  }

  const Y = getYjs();
  for (const [listId, updates] of Object.entries(listData.updates)) {
    if (!Array.isArray(updates)) continue;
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
      const name = typeof meta.get('name') === 'string' ? meta.get('name').trim().toLowerCase() : '';
      if (targetName && name === targetName) {
        return { activeListId: listId, activeDoc: doc };
      }
      if (!activeListId) {
        activeListId = listId;
        activeDoc = doc;
        if (!targetName) break;
      }
    }
  }

  return { activeListId, activeDoc };
}

function createNewListDoc(familyId, listName) {
  const Y = getYjs();
  const doc = new Y.Doc();
  const listId = 'list_' + crypto.randomBytes(6).toString('hex');
  const cleanName = typeof listName === 'string' && listName.trim()
    ? listName.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80)
    : 'Weekly Groceries';

  doc.transact(() => {
    const meta = doc.getMap('meta');
    meta.set('id', listId);
    meta.set('familyId', familyId);
    meta.set('name', cleanName);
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

  const Y = getYjs();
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

  await submitUpdate({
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
  const rawName = parameters && typeof parameters.ItemName === 'string' ? parameters.ItemName : '';
  const itemName = stripControlChars(rawName).slice(0, MAX_ITEM_NAME_LEN);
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
    const existingName = yItem && typeof yItem.get('name') === 'string' ? yItem.get('name') : '';
    if (
      existingName.toLowerCase() === itemName.toLowerCase() &&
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

  const Y = getYjs();
  const stateUpdate = Y.encodeStateAsUpdate(activeDoc);
  const encrypted = await encryptUpdate(stateUpdate, activeListId, syncKey);

  await submitUpdate({
    listId: activeListId,
    payload: encrypted
  }, accessToken);

  return `Marked ${itemName} as done.`;
}

// ─── Modern Smart-Home / Google Home Routine NLP Helpers ───────────────────

const MAX_ITEMS_PER_REQUEST = 20;
const MAX_ITEM_NAME_LEN = 120;
const MAX_LIST_NAME_LEN = 80;
const MAX_ITEM_QUANTITY = 9999;
const MAX_RAW_INPUT_LEN = 4096;

const COMPOUND_AND_PLACEHOLDER = '\uE000';
const COMPOUND_AND_PATTERNS = [
  /\b(mac(?:aroni)?)\s+and\s+(cheese)\b/gi,
  /\b(half)\s+and\s+(half)\b/gi,
  /\b(salt)\s+and\s+(pepper)\b/gi,
  /\b(peanut\s+butter)\s+and\s+(jelly|jam)\b/gi,
  /\b(chips)\s+and\s+(salsa|dip)\b/gi,
  /\b(bread)\s+and\s+(butter)\b/gi,
  /\b(arm)\s+and\s+(hammer)\b/gi,
  /\b(franks|pork)\s+and\s+(beans)\b/gi,
  /\b(surf)\s+and\s+(turf)\b/gi,
  /\b(sweet)\s+and\s+(sour)\b/gi,
  /\b(oil)\s+and\s+(vinegar)\b/gi,
  /\b(cookies|peaches|strawberries)\s+and\s+(cream)\b/gi,
  /\b(ham)\s+and\s+(cheese)\b/gi,
  /\b(fish)\s+and\s+(chips)\b/gi,
  /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+and\s+(a\s+half|one\s+half)\b/gi,
];

function stripControlChars(text) {
  if (typeof text !== 'string') return '';
  return text.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
}

function clampQuantity(q) {
  const num = Number(q);
  if (!Number.isFinite(num) || num <= 0) return 1;
  return Math.min(MAX_ITEM_QUANTITY, +num.toFixed(3));
}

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
  if (typeof name !== 'string') return 'other';
  for (const [category, re] of CATEGORY_HINTS) {
    if (re.test(name)) return category;
  }
  return 'other';
}

function splitSpokenItems(rawText) {
  if (typeof rawText !== 'string') return [];
  let cleaned = stripControlChars(rawText)
    .slice(0, MAX_RAW_INPUT_LEN)
    .replace(/^(?:add|put|buy|get)\s+/i, '')
    .replace(/\s+(?:to|on|onto|in)\s+(?:my\s+|the\s+|our\s+)?(?:grocery|shopping)?\s*list$/i, '')
    .trim();
  if (!cleaned) return [];
  for (const pattern of COMPOUND_AND_PATTERNS) {
    cleaned = cleaned.replace(pattern, `$1 ${COMPOUND_AND_PLACEHOLDER} $2`);
  }
  return cleaned
    .split(/\s*(?:,|;|\band\b)\s*/i)
    .map((part) => part.replace(new RegExp(COMPOUND_AND_PLACEHOLDER, 'g'), 'and').trim())
    .filter(Boolean)
    .slice(0, MAX_ITEMS_PER_REQUEST);
}

function parseSpokenItem(phrase) {
  const cleanPhrase = stripControlChars(typeof phrase === 'string' ? phrase : '').slice(0, MAX_ITEM_NAME_LEN);
  if (!cleanPhrase) return { name: '', quantity: 1, unit: 'pcs' };
  const m = cleanPhrase.match(/^(\d+(?:\.\d+)?)\s*(?:(kg|g|lb|lbs|oz|l|ml|pack|packs|pk|carton|cartons|dozen|bottle|bottles|can|cans|bag|bags|box|boxes|loaf|loaves|bunch|bunches)\s+(?:of\s+)?)?(.+)$/i);
  if (m) {
    const qty = parseFloat(m[1]);
    const unit = (m[2] || 'pcs').toLowerCase();
    const name = m[3].trim().slice(0, MAX_ITEM_NAME_LEN);
    if (name && Number.isFinite(qty) && qty > 0 && qty <= MAX_ITEM_QUANTITY) {
      return { name, quantity: clampQuantity(qty), unit };
    }
  }
  return { name: cleanPhrase, quantity: 1, unit: 'pcs' };
}

/**
 * Add one or more spoken items ("milk and 2 cartons of organic eggs") in a
 * single E2EE Yjs CRDT transaction so every connected family device syncs at once.
 */
async function handleAddSpokenItems(rawItemText, preferredListName, listData, syncKey, accessToken, explicitQty, explicitUnit, source = 'google-home') {
  const phrases = splitSpokenItems(rawItemText);
  if (phrases.length === 0) {
    return { speech: 'What item would you like to add to your grocery list?', items: [] };
  }

  // Parse and aggregate intra-batch duplicates ("milk and 2 milk" -> qty 3)
  const aggregated = new Map();
  for (const p of phrases) {
    const parsed = parseSpokenItem(p);
    if (!parsed.name) continue;
    if (phrases.length === 1 && explicitQty !== undefined && explicitQty !== null && explicitQty !== '') {
      const n = Number(explicitQty);
      if (Number.isFinite(n) && n > 0) parsed.quantity = clampQuantity(n);
    }
    if (phrases.length === 1 && typeof explicitUnit === 'string' && explicitUnit.trim()) {
      parsed.unit = stripControlChars(explicitUnit).slice(0, 24) || parsed.unit;
    }
    const key = parsed.name.toLowerCase();
    const prev = aggregated.get(key);
    if (prev) {
      prev.quantity = clampQuantity(prev.quantity + parsed.quantity);
    } else {
      aggregated.set(key, parsed);
    }
  }

  const parsedItems = [...aggregated.values()];
  if (parsedItems.length === 0) {
    return { speech: 'What item would you like to add to your grocery list?', items: [] };
  }

  const cleanListName = typeof preferredListName === 'string'
    ? stripControlChars(preferredListName).slice(0, MAX_LIST_NAME_LEN)
    : undefined;

  const { activeListId, activeDoc } = await getActiveList(listData, syncKey, cleanListName);
  let listId = activeListId;
  let doc = activeDoc;
  if (!listId || !doc) {
    const created = createNewListDoc(listData.familyId || 'family', cleanListName);
    listId = created.listId;
    doc = created.doc;
  }

  const Y = getYjs();
  doc.transact(() => {
    const itemsArr = doc.getArray('items');
    for (const item of parsedItems) {
      let existingItem = null;
      for (let i = 0; i < itemsArr.length; i++) {
        const yItem = itemsArr.get(i);
        const existingName = yItem && typeof yItem.get('name') === 'string' ? yItem.get('name') : '';
        if (
          existingName.toLowerCase() === item.name.toLowerCase() &&
          !yItem.get('isDeleted') &&
          !yItem.get('isChecked')
        ) {
          existingItem = yItem;
          break;
        }
      }

      if (existingItem) {
        const rawQty = existingItem.get('quantity');
        const currentQty = Number.isFinite(rawQty) && rawQty > 0 ? rawQty : 1;
        existingItem.set('quantity', clampQuantity(currentQty + item.quantity));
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
        yItem.set('addedBy', source);
        yItem.set('version', 1);
        yItem.set('createdAt', Date.now());
        yItem.set('updatedAt', Date.now());
        yItem.set('sortOrder', itemsArr.length);
        itemsArr.push([yItem]);
      }
    }

    const meta = doc.getMap('meta');
    if (cleanListName && !meta.get('name')) meta.set('name', cleanListName);
    meta.set('version', (meta.get('version') || 1) + 1);
    meta.set('updatedAt', Date.now());
  });

  const stateUpdate = Y.encodeStateAsUpdate(doc);
  const encrypted = await encryptUpdate(stateUpdate, listId, syncKey);

  await submitUpdate({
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
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;

  // 0. Google Home Cloud-to-cloud Smart Home intents (SYNC, QUERY, EXECUTE, DISCONNECT)
  if (
    typeof body.requestId === 'string' &&
    Array.isArray(body.inputs) &&
    body.inputs.length > 0 &&
    body.inputs[0] &&
    typeof body.inputs[0].intent === 'string' &&
    body.inputs[0].intent.startsWith('action.devices.')
  ) {
    return {
      format: 'google-smart-home',
      requestId: body.requestId,
      intent: body.inputs[0].intent,
      payload: body.inputs[0].payload || {},
      parameters: {},
    };
  }

  // 1. Legacy Dialogflow payload
  const dialogflowIntent = body.queryResult && typeof body.queryResult === 'object'
    && body.queryResult.intent && typeof body.queryResult.intent.displayName === 'string'
    ? body.queryResult.intent.displayName
    : null;
  if (dialogflowIntent) {
    const params = body.queryResult.parameters && typeof body.queryResult.parameters === 'object' && !Array.isArray(body.queryResult.parameters)
      ? body.queryResult.parameters
      : {};
    return {
      format: 'dialogflow',
      intent: dialogflowIntent,
      parameters: params,
    };
  }

  // 2. Modern Google Home Routine / Smart Home webhook JSON payload
  const strField = (v) => (typeof v === 'string' ? v : '');
  const itemText = strField(body.item) || strField(body.text) || strField(body.name);
  const rawAction = (
    typeof body.action === 'string'
      ? body.action
      : (itemText ? 'add' : '')
  ).toLowerCase().trim();

  if (rawAction === 'add' || rawAction === 'add_item' || rawAction === 'create_item') {
    const qtyNum = typeof body.quantity === 'number' || typeof body.quantity === 'string'
      ? Number(body.quantity)
      : undefined;
    return {
      format: 'smart-home',
      intent: 'AddItemIntent',
      parameters: {
        ItemName: itemText,
        Quantity: qtyNum !== undefined && Number.isFinite(qtyNum) && qtyNum > 0 ? clampQuantity(qtyNum) : undefined,
        Unit: strField(body.unit) || undefined,
        ListName: strField(body.listName) || strField(body.list) || undefined,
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
      parameters: { ItemName: strField(body.item) || strField(body.name) },
    };
  }

  return null;
}

const PANTRYRUN_VIRTUAL_DEVICE_ID = 'pantryrun-shopping-list';

function buildSmartHomeSyncResponse(requestId, agentUserId) {
  return {
    requestId,
    payload: {
      agentUserId: String(agentUserId || 'pantryrun-family'),
      devices: [
        {
          id: PANTRYRUN_VIRTUAL_DEVICE_ID,
          type: 'action.devices.types.SCENE',
          traits: ['action.devices.traits.Scene'],
          name: {
            defaultNames: ['PantryRun Shopping List'],
            name: 'PantryRun Shopping List',
            nicknames: ['PantryRun', 'Grocery List'],
          },
          willReportState: false,
          attributes: {
            sceneReversible: false,
          },
          deviceInfo: {
            manufacturer: 'PantryRun',
            model: 'E2EE Family Sync',
            hwVersion: '1.0',
            swVersion: '1.31.0',
          },
        },
      ],
    },
  };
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

    // 2. Parse Google Home Cloud-to-cloud, Dialogflow, or Smart Home webhook JSON
    const command = parseIncomingCommand(req.body);
    if (!command) {
      return res.status(400).json({
        error: 'Malformed request body: provide { "action": "add", "item": "milk" }, a Dialogflow queryResult, or a Google Home Smart Home intent',
      });
    }

    // 2b. Handle Google Home Cloud-to-cloud Smart Home handshake intents
    if (command.format === 'google-smart-home') {
      if (command.intent === 'action.devices.DISCONNECT') {
        return res.status(200).json({});
      }
      if (command.intent === 'action.devices.SYNC') {
        let listData;
        try {
          listData = await callRelay('/api/assistant/list-data', 'GET', null, accessToken);
        } catch (_err) {
          listData = { error: true };
        }
        if (listData.error) {
          return res.status(200).json({
            requestId: command.requestId,
            payload: { errorCode: 'authFailure' },
          });
        }
        return res.status(200).json(
          buildSmartHomeSyncResponse(command.requestId, listData.familyId || 'pantryrun-family'),
        );
      }
      if (command.intent === 'action.devices.QUERY') {
        return res.status(200).json({
          requestId: command.requestId,
          payload: {
            devices: {
              [PANTRYRUN_VIRTUAL_DEVICE_ID]: { online: true, status: 'SUCCESS' },
            },
          },
        });
      }
      if (command.intent === 'action.devices.EXECUTE') {
        return res.status(200).json({
          requestId: command.requestId,
          payload: {
            commands: [
              {
                ids: [PANTRYRUN_VIRTUAL_DEVICE_ID],
                status: 'SUCCESS',
                states: { online: true },
              },
            ],
          },
        });
      }
      return res.status(200).json({
        requestId: command.requestId,
        payload: { errorCode: 'notSupported' },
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
exports.buildSmartHomeSyncResponse = buildSmartHomeSyncResponse;
exports.splitSpokenItems = splitSpokenItems;
exports.parseSpokenItem = parseSpokenItem;
exports.inferItemCategory = inferItemCategory;
exports.callRelay = callRelay;
exports.decryptFamilyKey = decryptFamilyKey;
exports.getSyncKey = getSyncKey;
exports.encryptUpdate = encryptUpdate;
exports.decryptUpdate = decryptUpdate;
exports.handleAddSpokenItems = handleAddSpokenItems;
exports.handleGetList = handleGetList;
exports.handleCheckOff = handleCheckOff;
exports.stripControlChars = stripControlChars;
