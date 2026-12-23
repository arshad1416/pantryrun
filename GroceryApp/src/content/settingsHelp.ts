/**
 * Plain-language explanations for Settings options, shown by <InfoButton />.
 * Keep copy short, free of technical jargon, and under 220 characters.
 */

export const SETTINGS_HELP: Record<string, { title: string; body: string }> = {
  syncServer: {
    title: 'Server',
    body: "Choose who passes your lists between family phones: PantryRun's free service (recommended) or your own home server.",
  },
  deviceId: {
    title: 'Device ID',
    body: 'A random name for this phone. You only need it if support asks for it.',
  },
  familyQr: {
    title: 'Family QR code',
    body: "Another family member scans this with their PantryRun app to join your lists straight away. It contains your family's key, so only show it in person to people you trust, and don't screenshot it.",
  },
  shareInvite: {
    title: 'Share Invite Link',
    body: 'Sends a link that lets one person join your family. Only send it to someone you trust.',
  },
  joinFamily: {
    title: 'Join a Family',
    body: 'Scan or paste an invite from a family member to share their lists.',
  },
  localAi: {
    title: 'Local AI address',
    body: 'Advanced: the address of your own AI server for reading flyers. Most families leave this empty.',
  },
  pricingLookups: {
    title: 'Look up prices',
    body: 'Downloads prices for your postal area, then matches them to your list on this phone. Your items are not sent anywhere.',
  },
  barcodeLookups: {
    title: 'Name scanned barcodes',
    body: "Sends only the barcode number to the public Open Food Facts database to find the product's name.",
  },
  voiceAssistant: {
    title: 'Link Alexa',
    body: "Links Alexa or Home Assistant to your family list. Linking gives PantryRun's voice service a sealed key to your lists. Alexa can't add items to non-Alexa list apps yet.",
  },
  brandLearning: {
    title: 'Learn preferred brands',
    body: 'Remembers the brands your family usually buys so deals for them show first.',
  },
  keyBackupApple: {
    title: 'Back up to your Apple account',
    body: 'Keeps a locked copy of the key to your lists in your Apple account. Anyone signed in to it on a new phone can restore them. PantryRun never sees it. Turning off deletes it; then you need your recovery words.',
  },
  keyBackupGoogle: {
    title: 'Back up to your Google account',
    body: 'Keeps a locked copy of the key to your lists in your Google account. Anyone signed in to it on a new phone can restore them. PantryRun never sees it. Turning off deletes it; then you need your recovery words.',
  },
  recoveryWords: {
    title: 'Recovery words',
    body: "Twelve words that bring your lists back if you lose this phone. Write them on paper and keep them private. Nobody at PantryRun can reset them for you.",
  },
  leaveFamily: {
    title: 'Leave Family',
    body: 'Stops sharing on this phone. Lists already here stay, and other members are not affected.',
  },
  communityFlyers: {
    title: 'Prices from other shoppers',
    body: 'Shows prices other shoppers have scanned from store flyers.',
  },
  contributeScans: {
    title: 'Share prices I scan',
    body: 'Shares prices you scan, without your name, to help other shoppers.',
  },
  crowdSourced: {
    title: 'Prices I add myself',
    body: 'Uses the prices you type in when comparing stores.',
  },
  freshWeight: {
    title: 'Fresh food by',
    body: 'Sets the amount used when you add loose fruit, vegetables or meat. Packaged food keeps the size on the pack, and items already on your lists stay as they are.',
  },
  fsa: {
    title: 'Postal area',
    body: 'The first three characters of your postal code, used to find prices at stores near you.',
  },
  flipp: {
    title: 'Scan store flyers',
    body: "Adds a camera button to the Shop tab. Take a photo of a paper flyer and its prices are used to plan your trip.",
  },
  deleteAll: {
    title: 'Erase this phone',
    body: "Erases lists and keys from this phone only. Without your 12 recovery words or another family phone, they can't be recovered.",
  },
};

export type SettingsHelpKey = keyof typeof SETTINGS_HELP;
