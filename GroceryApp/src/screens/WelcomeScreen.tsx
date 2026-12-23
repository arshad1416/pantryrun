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
  useWindowDimensions,
  type ImageSourcePropType,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { Alert } from '../components/dialog/dialogStore';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';
import PantryRunLogo, { Sparkle } from '../components/PantryRunLogo';
import type { RootStackParamList } from '../navigation/deepLinks';
import { launchSettled } from '../navigation/launchGate';
import { useListStore } from '../state/useListStore';
import { useFamilyStore } from '../state/useFamilyStore';
import { getSettings, isFamilyKeyBackupEnabled, updateSettings } from '../config/settings';
import type { FamilyKeyBackupPayload, KeyBackupProvider } from '../identity/keyBackup';
import { useListBackup } from '../hooks/useListBackup';
import { findAccountBackupOffer, restoreFromAccountBackup, restoreOutcomeCopy } from './accountBackupRestore';

type Props = NativeStackScreenProps<RootStackParamList, 'Welcome'>;

const FIRST_LIST_NAME = 'This week';

// Illustration-led pages (900x678 warm storybook art on a cream background).
const IMAGES: ImageSourcePropType[] = [
  require('../../assets/welcome/family.jpg'),
  require('../../assets/welcome/add.jpg'),
  require('../../assets/welcome/shop.jpg'),
];

interface WelcomePage {
  key: string;
  image: ImageSourcePropType;
  title: string;
  body: string;
  sparkle?: boolean;
}

const PAGES: WelcomePage[] = [
  {
    key: 'one',
    image: IMAGES[0],
    title: 'One list for the whole family',
    body: "Add milk at home, and it's on the phone of whoever is at the store.",
    sparkle: true,
  },
  {
    key: 'two',
    image: IMAGES[1],
    title: 'Add things your way',
    body: 'Type a few things at once, say them, scan a barcode, or paste a whole list.',
  },
  {
    key: 'three',
    image: IMAGES[2],
    title: 'Shop it together',
    body: 'Tap things off as you go. No account, no ads, and only your family can read your lists.',
  },
];
const stepCount = PAGES.length;

export default function WelcomeScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const scrollRef = useRef<ScrollView>(null);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);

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
      } finally {
        // Known by now whether this opens on "Welcome back": uncover it.
        launchSettled();
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const onScrollEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const index = Math.round(e.nativeEvent.contentOffset.x / width);
      setStep(Math.min(Math.max(index, 0), stepCount - 1));
    },
    [width],
  );

  const { turnOn: turnOnBackup } = useListBackup();
  const complete = useCallback(async () => {
    await updateSettings({ hasCompletedWelcome: true, welcomeCompletedAt: Date.now() });
  }, []);

  // Lists live only on this phone until it signs in to the server, so a new
  // user is asked once, before their first list, whether to keep a copy.
  const [offerBackup, setOfferBackup] = useState(false);
  const handleStart = useCallback(async (backUp?: boolean) => {
    if (busy) return;
    if (backUp === undefined) {
      setOfferBackup(true);
      return;
    }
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
      // Back up the new family's key. After "Start fresh instead" this
      // replaces the old family's copy (the user chose that); otherwise only
      // the launch rules apply, which never overwrite a different family's copy.
      const keyBackup = await import('../identity/keyBackup');
      await (declinedRestore ? keyBackup.backUpFamilyKey() : keyBackup.reconcileFamilyKeyBackup());
      if (backUp) await turnOnBackup();
      else await updateSettings({ listBackupDeclined: true });
      await complete();
      navigation.reset({
        index: 1,
        routes: [{ name: 'Home' }, { name: 'GroceryList', params: { listId: list.id } }],
      });
    } catch (err) {
      Alert.alert('Could not start your list', err instanceof Error ? err.message : 'Please try again.');
      setBusy(false);
    }
  }, [busy, complete, navigation, declinedRestore, turnOnBackup]);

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

  const renderPage = (page: WelcomePage) => (
    <>
      <Image
        source={page.image}
        fadeDuration={0}
        style={{ width, height: Math.round((width * 678) / 900) }}
        resizeMode="contain"
        accessibilityElementsHidden
      />
      <View style={styles.textBlock}>
        <Text accessibilityRole="header" style={styles.title}>
          {page.title}
          {page.sparkle ? (
            <>
              {' '}
              <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <Sparkle size={26} />
              </View>
            </>
          ) : null}
        </Text>
        <Text style={styles.body}>{page.body}</Text>
      </View>
    </>
  );

  const header = (
    <View style={styles.topBar}>
      <PantryRunLogo />
    </View>
  );

  if (restoreOffer && !declinedRestore) {
    const account = provider === 'google' ? 'Google account' : provider === 'apple' ? 'Apple account' : 'phone account';
    let backupOn = true;
    try {
      backupOn = isFamilyKeyBackupEnabled(getSettings());
    } catch {
      backupOn = true;
    }
    return (
      <View style={[styles.root, { paddingTop: insets.top }]}>
        <StatusBar style="dark" />
        {header}
        <ScrollView style={styles.flex} contentContainerStyle={styles.pageContent} showsVerticalScrollIndicator={false}>
          {renderPage({
            key: 'restore',
            image: IMAGES[0],
            title: 'Welcome back',
            body: `We found your family's lists backed up to your ${account}. Restore them?`,
          })}
        </ScrollView>
        <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
          <TouchableOpacity
            style={[styles.primary, { opacity: busy ? 0.6 : 1 }]}
            onPress={handleRestore}
            disabled={busy}
            accessibilityRole="button"
            accessibilityState={{ disabled: busy }}
            accessibilityLabel="Restore my lists"
          >
            <Text style={styles.primaryText}>Restore my lists</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.secondary, { opacity: busy ? 0.6 : 1 }]}
            onPress={() => setDeclinedRestore(true)}
            disabled={busy}
            accessibilityRole="button"
            accessibilityState={{ disabled: busy }}
            accessibilityLabel="Start fresh instead"
          >
            <Text style={styles.secondaryText}>Start fresh instead</Text>
          </TouchableOpacity>
          {backupOn ? (
            <Text style={styles.note}>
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
            <Text style={styles.linkText}>Join a family</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  if (offerBackup) {
    return (
      <View style={[styles.root, { paddingTop: insets.top }]}>
        <StatusBar style="dark" />
        {header}
        <ScrollView style={styles.flex} contentContainerStyle={styles.pageContent} showsVerticalScrollIndicator={false}>
          {renderPage({
            key: 'backup',
            image: IMAGES[0],
            title: 'Back up your lists?',
            body: "If this phone is lost or replaced, you can bring them back. They're locked before they leave your phone, so not even PantryRun can read them.",
          })}
        </ScrollView>
        <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
          <TouchableOpacity
            style={[styles.primary, { opacity: busy ? 0.6 : 1 }]}
            onPress={() => handleStart(true)}
            disabled={busy}
            accessibilityRole="button"
            accessibilityState={{ disabled: busy, busy }}
          >
            <Text style={styles.primaryText}>{busy ? 'One moment…' : 'Back up my lists'}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.link, { opacity: busy ? 0.6 : 1 }]}
            onPress={() => handleStart(false)}
            disabled={busy}
            accessibilityRole="button"
            accessibilityState={{ disabled: busy }}
          >
            <Text style={styles.linkText}>Keep them only on this phone</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      <StatusBar style="dark" />
      {header}

      <ScrollView
        ref={scrollRef}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={onScrollEnd}
        style={styles.flex}
      >
        {PAGES.map((page) => (
          <ScrollView
            key={page.key}
            style={{ width }}
            contentContainerStyle={styles.pageContent}
            showsVerticalScrollIndicator={false}
          >
            {renderPage(page)}
          </ScrollView>
        ))}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
        <View style={styles.dots} accessible accessibilityLabel={`Page ${step + 1} of ${stepCount}`} accessibilityLiveRegion="polite">
          {Array.from({ length: stepCount }, (_, i) => (
            <View
              key={i}
              style={[styles.dot, i === step ? styles.dotActive : null, i === step ? styles.dotOn : styles.dotOff]}
            />
          ))}
        </View>

        <TouchableOpacity
          style={[styles.primary, { opacity: busy ? 0.6 : 1 }]}
          onPress={() => handleStart()}
          disabled={busy}
          accessibilityRole="button"
          accessibilityState={{ disabled: busy }}
          accessibilityLabel="Start a family list"
        >
          <Text style={styles.primaryText}>Start a family list</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.link, { opacity: busy ? 0.6 : 1 }]}
          onPress={handleJoin}
          disabled={busy}
          accessibilityRole="button"
          accessibilityState={{ disabled: busy }}
          accessibilityLabel="Join a family"
        >
          <Text style={styles.linkText}>I was invited to a family</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const GREEN = '#15803D';
const DEEP_GREEN = '#14532D';
const BODY = '#3F4A44';

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#FAF3EA' },
  flex: { flex: 1 },
  topBar: { minHeight: 56, alignItems: 'center', justifyContent: 'center' },
  pageContent: { flexGrow: 1, justifyContent: 'center', paddingBottom: 8 },
  textBlock: { paddingHorizontal: 24, alignItems: 'center' },
  title: {
    fontFamily: 'Nunito_800ExtraBold',
    fontSize: 36,
    lineHeight: 42,
    textAlign: 'center',
    color: DEEP_GREEN,
    marginTop: 12,
  },
  body: {
    fontFamily: 'Nunito_400Regular',
    fontSize: 18,
    lineHeight: 26,
    textAlign: 'center',
    color: BODY,
    marginTop: 12,
  },
  footer: { paddingHorizontal: 24, paddingTop: 8, gap: 8 },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 8, marginBottom: 8 },
  dot: { width: 12, height: 12, borderRadius: 6 },
  dotActive: { width: 24 },
  dotOn: { backgroundColor: GREEN },
  dotOff: { backgroundColor: '#E5DED3' },
  primary: {
    minHeight: 56,
    borderRadius: 28,
    backgroundColor: GREEN,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  primaryText: { fontFamily: 'Nunito_800ExtraBold', fontSize: 20, color: '#FFFFFF', textAlign: 'center' },
  secondary: {
    minHeight: 56,
    borderRadius: 28,
    borderWidth: 2,
    borderColor: GREEN,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  secondaryText: { fontFamily: 'Nunito_700Bold', fontSize: 18, color: GREEN, textAlign: 'center' },
  note: { fontFamily: 'Nunito_400Regular', fontSize: 15, lineHeight: 22, textAlign: 'center', color: BODY },
  link: { minHeight: 48, justifyContent: 'center', alignItems: 'center' },
  linkText: { fontFamily: 'Nunito_700Bold', fontSize: 17, color: DEEP_GREEN, textAlign: 'center' },
});
