/**
 * Settings Screen — two-tier hosting configuration.
 *
 * Provides:
 *  - Tier selector (PantryRun relay / self-hosted) as a segmented control
 *  - Relay URL input with "Test Connection" button (read-only on the hosted relay)
 *  - Family invite / pairing code display (QR code) for either tier
 *  - Hosted tier: what the free PantryRun relay does and does not see
 *  - Toggle switches for opt-in features
 *  - Local AI endpoint input (self-hosted only)
 *
 * Uses expo-secure-store via the settings module for persistence.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Switch,
  ScrollView,
  StyleSheet,
  Alert,
  ActivityIndicator,
  Linking,
  Platform,
} from 'react-native';

import {
  initSettings,
  getSettings,
  updateSettings,
  testRelayConnection,
  selectHostedRelay,
  selectSelfHostedRelay,
  HOSTED_RELAY_URL,
} from '../config/settings';
import { getRelayHttpBaseUrl } from '../pricing/relay-client';
import { getDeviceId } from '../identity/device';
import type { AppSettings, HostingTier, ConnectionStatus } from '../types';
import InfoButton from '../components/InfoButton';
import type { SettingsHelpKey } from '../content/settingsHelp';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/deepLinks';
import { generatePairingCode, pairingCodeToString } from '../setup/self-host';
import { priceRegistry } from '../pricing/registry';
import { crowdsourcedAdapter } from '../pricing/crowdsourced';
import { instacartAdapter } from '../pricing/instacart';
import { scrapingAdapter } from '../pricing/scraping';
import QRCode from '../components/QRCode';
import ContributeConsentModal from '../components/ContributeConsentModal';
import { useShareInvite } from '../hooks/useShareInvite';
import { friendlyError } from '../utils/friendlyError';
import { useThemeStore, useActiveTheme } from '../state/useThemeStore';
import {
  useEntitlementStore,
  restorePlus,
  PLUS_PAYWALL_COPY,
} from '../config/entitlements';
import PlusPaywall, { usePlusPriceLabel, openManageSubscriptions } from '../components/PlusPaywall';
import {
  useBrandPreferenceStore,
  summarizeLearnedBrands,
  clearBrandPreferences,
} from '../pricing/brand-preferences';

import { themeColors } from '../components/groceryTheme';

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

/**
 * The "managed" tier is the FREE PantryRun-operated relay
 * (wss://relay.pantryrun.app — docs/deploy-hosted-relay.md) and is the default
 * for new installs; self-hosting stays selectable.
 *
 * It is free, so nothing about it is sold: the old un-buyable "subscription
 * key" input is NOT rendered (Apple 3.1.1 — a visible purchase path with no
 * IAP behind it, next to the real Plus IAP, is a rejection magnet). The
 * managedSubscriptionKey setting is kept intact underneath, unused.
 */
const MANAGED_TIER_ENABLED = true;

/**
 * Google Home / Smart-Home voice linking.
 *
 * The relay never holds the assistant private key (sealed RSA-OAEP custody;
 * see assistant-keygen.js). Linking shows an explicit in-app privacy
 * disclosure and requires user confirmation before sealing the family key
 * for the voice assistant webhook.
 */
const VOICE_ASSISTANT_LINKING_ENABLED = true;

// ─── Segmented Control ───────────────────────────────────────────────────────

interface SegmentedControlProps {
  options: { label: string; value: string }[];
  selected: string;
  onSelect: (value: string) => void;
  theme: typeof themeColors.light;
}

function SegmentedControl({ options, selected, onSelect, theme }: SegmentedControlProps) {
  return (
    <View style={[styles.segmentedControl, { backgroundColor: theme.segmentedBg }]}>
      {options.map((opt) => {
        const isActive = selected === opt.value;
        return (
          <TouchableOpacity
            key={opt.value}
            style={[
              styles.segmentButton,
              isActive && { backgroundColor: theme.segmentActiveBg },
            ]}
            onPress={() => onSelect(opt.value)}
          >
            <Text
              style={[
                styles.segmentText,
                { color: isActive ? '#fff' : theme.secondaryText },
                isActive && styles.segmentTextActive,
              ]}
            >
              {opt.label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

// ─── Settings Row ────────────────────────────────────────────────────────────

interface SettingsRowProps {
  label: string;
  value?: string;
  onChangeText?: (text: string) => void;
  placeholder?: string;
  secureTextEntry?: boolean;
  keyboardType?: 'default' | 'url' | 'numeric';
  info?: SettingsHelpKey;
  theme: typeof themeColors.light;
  isDark: boolean;
}

function SettingsRow({
  label,
  value,
  onChangeText,
  placeholder,
  secureTextEntry,
  keyboardType,
  info,
  theme,
  isDark,
}: SettingsRowProps) {
  return (
    <View style={styles.settingsRow}>
      <View style={styles.labelWithInfo}>
        <Text style={[styles.settingsLabel, { color: theme.secondaryText }]}>{label}</Text>
        {info ? <InfoButton helpKey={info} /> : null}
      </View>
      {onChangeText ? (
        <TextInput
          style={[
            styles.settingsInput,
            {
              backgroundColor: isDark ? '#0B0F19' : '#FAFAFA',
              color: theme.text,
              borderColor: theme.border,
            },
          ]}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={isDark ? '#475569' : '#999'}
          secureTextEntry={secureTextEntry}
          keyboardType={keyboardType ?? 'default'}
          autoCapitalize="none"
          autoCorrect={false}
        />
      ) : (
        <Text style={[styles.settingsValue, { color: theme.text }]} selectable>
          {value ?? '-'}
        </Text>
      )}
    </View>
  );
}

const SUPPORT_HINT = ' If this keeps happening, contact support from Help & Contact.';

// ─── Info helpers ────────────────────────────────────────────────────────────

/** Section heading with an optional info button next to it. */
function SectionTitle({ title, info, color }: { title: string; info: SettingsHelpKey; color: string }) {
  return (
    <View style={[styles.labelWithInfo, { marginBottom: 12 }]}>
      <Text style={[styles.sectionTitle, { color, marginBottom: 0 }]}>{title}</Text>
      <InfoButton helpKey={info} />
    </View>
  );
}

/** Puts an info button beside a full-width control (usually a button). */
function WithInfo({ info, children }: { info: SettingsHelpKey; children: React.ReactNode }) {
  return (
    <View style={styles.withInfoRow}>
      <View style={{ flex: 1 }}>{children}</View>
      <InfoButton helpKey={info} />
    </View>
  );
}

// ─── Toggle Row ──────────────────────────────────────────────────────────────

interface ToggleRowProps {
  label: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  disabled?: boolean;
  info?: SettingsHelpKey;
  theme: typeof themeColors.light;
}

function ToggleRow({ label, value, onValueChange, disabled, info, theme }: ToggleRowProps) {
  return (
    <View style={styles.toggleRow}>
      <View style={styles.labelWithInfo}>
        <Text style={[styles.toggleLabel, { color: theme.text }, disabled && styles.disabled]}>
          {label}
        </Text>
        {info ? <InfoButton helpKey={info} /> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
        trackColor={{ false: theme.border, true: '#10B981' }}
        thumbColor={value ? '#fff' : '#f4f3f4'}
      />
    </View>
  );
}

// ─── Main Screen ─────────────────────────────────────────────────────────────

type Props = NativeStackScreenProps<RootStackParamList, 'Settings'>;

export default function SettingsScreen({ navigation, route }: Props) {
  // Family tab: scroll to the Family Sharing & Invite section once it has laid out.
  const scrollRef = useRef<ScrollView>(null);
  const scrolledToSectionRef = useRef(false);
  const scrollToFamilySection = useCallback(
    (y: number) => {
      if (route.params?.section !== 'family' || scrolledToSectionRef.current) return;
      scrolledToSectionRef.current = true;
      scrollRef.current?.scrollTo({ y: Math.max(0, y - 8), animated: true });
    },
    [route.params?.section],
  );

  const [settings, setSettingsState] = useState<AppSettings | null>(null);
  const [connectionStatus, setConnectionStatus] =
    useState<ConnectionStatus>('disconnected');
  const [testingConnection, setTestingConnection] = useState(false);
  const [loaded, setLoaded] = useState(false);
  // Adapter toggle states
  const [crowdEnabled, setCrowdEnabled] = useState(true);
  const [instacartEnabled, setInstacartEnabled] = useState(true);
  const [scrapingEnabled, setScrapingEnabled] = useState(false);
  // Pricing opt-in state
  const [pricingOptedIn, setPricingOptedIn] = useState(false);
  const [pricingDisclosureShown, setPricingDisclosureShown] = useState(false);
  // Contribution state (Stage 3)
  const [contributeEnabled, setContributeEnabled] = useState(false);
  const [contributeStoreGranularity, setContributeStoreGranularity] = useState<'region' | 'branch'>('region');
  const [contributeConsentShown, setContributeConsentShown] = useState(false);
  const [showContributeConsent, setShowContributeConsent] = useState(false);

  const { shareInvite } = useShareInvite();
  // Ephemeral QR token including the family master key for 1-scan in-person joins
  // (never persisted to settings or shared via remote SMS/WhatsApp links).
  const [inPersonQrToken, setInPersonQrToken] = useState<string | null>(null);
  // The key-bearing QR is never rendered automatically: it is revealed on
  // request and hides itself again after 2 minutes.
  const [showFamilyQr, setShowFamilyQr] = useState(false);
  const familyQrTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hideFamilyQr = useCallback(() => {
    if (familyQrTimerRef.current) {
      clearTimeout(familyQrTimerRef.current);
      familyQrTimerRef.current = null;
    }
    setShowFamilyQr(false);
  }, []);
  const revealFamilyQr = useCallback(() => {
    Alert.alert(
      'Only show this in person',
      "This QR code lets anyone who scans or photographs it read your family's lists. Only show it to people you trust, in person.",
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Show',
          onPress: () => {
            if (familyQrTimerRef.current) clearTimeout(familyQrTimerRef.current);
            setShowFamilyQr(true);
            familyQrTimerRef.current = setTimeout(() => {
              familyQrTimerRef.current = null;
              setShowFamilyQr(false);
            }, 2 * 60 * 1000);
          },
        },
      ],
    );
  }, []);
  useEffect(
    () => () => {
      if (familyQrTimerRef.current) clearTimeout(familyQrTimerRef.current);
    },
    [],
  );

  const [voicePairingCode, setVoicePairingCode] = useState('');
  const [linkingVoice, setLinkingVoice] = useState(false);

  // PantryRun Plus (entitlement computed solely in src/config/entitlements.ts)
  const isPlus = useEntitlementStore((s) => s.isPlus);
  const plusBusy = useEntitlementStore((s) => s.busy);
  const plusPriceLabel = usePlusPriceLabel();
  const [showPlusPaywall, setShowPlusPaywall] = useState(false);

  // Version + OTA channel footer
  const [appVersion, setAppVersion] = useState<string>(FALLBACK_APP_VERSION);
  const [buildVersion, setBuildVersion] = useState<string | null>(null);
  const [otaFooterDetail, setOtaFooterDetail] = useState<string>('');
  const [notificationStatus, setNotificationStatus] = useState<
    'granted' | 'denied' | 'undetermined'
  >('undetermined');

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const { getNotificationPermissionStatus } = await import('../notifications/NotificationManager');
        const perm = await getNotificationPermissionStatus();
        if (active) setNotificationStatus(perm);
      } catch {
        // Optional permission status
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      let nextVersion = FALLBACK_APP_VERSION;
      let nextBuild: string | null = null;
      try {
        const Application = await import('expo-application');
        if (typeof Application.nativeApplicationVersion === 'string' && Application.nativeApplicationVersion.length > 0) {
          nextVersion = Application.nativeApplicationVersion;
        }
        if (typeof Application.nativeBuildVersion === 'string' && Application.nativeBuildVersion.length > 0) {
          nextBuild = Application.nativeBuildVersion;
        }
      } catch {
        // Fallback to app.json version
      }
      if (!active) return;
      setAppVersion(nextVersion);
      setBuildVersion(nextBuild);

      try {
        const { getUpdateChannelInfo, formatVersionFooter } = await import('../updates/otaUpdates');
        if (!active) return;
        const formatted = formatVersionFooter(nextVersion, nextBuild, getUpdateChannelInfo());
        setOtaFooterDetail(formatted.detail);
      } catch {
        // Optional OTA metadata
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Always attach the family master key to the ephemeral on-screen QR token
  // whenever an invite code exists so navigating back into Settings never
  // renders a keyless QR code (remote Share Invite links stay keyless).
  useEffect(() => {
    const code = settings?.pairingCode;
    if (!code) {
      setInPersonQrToken(null);
      return;
    }
    let active = true;
    (async () => {
      try {
        const [{ getMasterKey }, { attachInPersonFamilyKey }] = await Promise.all([
          import('../crypto'),
          import('../identity/invite-link'),
        ]);
        const masterKey = await getMasterKey();
        if (!active) return;
        setInPersonQrToken(masterKey ? attachInPersonFamilyKey(code, masterKey) : code);
      } catch {
        if (active) setInPersonQrToken(code);
      }
    })();
    return () => {
      active = false;
    };
  }, [settings?.pairingCode]);

  const getRelayHttpUrl = useCallback(() => {
    if (!settings) return '';
    // Shared helper: appends the port only when the URL carries none, so a
    // pasted ws://host:8080 no longer becomes host:8080:8080.
    return getRelayHttpBaseUrl() ?? '';
  }, [settings]);

  const brandPreferences = useBrandPreferenceStore((s) => s.preferences);
  const learnedBrands = summarizeLearnedBrands(brandPreferences, 12);

  const performVoiceLink = useCallback(async () => {
    setLinkingVoice(true);
    try {
      const { linkGoogleHomeWithCode } = await import('../voice/voiceLinkHandler');
      const result = await linkGoogleHomeWithCode(voicePairingCode, getRelayHttpUrl());
      if (!result.ok) {
        console.warn('[SettingsScreen:LinkVoice] link failed:', result.error);
        Alert.alert(
          'Error Linking Assistant',
          "We couldn't link your voice assistant. Check the pairing code and try again." + SUPPORT_HINT,
        );
        return;
      }
      Alert.alert(
        'Google Home Linked',
        'Your smart-home voice assistant is securely linked. Items you add by voice will automatically sync to every connected family device.',
        [{ text: 'OK', onPress: () => setVoicePairingCode('') }],
      );
    } catch (err) {
      console.error('[SettingsScreen:LinkVoice]', err);
      Alert.alert(
        'Error Linking Assistant',
        "We couldn't link your voice assistant. Please try again." + SUPPORT_HINT,
      );
    } finally {
      setLinkingVoice(false);
    }
  }, [voicePairingCode, getRelayHttpUrl]);

  const handleLinkVoice = useCallback(() => {
    if (!voicePairingCode || voicePairingCode.length < 6) {
      Alert.alert('Error', 'Please enter a valid pairing code.');
      return;
    }

    Alert.alert(
      'Link Google Home / Voice Assistant?',
      'Privacy notice: linking a cloud voice assistant seals a copy of your family encryption key for the voice assistant webhook so it can decrypt and add items to your shared list. The relay still cannot decrypt your lists. To stop voice access later, leave the family and set up a new one, or contact support.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'I Understand, Link',
          onPress: () => {
            void performVoiceLink();
          },
        },
      ],
    );
  }, [voicePairingCode, performVoiceLink]);

  const handleOpenGoogleHome = useCallback(async () => {
    const primaryUrl = 'googlehome://';
    const fallbackUrl =
      Platform.OS === 'android'
        ? 'https://play.google.com/store/apps/details?id=com.google.android.apps.chromecast.app'
        : 'https://home.google.com/';
    try {
      const canOpen = await Linking.canOpenURL(primaryUrl);
      await Linking.openURL(canOpen ? primaryUrl : fallbackUrl);
    } catch {
      try {
        await Linking.openURL('https://home.google.com/');
      } catch {
        Alert.alert(
          'Open Google Home',
          'Open the Google Home app on your phone, tap + Add → Works with Google → PantryRun to get your pairing code.',
        );
      }
    }
  }, []);

  // Theme support
  const themeMode = useThemeStore((s) => s.themeMode);
  const setThemeMode = useThemeStore((s) => s.setThemeMode);
  const activeTheme = useActiveTheme();
  const isDark = activeTheme === 'dark';
  const theme = isDark ? themeColors.dark : themeColors.light;

  // Load settings on mount
  useEffect(() => {
    (async () => {
      await initSettings();
      const s = getSettings();
      setSettingsState(s);
      setPricingOptedIn(s.pricingOptedIn);
      setContributeEnabled(s.contributeEnabled ?? false);
      setContributeStoreGranularity(s.contributeStoreGranularity ?? 'region');
      setContributeConsentShown(s.contributeConsentShown ?? false);
      // Reflect the persisted adapter switches instead of hard-coded states.
      setCrowdEnabled(priceRegistry.isAdapterEnabled('crowdsourced'));
      setInstacartEnabled(priceRegistry.isAdapterEnabled('instacart'));
      setScrapingEnabled(
        (s as any).scrapingEnabled === true && priceRegistry.isAdapterEnabled('scraping'),
      );
      setLoaded(true);
    })();
  }, []);

  // Update handler
  const handleUpdate = useCallback(async (partial: Partial<AppSettings>) => {
    const updated = await updateSettings(partial);
    setSettingsState(updated);
  }, []);

  // Tier switch handler
  // Switching tier also moves the relay URL: the hosted tier pins ours, and
  // self-hosted keeps a custom URL or asks for one.
  const handleTierChange = useCallback(
    async (tier: string) => {
      const updated =
        (tier as HostingTier) === 'managed'
          ? await selectHostedRelay()
          : await selectSelfHostedRelay();
      setSettingsState(updated);
      setConnectionStatus('disconnected');
    },
    [],
  );

  // Test connection handler
  const handleTestConnection = useCallback(async () => {
    if (!settings) return;
    setTestingConnection(true);
    setConnectionStatus('connecting');

    const ok = await testRelayConnection(settings.relayUrl, settings.relayPort);

    if (ok) {
      setConnectionStatus('connected');
      Alert.alert('Connection Successful', 'Relay server is reachable.');
    } else {
      setConnectionStatus('error');
      Alert.alert(
        'Connection Failed',
        'Could not reach the relay server. Check the URL and port.',
      );
    }

    setTestingConnection(false);
  }, [settings]);

  if (!loaded || !settings) {
    return (
      <View style={[styles.loadingContainer, { backgroundColor: theme.bg }]}>
        <ActivityIndicator size="large" color={theme.primary} />
        <Text style={[styles.loadingText, { color: theme.secondaryText }]}>Loading settings...</Text>
      </View>
    );
  }

  const deviceId = getDeviceId();
  // MANAGED_TIER_ENABLED is on, so the stored tier decides. (Kept as an
  // expression so turning the flag off again restores self-hosted-only.)
  const isSelfHosted = !MANAGED_TIER_ENABLED || settings.hostingTier === 'self_hosted';

  return (
    <ScrollView ref={scrollRef} style={[styles.container, { backgroundColor: theme.bg }]}>
      <View style={styles.headerBar}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Text style={[styles.backText, { color: theme.primary }]}>← Back</Text>
        </TouchableOpacity>
        <Text style={[styles.title, { color: theme.text }]}>Settings</Text>
      </View>

      {/* ── Help & Contact ───────────────────────────────────────────── */}
      <TouchableOpacity
        style={[styles.section, { backgroundColor: theme.cardBg, borderColor: theme.border, minHeight: 48 }]}
        onPress={() => navigation.navigate('Help')}
        accessibilityRole="button"
        accessibilityLabel="Help and Contact"
      >
        <Text style={[styles.sectionTitle, { color: theme.text, marginBottom: 0 }]}>
          💬 Help & Contact ›
        </Text>
      </TouchableOpacity>

      {/* ── Tier Selector (see MANAGED_TIER_ENABLED) ─────────────────── */}
      {MANAGED_TIER_ENABLED && (
      <View style={[styles.section, { backgroundColor: theme.cardBg, borderColor: theme.border }]}>
        <SectionTitle title="Sync Server" info="syncServer" color={theme.text} />
        <SegmentedControl
          options={[
            { label: 'PantryRun (Free)', value: 'managed' },
            { label: 'Self-Hosted', value: 'self_hosted' },
          ]}
          selected={settings.hostingTier}
          onSelect={handleTierChange}
          theme={theme}
        />
      </View>
      )}

      {/* ── Appearance Selector ─────────────────────────────────────────── */}
      <View style={[styles.section, { backgroundColor: theme.cardBg, borderColor: theme.border }]}>
        <SectionTitle title="Appearance" info="appearance" color={theme.text} />
        <SegmentedControl
          options={[
            { label: 'System Default', value: 'system' },
            { label: 'Light Mode', value: 'light' },
            { label: 'Dark Mode', value: 'dark' },
          ]}
          selected={themeMode}
          onSelect={(v) => setThemeMode(v as any)}
          theme={theme}
        />
      </View>

      {/* ── Device Info ──────────────────────────────────────────────── */}
      <View style={[styles.section, { backgroundColor: theme.cardBg, borderColor: theme.border }]}>
        <Text style={[styles.sectionTitle, { color: theme.text }]}>Device</Text>
        <SettingsRow label="Device ID" info="deviceId" value={deviceId} theme={theme} isDark={isDark} />
      </View>

      {/* ── Relay Configuration ──────────────────────────────────────── */}
      <View style={[styles.section, { backgroundColor: theme.cardBg, borderColor: theme.border }]}>
        <SectionTitle title="Relay Server" info="relayServer" color={theme.text} />

        {/* Hosted tier: the URL is ours and shown read-only (no onChangeText).
            Self-hosted: free-form, e.g. ws://relay.home.arpa + 8080, or a
            wss:// host + 443. */}
        <SettingsRow
          label="WebSocket URL"
          value={settings.relayUrl || (isSelfHosted ? '' : HOSTED_RELAY_URL)}
          onChangeText={isSelfHosted ? (v) => handleUpdate({ relayUrl: v }) : undefined}
          placeholder="ws://relay.home.arpa"
          keyboardType="url"
          theme={theme}
          isDark={isDark}
        />

        {isSelfHosted && (
          <SettingsRow
            label="Port"
            value={String(settings.relayPort)}
            onChangeText={(v) =>
              handleUpdate({ relayPort: parseInt(v, 10) || 8080 })
            }
            placeholder="8080"
            keyboardType="numeric"
            theme={theme}
            isDark={isDark}
          />
        )}

        <WithInfo info="testConnection">
          <TouchableOpacity
            style={[
              styles.testButton,
              testingConnection && styles.testButtonDisabled,
              connectionStatus === 'connected' && styles.testButtonSuccess,
              connectionStatus === 'error' && styles.testButtonError,
            ]}
            onPress={handleTestConnection}
            disabled={testingConnection}
          >
            {testingConnection ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <Text style={styles.testButtonText}>
                {connectionStatus === 'connected'
                  ? '✓ Connected'
                  : connectionStatus === 'error'
                    ? '✗ Retry Connection'
                    : 'Test Connection'}
              </Text>
            )}
          </TouchableOpacity>
        </WithInfo>
      </View>

      {/* ── Family Sharing & Invite — needed on either tier ────────────── */}
      {(isSelfHosted || MANAGED_TIER_ENABLED) && (
        <View
          style={[styles.section, { backgroundColor: theme.cardBg, borderColor: theme.border }]}
          onLayout={(e) => scrollToFamilySection(e.nativeEvent.layout.y)}
        >
          <Text style={[styles.sectionTitle, { color: theme.text }]}>Family Sharing & Invite</Text>
          <Text style={[styles.sectionDescription, { color: theme.secondaryText }]}>
            {isSelfHosted
              ? 'Generate an invite QR or link so family members can join your self-hosted relay, or join an existing family.'
              : 'Generate an invite QR or link so family members can join your shared grocery lists, or join an existing family.'}
          </Text>
          <TouchableOpacity
            style={[styles.generateQrBtn, { backgroundColor: theme.primary }]}
            onPress={async () => {
              try {
                const { createFamilyInviteLink, attachInPersonFamilyKey } = await import('../identity/invite-link');
                const { getMasterKey } = await import('../crypto');
                const { token, selfEnrollFailed } = await createFamilyInviteLink();
                await updateSettings({ pairingCode: token });
                setSettingsState((prev) => prev ? { ...prev, pairingCode: token } : prev);
                const masterKey = await getMasterKey();
                setInPersonQrToken(masterKey ? attachInPersonFamilyKey(token, masterKey) : token);
                Alert.alert(
                  'Invite ready',
                  'Have your family member scan this QR code in PantryRun → Settings → Join a Family — no recovery phrase needed when scanning in person! (Valid 7 days, single use.)' +
                    (selfEnrollFailed
                      ? '\n\n⚠️ This device could not connect to sync just now — regenerate the invite when your server is reachable, or your own edits will not sync.'
                      : ''),
                  [{ text: 'OK' }],
                );
              } catch (err) {
                Alert.alert('Could not create invite', friendlyError(err, 'Please try again.'));
              }
            }}
          >
            <Text style={styles.generateQrBtnText}>
              {settings.pairingCode ? 'Regenerate Family Invite QR' : 'Generate Family Invite QR'}
            </Text>
          </TouchableOpacity>
          {settings.pairingCode && (
            <View style={styles.qrCodeContainer}>
              {showFamilyQr ? (
                <>
                  <View style={styles.labelWithInfo}>
                    <Text style={[styles.qrCodeLabel, { color: theme.secondaryText }]}>
                      Scan in PantryRun → Settings → Join a Family
                    </Text>
                    <InfoButton helpKey="familyQr" />
                  </View>
                  <QRCode
                    data={`pantryrun://invite?token=${encodeURIComponent(inPersonQrToken ?? settings.pairingCode)}`}
                    size={220}
                    testID="pairing-qr-code"
                  />
                  <TouchableOpacity
                    style={styles.shareInviteBtn}
                    onPress={hideFamilyQr}
                    accessibilityRole="button"
                    accessibilityLabel="Hide family QR code"
                  >
                    <Text style={styles.shareInviteBtnText}>Hide</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <WithInfo info="familyQr">
                  <TouchableOpacity
                    style={[styles.generateQrBtn, { backgroundColor: theme.primary }]}
                    onPress={revealFamilyQr}
                    accessibilityRole="button"
                    accessibilityLabel="Show family QR code"
                  >
                    <Text style={styles.generateQrBtnText}>Show family QR code</Text>
                  </TouchableOpacity>
                </WithInfo>
              )}
              <WithInfo info="shareInvite">
                <TouchableOpacity
                  style={styles.shareInviteBtn}
                  onPress={() =>
                    shareInvite(
                      `pantryrun://invite?token=${encodeURIComponent(settings.pairingCode)}`,
                    )
                  }
                >
                  <Text style={styles.shareInviteBtnText}>Share Invite Link</Text>
                </TouchableOpacity>
              </WithInfo>
            </View>
          )}
          <WithInfo info="joinFamily">
            <TouchableOpacity
              style={[
                styles.generateQrBtn,
                {
                  backgroundColor: 'transparent',
                  borderWidth: 1.5,
                  borderColor: theme.primary,
                  marginTop: 12,
                },
              ]}
              onPress={() => navigation.navigate('Pairing')}
            >
              <Text style={[styles.generateQrBtnText, { color: theme.primary }]}>
                Join a Family (Scan QR or Paste Invite)
              </Text>
            </TouchableOpacity>
          </WithInfo>
        </View>
      )}

      {/* ── Managed Tier: Subscription ───────────────────────────────── */}
      {!isSelfHosted && (
        <View style={[styles.section, { backgroundColor: theme.cardBg, borderColor: theme.border }]}>
          <Text style={[styles.sectionTitle, { color: theme.text }]}>PantryRun Relay</Text>
          <Text style={[styles.planInfo, { color: theme.secondaryText }]}>
            Free • End-to-end encrypted sync
          </Text>
          <Text style={[styles.tierDescription, { color: theme.secondaryText }]}>
            Your lists are encrypted on this device before they reach our relay, so we
            can't read them. The relay does see routing details (family, list and device
            IDs, timing and message sizes) and keeps encrypted updates for up to 30 days
            so offline devices can catch up. Flyer photos you choose to upload are not
            end-to-end encrypted. Prefer your own server? Switch to Self-Hosted above.
          </Text>
        </View>
      )}

      {/* ── Local AI Endpoint (Self-Hosted Only) ─────────────────────── */}
      {isSelfHosted && (
        <View style={[styles.section, { backgroundColor: theme.cardBg, borderColor: theme.border }]}>
          <Text style={[styles.sectionTitle, { color: theme.text }]}>AI Endpoint</Text>
          <SettingsRow
            label="Local AI URL"
            info="localAi"
            value={settings.localAiEndpoint}
            onChangeText={(v) => handleUpdate({ localAiEndpoint: v })}
            placeholder="http://localhost:1234"
            keyboardType="url"
            theme={theme}
            isDark={isDark}
          />
        </View>
      )}

      {/* ── Opt-In Features ──────────────────────────────────────────── */}
      <View style={[styles.section, { backgroundColor: theme.cardBg, borderColor: theme.border }]}>
        <Text style={[styles.sectionTitle, { color: theme.text }]}>Features</Text>

        <ToggleRow
          label="Price Service"
          info="priceService"
          value={settings.priceServiceEnabled}
          onValueChange={(v) => handleUpdate({ priceServiceEnabled: v })}
          theme={theme}
        />

        {/* Pricing Opt-In Toggle with Privacy Disclosure */}
        <ToggleRow
          label="Pricing Lookups (Opt-In)"
          info="pricingLookups"
          value={pricingOptedIn}
          onValueChange={async (v) => {
            if (v && !pricingDisclosureShown) {
              setPricingDisclosureShown(true);
              Alert.alert(
                'Privacy Disclosure',
                'Enabling pricing matches your grocery list against locally stored prices — from flyers you scan and prices you enter. In this version, your item names never leave this device. Your shopping habits are not tracked or stored. You can disable this anytime.',
                [
                  { text: 'Cancel', style: 'cancel', onPress: () => {
                    setPricingDisclosureShown(false);
                    setPricingOptedIn(false);
                  }},
                  {
                    text: 'Enable',
                    onPress: async () => {
                      setPricingOptedIn(true);
                      await handleUpdate({ pricingOptedIn: true } as any);
                    },
                  },
                ],
              );
            } else {
              setPricingOptedIn(v);
              await handleUpdate({ pricingOptedIn: v } as any);
            }
          }}
          theme={theme}
        />
        {pricingOptedIn && (
          <Text style={[styles.privacyNote, { color: theme.secondaryText }]}>
            Price matching happens on this device against your local price list. Item names are not sent to any server in this version.
          </Text>
        )}
        {/* Barcode Lookups: gates the Open Food Facts lookup that names
            scanned products. Consent is normally granted via the inline
            prompt at the scanner; this toggle is the persistent off switch
            the privacy policy promises. (Voice Input toggle stays removed:
            voice is an on-device text modal, nothing to gate.) */}
        <ToggleRow
          label="Barcode Lookups (Opt-In)"
          info="barcodeLookups"
          value={(settings as any).barcodeScanningEnabled ?? false}
          onValueChange={(v) => handleUpdate({ barcodeScanningEnabled: v } as any)}
          theme={theme}
        />
        {((settings as any).barcodeScanningEnabled ?? false) && (
          <Text style={[styles.privacyNote, { color: theme.secondaryText }]}>
            Scanned barcode numbers are sent to the Open Food Facts public database to fetch product names. Nothing else is sent.
          </Text>
        )}
      </View>

      {/* ── Google Home & Voice Assistant Linking ── */}
      {VOICE_ASSISTANT_LINKING_ENABLED && (
      <View style={[styles.section, { backgroundColor: theme.cardBg, borderColor: theme.border }]}>
        <SectionTitle title="Google Home & Voice Assistant" info="googleHome" color={theme.text} />
        <Text style={[styles.sectionDescription, { color: theme.secondaryText }]}>
          On Android, say “Hey Google, add milk to PantryRun” anytime — it works right away with zero setup. To add items from a Google Home / Nest speaker, follow the 2 steps below:
        </Text>

        <Text style={{ fontSize: 13, fontWeight: '700', color: theme.text, marginBottom: 6 }}>
          Step 1 · Get your pairing code in Google Home
        </Text>
        <Text style={[styles.privacyNote, { color: theme.secondaryText, marginBottom: 10 }]}>
          Open Google Home → + Add → Works with Google → PantryRun to generate a temporary pairing code.
        </Text>
        <TouchableOpacity
          style={[styles.securityButton, styles.securityButtonSecondary, { marginBottom: 14 }]}
          onPress={() => {
            void handleOpenGoogleHome();
          }}
        >
          <Text style={[styles.securityButtonTextSecondary, { color: theme.primary }]}>
            Open Google Home App
          </Text>
        </TouchableOpacity>

        <Text style={{ fontSize: 13, fontWeight: '700', color: theme.text, marginBottom: 6 }}>
          Step 2 · Link your encrypted family list
        </Text>
        <Text style={[styles.privacyNote, { color: theme.secondaryText, marginBottom: 10 }]}>
          Privacy: cloud voice linking seals a copy of your family key for the voice assistant webhook so it can decrypt and append items. Your relay still cannot read your lists.
        </Text>

        <SettingsRow
          label="Pairing Code"
          value={voicePairingCode}
          onChangeText={(v) => setVoicePairingCode(v.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 16))}
          placeholder="Enter pairing code"
          theme={theme}
          isDark={isDark}
        />

        <TouchableOpacity
          style={[
            styles.voiceLinkButton,
            { backgroundColor: theme.primary },
            (voicePairingCode.length < 6 || linkingVoice) && styles.voiceLinkButtonDisabled
          ]}
          onPress={handleLinkVoice}
          disabled={voicePairingCode.length < 6 || linkingVoice}
        >
          {linkingVoice ? (
            <ActivityIndicator size="small" color="#fff" />
          ) : (
            <Text style={styles.voiceLinkButtonText}>Link Google Home</Text>
          )}
        </TouchableOpacity>
      </View>
      )}

      {/* ── Smart Brand Learning (PantryRun Plus) ────────────────────────── */}
      <View style={[styles.section, { backgroundColor: theme.cardBg, borderColor: theme.border }]}>
        <Text style={[styles.sectionTitle, { color: theme.text }]}>Smart Brand Learning</Text>
        <Text style={[styles.sectionDescription, { color: theme.secondaryText }]}>
          Learns the brands your family prefers from barcode scans and checked-off items (stored encrypted and synced only within your family), then prioritizes them in flyer matching and route planning.
        </Text>
        {isPlus ? (
          <>
            <ToggleRow
              label="Learn preferred brands"
              info="brandLearning"
              value={settings.brandLearningEnabled !== false}
              onValueChange={(v) => handleUpdate({ brandLearningEnabled: v })}
              theme={theme}
            />
            {learnedBrands.length > 0 ? (
              <View style={{ marginTop: 8, marginBottom: 10, gap: 6 }}>
                <Text style={{ fontSize: 12, fontWeight: '600', color: theme.secondaryText }}>
                  Learned preferences ({learnedBrands.length}):
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {learnedBrands.map((b) => (
                    <View
                      key={`${b.itemKey}-${b.brand}`}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 4,
                        borderRadius: 12,
                        borderWidth: 1,
                        borderColor: theme.border,
                        backgroundColor: isDark ? '#0B0F19' : '#F1F5F9',
                      }}
                    >
                      <Text style={{ fontSize: 12, color: theme.text }}>
                        {b.itemKey} → <Text style={{ fontWeight: '700', color: theme.primary }}>{b.brand}</Text>
                      </Text>
                    </View>
                  ))}
                </View>
                <TouchableOpacity
                  style={[styles.securityButton, styles.securityButtonSecondary, { marginTop: 6 }]}
                  onPress={() => {
                    Alert.alert(
                      'Reset Learned Brands?',
                      'Clears all learned brand preferences for your family.',
                      [
                        { text: 'Cancel', style: 'cancel' },
                        {
                          text: 'Reset',
                          style: 'destructive',
                          onPress: () => {
                            void clearBrandPreferences();
                          },
                        },
                      ],
                    );
                  }}
                >
                  <Text style={[styles.securityButtonTextSecondary, { color: '#f44336' }]}>
                    Reset Learned Brands
                  </Text>
                </TouchableOpacity>
              </View>
            ) : (
              <Text style={[styles.privacyNote, { color: theme.secondaryText }]}>
                Scan a barcode or check off matched grocery items to start learning your preferred brands.
              </Text>
            )}
          </>
        ) : (
          <TouchableOpacity
            style={[styles.securityButton, { backgroundColor: theme.primary }]}
            onPress={() => setShowPlusPaywall(true)}
          >
            <Text style={styles.securityButtonText}>
              🔒 Unlock Brand Learning with Plus ({plusPriceLabel})
            </Text>
          </TouchableOpacity>
        )}
      </View>

      {/* ── PantryRun Plus ────────────────────────────────────────────────── */}
      {/* PantryRun Plus. Entitlement state is computed ONLY in
          src/config/entitlements.ts; this section reads the store and routes
          purchase/restore to it. This replaces the old MANAGED_TIER
          subscription-key field — the two must never ship together
          (Guideline 3.1.1: no dead purchase path). */}
      <View style={[styles.section, { backgroundColor: theme.cardBg, borderColor: theme.border }]}>
        <SectionTitle title="PantryRun Plus" info="plus" color={theme.text} />
        {isPlus ? (
          <>
            <Text style={[styles.sectionDescription, { color: theme.secondaryText }]}>
              ✨ Plus is active for your family. Multi-stop Trip Optimizer & auto-sort,
              Smart Brand Learning, full multi-store weekly flyer deals, and AI Flyer
              Scanning are unlocked on every family device.
            </Text>
            <TouchableOpacity
              style={[styles.securityButton, styles.securityButtonSecondary]}
              onPress={openManageSubscriptions}
            >
              <Text style={styles.securityButtonTextSecondary}>
                Manage Subscription
              </Text>
            </TouchableOpacity>
          </>
        ) : (
          <>
            <Text style={[styles.sectionDescription, { color: theme.secondaryText }]}>
              {PLUS_PAYWALL_COPY}
            </Text>
            {/* Plus is sold on the PlusPaywall modal: plan, localized price,
                renewal terms, Terms of Use / Privacy links (Guideline 3.1.2). */}
            <TouchableOpacity
              style={[styles.securityButton, { backgroundColor: theme.primary }, plusBusy && { opacity: 0.5 }]}
              disabled={plusBusy}
              onPress={() => setShowPlusPaywall(true)}
            >
              <Text style={styles.securityButtonText}>
                ✨ Get PantryRun Plus • {plusPriceLabel}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.securityButton, styles.securityButtonSecondary, plusBusy && { opacity: 0.5 }]}
              disabled={plusBusy}
              onPress={() => {
                restorePlus().then((ok) => {
                  if (!ok) {
                    const { lastError, pendingPayment } = useEntitlementStore.getState();
                    if (pendingPayment) {
                      Alert.alert(
                        'Payment pending',
                        'Your PantryRun Plus purchase is waiting for the store to confirm payment. Plus unlocks automatically once it goes through.',
                      );
                    } else if (lastError) {
                      console.warn('[SettingsScreen:RestorePlus] restore failed:', lastError);
                      Alert.alert('Restore failed', "We couldn't restore your purchase. Please try again." + SUPPORT_HINT);
                    }
                  }
                });
              }}
            >
              <Text style={styles.securityButtonTextSecondary}>
                ↺ Restore Purchase
              </Text>
            </TouchableOpacity>
          </>
        )}
        <PlusPaywall visible={showPlusPaywall} onClose={() => setShowPlusPaywall(false)} />
      </View>

      {/* Security */}
      <View style={[styles.section, { backgroundColor: theme.cardBg, borderColor: theme.border }]}>
        <Text style={[styles.sectionTitle, { color: theme.text }]}>Security</Text>
        <Text style={[styles.sectionDescription, { color: theme.secondaryText }]}>
          Manage your recovery phrase and key backup options.
        </Text>

        <WithInfo info="recoveryPhrase">
          <TouchableOpacity
            style={[styles.securityButton, { backgroundColor: theme.primary }]}
            onPress={() => {
              Alert.alert(
                'View Recovery Phrase',
                'Your recovery phrase gives access to your family data. Only view this in a private setting.',
                [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'View Phrase',
                    onPress: () => navigation.navigate('Recovery', { mode: 'show' }),
                  },
                ],
              );
            }}
          >
            <Text style={styles.securityButtonText}>
              🔐 View Recovery Phrase
            </Text>
          </TouchableOpacity>
        </WithInfo>

        <WithInfo info="recoverBackup">
          <TouchableOpacity
            style={[styles.securityButton, styles.securityButtonSecondary]}
            onPress={() =>
              navigation.navigate('Recovery', { mode: 'recover' })
            }
          >
            <Text style={styles.securityButtonTextSecondary}>
              🔑 Recover from Backup
            </Text>
          </TouchableOpacity>
        </WithInfo>

        <WithInfo info="leaveFamily">
          <TouchableOpacity
            style={[styles.securityButton, { backgroundColor: 'transparent', borderWidth: 1, borderColor: '#f44336' }]}
            onPress={() => {
              Alert.alert(
                'Leave Family',
                'This unpairs the device: your family membership and relay enrollment are removed, and syncing stops.\n\n' +
                  'Grocery data already on this device stays here (delete lists or uninstall the app to remove it). ' +
                  'Other family members keep their copies.',
                [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Leave Family',
                    style: 'destructive',
                    onPress: async () => {
                      try {
                        const { leaveFamily } = await import('../identity/family');
                        const { clearRelayCredentials } = await import('../identity/enroll');
                        const { syncManager } = await import('../sync/sync-manager');
                        syncManager.disconnect();
                        await leaveFamily();
                        await clearRelayCredentials();
                        Alert.alert(
                          'Left Family',
                          'This device is no longer paired. You can join a family again anytime from the pairing screen.',
                        );
                      } catch (err) {
                        console.error('[SettingsScreen:LeaveFamily]', err);
                      Alert.alert('Could not leave family', "Something went wrong while leaving the family. Please try again." + SUPPORT_HINT);
                      }
                    },
                  },
                ],
              );
            }}
          >
            <Text style={[styles.securityButtonTextSecondary, { color: '#f44336' }]}>
              🚪 Leave Family (Unpair Device)
            </Text>
          </TouchableOpacity>
        </WithInfo>
      </View>

      {/* ── Privacy ──────────────────────────────────────────────────────── */}
      <View style={[styles.section, { backgroundColor: theme.cardBg, borderColor: theme.border }]}>
        <Text style={[styles.sectionTitle, { color: theme.text }]}>Privacy</Text>
        <Text style={[styles.sectionDescription, { color: theme.secondaryText }]}>
          View how PantryRun handles your data, manage privacy controls, and access legal documents.
        </Text>
        <TouchableOpacity
          style={[styles.securityButton, { backgroundColor: '#6366F1' }]}
          onPress={() => navigation.navigate('Privacy')}
        >
          <Text style={styles.securityButtonText}>
            🔒 Privacy Settings
          </Text>
        </TouchableOpacity>
      </View>

      {/* ── Pricing Subsystem ──────────────────────────────────────────── */}
      <View style={[styles.section, { backgroundColor: theme.cardBg, borderColor: theme.border }]}>
        <Text style={[styles.sectionTitle, { color: theme.text }]}>Pricing</Text>

        {isSelfHosted && (
          <Text style={[styles.pricingNote, { color: theme.primary }]}>
            Self-host: All price lookups stay local. No data leaves your network.
          </Text>
        )}

        <ToggleRow
          label="Use community flyer prices"
          info="communityFlyers"
          value={settings.cloudFlyerEnabled ?? false}
          onValueChange={(v) => handleUpdate({ cloudFlyerEnabled: v })}
          theme={theme}
        />
        {settings.cloudFlyerEnabled && (
          <Text style={[styles.privacyNote, { color: theme.secondaryText }]}>
            Prices from the community flyer pool — anonymized and aggregated.
          </Text>
        )}

        <ToggleRow
          label="Contribute my scans"
          info="contributeScans"
          value={contributeEnabled}
          onValueChange={async (v) => {
            if (v && !contributeConsentShown) {
              setShowContributeConsent(true);
            } else {
              setContributeEnabled(v);
              await handleUpdate({ contributeEnabled: v } as any);
            }
          }}
          theme={theme}
        />
        {contributeEnabled && (
          <Text style={[styles.privacyNote, { color: theme.secondaryText }]}>
            Anonymized scan prices are shared to help others. Your identity is never included.
          </Text>
        )}

        <View style={styles.toggleRow}>
          <View style={styles.labelWithInfo}>
            <Text style={[styles.toggleLabel, { color: theme.text }]}>Crowd-Sourced</Text>
            <InfoButton helpKey="crowdSourced" />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text style={{ fontSize: 11, color: crowdEnabled ? '#10B981' : theme.secondaryText }}>
              {crowdEnabled ? '● On (this device)' : '○ Off'}
            </Text>
            <Switch
              value={crowdEnabled}
              onValueChange={async (v) => {
                setCrowdEnabled(v);
                await priceRegistry.setAdapterEnabled('crowdsourced', v);
              }}
              trackColor={{ false: theme.border, true: '#10B981' }}
              thumbColor={crowdEnabled ? '#fff' : '#f4f3f4'}
            />
          </View>
        </View>

        <View style={styles.toggleRow}>
          <View style={styles.labelWithInfo}>
            <Text style={[styles.toggleLabel, { color: theme.text }]}>Instacart</Text>
            <InfoButton helpKey="instacart" />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text style={{
              fontSize: 11,
              color: instacartAdapter.isAvailable() ? '#10B981' : theme.secondaryText,
            }}>
              {instacartAdapter.isAvailable() ? '● Connected' : '○ Needs an API key'}
            </Text>
            <Switch
              value={instacartEnabled}
              onValueChange={async (v) => {
                setInstacartEnabled(v);
                await priceRegistry.setAdapterEnabled('instacart', v);
              }}
              trackColor={{ false: theme.border, true: '#10B981' }}
              thumbColor={instacartEnabled ? '#fff' : '#f4f3f4'}
            />
          </View>
        </View>

        <View style={styles.toggleRow}>
          <View style={styles.labelWithInfo}>
            <Text style={[styles.toggleLabel, { color: theme.text }, !isSelfHosted && styles.disabled]}>
              Scraping (Self-Host Only)
            </Text>
            <InfoButton helpKey="scraping" />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Text style={{ fontSize: 11, color: theme.secondaryText }}>
              {!isSelfHosted
                ? '○ Self-host only'
                : scrapingEnabled
                  ? '● On · no sources yet'
                  : '○ Off'}
            </Text>
            <Switch
              value={scrapingEnabled && isSelfHosted}
              onValueChange={async (v) => {
                if (v && !isSelfHosted) {
                  Alert.alert(
                    'Restricted',
                    'Web scraping is only available in self-hosted mode.',
                  );
                  return;
                }
                setScrapingEnabled(v);
                await priceRegistry.setAdapterEnabled('scraping', v);
                await handleUpdate({ scrapingEnabled: v } as any);
              }}
              disabled={!isSelfHosted}
              trackColor={{ false: theme.border, true: '#FF9800' }}
              thumbColor={scrapingEnabled && isSelfHosted ? '#fff' : '#f4f3f4'}
            />
          </View>
        </View>

        {/* ── Flipp Deal Matching ─────────────────────────────────────────
            The Turso URL/token inputs and enabled toggle that used to live
            here were removed for v1: a user-pasted database credential is a
            client-held secret, and the Turso-backed deals/price surfaces are
            gated off entirely (Option B — see GOAL_PROMPT_NOTES.md). Only the
            non-credential FSA and flyer-scan preferences remain. */}
        <View style={[styles.section, { backgroundColor: theme.cardBg, borderColor: theme.border }]}>
          <Text style={[styles.sectionTitle, { color: theme.text }]}>Flipp Deal Matching</Text>
          <Text style={[styles.sectionDescription, { color: theme.secondaryText }]}>
            Your FSA (first 3 characters of your postal code) determines which
            local flyer deals to use.
          </Text>

          <SettingsRow
            label="Your FSA (postal code prefix)"
            info="fsa"
            value={(settings as any).flippFsa}
            onChangeText={(v) => handleUpdate({ flippFsa: v.toUpperCase().slice(0, 3) } as any)}
            placeholder="L0R"
            theme={theme}
            isDark={isDark}
          />

          <ToggleRow
            label="Flipp Flyer Deals"
            info="flipp"
            value={settings.flyerScanEnabled ?? false}
            onValueChange={(v) => handleUpdate({ flyerScanEnabled: v })}
            theme={theme}
          />
        </View>

        {/* Clear local price database */}
        <WithInfo info="clearPrices">
          <TouchableOpacity
            style={[styles.clearPricesBtn, { borderColor: '#f44336' }]}
            onPress={() => {
              Alert.alert(
                'Clear Price Data',
                'Remove all locally submitted crowd-sourced prices?',
                [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Clear',
                    style: 'destructive',
                    onPress: async () => {
                      crowdsourcedAdapter.clearAllPrices();
                      const { flyerScanAdapter } = await import('../pricing/flyer-scan');
                      flyerScanAdapter.clearAllPrices();
                      const { usePriceStore } = await import('../pricing/price-store');
                      usePriceStore.getState().clearPrices();
                      usePriceStore.getState().clearPerStorePrices();
                      Alert.alert('Done', 'Local price data cleared.');
                    },
                  },
                ],
              );
            }}
          >
            <Text style={styles.clearPricesText}>Clear Local Prices</Text>
          </TouchableOpacity>
        </WithInfo>
      </View>

      {/* ── Notifications ───────────────────────────────────────────────── */}
      <View style={[styles.section, { backgroundColor: theme.cardBg, borderColor: theme.border }]}>
        <SectionTitle title="Notifications" info="notifications" color={theme.text} />
        <Text style={[styles.sectionDescription, { color: theme.secondaryText }]}>
          {notificationStatus === 'granted'
            ? 'Allowed — new family items appear in your notification bar and badge the app icon.'
            : 'Disabled — enable notifications to see alerts and icon badges when family members add items.'}
        </Text>
        {notificationStatus !== 'granted' && (
          <TouchableOpacity
            style={[styles.generateQrBtn, { backgroundColor: theme.primary }]}
            onPress={async () => {
              const { requestNotificationPermissions, getNotificationPermissionStatus } = await import(
                '../notifications/NotificationManager'
              );
              const granted = await requestNotificationPermissions();
              const nextStatus = await getNotificationPermissionStatus();
              setNotificationStatus(granted ? 'granted' : nextStatus);
              if (!granted) {
                Alert.alert(
                  'Notifications Blocked',
                  'Notification permission is turned off in system settings. Open Settings to allow notifications and app icon badges.',
                  [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Open Settings', onPress: () => void Linking.openSettings() },
                  ],
                );
              }
            }}
          >
            <Text style={styles.generateQrBtnText}>Enable Notifications</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity
          style={[
            styles.generateQrBtn,
            notificationStatus !== 'granted'
              ? {
                  backgroundColor: 'transparent',
                  borderWidth: 1.5,
                  borderColor: theme.primary,
                  marginTop: 10,
                }
              : { backgroundColor: theme.primary },
          ]}
          onPress={async () => {
            try {
              const { sendTestNotification, getNotificationPermissionStatus } = await import(
                '../notifications/NotificationManager'
              );
              const sent = await sendTestNotification();
              const nextStatus = await getNotificationPermissionStatus();
              setNotificationStatus(sent ? 'granted' : nextStatus);
              if (sent) {
                Alert.alert(
                  'Test Notification Sent',
                  'Check your notification bar and PantryRun app icon badge.',
                );
              } else {
                Alert.alert(
                  'Notifications Blocked',
                  'Turn on notifications in system settings so new family items can alert you.',
                  [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Open Settings', onPress: () => void Linking.openSettings() },
                  ],
                );
              }
            } catch (err) {
              Alert.alert(
                'Could Not Send Notification',
                friendlyError(err, 'Please try again.'),
              );
            }
          }}
        >
          <Text
            style={[
              styles.generateQrBtnText,
              notificationStatus !== 'granted' ? { color: theme.primary } : undefined,
            ]}
          >
            Send Test Notification
          </Text>
        </TouchableOpacity>
      </View>

      {/* ── App Updates (OTA) ─────────────────────────────────────────── */}
      <View style={[styles.section, { backgroundColor: theme.cardBg, borderColor: theme.border }]}>
        <Text style={[styles.sectionTitle, { color: theme.text }]}>App Updates</Text>
        <Text style={[styles.sectionDescription, { color: theme.secondaryText }]}>
          PantryRun checks automatically for over-the-air updates and prompts you when a new version is ready.
        </Text>
        <WithInfo info="updates">
          <TouchableOpacity
            style={[styles.generateQrBtn, { backgroundColor: theme.primary }]}
            onPress={async () => {
              const { checkAndPromptForUpdate } = await import('../updates/otaUpdates');
              await checkAndPromptForUpdate({ silent: false });
            }}
          >
            <Text style={styles.generateQrBtnText}>Check for Updates</Text>
          </TouchableOpacity>
        </WithInfo>
      </View>

      {/* ── Danger Zone: Delete All Data (store-required deletion path) ── */}
      <View style={[styles.section, { backgroundColor: theme.cardBg, borderColor: '#f44336' }]}>
        <Text style={[styles.sectionTitle, { color: '#f44336' }]}>Danger Zone</Text>
        <Text style={[styles.sectionDescription, { color: theme.secondaryText }]}>
          Deletes the lists, settings, encryption keys, and device identity stored on this device. A few secure-storage entries from earlier families or passkeys may remain, and copies on other family devices or the relay are not affected.
        </Text>
        <WithInfo info="deleteAll">
          <TouchableOpacity
            style={[styles.clearPricesBtn, { borderColor: '#f44336', backgroundColor: '#f44336' }]}
            accessibilityRole="button"
            accessibilityLabel="Delete all data"
            onPress={() => {
              Alert.alert(
                'Delete All Data?',
                'This attempts to delete local grocery lists, settings, and encryption keys this install can address. Without your 12-word recovery phrase (or another family device), deleted data is UNRECOVERABLE — there is no account and no server-side reset. This does not erase copies on other family devices or your relay. Forgotten recovery or passkey entries may remain in secure storage.',
                [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Delete Everything',
                    style: 'destructive',
                    onPress: async () => {
                      try {
                        const { deleteAllLocalData } = await import('../services/dataWipe');
                        const result = await deleteAllLocalData();
                        const failed = Object.keys(result.errors);
                        if (failed.length === 0) {
                          Alert.alert(
                            'Local Deletion Finished',
                            'The app finished its local deletion steps. Some secure-storage cleanup failures may not be reported, and forgotten recovery or passkey entries may remain. Copies on other family devices or your relay were not erased. Restart the app to start fresh.',
                          );
                        } else {
                          Alert.alert(
                            'Deleted With Warnings',
                            `Some local data or encryption keys may remain because these steps failed: ${failed.join(', ')}. Restart the app and retry deletion. Copies on other family devices or your relay were not erased.`,
                          );
                        }
                      } catch (err) {
                        console.error('[SettingsScreen:DeleteAll]', err);
                        Alert.alert('Delete Failed', 'We could not finish deleting your data. Please try again.' + SUPPORT_HINT);
                      }
                    },
                  },
                ],
              );
            }}
          >
            <Text style={[styles.clearPricesText, { color: '#fff' }]}>Delete All Data</Text>
          </TouchableOpacity>
        </WithInfo>
      </View>

      {/* ── Version & OTA Info Footer ───────────────────────────────── */}
      <View style={styles.versionFooter} testID="settings-version-footer">
        <Text style={[styles.versionFooterPrimary, { color: theme.secondaryText }]}>
          {buildVersion ? `PantryRun v${appVersion} (${buildVersion})` : `PantryRun v${appVersion}`}
        </Text>
        {otaFooterDetail ? (
          <Text style={[styles.versionFooterDetail, { color: theme.secondaryText }]}>
            {otaFooterDetail}
          </Text>
        ) : null}
      </View>

      <View style={styles.bottomSpacer} />

      {/* ── Contribute Consent Modal ──────────────────────────────── */}
      <ContributeConsentModal
        visible={showContributeConsent}
        onConfirm={async (granularity) => {
          setContributeStoreGranularity(granularity);
          setContributeConsentShown(true);
          setContributeEnabled(true);
          setShowContributeConsent(false);
          await handleUpdate({
            contributeEnabled: true,
            contributeStoreGranularity: granularity,
            contributeConsentShown: true,
          } as any);
        }}
        onCancel={() => {
          setShowContributeConsent(false);
          setContributeConsentShown(true);
          handleUpdate({ contributeConsentShown: true } as any);
        }}
        onSkip={() => {
          setShowContributeConsent(false);
          setContributeConsentShown(true);
          handleUpdate({ contributeConsentShown: true } as any);
        }}
      />
    </ScrollView>
  );
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#f5f5f5',
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#f5f5f5',
  },
  loadingText: {
    marginTop: 12,
    fontSize: 16,
    color: '#666',
  },
  title: {
    fontSize: 28,
    fontWeight: 'bold',
    color: '#333',
    padding: 20,
    paddingBottom: 8,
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
    color: '#4CAF50',
    fontWeight: '600',
  },
  section: {
    margin: 12,
    marginTop: 4,
    backgroundColor: '#fff',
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
    fontWeight: '600',
    color: '#333',
    marginBottom: 12,
  },
  sectionDescription: {
    fontSize: 13,
    color: '#666',
    marginBottom: 8,
    lineHeight: 18,
  },
  settingsRow: {
    marginBottom: 12,
  },
  settingsLabel: {
    fontSize: 13,
    color: '#666',
    marginBottom: 4,
  },
  settingsInput: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 10,
    fontSize: 14,
    color: '#333',
    backgroundColor: '#fafafa',
  },
  settingsValue: {
    fontSize: 13,
    color: '#555',
    fontFamily: 'monospace',
  },
  labelWithInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
  },
  withInfoRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  toggleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
  },
  toggleLabel: {
    fontSize: 15,
    color: '#333',
  },
  disabled: {
    opacity: 0.4,
  },
  segmentedControl: {
    flexDirection: 'row',
    backgroundColor: '#eee',
    borderRadius: 8,
    padding: 2,
  },
  segmentButton: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    borderRadius: 6,
  },
  segmentButtonActive: {
    backgroundColor: '#4CAF50',
  },
  segmentText: {
    fontSize: 14,
    color: '#666',
    fontWeight: '500',
  },
  segmentTextActive: {
    color: '#fff',
    fontWeight: '600',
  },
  testButton: {
    backgroundColor: '#2196F3',
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: 'center',
    marginTop: 8,
  },
  testButtonDisabled: {
    opacity: 0.6,
  },
  testButtonSuccess: {
    backgroundColor: '#4CAF50',
  },
  testButtonError: {
    backgroundColor: '#f44336',
  },
  testButtonText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
  },
  pairingCodeBox: {
    backgroundColor: '#f0f0f0',
    padding: 12,
    borderRadius: 8,
    fontFamily: 'monospace',
    fontSize: 11,
    color: '#333',
    lineHeight: 16,
  },
  generateQrBtn: {
    backgroundColor: '#4CAF50',
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 8,
    alignItems: 'center',
    marginTop: 8,
  },
  generateQrBtnText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
  },
  qrCodeContainer: {
    marginTop: 12,
    alignItems: 'center',
  },
  qrCodeLabel: {
    fontSize: 12,
    color: '#999',
    marginBottom: 8,
  },
  qrCodeBox: {
    backgroundColor: '#fff',
    padding: 16,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#e0e0e0',
    alignItems: 'center',
  },
  qrCodeText: {
    fontFamily: 'monospace',
    fontSize: 10,
    color: '#333',
    lineHeight: 14,
    letterSpacing: 1,
  },
  qrCodeData: {
    fontSize: 9,
    color: '#999',
    marginTop: 8,
    textAlign: 'center',
    fontFamily: 'monospace',
  },
  shareInviteBtn: {
    backgroundColor: '#2196F3',
    paddingVertical: 10,
    paddingHorizontal: 20,
    borderRadius: 8,
    alignItems: 'center',
    marginTop: 12,
  },
  shareInviteBtnText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
  },
  planInfo: {
    fontSize: 13,
    color: '#666',
    marginTop: 4,
    fontStyle: 'italic',
  },
  bottomSpacer: {
    height: 40,
  },
  clearPricesBtn: {
    marginTop: 12,
    backgroundColor: '#fff',
    borderRadius: 8,
    padding: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#f44336',
  },
  clearPricesText: {
    fontSize: 13,
    color: '#f44336',
    fontWeight: '600',
  },
  securityButton: {
    backgroundColor: '#4CAF50',
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
    marginTop: 8,
  },
  securityButtonSecondary: {
    backgroundColor: '#FF9800',
  },
  securityButtonText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
  },
  securityButtonTextSecondary: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
  },
  privacyNote: {
    fontSize: 12,
    color: '#888',
    fontStyle: 'italic',
    marginBottom: 8,
    marginTop: -4,
    lineHeight: 16,
  },
  tierDescription: {
    fontSize: 12,
    color: '#888',
    fontStyle: 'italic',
    marginTop: 4,
    lineHeight: 16,
  },
  pricingNote: {
    fontSize: 12,
    color: '#4CAF50',
    fontWeight: '500',
    marginBottom: 8,
    lineHeight: 16,
  },
  voiceLinkButton: {
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
    marginTop: 12,
  },
  voiceLinkButtonDisabled: {
    opacity: 0.5,
  },
  voiceLinkButtonText: {
    color: '#fff',
    fontSize: 14,
    fontWeight: '600',
  },
  versionFooter: {
    alignItems: 'center',
    paddingVertical: 16,
    paddingHorizontal: 16,
  },
  versionFooterPrimary: {
    fontSize: 12,
    fontWeight: '600',
    opacity: 0.75,
  },
  versionFooterDetail: {
    fontSize: 11,
    marginTop: 2,
    opacity: 0.65,
  },
});
