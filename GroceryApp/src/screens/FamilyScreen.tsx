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
  ActivityIndicator,
} from 'react-native';
import { Alert } from '../components/dialog/dialogStore';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import type { RootStackParamList } from '../navigation/deepLinks';
import { pickShopList } from '../navigation/pickShopList';
import BottomTabBar, { type TabName } from '../components/BottomTabBar';
import InfoButton from '../components/InfoButton';
import ScreenHeader from '../components/ScreenHeader';
import QRCode from '../components/QRCode';
import { useActiveTheme } from '../state/useThemeStore';
import { useFamilyStore } from '../state/useFamilyStore';
import { useListStore } from '../state/useListStore';
import { themeColors } from '../components/groceryTheme';
import { useFamilyInvite } from '../hooks/useFamilyInvite';
import { useGoogleHomeLink, VOICE_ASSISTANT_LINKING_ENABLED } from '../hooks/useGoogleHomeLink';
import { getFamilyId } from '../identity/family';
import { resolveFamilyView } from '../identity/familyMembersModel';
import type { FamilyMember } from '../types';
import type { KeyBackupStatus } from '../identity/keyBackup';
import { isFamilyKeyBackedUp } from '../navigation/shouldShowWelcome';
import { fonts } from '../components/typography';

type Props = NativeStackScreenProps<RootStackParamList, 'Family'>;

/** Initials avatars cycle through the mockup's member colours. */
const AVATAR_COLORS = ['#3E7B4F', '#F97362', '#8B3FD9', '#2563EB', '#D97706'];

export default function FamilyScreen({ navigation }: Props) {
  const activeTheme = useActiveTheme();
  const isDark = activeTheme === 'dark';
  const theme = isDark ? themeColors.dark : themeColors.light;

  const lists = useListStore((s) => s.lists);
  const members = useFamilyStore((s) => s.members);
  const activeMemberId = useFamilyStore((s) => s.activeMemberId);
  const [inFamily, setInFamily] = useState<boolean | null>(null);
  const [familyId, setFamilyIdState] = useState<string | null>(null);
  const [myName, setMyName] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [editingName, setEditingName] = useState(false);
  const [savingName, setSavingName] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);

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

  // Announce this phone and load everyone's record from the E2EE family doc,
  // now and whenever the tab comes back into view.
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const id = await getFamilyId();
        if (!active) return;
        setFamilyIdState(id);
        setInFamily(id !== null);
        const { refreshFamilyMembers, getMyDisplayName } = await import('../identity/familyMembers');
        await refreshFamilyMembers();
        const name = await getMyDisplayName();
        if (active) setMyName(name);
      } catch {
        if (active) setInFamily((prev) => prev ?? false);
      }
    };
    void refresh();
    const unsubscribeFocus = navigation.addListener('focus', () => void refresh());
    return () => {
      active = false;
      unsubscribeFocus();
    };
  }, [navigation]);

  const saveName = useCallback(async () => {
    setSavingName(true);
    try {
      const { setMyDisplayName } = await import('../identity/familyMembers');
      const saved = await setMyDisplayName(nameDraft);
      setMyName(saved);
      setEditingName(false);
    } catch {
      Alert.alert("Couldn't save your name", 'Please try again.');
    } finally {
      setSavingName(false);
    }
  }, [nameDraft]);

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

  const view = resolveFamilyView(Object.values(members), activeMemberId, familyId);
  const hasOthers = view.others.length > 0;
  const joinedLabel = (m: FamilyMember) =>
    m.joinedAt ? `Joined ${new Date(m.joinedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : null;

  const card = [styles.card, { backgroundColor: theme.cardBg }];
  const cardTitle = [styles.cardTitle, { color: theme.text }];
  const body = [styles.body, { color: theme.secondaryText }];
  const primaryBtn = [styles.btn, { backgroundColor: theme.primary }];
  const outlineBtn = [styles.btn, styles.btnOutline, { borderColor: theme.primary }];

  return (
    <View style={[styles.container, { backgroundColor: theme.bg }]}>
      <ScreenHeader
        title="Family"
        actions={[{ icon: 'settings-outline', label: 'Settings', onPress: () => navigation.navigate('Settings') }]}
      />

      <ScrollView contentContainerStyle={styles.content}>
        {/* ── Who's in (mockup s5: one card of member rows) ── */}
        <View style={card} accessibilityLabel="Who's in">
          {inFamily === null ? (
            <ActivityIndicator color={theme.primary} style={{ paddingVertical: 16 }} />
          ) : !inFamily ? (
            <Text style={[...body, styles.cardPad]}>This phone is not in a family yet. Add someone below or join one.</Text>
          ) : (
            <>
              {hasOthers && !view.iAmOwner && view.owner ? (
                <Text style={[styles.familyOf, { color: theme.text }]}>
                  {`You're in ${view.owner.displayName}'s family`}
                </Text>
              ) : null}

              {(hasOthers
                ? view.iAmOwner && view.self
                  ? [view.self, ...view.others]
                  : view.all
                : view.self
                  ? [view.self]
                  : []
              ).map((m, i, arr) => {
                const isSelf = m.id === activeMemberId;
                const isOwner = !view.iAmOwner && view.owner?.id === m.id;
                const sub = isSelf
                  ? hasOthers
                    ? 'This phone'
                    : 'This phone · no one else has joined yet'
                  : m.nameIsSet === false
                    ? 'Name not set yet'
                    : isOwner
                      ? 'Started the family'
                      : joinedLabel(m);
                return (
                  <View
                    key={m.id}
                    style={[
                      styles.memberRow,
                      i < arr.length - 1 && { borderBottomWidth: 1, borderBottomColor: theme.divider },
                    ]}
                  >
                    <View style={[styles.avatar, { backgroundColor: AVATAR_COLORS[i % AVATAR_COLORS.length] }]}>
                      <Text style={styles.avatarText}>{(m.displayName || '?').charAt(0).toUpperCase()}</Text>
                    </View>
                    <View style={styles.flex}>
                      <Text style={[styles.memberName, { color: theme.text }]} numberOfLines={1}>
                        {isSelf ? `${m.displayName} (you)` : m.displayName}
                      </Text>
                      {sub ? (
                        <View style={styles.row}>
                          {!isSelf && m.nameIsSet !== false ? (
                            <Ionicons name="checkmark-circle" size={18} color={theme.primary} style={{ marginRight: 4 }} />
                          ) : null}
                          <Text style={[styles.memberSub, { color: theme.secondaryText }]} numberOfLines={1}>
                            {sub}
                          </Text>
                        </View>
                      ) : null}
                    </View>
                  </View>
                );
              })}

              {!hasOthers ? (
                <Text style={[styles.memberSub, styles.cardPad, { color: theme.secondaryText }]}>
                  If someone already joined, they'll appear here once their phone has the latest PantryRun update and opens the app.
                </Text>
              ) : null}

              {/* ── Your name ── */}
              {myName && !editingName ? (
                <View style={[styles.row, styles.nameRow]}>
                  <Text style={[styles.memberSub, styles.flex, { color: theme.secondaryText }]}>
                    {`Your family sees you as ${myName}`}
                  </Text>
                  <TouchableOpacity
                    style={styles.linkBtn}
                    onPress={() => {
                      setNameDraft(myName);
                      setEditingName(true);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Edit your name"
                  >
                    <Text style={[styles.linkText, { color: theme.primary }]}>Edit</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <View style={[styles.nameRow, styles.cardPad]}>
                  <Text style={[styles.step, { color: theme.text }]}>What should your family call you?</Text>
                  <TextInput
                    style={[
                      styles.input,
                      { color: theme.text, borderColor: theme.border, backgroundColor: theme.inputBg },
                    ]}
                    value={nameDraft}
                    onChangeText={setNameDraft}
                    placeholder="Your name"
                    placeholderTextColor={theme.secondaryText}
                    autoCapitalize="words"
                    maxLength={40}
                    returnKeyType="done"
                    onSubmitEditing={() => void saveName()}
                    accessibilityLabel="Your name"
                  />
                  <TouchableOpacity
                    style={[...primaryBtn, (!nameDraft.trim() || savingName) && styles.btnDisabled]}
                    onPress={() => void saveName()}
                    disabled={!nameDraft.trim() || savingName}
                    accessibilityRole="button"
                  >
                    <Text style={styles.btnText}>Save name</Text>
                  </TouchableOpacity>
                  <Text style={[styles.memberSub, { color: theme.secondaryText }]}>
                    Only your family can see this — it's end-to-end encrypted.
                  </Text>
                </View>
              )}
            </>
          )}
        </View>

        {/* ── Add someone ── */}
        <View style={[...card, styles.cardPad]}>
          <View style={[styles.row, { marginBottom: 14 }]}>
            <Ionicons name="person-add" size={28} color={theme.primary} style={{ marginRight: 12 }} />
            <Text style={[...cardTitle, { marginBottom: 0 }]}>Add someone</Text>
          </View>

          {invite.hasInvite && invite.showFamilyQr ? (
            <View style={styles.qrBlock}>
              <View style={styles.row}>
                <Text style={[styles.body, styles.flex, { color: theme.secondaryText, marginBottom: 0 }]}>
                  Scan in PantryRun → Family → Join a family
                </Text>
                <InfoButton helpKey="familyQr" />
              </View>
              <View style={{ marginTop: 12, alignItems: 'center' }}>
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
            </View>
          ) : (
            <View style={styles.addRow}>
              <TouchableOpacity
                style={[styles.addBtn, { backgroundColor: theme.primary }]}
                onPress={async () => {
                  if (!invite.hasInvite && !(await invite.generateInvite({ quiet: true }))) return;
                  invite.revealFamilyQr();
                }}
                accessibilityRole="button"
                accessibilityLabel="Show family QR code"
              >
                <Ionicons name="qr-code-outline" size={28} color="#fff" />
                <Text style={styles.addBtnText}>{'Show QR code\n(in person)'}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.addBtn, { backgroundColor: theme.coral }]}
                onPress={async () => {
                  if (invite.hasInvite) {
                    await invite.shareInviteLink();
                    return;
                  }
                  const token = await invite.generateInvite({ quiet: true });
                  if (token) await invite.shareInviteLink(token);
                }}
                accessibilityRole="button"
                accessibilityLabel="Send invite link"
              >
                <Ionicons name="share-social-outline" size={28} color="#fff" />
                <Text style={styles.addBtnText}>{'Send invite\nlink'}</Text>
              </TouchableOpacity>
            </View>
          )}

          <View style={[styles.row, { marginTop: 10 }]}>
            <Ionicons name="information-circle-outline" size={18} color={theme.secondaryText} style={{ marginRight: 6 }} />
            <Text style={[styles.memberSub, styles.flex, { color: theme.secondaryText }]}>
              Only show the QR code to people you trust.
            </Text>
            <InfoButton helpKey="shareInvite" />
          </View>

          <View style={[styles.row, styles.secondaryLinks]}>
            <TouchableOpacity
              style={styles.linkBtn}
              onPress={() => navigation.navigate('Pairing')}
              accessibilityRole="button"
              accessibilityLabel="Join a family (scan QR or paste invite)"
            >
              <Text style={[styles.linkText, { color: theme.primary }]}>Join a family</Text>
            </TouchableOpacity>
            <InfoButton helpKey="joinFamily" />
            {invite.hasInvite ? (
              <TouchableOpacity
                style={[styles.linkBtn, { marginLeft: 'auto' }]}
                onPress={() => void invite.generateInvite()}
                accessibilityRole="button"
              >
                <Text style={[styles.linkText, { color: theme.primary }]}>Make a new invite</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        </View>

        {/* ── Google Home ── */}
        {VOICE_ASSISTANT_LINKING_ENABLED && (
          <View style={[...card, styles.cardPad]}>
            <View style={styles.row}>
              <View style={[styles.featureIcon, { backgroundColor: theme.inputBg }]}>
                <MaterialCommunityIcons name="speaker" size={34} color={theme.secondaryText} />
              </View>
              <View style={styles.flex}>
                <View style={styles.row}>
                  <Text style={[...cardTitle, { marginBottom: 0, fontSize: 19 }]}>Google Home</Text>
                  <InfoButton helpKey="googleHome" />
                </View>
                <Text style={[styles.memberSub, { color: theme.secondaryText }]}>
                  Link Google Home or Home Assistant to PantryRun.
                </Text>
              </View>
              <TouchableOpacity
                style={[styles.smallBtn, { backgroundColor: theme.primary }]}
                onPress={() => setVoiceOpen((v) => !v)}
                accessibilityRole="button"
                accessibilityState={{ expanded: voiceOpen }}
                accessibilityLabel="Connect Google Home"
              >
                <Text style={styles.smallBtnText}>{voiceOpen ? 'Close' : 'Connect'}</Text>
              </TouchableOpacity>
            </View>

            {voiceOpen && (
              <View style={{ marginTop: 12 }}>
                <Text style={body}>
                  Google Home links in two steps. Note: Google speakers can't add items to non-Google list apps yet, so “add milk to PantryRun” won't work on a speaker even after linking.
                </Text>

                <Text style={[styles.step, { color: theme.text }]}>Step 1 · Link PantryRun in Google Home</Text>
                <Text style={body}>
                  In Google Home tap + → Works with Google, search PantryRun and pick it. A PantryRun page opens with a code and an Open PantryRun button.
                </Text>
                <TouchableOpacity
                  style={outlineBtn}
                  onPress={() => void voice.handleOpenGoogleHome()}
                  accessibilityRole="button"
                >
                  <Text style={[styles.btnText, { color: theme.primary }]}>Open Google Home app</Text>
                </TouchableOpacity>

                <Text style={[styles.step, { color: theme.text }]}>Step 2 · Tap Open PantryRun, or type the code here</Text>
                <Text style={body}>
                  Using Home Assistant? Skip step 1 and type the code Home Assistant shows you.
                </Text>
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
                    <Text style={styles.btnText}>Link</Text>
                  )}
                </TouchableOpacity>
              </View>
            )}
          </View>
        )}

        {/* ── Keep your lists safe ── */}
        <View style={[...card, styles.cardPad]}>
          <View style={styles.row}>
            <View style={styles.shieldIcon}>
              <MaterialCommunityIcons name="shield-lock-outline" size={40} color={theme.primary} />
            </View>
            <View style={styles.flex}>
              <View style={styles.row}>
                <Text
                  style={[...cardTitle, { marginBottom: 0, fontSize: 18, flexShrink: 1 }]}
                  numberOfLines={2}
                >
                  Keep your lists safe
                </Text>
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
                <Text style={[styles.backedUp, { color: theme.text }]} accessibilityRole="text">
                  {`Backed up to your ${backup?.provider === 'google' ? 'Google account' : 'Apple account'} ✓`}
                </Text>
              ) : (
                <Text style={[styles.memberSub, { color: theme.secondaryText, fontSize: 14, lineHeight: 19 }]}>
                  Back up your family and lists with recovery words, so you can always get back in.
                </Text>
              )}
            </View>
            {!backedUp ? (
              <TouchableOpacity
                style={[styles.smallBtn, { backgroundColor: theme.primary }]}
                onPress={() => navigation.navigate('Recovery', { mode: 'show' })}
                accessibilityRole="button"
                accessibilityLabel="Save recovery words"
              >
                <Text style={[styles.smallBtnText, { textAlign: 'center', fontSize: 15 }]}>{'Save\nrecovery words'}</Text>
              </TouchableOpacity>
            ) : null}
          </View>
          {backedUp ? (
            <>
              <Text style={[...body, { marginTop: 8, marginBottom: 0 }]}>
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
          ) : null}
        </View>
      </ScrollView>

      <BottomTabBar activeTab="family" onTabPress={handleTabPress} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 16, paddingBottom: 32, gap: 14 },
  card: {
    borderRadius: 22,
    paddingHorizontal: 18,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 1,
  },
  cardPad: { paddingVertical: 16 },
  cardTitle: { fontSize: 22, fontFamily: fonts.bold, marginBottom: 8 },
  body: { fontFamily: fonts.regular, fontSize: 17, lineHeight: 24, marginBottom: 12 },
  step: { fontSize: 17, fontFamily: fonts.bold, marginTop: 8, marginBottom: 6 },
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
  btnText: { color: '#fff', fontSize: 17, fontFamily: fonts.bold, textAlign: 'center' },
  addRow: { flexDirection: 'row', gap: 12 },
  // Icon above the label: side by side, the label ran past the button's
  // edge on narrow phones and with larger system text.
  addBtn: {
    flex: 1,
    minHeight: 96,
    borderRadius: 16,
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    paddingVertical: 12,
    gap: 6,
  },
  addBtnText: {
    color: '#fff',
    fontSize: 16,
    lineHeight: 21,
    fontFamily: fonts.bold,
    textAlign: 'center',
    flexShrink: 1,
  },
  smallBtn: {
    minHeight: 48,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 10,
  },
  smallBtnText: { color: '#fff', fontSize: 16, lineHeight: 20, fontFamily: fonts.bold },
  featureIcon: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center', marginRight: 14 },
  shieldIcon: { width: 44, alignItems: 'center', marginRight: 10 },
  secondaryLinks: { marginTop: 4 },
  backedUp: { fontSize: 16, fontFamily: fonts.bold, marginTop: 4 },
  linkBtn: { minHeight: 48, justifyContent: 'center' },
  linkText: { fontSize: 16, fontFamily: fonts.bold, textDecorationLine: 'underline' },
  qrBlock: { alignItems: 'stretch', marginTop: 4 },
  input: {
    minHeight: 52,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    fontFamily: fonts.regular,
    fontSize: 17,
    marginBottom: 8,
  },
  memberRow: { flexDirection: 'row', alignItems: 'center', minHeight: 92, paddingVertical: 12 },
  memberSub: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 20 },
  familyOf: { fontFamily: fonts.bold, fontSize: 17, paddingTop: 16 },
  nameRow: { marginTop: 4 },
  avatar: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 16,
  },
  avatarText: { color: '#fff', fontSize: 26, fontFamily: fonts.bold },
  memberName: { fontSize: 20, fontFamily: fonts.bold },
});
