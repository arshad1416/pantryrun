/**
 * Settings Screen — two-tier hosting configuration.
 *
 * Provides:
 *  - Tier selector (PantryRun relay / self-hosted) as a segmented control
 *  - Relay URL input with "Test Connection" button (read-only on the hosted relay)
 *  - Hosted tier: what the free PantryRun relay does and does not see
 *  - Toggle switches for opt-in features
 *  - Local AI endpoint input (self-hosted only)
 *
 * Uses expo-secure-store via the settings module for persistence.
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Switch,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  Linking,
} from 'react-native';
import { Alert } from '../components/dialog/dialogStore';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather, Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';

import {
  initSettings,
  getSettings,
  updateSettings,
  testRelayConnection,
  selectHostedRelay,
  selectSelfHostedRelay,
  HOSTED_RELAY_URL,
} from '../config/settings';
import { getDeviceId } from '../identity/device';
import {
  getDiagnosticsConsent,
  setDiagnosticsConsent,
  subscribe as subscribeDiagnosticsConsent,
} from '../diagnostics/consent';
import type { AppSettings, HostingTier, ConnectionStatus } from '../types';
import InfoButton from '../components/InfoButton';
import type { KeyBackupStatus } from '../identity/keyBackup';
import type { SettingsHelpKey } from '../content/settingsHelp';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/deepLinks';
import { priceRegistry } from '../pricing/registry';
import { crowdsourcedAdapter } from '../pricing/crowdsourced';
import { instacartAdapter } from '../pricing/instacart';
import { scrapingAdapter } from '../pricing/scraping';
import ContributeConsentModal from '../components/ContributeConsentModal';
import { friendlyError } from '../utils/friendlyError';
import { useThemeStore, useActiveTheme } from '../state/useThemeStore';
import { useEntitlementStore } from '../config/entitlements';
import { PLUS_FREE_EARLY_ACCESS } from '../config/earlyAccess';
import PlusPaywall, { usePlusPriceLabel, openManageSubscriptions } from '../components/PlusPaywall';
import {
  useBrandPreferenceStore,
  summarizeLearnedBrands,
  clearBrandPreferences,
} from '../pricing/brand-preferences';

import { themeColors } from '../components/groceryTheme';
import { SUPPORT_HINT } from '../content/supportHint';
import { fonts } from '../components/typography';
import ScreenHeader from '../components/ScreenHeader';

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

// ─── Grouped list rows (mockup s6) ───────────────────────────────────────────

interface ListRowProps {
  icon: React.ReactNode;
  label: string;
  info?: SettingsHelpKey;
  theme: typeof themeColors.light;
  last?: boolean;
  onPress?: () => void;
  disabled?: boolean;
  children?: React.ReactNode;
}

/** One row of a grouped card: icon, label, optional (i), trailing control. */
function ListRow({ icon, label, info, theme, last, onPress, disabled, children }: ListRowProps) {
  const content = (
    <>
      <View style={styles.rowIcon}>{icon}</View>
      <View style={[styles.labelWithInfo, { flex: 1, flexShrink: 1 }]}>
        <Text style={[styles.rowLabel, { color: theme.text, flexShrink: 1 }]} numberOfLines={1}>
          {label}
        </Text>
        {info ? <InfoButton helpKey={info} /> : null}
      </View>
      <View style={styles.rowTrailing}>{children}</View>
    </>
  );
  const rowStyle = [styles.listRow, !last && { borderBottomWidth: StyleSheet.hairlineWidth * 2, borderBottomColor: theme.divider }];
  return onPress ? (
    <TouchableOpacity style={rowStyle} onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label}>
      {content}
    </TouchableOpacity>
  ) : (
    <View style={rowStyle}>{content}</View>
  );
}

/** Compact Light / Dark / Auto segment that fits inside a row. */
function MiniSegmented({ options, selected, onSelect, theme }: SegmentedControlProps) {
  return (
    <View style={[styles.miniSegmented, { borderColor: theme.border, backgroundColor: theme.inputBg }]}>
      {options.map((opt, i) => {
        const isActive = selected === opt.value;
        return (
          <TouchableOpacity
            key={opt.value}
            style={[
              styles.miniSegment,
              i > 0 && { borderLeftWidth: 1, borderLeftColor: theme.border },
              isActive && { backgroundColor: theme.segmentActiveBg, borderLeftColor: theme.segmentActiveBg },
            ]}
            onPress={() => onSelect(opt.value)}
            accessibilityRole="button"
            accessibilityState={{ selected: isActive }}
            accessibilityLabel={`${opt.label} appearance`}
          >
            <Text style={[styles.miniSegmentText, { color: isActive ? '#fff' : theme.secondaryText }]}>{opt.label}</Text>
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

export default function SettingsScreen({ navigation }: Props) {
  // Advanced (technical) settings are folded away until asked for.
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [fsaEditing, setFsaEditing] = useState(false);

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
  const [diagnosticsConsentOn, setDiagnosticsConsentOn] = useState<boolean>(
    getDiagnosticsConsent,
  );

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

  const brandPreferences = useBrandPreferenceStore((s) => s.preferences);
  const learnedBrands = summarizeLearnedBrands(brandPreferences, 12);

  // Theme support
  const themeMode = useThemeStore((s) => s.themeMode);
  const setThemeMode = useThemeStore((s) => s.setThemeMode);
  const activeTheme = useActiveTheme();
  const isDark = activeTheme === 'dark';
  const theme = isDark ? themeColors.dark : themeColors.light;
  const insets = useSafeAreaInsets();

  // Load settings on mount
  useEffect(() => {
    (async () => {
      await initSettings();
      const s = getSettings();
      setSettingsState(s);
      setDiagnosticsConsentOn(getDiagnosticsConsent());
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

  // Keep the diagnostics switch in sync with the consolidated consent setting
  // (the diagnostics module owns it; this screen only reads and writes it).
  useEffect(() => {
    setDiagnosticsConsentOn(getDiagnosticsConsent());
    return subscribeDiagnosticsConsent(setDiagnosticsConsentOn);
  }, []);

  // Automatic family-key backup (Apple / Google account).
  const [keyBackup, setKeyBackup] = useState<KeyBackupStatus | null>(null);
  const [keyBackupBusy, setKeyBackupBusy] = useState(false);
  const refreshKeyBackup = useCallback(async () => {
    try {
      const { getKeyBackupStatus } = await import('../identity/keyBackup');
      setKeyBackup(await getKeyBackupStatus());
    } catch {
      setKeyBackup(null);
    }
  }, []);
  useEffect(() => {
    refreshKeyBackup();
    let unsubscribe: (() => void) | undefined;
    let alive = true;
    import('../identity/keyBackup')
      .then(({ onKeyBackupStatusChange }) => {
        if (alive) unsubscribe = onKeyBackupStatusChange(refreshKeyBackup);
      })
      .catch(() => {});
    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, [refreshKeyBackup]);

  const handleKeyBackupToggle = useCallback(
    async (next: boolean) => {
      if (keyBackupBusy) return;
      const account = keyBackup?.provider === 'google' ? 'Google account' : 'Apple account';
      if (next) {
        setKeyBackupBusy(true);
        try {
          const updated = await updateSettings({ familyKeyBackupEnabled: true });
          setSettingsState(updated);
          const { backUpFamilyKey } = await import('../identity/keyBackup');
          const outcome = await backUpFamilyKey();
          if (outcome === 'saved-local-only') {
            Alert.alert(
              'Saved on this phone only',
              `Your ${account} can only keep it once this phone has a screen lock. Until then, keep your recovery words safe.`,
            );
          } else if (outcome !== 'saved') {
            Alert.alert(
              'Not backed up yet',
              'PantryRun will try again the next time it opens. Until then, keep your recovery words safe.',
            );
          }
        } catch {
          // backUpFamilyKey never throws; updateSettings failing leaves it off.
        } finally {
          setKeyBackupBusy(false);
          refreshKeyBackup();
        }
        return;
      }
      Alert.alert(
        'Turn off automatic backup?',
        `This deletes the copy of your family's key from your ${account}. If you lose this phone, you will need your 12 recovery words to get your lists back.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Turn Off',
            style: 'destructive',
            onPress: async () => {
              setKeyBackupBusy(true);
              try {
                // Setting first, so nothing queued can save it again after
                // the delete. The acknowledgement is reset because the
                // words are now the only way back: the Home banner returns
                // until they are confirmed saved again.
                const updated = await updateSettings({
                  familyKeyBackupEnabled: false,
                  familyKeyBackupSavedAt: undefined,
                  recoveryPhraseAcknowledged: false,
                });
                setSettingsState(updated);
                const { clearFamilyKeyBackup } = await import('../identity/keyBackup');
                try {
                  await clearFamilyKeyBackup();
                  Alert.alert(
                    'Automatic backup is off',
                    'The copy was deleted. Write down your recovery words now so you can get your lists back on a new phone.',
                    [
                      { text: 'Later', style: 'cancel' },
                      { text: 'Show Words', onPress: () => navigation.navigate('Recovery', { mode: 'show' }) },
                    ],
                  );
                } catch {
                  Alert.alert(
                    'Backup is off, copy not deleted yet',
                    `PantryRun could not reach your ${account} to delete the copy. It will try again the next time it opens.`,
                  );
                }
              } catch (err) {
                console.error('[SettingsScreen:KeyBackupOff]', err);
                Alert.alert('Could not turn off backup', 'Please try again.' + SUPPORT_HINT);
              } finally {
                setKeyBackupBusy(false);
                refreshKeyBackup();
              }
            },
          },
        ],
      );
    },
    [keyBackup, keyBackupBusy, navigation, refreshKeyBackup],
  );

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

  async function enableNotifications(): Promise<void> {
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
  }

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
    <View style={[styles.container, { backgroundColor: theme.bg }]}>
    <ScrollView style={[styles.container, { backgroundColor: theme.bg }]} contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
      <ScreenHeader title="Settings" onBack={() => navigation.goBack()} />

      {/* ── Help & Contact (mockup s6: coral card) ─────────────────────── */}
      <TouchableOpacity
        style={[styles.helpCard, { backgroundColor: isDark ? '#3A2420' : '#FDE3DD' }]}
        onPress={() => navigation.navigate('Help')}
        accessibilityRole="button"
        accessibilityLabel="Help and Contact"
      >
        <View style={[styles.helpIcon, { backgroundColor: theme.coral }]}>
          <Ionicons name="chatbubble-ellipses" size={22} color="#fff" />
        </View>
        <View style={[styles.helpDivider, { backgroundColor: isDark ? '#5A3A33' : '#F4C4B9' }]} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.helpTitle, { color: theme.title }]}>Help & Contact</Text>
          <Text style={[styles.helpSub, { color: theme.secondaryText }]}>Email support, FAQs</Text>
        </View>
        <Feather name="chevron-right" size={22} color={theme.text} />
      </TouchableOpacity>

      {/* ── Everyday options: one grouped card of rows ─────────────────── */}
      <View style={[styles.groupCard, { backgroundColor: theme.cardBg }]} accessibilityLabel="Everyday">
        <ListRow icon={<Feather name="bell" size={22} color={theme.primary} />} label="Notifications" info="notifications" theme={theme}>
          <Switch
            value={notificationStatus === 'granted'}
            onValueChange={(on) => {
              if (on) {
                void enableNotifications();
              } else {
                Alert.alert(
                  'Turn off notifications',
                  'Notifications are switched off in your phone settings.',
                  [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Open Settings', onPress: () => void Linking.openSettings() },
                  ],
                );
              }
            }}
            trackColor={{ false: theme.border, true: theme.primary }}
            thumbColor="#fff"
            accessibilityLabel="Notifications"
          />
        </ListRow>
        <ListRow icon={<Feather name="moon" size={22} color={theme.primary} />} label="Appearance" info="appearance" theme={theme}>
          <MiniSegmented
            options={[
              { label: 'Light', value: 'light' },
              { label: 'Dark', value: 'dark' },
              { label: 'Auto', value: 'system' },
            ]}
            selected={themeMode}
            onSelect={(v) => setThemeMode(v as any)}
            theme={theme}
          />
        </ListRow>
        <ListRow icon={<Feather name="tag" size={22} color={theme.primary} />} label="Learn favourite brands" info="brandLearning" theme={theme}>
          <Switch
            value={isPlus && settings.brandLearningEnabled !== false}
            onValueChange={(v) => {
              if (!isPlus) {
                setShowPlusPaywall(true);
                return;
              }
              void handleUpdate({ brandLearningEnabled: v });
            }}
            trackColor={{ false: theme.border, true: theme.primary }}
            thumbColor="#fff"
            accessibilityLabel="Learn favourite brands"
          />
        </ListRow>
        <ListRow icon={<Feather name="map-pin" size={22} color={theme.primary} />} label="Flyer deals near me" info="flipp" theme={theme}>
          <Switch
            value={settings.flyerScanEnabled ?? false}
            onValueChange={(v) => handleUpdate({ flyerScanEnabled: v })}
            trackColor={{ false: theme.border, true: theme.primary }}
            thumbColor="#fff"
            accessibilityLabel="Flyer deals near me"
          />
        </ListRow>
        <ListRow
          icon={<Feather name="mail" size={22} color={theme.primary} />}
          label={`Postal area ${(((settings as any).flippFsa as string | undefined) ?? '').toUpperCase()}`.trim()}
          info="fsa"
          theme={theme}
          last={!fsaEditing}
          onPress={() => setFsaEditing((v) => !v)}
        >
          <Feather name={fsaEditing ? 'chevron-down' : 'chevron-right'} size={22} color={theme.text} />
        </ListRow>
        {fsaEditing && (
          <View style={{ paddingBottom: 14 }}>
            <TextInput
              style={[styles.settingsInput, { backgroundColor: theme.inputBg, color: theme.text, borderColor: theme.border }]}
              value={(settings as any).flippFsa}
              onChangeText={(v) => handleUpdate({ flippFsa: v.toUpperCase().slice(0, 3) } as any)}
              placeholder="First 3 characters of your postal code"
              placeholderTextColor={theme.secondaryText}
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={3}
              accessibilityLabel="Postal area"
            />
          </View>
        )}
      </View>

      {/* ── Plus ───────────────────────────────────────────────────────── */}
      {/* Entitlement state is computed ONLY in src/config/entitlements.ts.
          Plus is sold only on the PlusPaywall modal, which also carries
          Restore Purchases, terms and manage links (Guideline 3.1.2). */}
      <Text style={[styles.groupLabel, { color: theme.secondaryText }]}>Plus</Text>
      <View style={[styles.groupCard, { backgroundColor: theme.cardBg }]}>
        <ListRow
          icon={<MaterialCommunityIcons name="crown-outline" size={24} color={theme.coral} />}
          label="PantryRun Plus"
          info="plus"
          theme={theme}
          last
          onPress={() => (isPlus && !PLUS_FREE_EARLY_ACCESS ? openManageSubscriptions() : setShowPlusPaywall(true))}
          disabled={plusBusy}
        >
          <View style={[styles.statusPill, { backgroundColor: isPlus ? theme.savingsBg : theme.chipBg }]}>
            {isPlus ? <Feather name="check" size={14} color={theme.savingsText} /> : null}
            <Text style={[styles.statusPillText, { color: isPlus ? theme.savingsText : theme.primary }]}>
              {PLUS_FREE_EARLY_ACCESS ? 'Free for now' : isPlus ? 'Active' : plusPriceLabel}
            </Text>
          </View>
          <Feather name="chevron-right" size={22} color={theme.text} />
        </ListRow>
        <PlusPaywall visible={showPlusPaywall} onClose={() => setShowPlusPaywall(false)} />
      </View>

      {/* ── Privacy ────────────────────────────────────────────────────── */}
      <Text style={[styles.groupLabel, { color: theme.secondaryText }]}>Privacy</Text>
      <View style={[styles.groupCard, { backgroundColor: theme.cardBg }]}>
        <ListRow
          icon={<MaterialCommunityIcons name="chart-box-outline" size={24} color={theme.primary} />}
          label="Share feedback & diagnostics"
          theme={theme}
        >
          <Switch
            value={diagnosticsConsentOn}
            onValueChange={(v) => {
              void setDiagnosticsConsent(v);
            }}
            trackColor={{ false: theme.border, true: theme.primary }}
            thumbColor="#fff"
            accessibilityLabel="Share feedback & diagnostics"
          />
        </ListRow>
        <Text style={[styles.privacyNote, { color: theme.secondaryText }]}>
          Sends crash reports, screen and button-use diagnostics, and any feedback
          you choose to send. Never item names or list contents.
        </Text>
        <ListRow
          icon={<MaterialCommunityIcons name="shield-check-outline" size={24} color={theme.primary} />}
          label="Privacy & your data"
          info="privacy"
          theme={theme}
          last
          onPress={() => navigation.navigate('Privacy')}
        >
          <Feather name="chevron-right" size={22} color={theme.text} />
        </ListRow>
      </View>

      {/* ── Advanced (collapsed by default) ──────────────────────────── */}
      <TouchableOpacity
        style={[styles.groupCard, styles.advancedRow, { backgroundColor: theme.cardBg }]}
        onPress={() => setAdvancedOpen((v) => !v)}
        accessibilityRole="button"
        accessibilityState={{ expanded: advancedOpen }}
        accessibilityLabel="Advanced — server, device ID, data reset"
        testID="settings-advanced-toggle"
      >
        <Feather name="settings" size={22} color={theme.primary} />
        <Text style={[styles.rowLabel, { color: theme.text, flex: 1 }]} numberOfLines={1}>
          Advanced <Text style={[styles.advancedHint, { color: theme.secondaryText }]}>(server, device ID, data reset)</Text>
        </Text>
        <Feather name={advancedOpen ? 'chevron-up' : 'chevron-down'} size={20} color={theme.text} />
      </TouchableOpacity>
      {advancedOpen && (
        <>
      {/* ── Family & voice-assistant linking moved to the Family tab ── */}
      <TouchableOpacity
        style={[styles.section, styles.pointerRow, { backgroundColor: theme.cardBg, borderColor: theme.border }]}
        onPress={() => navigation.navigate('Family')}
        accessibilityRole="button"
        accessibilityLabel="Family sharing and Alexa linking are on the Family tab"
      >
        <Text style={[styles.pointerText, { color: theme.text }]}>
          Family sharing and Alexa linking are on the Family tab ›
        </Text>
      </TouchableOpacity>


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
            onPress={() => void enableNotifications()}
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


      {/* ── Smart Brand Learning (PantryRun Plus) ────────────────────────── */}
      <View style={[styles.section, { backgroundColor: theme.cardBg, borderColor: theme.border }]}>
        <SectionTitle title="Smart Brand Learning" info="brandLearning" color={theme.text} />
        <Text style={[styles.sectionDescription, { color: theme.secondaryText }]}>
          Learns the brands your family prefers from barcode scans and checked-off items (stored encrypted and synced only within your family), then prioritizes them in flyer matching and route planning.
        </Text>
        {isPlus ? (
          <>
            <ToggleRow
              label="Learn preferred brands"
              value={settings.brandLearningEnabled !== false}
              onValueChange={(v) => handleUpdate({ brandLearningEnabled: v })}
              theme={theme}
            />
            {learnedBrands.length > 0 ? (
              <View style={{ marginTop: 8, marginBottom: 10, gap: 6 }}>
                <Text style={{ fontSize: 12, fontFamily: fonts.semibold, color: theme.secondaryText }}>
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
                      <Text style={{ fontFamily: fonts.regular, fontSize: 12, color: theme.text }}>
                        {b.itemKey} → <Text style={{ fontFamily: fonts.bold, color: theme.primary }}>{b.brand}</Text>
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

      {/* ── Device Info ──────────────────────────────────────────────── */}
      <View style={[styles.section, { backgroundColor: theme.cardBg, borderColor: theme.border }]}>
        <Text style={[styles.sectionTitle, { color: theme.text }]}>Device</Text>
        <SettingsRow label="Device ID" info="deviceId" value={deviceId} theme={theme} isDark={isDark} />
      </View>

      {/* ── Relay Configuration ──────────────────────────────────────── */}
      <View style={[styles.section, { backgroundColor: theme.cardBg, borderColor: theme.border }]}>
        <SectionTitle title="Server" info="relayServer" color={theme.text} />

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

      {/* ── Managed Tier: Subscription ───────────────────────────────── */}
      {!isSelfHosted && (
        <View style={[styles.section, { backgroundColor: theme.cardBg, borderColor: theme.border }]}>
          <Text style={[styles.sectionTitle, { color: theme.text }]}>PantryRun server</Text>
          <Text style={[styles.planInfo, { color: theme.secondaryText }]}>
            Free • End-to-end encrypted sync
          </Text>
          <Text style={[styles.tierDescription, { color: theme.secondaryText }]}>
            Your lists are encrypted on this device before they reach our server, so we
            can't read them. The server does see routing details (family, list and device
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

      {/* Security */}
      <View style={[styles.section, { backgroundColor: theme.cardBg, borderColor: theme.border }]}>
        <Text style={[styles.sectionTitle, { color: theme.text }]}>Security</Text>
        <Text style={[styles.sectionDescription, { color: theme.secondaryText }]}>
          Manage your recovery phrase and key backup options.
        </Text>

        {keyBackup && keyBackup.provider ? (
          <>
            <ToggleRow
              label={
                keyBackup.provider === 'google'
                  ? 'Back up automatically to your Google account'
                  : 'Back up automatically to your Apple account'
              }
              value={keyBackup.available && keyBackup.enabled}
              onValueChange={handleKeyBackupToggle}
              disabled={!keyBackup.available || keyBackupBusy}
              info={keyBackup.provider === 'google' ? 'keyBackupGoogle' : 'keyBackupApple'}
              theme={theme}
            />
            <Text style={[styles.privacyNote, { color: theme.secondaryText }]}>
              {!keyBackup.available
                ? keyBackup.provider === 'google'
                  ? 'Not available on this phone (needs Google Play services). Use your recovery words below.'
                  : 'Not available on this phone. Use your recovery words below.'
                : !keyBackup.enabled
                  ? 'Off. Your recovery words are the only way to get your lists back on a new phone.'
                  : keyBackup.savedAt !== null
                    ? `Backed up \u2713 ${new Date(keyBackup.savedAt).toLocaleDateString()}`
                    : 'Not backed up yet. Keep your recovery words safe until it is.'}
            </Text>
          </>
        ) : null}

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
                'This unpairs the device: your family membership and relay enrollment are removed, syncing stops, ' +
                  "and the automatic backup of your family's key in your Apple or Google account is deleted.\n\n" +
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
                        await updateSettings({ listBackupRequested: undefined });
                        // A family this device left must not be restorable
                        // onto a new phone from the account backup.
                        let backupCleared = true;
                        try {
                          const { clearFamilyKeyBackup } = await import('../identity/keyBackup');
                          await clearFamilyKeyBackup();
                        } catch {
                          backupCleared = false;
                        }
                        refreshKeyBackup();
                        if (!backupCleared) {
                          Alert.alert(
                            'Left Family',
                            'This device is no longer paired, but the backup copy in your Apple or Google account could not be deleted. Turn off automatic backup in Settings → Security to try again.',
                          );
                          return;
                        }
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
            <Text style={{ fontFamily: fonts.regular, fontSize: 11, color: crowdEnabled ? '#10B981' : theme.secondaryText }}>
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
              fontFamily: fonts.regular,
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
            <Text style={{ fontFamily: fonts.regular, fontSize: 11, color: theme.secondaryText }}>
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

      {/* ── App Updates (OTA) ─────────────────────────────────────────── */}
      <View style={[styles.section, { backgroundColor: theme.cardBg, borderColor: theme.border }]}>
        <Text style={[styles.sectionTitle, { color: theme.text }]}>App fixes and updates</Text>
        <Text style={[styles.sectionDescription, { color: theme.secondaryText }]}>
          PantryRun checks automatically for fixes and updates and prompts you when a new version is ready.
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

        </>
      )}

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
                'This attempts to delete local grocery lists, settings, and encryption keys this install can address, and the automatic backup of your family\'s key in your Apple or Google account. Without your 12-word recovery phrase (or another family device), deleted data is UNRECOVERABLE — there is no account and no server-side reset. This does not erase copies on other family devices or your relay. Forgotten recovery or passkey entries may remain in secure storage.',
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
      {/* ScreenHeader scrolls with the page, so paint the status-bar strip to
          keep scrolled rows from showing through under the clock. */}
      <View
        pointerEvents="none"
        style={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top, backgroundColor: theme.bg }}
      />
    </View>
  );
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  helpCard: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginTop: 4,
    marginBottom: 12,
    paddingVertical: 18,
    paddingHorizontal: 16,
    borderRadius: 22,
    gap: 14,
  },
  helpIcon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  helpDivider: { width: 1, alignSelf: 'stretch', marginVertical: 2 },
  helpTitle: { fontSize: 20, fontFamily: fonts.bold },
  helpSub: { fontSize: 15, fontFamily: fonts.regular, marginTop: 2 },
  groupCard: {
    marginHorizontal: 16,
    marginBottom: 12,
    paddingHorizontal: 14,
    borderRadius: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 1,
  },
  listRow: { flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingVertical: 8, gap: 12 },
  rowIcon: { width: 28, alignItems: 'center' },
  rowLabel: { fontSize: 17, fontFamily: fonts.semibold },
  rowTrailing: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  miniSegmented: { flexDirection: 'row', borderWidth: 1, borderRadius: 12, overflow: 'hidden' },
  miniSegment: { paddingHorizontal: 12, paddingVertical: 7 },
  miniSegmentText: { fontSize: 14, fontFamily: fonts.semibold },
  statusPill: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, paddingVertical: 5, borderRadius: 14 },
  statusPillText: { fontSize: 15, fontFamily: fonts.semibold },
  advancedRow: { flexDirection: 'row', alignItems: 'center', minHeight: 56, gap: 12 },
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
    fontFamily: fonts.regular,
    fontSize: 16,
    color: '#666',
  },
  section: {
    margin: 12,
    marginTop: 4,
    backgroundColor: '#fff',
    borderRadius: 20,
    padding: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
  },
  groupLabel: {
    fontSize: 17,
    fontFamily: fonts.semibold,
    marginHorizontal: 26,
    marginTop: 4,
    marginBottom: 8,
  },
  pointerRow: { minHeight: 56, justifyContent: 'center' },
  pointerText: { fontSize: 17, fontFamily: fonts.semibold},
  advancedHeader: { minHeight: 64, flexDirection: 'row', alignItems: 'center' },
  advancedHint: { fontFamily: fonts.regular, fontSize: 15 },
  advancedChevron: { fontSize: 24, fontFamily: fonts.bold, marginLeft: 8 },
  sectionTitle: {
    fontSize: 16,
    fontFamily: fonts.semibold,
    color: '#333',
    marginBottom: 12,
  },
  sectionDescription: {
    fontFamily: fonts.regular,
    fontSize: 13,
    color: '#666',
    marginBottom: 8,
    lineHeight: 18,
  },
  settingsRow: {
    marginBottom: 12,
  },
  settingsLabel: {
    fontFamily: fonts.regular,
    fontSize: 13,
    color: '#666',
    marginBottom: 4,
  },
  settingsInput: {
    borderWidth: 1,
    borderColor: '#ddd',
    borderRadius: 8,
    padding: 10,
    fontFamily: fonts.regular,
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
    fontFamily: fonts.regular,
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
    fontFamily: fonts.semibold,
  },
  segmentTextActive: {
    color: '#fff',
    fontFamily: fonts.semibold,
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
    fontFamily: fonts.semibold,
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
    fontFamily: fonts.semibold,
  },
  qrCodeContainer: {
    marginTop: 12,
    alignItems: 'center',
  },
  qrCodeLabel: {
    fontFamily: fonts.regular,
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
    fontFamily: fonts.semibold,
  },
  planInfo: {
    fontFamily: fonts.regular,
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
    fontFamily: fonts.semibold,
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
    fontFamily: fonts.semibold,
  },
  securityButtonTextSecondary: {
    color: '#fff',
    fontSize: 14,
    fontFamily: fonts.semibold,
  },
  privacyNote: {
    fontFamily: fonts.regular,
    fontSize: 12,
    color: '#888',
    fontStyle: 'italic',
    marginBottom: 8,
    marginTop: -4,
    lineHeight: 16,
  },
  tierDescription: {
    fontFamily: fonts.regular,
    fontSize: 12,
    color: '#888',
    fontStyle: 'italic',
    marginTop: 4,
    lineHeight: 16,
  },
  pricingNote: {
    fontSize: 12,
    color: '#4CAF50',
    fontFamily: fonts.semibold,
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
    fontFamily: fonts.semibold,
  },
  versionFooter: {
    alignItems: 'center',
    paddingVertical: 16,
    paddingHorizontal: 16,
  },
  versionFooterPrimary: {
    fontSize: 12,
    fontFamily: fonts.semibold,
    opacity: 0.75,
  },
  versionFooterDetail: {
    fontFamily: fonts.regular,
    fontSize: 11,
    marginTop: 2,
    opacity: 0.65,
  },
});
