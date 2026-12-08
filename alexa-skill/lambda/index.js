/**
 * PantryRun Alexa skill — AWS Lambda handler.
 *
 * "Alexa, ask Pantry Run to add two cartons of eggs and milk" → the spoken
 * text arrives in AddItemIntent's AMAZON.SearchQuery slot, and the same code
 * the voice webhook uses (google-assistant-webhook/index.js, via ./core)
 * decrypts the family's lists, adds the items in one CRDT transaction and
 * posts the encrypted update to the relay, which pushes it to every phone.
 *
 * The Alexa access token is the relay's OAuth token from account linking
 * (/oauth/authorize + /oauth/token). ASSISTANT_PRIVATE_KEY (Lambda env)
 * unseals the family key the app sent during linking. Plain JSON in and out;
 * no ask-sdk dependency.
 */

const core = require('./core');

const NUMBER_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
  fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
};
const UNIT_WORDS = 'packs?|cartons?|bottles?|cans?|bags?|box(?:es)?|loa(?:f|ves)|bunch(?:es)?|dozen|jars?|tubs?';

/**
 * Alexa transcribes "two cartons of eggs" with the number as a word; the
 * shared parser only reads digits. Rewrite a leading quantity in each item
 * ("two", "a dozen", "a couple of", "a carton of") to digits, and leave
 * number words elsewhere in a name alone ("seven up", "five spice").
 */
function normalizeSpokenQuantities(text) {
  if (typeof text !== 'string') return '';
  return text
    .split(/(\s*,\s*|\s+and\s+)/i)
    .map((part, i) => {
      if (i % 2 === 1) return part; // separator
      let p = part.trim();
      p = p.replace(/^a\s+dozen\b(?:\s+of)?/i, '12');
      p = p.replace(/^a\s+couple(?:\s+of)?\b/i, '2');
      p = p.replace(new RegExp(`^an?\\s+(?=(?:${UNIT_WORDS})\\b)`, 'i'), '1 ');
      // Names that start with a number word stay as spoken.
      if (/^[a-z]+\s+(?:up|spice|grain|bean|layer)\b/i.test(p)) return p;
      p = p.replace(/^([a-z]+)\b/i, (w) => {
        const n = NUMBER_WORDS[w.toLowerCase()];
        return n ? String(n) : w;
      });
      return p;
    })
    .join('');
}

function speak(text, { endSession = true, reprompt, card } = {}) {
  const response = {
    outputSpeech: { type: 'PlainText', text },
    shouldEndSession: endSession,
  };
  if (reprompt) response.reprompt = { outputSpeech: { type: 'PlainText', text: reprompt } };
  if (card) response.card = card;
  return { version: '1.0', response };
}

const LINK_ACCOUNT = () =>
  speak("To use PantryRun, link your account in the Alexa app. I've sent a card there.", {
    card: { type: 'LinkAccount' },
  });
const UNAVAILABLE = () =>
  speak("Sorry, I couldn't reach PantryRun just now. Please try again in a minute.");

function describeItem({ name, quantity, unit }) {
  if (!(quantity > 1)) return name;
  return unit && unit !== 'pcs' ? `${quantity} ${unit} of ${name}` : `${quantity} ${name}`;
}

function joinSpoken(parts) {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

function slotValue(intent, name) {
  const v = intent && intent.slots && intent.slots[name] && intent.slots[name].value;
  return typeof v === 'string' ? core.stripControlChars(v) : '';
}

/** Fetch and unseal the family's lists; null means the token is not (or no longer) linked. */
async function loadFamily(token) {
  const listData = await core.callRelay('/api/assistant/list-data', 'GET', null, token);
  if (!listData || listData.error) return { linked: false };
  if (!listData.encryptedMasterKey) return { linked: true, ready: false };
  const masterKey = core.decryptFamilyKey(listData.encryptedMasterKey);
  const syncKey = await core.getSyncKey(masterKey);
  return { linked: true, ready: true, listData, syncKey };
}

async function handleIntent(intent, token) {
  const name = intent && intent.name;

  if (name === 'AMAZON.HelpIntent') {
    const help = 'You can say: add milk, add two cartons of eggs, what\'s on my list, or check off bread.';
    return speak(help, { endSession: false, reprompt: 'What would you like to do?' });
  }
  if (name === 'AMAZON.CancelIntent' || name === 'AMAZON.StopIntent' || name === 'AMAZON.NavigateHomeIntent') {
    return speak('Okay.');
  }
  if (name !== 'AddItemIntent' && name !== 'ReadListIntent' && name !== 'CheckOffIntent') {
    const fallback = 'Sorry, I can only add items, read your list, or check items off. What would you like to do?';
    return speak(fallback, { endSession: false, reprompt: 'What would you like to do?' });
  }

  const item = slotValue(intent, 'Item');
  if (name === 'AddItemIntent' && !item) {
    return speak('What should I add?', { endSession: false, reprompt: 'What should I add to your list?' });
  }
  if (name === 'CheckOffIntent' && !item) {
    return speak('Which item should I check off?', { endSession: false, reprompt: 'Which item?' });
  }
  if (!token) return LINK_ACCOUNT();

  try {
    const family = await loadFamily(token);
    if (!family.linked) return LINK_ACCOUNT();
    if (!family.ready) {
      return speak("Your PantryRun family isn't set up for voice yet. Link Alexa again from the PantryRun app.");
    }
    const { listData, syncKey } = family;

    if (name === 'AddItemIntent') {
      const result = await core.handleAddSpokenItems(
        normalizeSpokenQuantities(item), undefined, listData, syncKey, token, undefined, undefined, 'alexa',
      );
      if (!result.items || result.items.length === 0) {
        return speak(result.speech, { endSession: false, reprompt: 'What should I add?' });
      }
      return speak(`Added ${joinSpoken(result.items.map(describeItem))}.`);
    }
    if (name === 'ReadListIntent') {
      return speak(await core.handleGetList(listData, syncKey));
    }
    return speak(await core.handleCheckOff({ ItemName: item }, listData, syncKey, token));
  } catch (err) {
    console.error('[alexa] intent failed:', err && err.message);
    return UNAVAILABLE();
  }
}

async function handleAlexaRequest(event) {
  const system = (event && event.context && event.context.System) || {};
  const session = (event && event.session) || {};
  const expected = process.env.ALEXA_SKILL_ID;
  const appId = (system.application && system.application.applicationId)
    || (session.application && session.application.applicationId);
  if (expected && appId !== expected) {
    throw new Error('Unknown skill');
  }

  const request = (event && event.request) || {};
  const token = (system.user && system.user.accessToken) || (session.user && session.user.accessToken) || '';

  switch (request.type) {
    case 'LaunchRequest':
      if (!token) return LINK_ACCOUNT();
      return speak('What should I add to your PantryRun list?', {
        endSession: false,
        reprompt: 'Say an item, like milk or two cartons of eggs.',
      });
    case 'IntentRequest':
      return handleIntent(request.intent, token);
    case 'SessionEndedRequest':
      return { version: '1.0', response: {} };
    default:
      return speak('Sorry, I didn\'t get that.');
  }
}

exports.handler = async (event) => handleAlexaRequest(event);
exports.handleAlexaRequest = handleAlexaRequest;
exports.normalizeSpokenQuantities = normalizeSpokenQuantities;
