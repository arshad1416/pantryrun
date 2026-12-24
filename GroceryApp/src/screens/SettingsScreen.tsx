/**
 * Settings — everyday options, Plus and privacy up front; backup, prices and
 * the server folded under Advanced; deletion at the end.
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Switch,
  StyleSheet,
  ActivityIndicator,
  Linking,
  Platform,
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
} from '../config/settings';
import { getDeviceId } from '../identity/device';
import {
  getDiagnosticsConsent,
  setDiagnosticsConsent,
  subscribe as subscribeDiagnosticsConsent,
} from '../diagnostics/consent';
import type { AppSettings, HostingTier, WeightUnit } from '../types';
import { useDeleteServerCopy } from '../hooks/useDeleteServerCopy';
import InfoButton from '../components/InfoButton';
import type { KeyBackupStatus } from '../identity/keyBackup';
import type { SettingsHelpKey } from '../content/settingsHelp';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/deepLinks';
import { priceRegistry } from '../pricing/registry';
import { crowdsourcedAdapter } from '../pricing/crowdsourced';
import ContributeConsentModal from '../components/ContributeConsentModal';
import { friendlyError } from '../utils/friendlyError';
import { PLAY_STORE_URL } from '../setup/invite-url';
import { useThemeStore, useActiveTheme } from '../state/useThemeStore';
import { useEntitlementStore } from '../config/entitlements';
import { PLUS_FREE_EARLY_ACCESS } from '../config/earlyAccess';
import { PageButton } from '../components/PageKit';
import Segmented from '../components/Segmented';
import PlusPaywall, { usePlusPriceLabel, openManageSubscriptions } from '../components/PlusPaywall';
import {
  useBrandPreferenceStore,
  summarizeLearnedBrands,
  clearBrandPreferences,
} from '../pricing/brand-preferences';

import { themeColors } from '../components/groceryTheme';
import { SUPPORT_HINT } from '../content/supportHint';
import { fonts } from '../components/typography';
import FormScrollView from '../components/FormScrollView';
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

interface MiniSegmentedProps {
  options: { label: string; value: string }[];
  selected: string;
  onSelect: (value: string) => void;
  theme: typeof themeColors.light;
}

/** Compact choice, such as Light / Dark / Auto, that fits inside a row. */
function MiniSegmented({ options, selected, onSelect, theme }: MiniSegmentedProps) {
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
              backgroundColor: theme.inputBg,
              color: theme.text,
              borderColor: theme.border,
            },
          ]}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={theme.secondaryText}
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
function SectionTitle({ title, info, color }: { title: string; info?: SettingsHelpKey; color: string }) {
  return (
    <View style={[styles.labelWithInfo, styles.sectionTitleRow]}>
      <Text style={[styles.sectionTitle, { color, marginBottom: 0 }]}>{title}</Text>
      {info ? <InfoButton helpKey={info} /> : null}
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
        trackColor={{ false: theme.control, true: theme.primary }}
        thumbColor="#fff"
        accessibilityLabel={label}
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
  const [testingConnection, setTestingConnection] = useState(false);
  const [loaded, setLoaded] = useState(false);
  // Adapter toggle states
  const [crowdEnabled, setCrowdEnabled] = useState(true);
  // Pricing opt-in state
  const [pricingOptedIn, setPricingOptedIn] = useState(false);
  // Contribution state (Stage 3)
  const [contributeEnabled, setContributeEnabled] = useState(false);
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
  // Build details are for support; a tap on the version shows them.
  const [showBuild, setShowBuild] = useState(false);
  const serverCopy = useDeleteServerCopy();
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
      setContributeConsentShown(s.contributeConsentShown ?? false);
      // Reflect the persisted adapter switches instead of hard-coded states.
      setCrowdEnabled(priceRegistry.isAdapterEnabled('crowdsourced'));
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
    },
    [],
  );

  // Test connection handler
  const handleTestConnection = useCallback(async () => {
    if (!settings) return;
    setTestingConnection(true);

    const ok = await testRelayConnection(settings.relayUrl, settings.relayPort);

    if (ok) {
      Alert.alert('Connected', 'This phone can reach the server.');
    } else {
      Alert.alert(
        'No connection',
        "This phone couldn't reach the server. Check your internet connection.",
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
        'Notifications are off',
        'Allow them in your phone settings to hear when family adds something.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Open Settings', onPress: () => void Linking.openSettings() },
        ],
      );
    }
  }

  const sendTest = async () => {
    try {
      const { sendTestNotification, getNotificationPermissionStatus } = await import(
        '../notifications/NotificationManager'
      );
      const sent = await sendTestNotification();
      setNotificationStatus(sent ? 'granted' : await getNotificationPermissionStatus());
      if (!sent) await enableNotifications();
    } catch (err) {
      Alert.alert('Could not send it', friendlyError(err, 'Please try again.'));
    }
  };

  if (!loaded || !settings) {
    return (
      <View style={[styles.loadingContainer, { backgroundColor: theme.bg }]}>
        <ActivityIndicator size="large" color={theme.link} />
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
      <ScreenHeader title="Settings" onBack={() => navigation.goBack()} />
    <FormScrollView style={styles.container} contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>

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
        <ListRow icon={<Feather name="bell" size={22} color={theme.link} />} label="Notifications" theme={theme}>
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
            trackColor={{ false: theme.control, true: theme.primary }}
            thumbColor="#fff"
            accessibilityLabel="Notifications"
          />
        </ListRow>
        <ListRow icon={<Feather name="moon" size={22} color={theme.link} />} label="Appearance" theme={theme}>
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
        <ListRow icon={<Feather name="shopping-bag" size={22} color={theme.link} />} label="Fresh food by" info="freshWeight" theme={theme}>
          <MiniSegmented
            options={[
              { label: 'Pounds', value: 'lb' },
              { label: 'Kilos', value: 'kg' },
            ]}
            selected={settings.weightUnit ?? 'lb'}
            onSelect={(v) => void handleUpdate({ weightUnit: v as WeightUnit })}
            theme={theme}
          />
        </ListRow>
        <ListRow icon={<Feather name="tag" size={22} color={theme.link} />} label="Learn favourite brands" info="brandLearning" theme={theme}>
          <Switch
            value={isPlus && settings.brandLearningEnabled !== false}
            onValueChange={(v) => {
              if (!isPlus) {
                setShowPlusPaywall(true);
                return;
              }
              void handleUpdate({ brandLearningEnabled: v });
            }}
            trackColor={{ false: theme.control, true: theme.primary }}
            thumbColor="#fff"
            accessibilityLabel="Learn favourite brands"
          />
        </ListRow>
        <ListRow icon={<Feather name="camera" size={22} color={theme.link} />} label="Scan store flyers" info="flipp" theme={theme}>
          <Switch
            value={settings.flyerScanEnabled ?? false}
            onValueChange={(v) => handleUpdate({ flyerScanEnabled: v })}
            trackColor={{ false: theme.control, true: theme.primary }}
            thumbColor="#fff"
            accessibilityLabel="Scan store flyers"
          />
        </ListRow>
        <ListRow
          icon={<Feather name="mail" size={22} color={theme.link} />}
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
          icon={<MaterialCommunityIcons name="chart-box-outline" size={24} color={theme.link} />}
          label="Share feedback & diagnostics"
          theme={theme}
          last
        >
          <Switch
            value={diagnosticsConsentOn}
            onValueChange={(v) => {
              void setDiagnosticsConsent(v);
            }}
            trackColor={{ false: theme.control, true: theme.primary }}
            thumbColor="#fff"
            accessibilityLabel="Share feedback & diagnostics"
          />
        </ListRow>
        <Text style={[styles.note, styles.rowNote, { color: theme.secondaryText, borderBottomColor: theme.divider }]}>
          Sends crash reports, screen and button-use diagnostics, and any feedback
          you choose to send. Never item names or list contents.
        </Text>
        <ListRow
          icon={<MaterialCommunityIcons name="shield-check-outline" size={24} color={theme.link} />}
          label="Privacy & your data"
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
        accessibilityLabel="Advanced: backup, prices, server"
        testID="settings-advanced-toggle"
      >
        <Feather name="settings" size={22} color={theme.link} />
        <Text style={[styles.rowLabel, { color: theme.text, flex: 1 }]} numberOfLines={1}>
          Advanced <Text style={[styles.advancedHint, { color: theme.secondaryText }]}>(backup, prices, server)</Text>
        </Text>
        <Feather name={advancedOpen ? 'chevron-up' : 'chevron-down'} size={20} color={theme.text} />
      </TouchableOpacity>
      {advancedOpen && (
        <>
      <View style={[styles.section, { backgroundColor: theme.cardBg }]}>
        <SectionTitle title="Backup" color={theme.title} />
        {keyBackup && keyBackup.provider ? (
          <>
            <ToggleRow
              label={keyBackup.provider === 'google' ? 'Keep my key in my Google account' : 'Keep my key in my Apple account'}
              value={keyBackup.available && keyBackup.enabled}
              onValueChange={handleKeyBackupToggle}
              disabled={!keyBackup.available || keyBackupBusy}
              info={keyBackup.provider === 'google' ? 'keyBackupGoogle' : 'keyBackupApple'}
              theme={theme}
            />
            <Text style={[styles.note, { color: theme.secondaryText }]}>
              {!keyBackup.available
                ? 'Not available on this phone. Use your recovery words instead.'
                : !keyBackup.enabled
                  ? 'Off. Your recovery words are the only way to open your lists on a new phone.'
                  : keyBackup.savedAt !== null
                    ? `Saved ${new Date(keyBackup.savedAt).toLocaleDateString()}`
                    : 'Not saved yet. Keep your recovery words safe until it is.'}
            </Text>
          </>
        ) : null}
        <PageButton label="Show recovery words" kind="secondary" onPress={() => navigation.navigate('Recovery', { mode: 'show' })} />
        <PageButton label="Bring back lists with recovery words" kind="link" onPress={() => navigation.navigate('Recovery', { mode: 'recover' })} />
      </View>

      <View style={[styles.section, { backgroundColor: theme.cardBg }]}>
        <SectionTitle title="Prices and barcodes" color={theme.title} />
        <ToggleRow
          label="Look up prices"
          info="pricingLookups"
          value={pricingOptedIn}
          onValueChange={async (v) => {
            if (!v) {
              setPricingOptedIn(false);
              await handleUpdate({ pricingOptedIn: false });
              return;
            }
            Alert.alert(
              'Look up prices?',
              "PantryRun downloads prices for your postal area and matches your list on this phone. The server gets the first three characters of your postal code, never what's on your list.",
              [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Turn on',
                  onPress: async () => {
                    setPricingOptedIn(true);
                    await handleUpdate({ pricingOptedIn: true });
                  },
                },
              ],
            );
          }}
          theme={theme}
        />
        <ToggleRow
          label="Name scanned barcodes"
          info="barcodeLookups"
          value={settings.barcodeScanningEnabled ?? false}
          onValueChange={(v) => handleUpdate({ barcodeScanningEnabled: v })}
          theme={theme}
        />
        <ToggleRow
          label="Prices from other shoppers"
          info="communityFlyers"
          value={settings.cloudFlyerEnabled ?? false}
          onValueChange={(v) => handleUpdate({ cloudFlyerEnabled: v })}
          theme={theme}
        />
        <ToggleRow
          label="Share prices I scan"
          info="contributeScans"
          value={contributeEnabled}
          onValueChange={async (v) => {
            if (v && !contributeConsentShown) {
              setShowContributeConsent(true);
            } else {
              setContributeEnabled(v);
              await handleUpdate({ contributeEnabled: v });
            }
          }}
          theme={theme}
        />
        <ToggleRow
          label="Prices I add myself"
          info="crowdSourced"
          value={crowdEnabled}
          onValueChange={async (v) => {
            setCrowdEnabled(v);
            await priceRegistry.setAdapterEnabled('crowdsourced', v);
          }}
          theme={theme}
        />
        <PageButton
          label="Clear saved prices"
          kind="link"
          onPress={() => {
            Alert.alert('Clear saved prices?', 'Removes the prices saved on this phone. Your lists are not touched.', [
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
                },
              },
            ]);
          }}
        />
      </View>

      {isPlus && learnedBrands.length > 0 ? (
        <View style={[styles.section, { backgroundColor: theme.cardBg }]}>
          <SectionTitle title="Brands you like" info="brandLearning" color={theme.title} />
          <View style={styles.brands}>
            {learnedBrands.map((b) => (
              <View key={`${b.itemKey}-${b.brand}`} style={[styles.brand, { backgroundColor: theme.chipBg }]}>
                <Text style={[styles.brandText, { color: theme.text }]}>
                  {b.itemKey}: <Text style={{ fontFamily: fonts.bold }}>{b.brand}</Text>
                </Text>
              </View>
            ))}
          </View>
          <PageButton
            label="Forget these brands"
            kind="link"
            onPress={() => {
              Alert.alert('Forget these brands?', 'PantryRun starts learning again from what your family buys next.', [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Forget', style: 'destructive', onPress: () => void clearBrandPreferences() },
              ]);
            }}
          />
        </View>
      ) : null}

      <View style={[styles.section, { backgroundColor: theme.cardBg }]}>
        <SectionTitle title="Server" info="syncServer" color={theme.title} />
        {MANAGED_TIER_ENABLED && (
          <Segmented
            options={[
              { value: 'managed', label: 'PantryRun' },
              { value: 'self_hosted', label: 'My own' },
            ]}
            value={settings.hostingTier as string}
            onChange={handleTierChange}
          />
        )}
        {isSelfHosted ? (
          <View style={styles.serverFields}>
            <SettingsRow
              label="Address"
              value={settings.relayUrl}
              onChangeText={(v) => handleUpdate({ relayUrl: v })}
              placeholder="ws://relay.home.arpa"
              keyboardType="url"
              theme={theme}
            />
            <SettingsRow
              label="Port"
              value={String(settings.relayPort)}
              onChangeText={(v) => handleUpdate({ relayPort: parseInt(v, 10) || 8080 })}
              placeholder="8080"
              keyboardType="numeric"
              theme={theme}
            />
            <SettingsRow
              label="Local AI address"
              info="localAi"
              value={settings.localAiEndpoint}
              onChangeText={(v) => handleUpdate({ localAiEndpoint: v })}
              placeholder="http://localhost:1234"
              keyboardType="url"
              theme={theme}
            />
          </View>
        ) : null}
        <PageButton label="Test connection" kind="link" onPress={handleTestConnection} busy={testingConnection} />
      </View>

      {/* What the free hosted server does and does not see */}
      {!isSelfHosted && (
        <View style={[styles.section, { backgroundColor: theme.cardBg }]}>
          <Text style={[styles.sectionTitle, { color: theme.title }]}>PantryRun server</Text>
          <Text style={[styles.note, { color: theme.secondaryText }]}>
            Your lists are encrypted on this device before they reach our server, so we
            can't read them. The server does see routing details (family, list and device
            IDs, timing and message sizes). It keeps the latest encrypted copy of each list
            so your phones can catch up, and single changes for up to 30 days.
            Flyer photos you choose to upload are not end-to-end encrypted. Prefer your own
            server? Switch to My own above.
          </Text>
        </View>
      )}

      <View style={[styles.section, { backgroundColor: theme.cardBg }]}>
        <Text style={[styles.sectionTitle, { color: theme.title }]}>App fixes and updates</Text>
        <PageButton
          label="Check for updates"
          kind="secondary"
          onPress={async () => {
            // New versions reach Android phones through Google Play.
            if (Platform.OS === 'android') {
              try {
                await Linking.openURL(PLAY_STORE_URL);
              } catch {
                Alert.alert('Could not open Google Play', 'Open the Play Store and search for PantryRun.');
              }
              return;
            }
            const { checkAndPromptForUpdate } = await import('../updates/otaUpdates');
            await checkAndPromptForUpdate({ silent: false });
          }}
        />
        <PageButton label="Send a test notification" kind="link" onPress={sendTest} />
        <SettingsRow label="Device ID" info="deviceId" value={deviceId} theme={theme} />
      </View>

      <View style={[styles.section, { backgroundColor: theme.cardBg }]}>
        <SectionTitle title="Family" info="leaveFamily" color={theme.title} />
        <PageButton label="Sharing and Alexa are on the Family tab" kind="link" onPress={() => navigation.navigate('Family')} />
        <PageButton
          label="Leave this family"
          kind="secondary"
          onPress={() => {
              Alert.alert(
                'Leave this family?',
                "Sharing and backup stop on this phone, and the copy of your family's key in your Apple or Google account is deleted.\n\n" +
                  'The lists already here stay, and everyone else keeps theirs.',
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
                            'You left the family',
                            'The backup copy in your Apple or Google account could not be deleted. Turn off automatic backup under Backup to try again.',
                          );
                          return;
                        }
                        Alert.alert(
                          'You left the family',
                          'You can join a family again any time from the Family tab.',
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
        />
      </View>

        </>
      )}

      {/* ── Delete All Data (store-required deletion path) ── */}
      <View style={[styles.section, { backgroundColor: theme.cardBg }]}>
        <Text style={[styles.sectionTitle, { color: theme.danger }]}>Delete your data</Text>
        <Text style={[styles.note, { color: theme.secondaryText }]}>
          Removes your lists, settings and keys from this phone. Your family's phones keep theirs.{serverCopy.available ? " Delete the server's copy first if you want that gone too." : ''}
        </Text>
        {serverCopy.available ? (
          <PageButton label="Delete the server's copy" kind="secondary" onPress={serverCopy.ask} busy={serverCopy.busy} />
        ) : null}
        <WithInfo info="deleteAll">
          <TouchableOpacity
            style={[styles.deleteButton, { borderColor: theme.danger }]}
            accessibilityRole="button"
            accessibilityLabel="Erase this phone"
            onPress={() => {
              Alert.alert(
                'Erase PantryRun from this phone?',
                'This removes your lists, settings and keys from this phone, and the spare key in your Google or Apple account.\n\nWithout your 12 recovery words or another phone in the family, they can\'t be brought back. We can\'t reset it for you.\n\nYour family\'s phones and the locked copy on the server are not erased.',
                [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Erase',
                    style: 'destructive',
                    onPress: async () => {
                      try {
                        const { deleteAllLocalData } = await import('../services/dataWipe');
                        const result = await deleteAllLocalData();
                        const failed = Object.keys(result.errors);
                        if (failed.length === 0) {
                          Alert.alert(
                            'Deleted from this phone',
                            'Close PantryRun and open it again to start fresh. The phone\'s secure storage may still hold old key entries we can\'t see. Copies on your family\'s phones and the server were not erased.',
                          );
                        } else {
                          Alert.alert(
                            'Not everything was deleted',
                            `Some data or keys may still be on this phone (${failed.join(', ')}). Close PantryRun, open it again and try once more.`,
                          );
                        }
                      } catch (err) {
                        console.error('[SettingsScreen:DeleteAll]', err);
                        Alert.alert("Couldn't delete your data", 'Please try again.' + SUPPORT_HINT);
                      }
                    },
                  },
                ],
              );
            }}
          >
            <Text style={[styles.deleteText, { color: theme.danger }]}>Erase this phone</Text>
          </TouchableOpacity>
        </WithInfo>
      </View>

      {/* ── Version & OTA Info Footer ───────────────────────────────── */}
      <TouchableOpacity
        style={styles.versionFooter}
        testID="settings-version-footer"
        activeOpacity={0.7}
        onPress={() => setShowBuild((shown) => !shown)}
        accessibilityRole="button"
        accessibilityHint="Shows build details"
      >
        <Text style={[styles.versionFooterPrimary, { color: theme.secondaryText }]}>
          {showBuild && buildVersion ? `PantryRun ${appVersion} (${buildVersion})` : `PantryRun ${appVersion}`}
        </Text>
        {showBuild && otaFooterDetail ? (
          <Text style={[styles.versionFooterDetail, { color: theme.secondaryText }]}>
            {otaFooterDetail}
          </Text>
        ) : null}
      </TouchableOpacity>

      <View style={styles.bottomSpacer} />

      {/* ── Contribute Consent Modal ──────────────────────────────── */}
      <ContributeConsentModal
        visible={showContributeConsent}
        onConfirm={async (granularity) => {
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
      />
    </FormScrollView>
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
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    marginTop: 12,
    fontFamily: fonts.regular,
    fontSize: 16,
    color: '#666',
  },
  section: {
    marginHorizontal: 16,
    marginBottom: 12,
    borderRadius: 20,
    padding: 16,
  },
  groupLabel: {
    fontSize: 17,
    fontFamily: fonts.semibold,
    marginHorizontal: 26,
    marginTop: 4,
    marginBottom: 8,
  },
  advancedHint: { fontFamily: fonts.regular, fontSize: 15 },
  sectionTitle: { fontSize: 19, lineHeight: 25, fontFamily: fonts.bold, marginBottom: 8 },
  settingsRow: {
    marginBottom: 12,
  },
  settingsLabel: { fontFamily: fonts.semibold, fontSize: 15 },
  settingsInput: {
    minHeight: 48,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontFamily: fonts.regular,
    fontSize: 16,
  },
  settingsValue: { fontSize: 13, fontFamily: 'monospace' },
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
    minHeight: 52,
    gap: 12,
  },
  toggleLabel: { fontFamily: fonts.semibold, fontSize: 16, lineHeight: 21, flexShrink: 1 },
  disabled: {
    opacity: 0.4,
  },
  bottomSpacer: {
    height: 40,
  },
  note: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, marginBottom: 8 },
  // The line under a row's note, where the row's own line would be.
  rowNote: { marginBottom: 0, paddingBottom: 14, borderBottomWidth: StyleSheet.hairlineWidth * 2 },
  sectionTitleRow: { marginBottom: 8, minHeight: 32 },
  serverFields: { marginTop: 14 },
  brands: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 4 },
  brand: { borderRadius: 14, paddingHorizontal: 12, paddingVertical: 6 },
  brandText: { fontFamily: fonts.regular, fontSize: 15 },
  deleteButton: { minHeight: 52, borderRadius: 26, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  deleteText: { fontFamily: fonts.bold, fontSize: 17 },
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
