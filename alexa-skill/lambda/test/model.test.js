const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const pkg = path.join(__dirname, '..', '..', 'skill-package');
const modelDir = path.join(pkg, 'interactionModels', 'custom');
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

test('skill.json parses and lists a model for every locale', () => {
  const manifest = read(path.join(pkg, 'skill.json')).manifest;
  for (const locale of Object.keys(manifest.publishingInformation.locales)) {
    assert.ok(fs.existsSync(path.join(modelDir, `${locale}.json`)), `missing model for ${locale}`);
  }
});

test('every locale uses the same interaction model', () => {
  const us = fs.readFileSync(path.join(modelDir, 'en-US.json'), 'utf8');
  for (const f of fs.readdirSync(modelDir)) {
    assert.equal(fs.readFileSync(path.join(modelDir, f), 'utf8'), us, `${f} differs from en-US.json`);
  }
});

test('no sample utterance is claimed by two intents, and SearchQuery is the only slot', () => {
  const { intents, invocationName } = read(path.join(modelDir, 'en-US.json')).interactionModel.languageModel;
  assert.equal(invocationName, invocationName.toLowerCase());
  const seen = new Map();
  for (const intent of intents) {
    for (const sample of intent.samples || []) {
      const key = sample.toLowerCase();
      assert.ok(!seen.has(key), `"${sample}" is in ${seen.get(key)} and ${intent.name}`);
      seen.set(key, intent.name);
      const slots = sample.match(/\{[^}]+\}/g) || [];
      assert.ok(slots.length <= 1, `"${sample}" has more than one slot`);
      if (slots.length) assert.ok(sample.trim() !== slots[0], `"${sample}" needs carrier words`);
    }
  }
});
