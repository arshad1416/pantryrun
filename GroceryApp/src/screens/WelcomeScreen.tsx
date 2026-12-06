/**
 * Welcome: three short steps for a brand-new user: what PantryRun is, how
 * items get added, then start a family list or join one. Day one stays simple:
 * no server or security jargon.
 *
 * "Welcome back": when the phone's Apple / Google account holds an automatic
 * backup of a family key (identity/keyBackup) and this device has no lists,
 * Welcome first offers to restore that family instead of starting a new one.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  Image,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  Animated,
  AccessibilityInfo,
  Alert,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import type { RootStackParamList } from '../navigation/deepLinks';
import { useActiveTheme } from '../state/useThemeStore';
import { useListStore } from '../state/useListStore';
import { useFamilyStore } from '../state/useFamilyStore';
import { listRowPalette } from '../components/listRowTheme';
import { ITEM_ICONS } from '../data/itemIcons';
import { getSettings, isFamilyKeyBackupEnabled, updateSettings } from '../config/settings';
import type { FamilyKeyBackupPayload, KeyBackupProvider } from '../identity/keyBackup';
import { findAccountBackupOffer, restoreFromAccountBackup, restoreOutcomeCopy } from './accountBackupRestore';

type Props = NativeStackScreenProps<RootStackParamList, 'Welcome'>;

const STEP_COUNT = 3;
const FIRST_LIST_NAME = 'This week';

const HOW_TO_ADD: { icon: React.ComponentProps<typeof Ionicons>['name']; title: string; hint: string }[] = [
  { icon: 'create-outline', title: 'Type it', hint: 'Tap the add bar and type what you need.' },
  { icon: 'mic-outline', title: 'Say it out loud', hint: 'Tap the microphone and speak.' },
  { icon: 'home-outline', title: 'Ask Google Home', hint: '“Hey Google, add milk to PantryRun.”' },
];

export default function WelcomeScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const isDark = useActiveTheme() === 'dark';
  const p = listRowPalette(isDark);

  const scrollRef = useRef<ScrollView>(null);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const fade = useRef(new Animated.Value(0)).current;

  // "Welcome back": a family key found in the phone's Apple / Google account.
  const [restoreOffer, setRestoreOffer] = useState<FamilyKeyBackupPayload | null>(null);
  const [provider, setProvider] = useState<KeyBackupProvider | null>(null);
  // The user chose "Start fresh instead": their new family's key may now
  // replace the backed-up one once it is saved.
  const [declinedRestore, setDeclinedRestore] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const listCount = Object.values(useListStore.getState().lists).filter((l) => !l.isDeleted).length;
        const offer = await findAccountBackupOffer(listCount);
        if (alive && offer) {
          setProvider(offer.provider);
          setRestoreOffer(offer.payload);
        }
      } catch {
        // No offer: the normal Welcome steps stay.
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((rm) => {
        if (!alive) return;
        setReduceMotion(rm);
        if (rm) fade.setValue(1);
        else Animated.timing(fade, { toValue: 1, duration: 400, useNativeDriver: true }).start();
      })
      .catch(() => fade.setValue(1));
    return () => {
      alive = false;
    };
  }, [fade]);

  const goTo = useCallback(
    (index: number) => {
      scrollRef.current?.scrollTo({ x: index * width, animated: !reduceMotion });
      setStep(index);
    },
    [width, reduceMotion],
  );

  const onScrollEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const index = Math.round(e.nativeEvent.contentOffset.x / width);
      setStep(Math.min(Math.max(index, 0), STEP_COUNT - 1));
    },
    [width],
  );

  const complete = useCallback(async () => {
    await updateSettings({ hasCompletedWelcome: true, welcomeCompletedAt: Date.now() });
  }, []);

  const handleStart = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const store = useListStore.getState();
      let list = Object.values(store.lists).find((l) => !l.isDeleted);
      if (!list) {
        // Same path HomeScreen uses to create a list.
        const members = useFamilyStore.getState().members;
        const firstMember = Object.values(members).find((m) => m.isActive);
        const familyId = firstMember?.familyId ?? 'default-family';
        list = await store.createList(FIRST_LIST_NAME, familyId);
      }
      await complete();
      // Back up the new family's key. After "Start fresh instead" this
      // replaces the old family's copy (the user chose that); otherwise only
      // the launch rules apply, which never overwrite a different family's copy.
      import('../identity/keyBackup')
        .then((kb) => (declinedRestore ? kb.backUpFamilyKey() : kb.reconcileFamilyKeyBackup()))
        .catch(() => {});
      navigation.reset({
        index: 1,
        routes: [{ name: 'Home' }, { name: 'GroceryList', params: { listId: list.id } }],
      });
    } catch (err) {
      Alert.alert('Could not start your list', err instanceof Error ? err.message : 'Please try again.');
      setBusy(false);
    }
  }, [busy, complete, navigation, declinedRestore]);

  const handleRestore = useCallback(async () => {
    if (busy || !restoreOffer) return;
    setBusy(true);
    try {
      // Restores the key (same path as typed words), finishes Welcome, and
      // runs the shared after-restore steps (sync + backup refresh).
      const outcome = await restoreFromAccountBackup(restoreOffer.phrase);
      if (!outcome) {
        // Declined at the replace-key confirmation: not an error.
        setBusy(false);
        return;
      }
      // Honest per outcome: "Your lists are back" only when the phone really
      // rejoined the family on the server.
      const copy = restoreOutcomeCopy(outcome, 'welcome');
      Alert.alert(
        copy.title,
        copy.message,
        [{ text: 'Continue', onPress: () => navigation.reset({ index: 0, routes: [{ name: 'Home' }] }) }],
        { cancelable: false },
      );
    } catch (err) {
      Alert.alert('Could not restore your lists', err instanceof Error ? err.message : 'Please try again.');
      setBusy(false);
    }
  }, [busy, restoreOffer, navigation]);

  const handleJoin = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      await complete();
      navigation.reset({ index: 1, routes: [{ name: 'Home' }, { name: 'Pairing' }] });
    } catch (err) {
      Alert.alert('Something went wrong', err instanceof Error ? err.message : 'Please try again.');
      setBusy(false);
    }
  }, [busy, complete, navigation]);

  const circle = (name: React.ComponentProps<typeof Ionicons>['name'], size: number, accent = false) => (
    <View
      style={[styles.circle, { backgroundColor: p.tileBg }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Ionicons name={name} size={size} color={accent ? p.savings : p.action} />
    </View>
  );

  const pages = [
    <View key="one" style={styles.pageBody}>
      {circle('people', 72)}
      <View style={styles.pictureRow} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {([ITEM_ICONS.milk, ITEM_ICONS.bread, ITEM_ICONS.eggs] as const).map((icon, i) => (
          <View key={i} style={[styles.pictureTile, { backgroundColor: p.cardBg, borderColor: p.border }]}>
            <Image source={icon.source} style={styles.picture} resizeMode="contain" />
          </View>
        ))}
      </View>
      <Text accessibilityRole="header" style={[styles.title, { color: p.text }]}>
        One list for the whole family
      </Text>
      <Text style={[styles.body, { color: p.secondaryText }]}>
        Everyone in your family sees changes right away. Your lists are private and encrypted.
      </Text>
    </View>,
    <View key="two" style={styles.pageBody}>
      <Text accessibilityRole="header" style={[styles.title, { color: p.text }]}>
        Add things the way you like
      </Text>
      <View style={styles.rows}>
        {HOW_TO_ADD.map((row) => (
          <View key={row.title} style={[styles.card, { backgroundColor: p.cardBg, borderColor: p.border }]}>
            <View style={[styles.rowIcon, { backgroundColor: p.tileBg }]}>
              <Ionicons name={row.icon} size={28} color={p.action} />
            </View>
            <View style={styles.rowText}>
              <Text style={[styles.rowTitle, { color: p.text }]}>{row.title}</Text>
              <Text style={[styles.body, styles.rowHint, { color: p.secondaryText }]}>{row.hint}</Text>
            </View>
          </View>
        ))}
      </View>
    </View>,
    <View key="three" style={styles.pageBody}>
      {circle('basket', 72, true)}
      <Text accessibilityRole="header" style={[styles.title, { color: p.text }]}>
        Ready when you are
      </Text>
      <Text style={[styles.body, { color: p.secondaryText }]}>
        Start a list for your family, or join one a family member already made.
      </Text>
    </View>,
  ];

  if (restoreOffer && !declinedRestore) {
    const account = provider === 'google' ? 'Google account' : provider === 'apple' ? 'Apple account' : 'phone account';
    let backupOn = true;
    try {
      backupOn = isFamilyKeyBackupEnabled(getSettings());
    } catch {
      backupOn = true;
    }
    return (
      <View style={[styles.root, { backgroundColor: p.pageBg, paddingTop: insets.top }]}>
        <ScrollView contentContainerStyle={styles.pageContent} showsVerticalScrollIndicator={false}>
          <View style={styles.pageBody}>
            {circle('cloud-done-outline', 72)}
            <Text accessibilityRole="header" style={[styles.title, { color: p.text }]}>
              Welcome back
            </Text>
            <Text style={[styles.body, { color: p.secondaryText }]}>
              {`We found your family's lists backed up to your ${account}. Restore them?`}
            </Text>
          </View>
        </ScrollView>
        <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
          <TouchableOpacity
            style={[styles.primary, { backgroundColor: p.action, opacity: busy ? 0.6 : 1 }]}
            onPress={handleRestore}
            disabled={busy}
            accessibilityRole="button"
            accessibilityState={{ disabled: busy }}
            accessibilityLabel="Restore my lists"
          >
            <Text style={[styles.primaryText, { color: p.onAction }]}>Restore my lists</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.secondary, { borderColor: p.action, opacity: busy ? 0.6 : 1 }]}
            onPress={() => setDeclinedRestore(true)}
            disabled={busy}
            accessibilityRole="button"
            accessibilityState={{ disabled: busy }}
            accessibilityLabel="Start fresh instead"
          >
            <Text style={[styles.secondaryText, { color: p.action }]}>Start fresh instead</Text>
          </TouchableOpacity>
          {backupOn ? (
            <Text style={[styles.note, { color: p.secondaryText }]}>
              {`Starting fresh replaces this backup in your ${account} once your new family's key is backed up.`}
            </Text>
          ) : null}
          <TouchableOpacity
            style={styles.link}
            onPress={handleJoin}
            disabled={busy}
            accessibilityRole="button"
            accessibilityState={{ disabled: busy }}
            accessibilityLabel="Join a family"
          >
            <Text style={[styles.linkText, { color: p.action }]}>Join a family</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.root, { backgroundColor: p.pageBg, paddingTop: insets.top }]}>
      <View style={styles.topBar}>
        <Text
          style={[styles.stepText, { color: p.secondaryText }]}
          accessibilityRole="text"
          accessibilityLiveRegion="polite"
        >
          {`Step ${step + 1} of ${STEP_COUNT}`}
        </Text>
        {step < STEP_COUNT - 1 ? (
          <TouchableOpacity
            style={styles.skip}
            onPress={() => goTo(STEP_COUNT - 1)}
            accessibilityRole="button"
            accessibilityLabel="Skip to the last step"
          >
            <Text style={[styles.skipText, { color: p.secondaryText }]}>Skip</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      <Animated.View style={[styles.flex, { opacity: fade }]}>
        <ScrollView
          ref={scrollRef}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onMomentumScrollEnd={onScrollEnd}
          style={styles.flex}
        >
          {pages.map((page, i) => (
            <ScrollView
              key={i}
              style={{ width }}
              contentContainerStyle={styles.pageContent}
              showsVerticalScrollIndicator={false}
            >
              {page}
            </ScrollView>
          ))}
        </ScrollView>
      </Animated.View>

      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
        <View style={styles.dots} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {Array.from({ length: STEP_COUNT }, (_, i) => (
            <View
              key={i}
              style={[
                styles.dot,
                i === step ? styles.dotActive : null,
                { backgroundColor: i === step ? p.action : p.border },
              ]}
            />
          ))}
        </View>

        {step < STEP_COUNT - 1 ? (
          <TouchableOpacity
            style={[styles.primary, { backgroundColor: p.action }]}
            onPress={() => goTo(step + 1)}
            accessibilityRole="button"
            accessibilityLabel="Next"
          >
            <Text style={[styles.primaryText, { color: p.onAction }]}>Next</Text>
          </TouchableOpacity>
        ) : (
          <>
            <TouchableOpacity
              style={[styles.primary, { backgroundColor: p.action, opacity: busy ? 0.6 : 1 }]}
              onPress={handleStart}
              disabled={busy}
              accessibilityRole="button"
              accessibilityState={{ disabled: busy }}
              accessibilityLabel="Start a family list"
            >
              <Text style={[styles.primaryText, { color: p.onAction }]}>Start a family list</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.secondary, { borderColor: p.action, opacity: busy ? 0.6 : 1 }]}
              onPress={handleJoin}
              disabled={busy}
              accessibilityRole="button"
              accessibilityState={{ disabled: busy }}
              accessibilityLabel="Join a family"
            >
              <Text style={[styles.secondaryText, { color: p.action }]}>Join a family</Text>
            </TouchableOpacity>
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  topBar: {
    minHeight: 56,
    paddingHorizontal: 24,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  stepText: { fontSize: 17, fontWeight: '600' },
  skip: { minHeight: 48, minWidth: 48, justifyContent: 'center', alignItems: 'flex-end' },
  skipText: { fontSize: 17, fontWeight: '600' },
  pageContent: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 24, paddingVertical: 16 },
  pageBody: { alignItems: 'center' },
  circle: { width: 152, height: 152, borderRadius: 76, justifyContent: 'center', alignItems: 'center' },
  pictureRow: { flexDirection: 'row', gap: 12, marginTop: 20 },
  pictureTile: {
    width: 80,
    height: 80,
    borderRadius: 20,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  picture: { width: 56, height: 56 },
  title: { fontSize: 32, lineHeight: 40, fontWeight: '800', textAlign: 'center', marginTop: 28 },
  body: { fontSize: 17, lineHeight: 26, textAlign: 'center', marginTop: 12 },
  rows: { alignSelf: 'stretch', marginTop: 24, gap: 12 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 20,
    borderWidth: 1,
    padding: 16,
    gap: 16,
  },
  rowIcon: { width: 56, height: 56, borderRadius: 28, justifyContent: 'center', alignItems: 'center' },
  rowText: { flex: 1 },
  rowTitle: { fontSize: 19, fontWeight: '700' },
  rowHint: { textAlign: 'left', marginTop: 4 },
  footer: { paddingHorizontal: 24, paddingTop: 8, gap: 12 },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 8, marginBottom: 4 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  dotActive: { width: 28 },
  primary: {
    minHeight: 56,
    borderRadius: 20,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingVertical: 12,
  },
  primaryText: { fontSize: 19, fontWeight: '700', textAlign: 'center' },
  secondary: {
    minHeight: 56,
    borderRadius: 20,
    borderWidth: 2,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingVertical: 12,
  },
  secondaryText: { fontSize: 19, fontWeight: '700', textAlign: 'center' },
  note: { fontSize: 15, lineHeight: 22, textAlign: 'center' },
  link: { minHeight: 48, justifyContent: 'center', alignItems: 'center' },
  linkText: { fontSize: 17, fontWeight: '700', textDecorationLine: 'underline' },
});
