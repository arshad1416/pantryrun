/**
 * Family — one place for who is in, how to add someone, Google Home and
 * recovery words. The invite QR shows only when tapped, with a trust warning.
 *
 * The invite and Google Home logic lives in src/hooks (moved out of Settings).
 */

import { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import type { RootStackParamList } from '../navigation/deepLinks';
import { pickShopList } from '../navigation/pickShopList';
import BottomTabBar, { type TabName } from '../components/BottomTabBar';
import InfoButton from '../components/InfoButton';
import QRCode from '../components/QRCode';
import { useActiveTheme } from '../state/useThemeStore';
import { useFamilyStore } from '../state/useFamilyStore';
import { useListStore } from '../state/useListStore';
import { themeColors } from '../components/groceryTheme';
import { useFamilyInvite } from '../hooks/useFamilyInvite';
import { useGoogleHomeLink, VOICE_ASSISTANT_LINKING_ENABLED } from '../hooks/useGoogleHomeLink';
import { getFamilyId } from '../identity/family';
import type { KeyBackupStatus } from '../identity/keyBackup';
import { isFamilyKeyBackedUp } from '../navigation/shouldShowWelcome';

type Props = NativeStackScreenProps<RootStackParamList, 'Family'>;

export default function FamilyScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
  const activeTheme = useActiveTheme();
  const isDark = activeTheme === 'dark';
  const theme = isDark ? themeColors.dark : themeColors.light;

  const lists = useListStore((s) => s.lists);
  const members = useFamilyStore((s) => s.members);
  const activeMemberId = useFamilyStore((s) => s.activeMemberId);
  const loadMembers = useFamilyStore((s) => s.loadMembers);
  const [inFamily, setInFamily] = useState<boolean | null>(null);

  // Automatic backup of the family key to the phone's Apple / Google account.
  const [backup, setBackup] = useState<KeyBackupStatus | null>(null);
  useEffect(() => {
    let alive = true;
    let unsubscribe: (() => void) | undefined;
    const refresh = async () => {
      try {
        const { getKeyBackupStatus } = await import('../identity/keyBackup');
        const status = await getKeyBackupStatus();
        if (alive) setBackup(status);
      } catch {
        if (alive) setBackup(null);
      }
    };
    refresh();
    import('../identity/keyBackup')
      .then(({ onKeyBackupStatusChange }) => {
        if (alive) unsubscribe = onKeyBackupStatusChange(refresh);
      })
      .catch(() => {});
    const unsubscribeFocus = navigation.addListener('focus', refresh);
    return () => {
      alive = false;
      unsubscribe?.();
      unsubscribeFocus();
    };
  }, [navigation]);
  const backedUp =
    !!backup &&
    backup.available &&
    isFamilyKeyBackedUp({ backupEnabled: backup.enabled, savedAt: backup.savedAt });

  const invite = useFamilyInvite();
  const voice = useGoogleHomeLink();

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const familyId = await getFamilyId();
        if (!active) return;
        setInFamily(familyId !== null);
        if (familyId) await loadMembers(familyId);
      } catch {
        if (active) setInFamily(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [loadMembers]);

  const handleTabPress = useCallback(
    (tab: TabName) => {
      if (tab === 'lists') {
        navigation.navigate('Home');
      } else if (tab === 'shop') {
        const list = pickShopList(lists);
        if (list) {
          navigation.navigate('GroceryList', { listId: list.id, initialTab: 'shop' });
        } else {
          Alert.alert(
            'Make a list first',
            'Shop plans your trip for a list. Create a grocery list, then tap Shop to plan the run.',
          );
        }
      }
      // 'family': already here.
    },
    [navigation, lists],
  );

  const memberList = Object.values(members).filter((m) => !m.isDeleted);

  const card = [styles.card, { backgroundColor: theme.cardBg, borderColor: theme.border }];
  const cardTitle = [styles.cardTitle, { color: theme.text }];
  const body = [styles.body, { color: theme.secondaryText }];
  const primaryBtn = [styles.btn, { backgroundColor: theme.primary }];
  const outlineBtn = [styles.btn, styles.btnOutline, { borderColor: theme.primary }];

  return (
    <View style={[styles.container, { backgroundColor: theme.bg }]}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <Text style={[styles.title, { color: theme.text }]}>Family</Text>
        <TouchableOpacity
          onPress={() => navigation.navigate('Settings')}
          style={[styles.iconBtn, { backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : '#F5F0E8' }]}
          accessibilityRole="button"
          accessibilityLabel="Settings"
        >
          <Ionicons name="settings-outline" size={22} color={theme.text} />
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {/* ── Who's in ── */}
        <View style={card}>
          <Text style={cardTitle}>Who's in</Text>
          {memberList.length > 0 ? (
            memberList.map((m) => (
              <View key={m.id} style={styles.memberRow}>
                <View style={[styles.avatar, { backgroundColor: theme.primary }]}>
                  <Text style={styles.avatarText}>{(m.displayName || '?').charAt(0).toUpperCase()}</Text>
                </View>
                <Text style={[styles.memberName, { color: theme.text }]}>{m.displayName}</Text>
                {m.id === activeMemberId ? (
                  <Text style={[styles.thisPhone, { color: theme.primary }]}>This phone</Text>
                ) : null}
              </View>
            ))
          ) : inFamily === null ? (
            <ActivityIndicator color={theme.primary} />
          ) : (
            <Text style={body}>
              {inFamily
                ? 'This phone is set up. No one else has joined yet — add someone below.'
                : 'This phone is not in a family yet. Add someone below or join one.'}
            </Text>
          )}
        </View>

        {/* ── Add someone ── */}
        <View style={card}>
          <Text style={cardTitle}>Add someone</Text>
          <Text style={body}>
            {invite.isSelfHosted
              ? 'Make an invite QR or link so family members can join your own server, or join an existing family.'
              : 'Make an invite QR or link so family members can join your shared lists, or join an existing family.'}
          </Text>
          <TouchableOpacity
            style={primaryBtn}
            onPress={() => void invite.generateInvite()}
            accessibilityRole="button"
          >
            <Text style={styles.btnText}>
              {invite.hasInvite ? 'Make a new invite' : 'Make an invite'}
            </Text>
          </TouchableOpacity>

          {invite.hasInvite && (
            <View style={styles.qrBlock}>
              {invite.showFamilyQr ? (
                <>
                  <View style={styles.row}>
                    <Text style={[styles.body, { color: theme.secondaryText, marginBottom: 0 }]}>
                      Scan in PantryRun → Family → Join a family
                    </Text>
                    <InfoButton helpKey="familyQr" />
                  </View>
                  <View style={{ marginTop: 12 }}>
                    <QRCode data={invite.qrData} size={220} testID="pairing-qr-code" />
                  </View>
                  <TouchableOpacity
                    style={outlineBtn}
                    onPress={invite.hideFamilyQr}
                    accessibilityRole="button"
                    accessibilityLabel="Hide family QR code"
                  >
                    <Text style={[styles.btnText, { color: theme.primary }]}>Hide</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <View style={styles.row}>
                  <TouchableOpacity
                    style={[...primaryBtn, styles.flex]}
                    onPress={invite.revealFamilyQr}
                    accessibilityRole="button"
                    accessibilityLabel="Show family QR code"
                  >
                    <Text style={styles.btnText}>Show QR code</Text>
                  </TouchableOpacity>
                  <InfoButton helpKey="familyQr" />
                </View>
              )}
              <View style={styles.row}>
                <TouchableOpacity
                  style={[...outlineBtn, styles.flex]}
                  onPress={() => void invite.shareInviteLink()}
                  accessibilityRole="button"
                >
                  <Text style={[styles.btnText, { color: theme.primary }]}>Share invite link</Text>
                </TouchableOpacity>
                <InfoButton helpKey="shareInvite" />
              </View>
            </View>
          )}

          <View style={styles.row}>
            <TouchableOpacity
              style={[...outlineBtn, styles.flex]}
              onPress={() => navigation.navigate('Pairing')}
              accessibilityRole="button"
            >
              <Text style={[styles.btnText, { color: theme.primary }]}>
                Join a family (scan QR or paste invite)
              </Text>
            </TouchableOpacity>
            <InfoButton helpKey="joinFamily" />
          </View>
        </View>

        {/* ── Google Home ── */}
        {VOICE_ASSISTANT_LINKING_ENABLED && (
          <View style={card}>
            <View style={styles.row}>
              <Text style={[...cardTitle, { marginBottom: 0 }]}>Google Home</Text>
              <InfoButton helpKey="googleHome" />
            </View>
            <Text style={[...body, { marginTop: 8 }]}>
              On Android, say “Hey Google, add milk to PantryRun” anytime — it works right away with zero setup. To add items from a Google Home / Nest speaker, follow the 2 steps below:
            </Text>

            <Text style={[styles.step, { color: theme.text }]}>Step 1 · Get your pairing code in Google Home</Text>
            <Text style={body}>
              Open Google Home → + Add → Works with Google → PantryRun to generate a temporary pairing code.
            </Text>
            <TouchableOpacity
              style={outlineBtn}
              onPress={() => void voice.handleOpenGoogleHome()}
              accessibilityRole="button"
            >
              <Text style={[styles.btnText, { color: theme.primary }]}>Open Google Home app</Text>
            </TouchableOpacity>

            <Text style={[styles.step, { color: theme.text }]}>Step 2 · Link your encrypted family list</Text>
            <Text style={body}>
              Privacy: cloud voice linking seals a copy of your family key for the voice assistant so it can decrypt and append items. Your server still cannot read your lists.
            </Text>
            <TextInput
              style={[
                styles.input,
                { color: theme.text, borderColor: theme.border, backgroundColor: theme.inputBg },
              ]}
              value={voice.voicePairingCode}
              onChangeText={voice.setVoicePairingCode}
              placeholder="Enter pairing code"
              placeholderTextColor={theme.secondaryText}
              autoCapitalize="characters"
              autoCorrect={false}
              accessibilityLabel="Pairing code"
            />
            <TouchableOpacity
              style={[
                ...primaryBtn,
                (voice.voicePairingCode.length < 6 || voice.linkingVoice) && styles.btnDisabled,
              ]}
              onPress={voice.handleLinkVoice}
              disabled={voice.voicePairingCode.length < 6 || voice.linkingVoice}
              accessibilityRole="button"
            >
              {voice.linkingVoice ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <Text style={styles.btnText}>Link Google Home</Text>
              )}
            </TouchableOpacity>
          </View>
        )}

        {/* ── Keep your lists safe ── */}
        <View style={card}>
          <View style={styles.row}>
            <Text style={[...cardTitle, { marginBottom: 0 }]}>Keep your lists safe</Text>
            <InfoButton
              helpKey={
                backedUp
                  ? backup?.provider === 'google'
                    ? 'keyBackupGoogle'
                    : 'keyBackupApple'
                  : 'recoveryWords'
              }
            />
          </View>
          {backedUp ? (
            <>
              <Text style={[styles.backedUp, { color: theme.text }]} accessibilityRole="text">
                {`Backed up to your ${backup?.provider === 'google' ? 'Google account' : 'Apple account'} \u2713`}
              </Text>
              <Text style={body}>
                {`On a new phone, sign in to the same ${backup?.provider === 'google' ? 'Google account' : 'Apple account'} and PantryRun will offer to bring your lists back.`}
              </Text>
              <TouchableOpacity
                style={styles.linkBtn}
                onPress={() => navigation.navigate('Recovery', { mode: 'show' })}
                accessibilityRole="button"
                accessibilityLabel="Show recovery words"
              >
                <Text style={[styles.linkText, { color: theme.primary }]}>Show recovery words</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <Text style={[...body, { marginTop: 8 }]}>
                Recovery words are 12 words that bring your lists back if you lose this phone. Write them on paper and keep them private.
              </Text>
              <TouchableOpacity
                style={primaryBtn}
                onPress={() => navigation.navigate('Recovery', { mode: 'show' })}
                accessibilityRole="button"
              >
                <Text style={styles.btnText}>🔐 Show my recovery words</Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      </ScrollView>

      <BottomTabBar activeTab="family" onTabPress={handleTabPress} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 8,
  },
  title: { fontSize: 28, fontWeight: '800' },
  iconBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: { padding: 16, paddingBottom: 32, gap: 16 },
  card: { borderRadius: 20, borderWidth: 1, padding: 18 },
  cardTitle: { fontSize: 20, fontWeight: '700', marginBottom: 8 },
  body: { fontSize: 17, lineHeight: 24, marginBottom: 12 },
  step: { fontSize: 17, fontWeight: '700', marginTop: 8, marginBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1 },
  btn: {
    minHeight: 52,
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
    marginBottom: 8,
  },
  btnOutline: { backgroundColor: 'transparent', borderWidth: 1.5 },
  btnDisabled: { opacity: 0.5 },
  btnText: { color: '#fff', fontSize: 17, fontWeight: '700', textAlign: 'center' },
  backedUp: { fontSize: 17, fontWeight: '700', marginTop: 8, marginBottom: 6 },
  linkBtn: { minHeight: 48, justifyContent: 'center' },
  linkText: { fontSize: 17, fontWeight: '700', textDecorationLine: 'underline' },
  qrBlock: { alignItems: 'stretch', marginTop: 4 },
  input: {
    minHeight: 52,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    fontSize: 17,
    marginBottom: 8,
  },
  memberRow: { flexDirection: 'row', alignItems: 'center', minHeight: 52 },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  avatarText: { color: '#fff', fontSize: 18, fontWeight: '700' },
  memberName: { fontSize: 17, fontWeight: '600', flex: 1 },
  thisPhone: { fontSize: 15, fontWeight: '600' },
});
