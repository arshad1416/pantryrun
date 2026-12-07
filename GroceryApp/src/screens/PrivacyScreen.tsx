/**
 * Privacy Screen — In-app privacy controls and data transparency.
 *
 * Accessible from Settings → Privacy.
 * Provides:
 *  - Summary of data practices
 *  - Crash reporting opt-out toggle
 *  - Price lookup opt-in with disclosure
 *  - Link to full privacy policy
 *  - Data deletion instructions
 *  - Links to Terms of Service
 */

import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  Switch,
  ScrollView,
  StyleSheet,
  Linking,
} from 'react-native';
import { Alert } from '../components/dialog/dialogStore';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { getSettings, updateSettings } from '../config/settings';
import { useThemeStore, useActiveTheme } from '../state/useThemeStore';
import type { AppSettings } from '../types';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/deepLinks';

import { themeColors } from '../components/groceryTheme';
import { fonts } from '../components/typography';

// ─── Section Component ───────────────────────────────────────────────────────

interface SectionProps {
  title: string;
  children: React.ReactNode;
  theme: typeof themeColors.light;
}

function Section({ title, children, theme }: SectionProps) {
  return (
    <View style={[styles.section, { backgroundColor: theme.cardBg, borderColor: theme.border }]}>
      <Text style={[styles.sectionTitle, { color: theme.text }]}>{title}</Text>
      {children}
    </View>
  );
}

// ─── Info Row ────────────────────────────────────────────────────────────────

interface InfoRowProps {
  icon: string;
  label: string;
  description: string;
  theme: typeof themeColors.light;
}

function InfoRow({ icon, label, description, theme }: InfoRowProps) {
  return (
    <View style={styles.infoRow}>
      <Text style={styles.infoIcon}>{icon}</Text>
      <View style={styles.infoContent}>
        <Text style={[styles.infoLabel, { color: theme.text }]}>{label}</Text>
        <Text style={[styles.infoDescription, { color: theme.secondaryText }]}>
          {description}
        </Text>
      </View>
    </View>
  );
}

// ─── Toggle Row ──────────────────────────────────────────────────────────────

interface ToggleRowProps {
  label: string;
  description?: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  theme: typeof themeColors.light;
}

function ToggleRow({ label, description, value, onValueChange, theme }: ToggleRowProps) {
  return (
    <View style={styles.toggleRow}>
      <View style={styles.toggleTextContainer}>
        <Text style={[styles.toggleLabel, { color: theme.text }]}>{label}</Text>
        {description && (
          <Text style={[styles.toggleDescription, { color: theme.secondaryText }]}>
            {description}
          </Text>
        )}
      </View>
      <Switch
        value={value}
        onValueChange={onValueChange}
        trackColor={{ false: theme.border, true: '#10B981' }}
        thumbColor={value ? '#fff' : '#f4f3f4'}
      />
    </View>
  );
}

// ─── Link Row ────────────────────────────────────────────────────────────────

interface LinkRowProps {
  icon: string;
  label: string;
  onPress: () => void;
  theme: typeof themeColors.light;
  danger?: boolean;
}

function LinkRow({ icon, label, onPress, theme, danger }: LinkRowProps) {
  return (
    <TouchableOpacity style={styles.linkRow} onPress={onPress}>
      <Text style={styles.infoIcon}>{icon}</Text>
      <Text style={[styles.linkLabel, { color: danger ? theme.danger : theme.text }]}>
        {label}
      </Text>
      <Text style={[styles.linkArrow, { color: theme.secondaryText }]}>›</Text>
    </TouchableOpacity>
  );
}

// ─── Main Screen ─────────────────────────────────────────────────────────────

type Props = NativeStackScreenProps<RootStackParamList, 'Privacy'>;

const PRIVACY_URL = 'https://www.pantryrun.app/privacy';
const TERMS_URL = 'https://www.pantryrun.app/terms';

function getFallbackAppVersion(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const appConfig = require('../../app.json') as { expo?: { version?: string } };
    if (typeof appConfig?.expo?.version === 'string' && appConfig.expo.version.length > 0) {
      return appConfig.expo.version;
    }
  } catch {
    // ignore
  }
  return '1.31.0';
}

const FALLBACK_APP_VERSION = getFallbackAppVersion();

export default function PrivacyScreen({ navigation }: Props) {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [appVersion, setAppVersion] = useState<string>(FALLBACK_APP_VERSION);

  const activeTheme = useActiveTheme();
  const isDark = activeTheme === 'dark';
  const theme = isDark ? themeColors.dark : themeColors.light;
  const insets = useSafeAreaInsets();

  useEffect(() => {
    const s = getSettings();
    setSettings(s);
    setLoaded(true);

    let active = true;
    import('expo-application')
      .then((Application) => {
        if (active && typeof Application.nativeApplicationVersion === 'string' && Application.nativeApplicationVersion.length > 0) {
          setAppVersion(Application.nativeApplicationVersion);
        }
      })
      .catch(() => {
        // Keep app.json fallback version
      });
    return () => {
      active = false;
    };
  }, []);

  const handleUpdate = async (partial: Partial<AppSettings>) => {
    const updated = await updateSettings(partial);
    setSettings(updated);
  };

  if (!loaded || !settings) {
    return (
      <View style={[styles.container, { backgroundColor: theme.bg }]}>
        <Text style={[styles.loadingText, { color: theme.secondaryText }]}>Loading...</Text>
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: theme.bg, paddingTop: insets.top }]}>
    <ScrollView style={styles.container} contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
      {/* ── Header ──────────────────────────────────────────────────── */}
      <View style={styles.headerBar}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Text style={[styles.backText, { color: theme.primary }]}>← Back</Text>
        </TouchableOpacity>
        <Text style={[styles.title, { color: theme.text }]}>Privacy</Text>
      </View>

      <Text style={[styles.tagline, { color: theme.secondaryText }]}>
        PantryRun is privacy-first. Your data stays on your device.
      </Text>

      {/* ── Data Practices Summary ──────────────────────────────────── */}
      <Section title="How Your Data Is Handled" theme={theme}>
        <InfoRow
          icon="🔒"
          label="Encrypted Storage"
          description="Sensitive list and item text is encrypted with XChaCha20-Poly1305. Quantities, categories, timestamps, and notification history remain readable in the local database, protected by your device's storage security."
          theme={theme}
        />
        <InfoRow
          icon="👨‍👩‍👧‍👦"
          label="Family Sync"
          description="Syncs through the free PantryRun relay by default, or your own if you self-host. List data is end-to-end encrypted — the relay can't read it. Routing IDs and encrypted updates are kept briefly (auto-deleted after 30 days) so offline devices can catch up."
          theme={theme}
        />
        <InfoRow
          icon="🗞️"
          label="Flyer Scanning"
          description="Optional. Flyer photos you choose to scan are sent (with location metadata removed) to the sync relay (PantryRun's by default, or your own if you self-host) for AI price extraction, then discarded. Unlike list sync, flyer photos are not end-to-end encrypted — self-host your relay to keep them on your own network."
          theme={theme}
        />
        <InfoRow
          icon="🚫"
          label="No Accounts, Ads, or Tracking"
          description="PantryRun requires no account, email, or phone number, and contains no ads or analytics. The PantryRun relay cannot read your encrypted lists — or you can self-host your own relay."
          theme={theme}
        />
        <InfoRow
          icon="🔑"
          label="Secure Keys"
          description="Encryption keys and pairing codes are stored through the operating system's secure credential storage (Keychain on iOS and Keystore-backed storage on Android)."
          theme={theme}
        />
      </Section>

      {/* ── Voice Assistants ────────────────────────────────────────── */}
      <Section title="Voice assistants (optional)" theme={theme}>
        <Text style={[styles.bodyText, { color: theme.secondaryText }]}>
          If you link Google Home, PantryRun's voice service receives a copy of your family's encryption key so it can add items you speak. It is only used to add items. If you never link a voice assistant, no server can read your lists.
        </Text>
      </Section>

      {/* ── Automatic key backup ─────────────────────────────────────── */}
      <Section title="Automatic key backup" theme={theme}>
        <Text style={[styles.bodyText, { color: theme.secondaryText }]}>
          So you can get your lists back on a new phone, PantryRun saves a locked copy of your family's recovery words to your phone's own account: iCloud Keychain on iPhone, Google's Block Store on Android. Apple and Google encrypt it end to end, and anyone signed in to that account on a new phone can use it to restore your lists. It never goes to PantryRun's servers. On Android it only leaves the phone when a screen lock is set. Turn it off in Settings → Advanced → Security; that deletes the copy, and you will then need your recovery words.
        </Text>
      </Section>

      {/* ── Permissions ─────────────────────────────────────────────── */}
      <Section title="Device Permissions" theme={theme}>
        <InfoRow
          icon="📷"
          label="Camera"
          description="Used for barcode scanning, QR pairing, and optional flyer photos. Barcode/QR frames are processed in real-time and discarded; flyer photos are sent to the sync relay (PantryRun's by default, or your own if you self-host) for extraction, then discarded."
          theme={theme}
        />
        <InfoRow
          icon="🔔"
          label="Notifications"
          description="Used for local shopping reminders only. No remote push notifications."
          theme={theme}
        />
      </Section>

      {/* ── Opt-In Controls ─────────────────────────────────────────── */}
      <Section title="Privacy Controls" theme={theme}>
        {/* Crash reporting is NOT active in v1: no Sentry DSN is configured in
            any build, so initSentry() never initializes and nothing is ever
            sent. Showing a toggle that claims data "is sent to Sentry" would
            be a false in-app statement — show the truth instead. The
            sentryEnabled setting and sentry.ts remain for a future release
            (which must re-declare Crash Data on both stores first). */}
        <InfoRow
          icon="📊"
          label="No Analytics or Crash Reporting"
          description="This version sends no analytics, crash reports, or telemetry to anyone. If a future update adds optional crash reporting, it will be disclosed here and in the store listings first."
          theme={theme}
        />

        <ToggleRow
          label="Barcode Lookups"
          description="When on, scanning a barcode sends the barcode number — and nothing else — to the Open Food Facts public database to fetch the product name."
          value={(settings as any).barcodeScanningEnabled ?? false}
          onValueChange={async (v) => {
            await handleUpdate({ barcodeScanningEnabled: v } as any);
          }}
          theme={theme}
        />

        <ToggleRow
          label="Price Lookups"
          description="Matches your list on-device against local prices (flyers you scan and prices you enter) and optional regional deals. If you set a 3-character postal prefix (FSA), only that region code is sent to fetch deals — your item names never leave this device."
          value={settings.pricingOptedIn ?? false}
          onValueChange={async (v) => {
            if (v) {
              Alert.alert(
                'Enable Price Lookups?',
                'Price lookups match your grocery list on this device against local prices (from flyers you scan and prices you enter) and optional regional deals. If you enter a 3-character postal prefix (FSA), only that region code is sent to the sync relay to fetch regional deals — your item names never leave this device. You can disable this anytime.',
                [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Enable',
                    onPress: () => handleUpdate({ pricingOptedIn: true }),
                  },
                ],
              );
            } else {
              await handleUpdate({ pricingOptedIn: false });
            }
          }}
          theme={theme}
        />
      </Section>

      {/* ── Data Deletion ───────────────────────────────────────────── */}
      <Section title="Data Deletion" theme={theme}>
        <Text style={[styles.bodyText, { color: theme.secondaryText }]}>
          Since PantryRun stores data locally on your device:
        </Text>
        <View style={styles.bulletList}>
          <Text style={[styles.bulletItem, { color: theme.secondaryText }]}>
            • <Text style={{ fontFamily: fonts.semibold, color: theme.text }}>Delete local data:</Text> Settings → Delete All Data. Some secure-storage entries may remain after deletion or uninstalling. Copies on other family devices or your relay are not erased.
          </Text>
          <Text style={[styles.bulletItem, { color: theme.secondaryText }]}>
            • <Text style={{ fontFamily: fonts.semibold, color: theme.text }}>Clear price data:</Text> Settings → Pricing → Clear Local Prices
          </Text>
          <Text style={[styles.bulletItem, { color: theme.secondaryText }]}>
            • <Text style={{ fontFamily: fonts.semibold, color: theme.text }}>Leave family:</Text> Unpair your device — the relay's encrypted copies expire automatically within 30 days
          </Text>
        </View>
      </Section>

      {/* ── Links ───────────────────────────────────────────────────── */}
      <Section title="Legal" theme={theme}>
        <LinkRow
          icon="📄"
          label="Full Privacy Policy"
          onPress={() => Linking.openURL(PRIVACY_URL)}
          theme={theme}
        />
        <LinkRow
          icon="📜"
          label="Terms of Service"
          onPress={() => Linking.openURL(TERMS_URL)}
          theme={theme}
        />
        <LinkRow
          icon="✉️"
          label="Contact: privacy@pantryrun.app"
          onPress={() => Linking.openURL('mailto:privacy@pantryrun.app')}
          theme={theme}
        />
      </Section>

      {/* ── Version Info ────────────────────────────────────────────── */}
      <View style={styles.versionContainer}>
        <Text style={[styles.versionText, { color: theme.secondaryText }]}>
          PantryRun v{appVersion} · Privacy-first grocery lists
        </Text>
      </View>

      <View style={styles.bottomSpacer} />
    </ScrollView>
    </View>
  );
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  loadingText: {
    fontFamily: fonts.regular,
    fontSize: 16,
    textAlign: 'center',
    marginTop: 40,
  },
  headerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 4,
  },
  backBtn: {
    paddingRight: 8,
    paddingVertical: 4,
  },
  backText: {
    fontSize: 16,
    fontFamily: fonts.semibold,
  },
  title: {
    fontSize: 28,
    fontFamily: fonts.bold,
  },
  tagline: {
    fontFamily: fonts.regular,
    fontSize: 14,
    paddingHorizontal: 20,
    paddingBottom: 12,
    lineHeight: 20,
  },
  section: {
    margin: 12,
    marginTop: 4,
    borderRadius: 12,
    padding: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
  },
  sectionTitle: {
    fontSize: 16,
    fontFamily: fonts.semibold,
    marginBottom: 12,
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 14,
  },
  infoIcon: {
    fontFamily: fonts.regular,
    fontSize: 20,
    marginRight: 12,
    marginTop: 1,
  },
  infoContent: {
    flex: 1,
  },
  infoLabel: {
    fontSize: 14,
    fontFamily: fonts.semibold,
    marginBottom: 2,
  },
  infoDescription: {
    fontFamily: fonts.regular,
    fontSize: 13,
    lineHeight: 18,
  },
  toggleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
  },
  toggleTextContainer: {
    flex: 1,
    marginRight: 12,
  },
  toggleLabel: {
    fontSize: 15,
    fontFamily: fonts.semibold,
  },
  toggleDescription: {
    fontFamily: fonts.regular,
    fontSize: 12,
    lineHeight: 16,
    marginTop: 2,
  },
  linkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#E2E8F0',
  },
  linkLabel: {
    flex: 1,
    fontSize: 15,
    fontFamily: fonts.semibold,
  },
  linkArrow: {
    fontSize: 20,
    fontFamily: fonts.regular,
  },
  bodyText: {
    fontFamily: fonts.regular,
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 10,
  },
  bulletList: {
    paddingLeft: 4,
  },
  bulletItem: {
    fontFamily: fonts.regular,
    fontSize: 13,
    lineHeight: 20,
    marginBottom: 6,
  },
  versionContainer: {
    alignItems: 'center',
    paddingTop: 16,
  },
  versionText: {
    fontFamily: fonts.regular,
    fontSize: 12,
  },
  bottomSpacer: {
    height: 40,
  },
});
