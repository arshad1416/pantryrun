/**
 * Plain-language explanations for Settings options, shown by <InfoButton />.
 * Keep copy short, free of technical jargon, and under 220 characters.
 */

export const SETTINGS_HELP: Record<string, { title: string; body: string }> = {
  syncServer: {
    title: 'Sync Server',
    body: "Choose who passes your lists between family phones: PantryRun's free service (recommended) or your own home server.",
  },
  appearance: {
    title: 'Appearance',
    body: "Pick light or dark colours, or follow your phone's setting.",
  },
  deviceId: {
    title: 'Device ID',
    body: 'A random name for this phone. You only need it if support asks for it.',
  },
  relayServer: {
    title: 'Server address',
    body: 'The address of the service that carries your encrypted lists between phones. Leave it as is unless you run your own server.',
  },
  testConnection: {
    title: 'Test Connection',
    body: 'Checks whether this phone can reach the sync service right now.',
  },
  familyQr: {
    title: 'Family QR code',
    body: "Another family member scans this with their PantryRun app to join your lists straight away. It contains your family's key, so only show it in person to people you trust, and don't screenshot it.",
  },
  shareInvite: {
    title: 'Share Invite Link',
    body: 'Sends a join link by text. The person will also need your 12-word recovery phrase to read the lists.',
  },
  joinFamily: {
    title: 'Join a Family',
    body: 'Scan or paste an invite from a family member to share their lists.',
  },
  localAi: {
    title: 'Local AI address',
    body: 'Advanced: the address of your own AI server for reading flyers. Most families leave this empty.',
  },
  priceService: {
    title: 'Price Service',
    body: 'Turns price features on or off across the app.',
  },
  pricingLookups: {
    title: 'Pricing Lookups',
    body: 'Matches your list against prices saved on this phone. Your items are not sent anywhere.',
  },
  barcodeLookups: {
    title: 'Barcode Lookups',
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
  plus: {
    title: 'PantryRun Plus',
    body: 'Extra tools for saving money: trip planning, price comparison, cheaper brands and flyer scanning. Free for everyone right now. You are never charged unless you choose to subscribe.',
  },
  recoveryPhrase: {
    title: 'Recovery words',
    body: "Twelve words that unlock your family's lists on a new phone. Write them down and keep them private.",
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
  privacy: {
    title: 'Privacy',
    body: 'See what PantryRun keeps, what it never sees, and how to read the privacy policy and terms.',
  },
  recoverBackup: {
    title: 'Recover from Backup',
    body: "Type your 12 words to get your family's lists back on this phone.",
  },
  leaveFamily: {
    title: 'Leave Family',
    body: 'Stops sharing on this phone. Lists already here stay, and other members are not affected.',
  },
  communityFlyers: {
    title: 'Community flyer prices',
    body: 'Shows prices other shoppers have scanned from store flyers.',
  },
  contributeScans: {
    title: 'Contribute my scans',
    body: 'Shares prices you scan, without your name, to help other shoppers.',
  },
  crowdSourced: {
    title: 'Crowd-sourced prices',
    body: 'Uses prices shared by other PantryRun users.',
  },
  instacart: {
    title: 'Instacart',
    body: 'Uses prices from Instacart where available.',
  },
  scraping: {
    title: 'Store website prices',
    body: 'Advanced: lets your own server read prices from store websites. Only works with a self-hosted server.',
  },
  fsa: {
    title: 'Postal area',
    body: 'The first three characters of your postal code, used to find flyers for nearby stores.',
  },
  flipp: {
    title: 'Flyer deals',
    body: "Shows this week's local flyer deals that match your list.",
  },
  clearPrices: {
    title: 'Clear Local Prices',
    body: 'Deletes the prices saved on this phone. Your lists are not touched.',
  },
  notifications: {
    title: 'Notifications',
    body: 'Alerts you when a family member adds items. They arrive when the app is open or was used recently.',
  },
  updates: {
    title: 'Check for Updates',
    body: 'Downloads the latest fixes without visiting the app store.',
  },
  deleteAll: {
    title: 'Delete All Data',
    body: "Erases lists and keys from this phone only. Without your 12-word phrase or another family phone, they can't be recovered.",
  },
};

export type SettingsHelpKey = keyof typeof SETTINGS_HELP;
