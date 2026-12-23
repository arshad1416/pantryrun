/**
 * Family — one place for who is in, how to add someone, voice-assistant
 * linking and recovery words. The invite QR shows only when tapped, with a
 * trust warning.
 *
 * The invite and voice-assistant logic lives in src/hooks (moved out of
 * Settings).
 */

import { useCallback, useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  useWindowDimensions,
} from 'react-native';
import { Alert } from '../components/dialog/dialogStore';
import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import type { RootStackParamList } from '../navigation/deepLinks';
import { pickShopList } from '../navigation/pickShopList';
import BottomTabBar, { type TabName } from '../components/BottomTabBar';
import InfoButton from '../components/InfoButton';
import FormScrollView from '../components/FormScrollView';
import ScreenHeader from '../components/ScreenHeader';
import QRCode from '../components/QRCode';
import { useActiveTheme } from '../state/useThemeStore';
import { useFamilyStore } from '../state/useFamilyStore';
import { useListStore } from '../state/useListStore';
import { themeColors } from '../components/groceryTheme';
import { useListBackup } from '../hooks/useListBackup';
import { useFamilyInvite } from '../hooks/useFamilyInvite';
import { useVoiceAssistantLink, VOICE_ASSISTANT_LINKING_ENABLED } from '../hooks/useVoiceAssistantLink';
import { getFamilyId } from '../identity/family';
import { resolveFamilyView } from '../identity/familyMembersModel';
import type { FamilyMember } from '../types';
import { howToGetListsBack } from '../identity/listBackupStatus';
import { memberColor } from '../utils/memberColor';
import { fonts } from '../components/typography';

type Props = NativeStackScreenProps<RootStackParamList, 'Family'>;

/** Initials avatars cycle through the mockup's member colours. */

export default function FamilyScreen({ navigation }: Props) {
  const activeTheme = useActiveTheme();
  // As wide as the card allows: bigger squares scan from further away.
  const qrSize = Math.min(useWindowDimensions().width - 100, 320);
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

  // Whether these lists would come back on a new phone.
  const backup = useListBackup();
  const refreshBackup = backup.refresh;
  useEffect(
    () => navigation.addListener('focus', () => void refreshBackup().catch(() => {})),
    [navigation, refreshBackup],
  );
  const listsBackedUp = backup.status?.lists === 'on';
  const account = backup.status?.account ?? null;

  const invite = useFamilyInvite();
  const voice = useVoiceAssistantLink();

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

  const saveName = useCallback(async (typed: string = nameDraft) => {
    if (!typed.trim()) return;
    setSavingName(true);
    try {
      const { setMyDisplayName } = await import('../identity/familyMembers');
      const saved = await setMyDisplayName(typed);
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
  const nameOf = (m: FamilyMember) => {
    if (m.id !== activeMemberId) return m.displayName || '?';
    // Until they pick a name, the record holds this phone's model.
    return myName ? `${myName} (you)` : 'You';
  };
  const joinedLabel = (m: FamilyMember) =>
    m.joinedAt ? `Joined ${new Date(m.joinedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : null;

  const card = [styles.card, { backgroundColor: theme.cardBg }];
  const cardTitle = [styles.cardTitle, { color: theme.text }];
  const body = [styles.body, { color: theme.secondaryText }];
  const primaryBtn = [styles.btn, { backgroundColor: theme.primary }];
  const outlineBtn = [styles.btn, styles.btnOutline, { borderColor: theme.primary }];

  // ── Who's in (mockup s5: one card of member rows) ──
  const whosIn = (
    <View style={card} accessibilityLabel="Who's in">
      {inFamily === null ? (
        <ActivityIndicator color={theme.link} style={{ paddingVertical: 16 }} />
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
                : m.role === 'member'
                  ? 'The others appear once their phones are online'
                  : 'Just you so far'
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
                <View style={[styles.avatar, { backgroundColor: memberColor(m.id, view.all) }]}>
                  {isSelf && !myName ? (
                    <Ionicons name="person" size={26} color="#fff" />
                  ) : (
                    <Text style={styles.avatarText}>{(isSelf && myName ? myName : nameOf(m)).charAt(0).toUpperCase()}</Text>
                  )}
                </View>
                <View style={styles.flex}>
                  <Text style={[styles.memberName, { color: theme.text }]} numberOfLines={1}>
                    {nameOf(m)}
                  </Text>
                  {sub ? (
                    <View style={styles.row}>
                      {!isSelf && m.nameIsSet !== false ? (
                        <Ionicons name="checkmark-circle" size={18} color={theme.link} style={{ marginRight: 4 }} />
                      ) : null}
                      <Text style={[styles.memberSub, styles.flex, { color: theme.secondaryText }]}>
                        {sub}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </View>
            );
          })}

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
                <Text style={[styles.linkText, { color: theme.link }]}>Edit</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.namePad}>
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
                onSubmitEditing={(e) => void saveName(e.nativeEvent.text)}
                accessibilityLabel="Your name"
              />
              <TouchableOpacity
                style={[...primaryBtn, (!nameDraft.trim() || savingName) && { backgroundColor: theme.disabledBg }]}
                onPress={() => void saveName()}
                disabled={!nameDraft.trim() || savingName}
                accessibilityRole="button"
              >
                <Text style={[styles.btnText, !nameDraft.trim() && { color: theme.secondaryText }]}>Save name</Text>
              </TouchableOpacity>
              <Text style={[styles.memberSub, { color: theme.secondaryText }]}>
                Only your family can see this.
              </Text>
            </View>
          )}
        </>
      )}
    </View>
  );

  // ── Add someone ──
  const addSomeone = (
    <View style={[...card, styles.cardPad]}>
      <View style={[styles.row, { marginBottom: 14 }]}>
        <Ionicons name="person-add" size={28} color={theme.link} style={{ marginRight: 12 }} />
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
            <QRCode data={invite.qrData} size={qrSize} testID="pairing-qr-code" />
          </View>
          <TouchableOpacity
            style={outlineBtn}
            onPress={invite.hideFamilyQr}
            accessibilityRole="button"
            accessibilityLabel="Hide family QR code"
          >
            <Text style={[styles.btnText, { color: theme.link }]}>Hide</Text>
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
            style={[styles.addBtn, { backgroundColor: theme.btnBg }]}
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
            <Ionicons name="share-social-outline" size={28} color={theme.btnText} />
            <Text style={[styles.addBtnText, { color: theme.btnText }]}>{'Send invite\nlink'}</Text>
          </TouchableOpacity>
        </View>
      )}

      <View style={[styles.row, { marginTop: 10 }]}>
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
          <Text style={[styles.linkText, { color: theme.link }]}>Join a family</Text>
        </TouchableOpacity>
        <InfoButton helpKey="joinFamily" />
        {invite.hasInvite ? (
          <TouchableOpacity
            style={[styles.linkBtn, { marginLeft: 'auto' }]}
            onPress={() => void invite.generateInvite()}
            accessibilityRole="button"
          >
            <Text style={[styles.linkText, { color: theme.link }]}>Make a new invite</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    </View>
  );

  return (
    <View style={[styles.container, { backgroundColor: theme.bg }]}>
      <ScreenHeader
        title="Family"
        actions={[{ icon: 'settings-outline', label: 'Settings', onPress: () => navigation.navigate('Settings') }]}
      />

      <FormScrollView contentContainerStyle={styles.content}>
        {/* On your own, adding people comes first; in a family, who's in does. */}
        {hasOthers ? whosIn : addSomeone}
        {hasOthers ? addSomeone : whosIn}

        {/* ── Link Alexa ── */}
        {VOICE_ASSISTANT_LINKING_ENABLED && (
          <View style={[...card, styles.cardPad]}>
            <View style={styles.row}>
              <View style={[styles.featureIcon, { backgroundColor: theme.inputBg }]}>
                <MaterialCommunityIcons name="speaker" size={34} color={theme.secondaryText} />
              </View>
              <View style={styles.flex}>
                <View style={styles.row}>
                  <Text style={[...cardTitle, { marginBottom: 0, fontSize: 19 }]}>Link Alexa</Text>
                  <InfoButton helpKey="voiceAssistant" />
                </View>
                <Text style={[styles.memberSub, { color: theme.secondaryText }]}>
                  Add things by asking Alexa or Home Assistant.
                </Text>
              </View>
              <TouchableOpacity
                style={[styles.smallBtn, { backgroundColor: theme.primary }]}
                onPress={() => setVoiceOpen((v) => !v)}
                accessibilityRole="button"
                accessibilityState={{ expanded: voiceOpen }}
                accessibilityLabel="Link Alexa"
              >
                <Text style={styles.smallBtnText}>{voiceOpen ? 'Close' : 'Connect'}</Text>
              </TouchableOpacity>
            </View>

            {voiceOpen && (
              <View style={{ marginTop: 12 }}>
                <Text style={body}>
                  Type the code Alexa or Home Assistant gives you. To add what you say, PantryRun's voice service gets a copy of
                  your family's key and uses it only for that.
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
                    (voice.voicePairingCode.length < 6 || voice.linkingVoice) && { backgroundColor: theme.disabledBg },
                  ]}
                  onPress={voice.handleLinkVoice}
                  disabled={voice.voicePairingCode.length < 6 || voice.linkingVoice}
                  accessibilityRole="button"
                >
                  {voice.linkingVoice ? (
                    <ActivityIndicator size="small" color="#fff" />
                  ) : (
                    <Text style={[styles.btnText, voice.voicePairingCode.length < 6 && { color: theme.secondaryText }]}>Link</Text>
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
              <MaterialCommunityIcons name="shield-lock-outline" size={40} color={theme.link} />
            </View>
            <View style={styles.flex}>
              <View style={styles.row}>
                <Text style={[...cardTitle, { marginBottom: 0, fontSize: 18, flexShrink: 1 }]} numberOfLines={2}>
                  Keep your lists safe
                </Text>
                <InfoButton
                  helpKey={account === 'Google account' ? 'keyBackupGoogle' : account ? 'keyBackupApple' : 'recoveryWords'}
                />
              </View>
              <Text style={[styles.backedUp, { color: listsBackedUp ? theme.title : theme.secondaryText }]}>
                {listsBackedUp
                  ? 'Your lists are backed up'
                  : backup.status?.lists === 'pending'
                    ? "Will back up when you're online"
                    : 'Only on this phone'}
              </Text>
            </View>
          </View>
          <Text textBreakStrategy="simple" style={[...body, { marginTop: 10, marginBottom: 8 }]}>
            {listsBackedUp
              ? howToGetListsBack(account)
              : 'If this phone is lost, your lists go with it. Back them up and you can bring them back on a new one. They are locked before they leave your phone, so only you and your family can read them.'}
          </Text>
          {!listsBackedUp ? (
            <TouchableOpacity
              style={[...primaryBtn, backup.busy && { backgroundColor: theme.disabledBg }]}
              onPress={() => void backup.turnOn(() => navigation.navigate('Recovery', { mode: 'show' }))}
              disabled={backup.busy || !backup.status}
              accessibilityRole="button"
            >
              <Text style={styles.btnText}>{backup.busy ? 'One moment…' : 'Back up my lists'}</Text>
            </TouchableOpacity>
          ) : null}
          {listsBackedUp ? (
            <TouchableOpacity
              style={account ? styles.linkBtn : primaryBtn}
              onPress={() => navigation.navigate('Recovery', { mode: 'show' })}
              accessibilityRole="button"
            >
              <Text style={account ? [styles.linkText, { color: theme.link }] : styles.btnText}>
                {account ? 'Show recovery words' : 'Save recovery words'}
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </FormScrollView>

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
  step: { fontSize: 17, fontFamily: fonts.bold, marginTop: 4, marginBottom: 6 },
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
  memberRow: { flexDirection: 'row', alignItems: 'center', minHeight: 80, paddingVertical: 12 },
  memberSub: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 20 },
  familyOf: { fontFamily: fonts.bold, fontSize: 17, paddingTop: 16 },
  nameRow: { marginTop: 4 },
  namePad: { paddingBottom: 16 },
  avatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 16,
  },
  avatarText: { color: '#fff', fontSize: 26, fontFamily: fonts.bold },
  memberName: { fontSize: 20, fontFamily: fonts.bold },
});
