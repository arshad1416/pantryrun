import './src/polyfills/textEncoding';

import { LogBox } from 'react-native';
LogBox.ignoreLogs([
  'Open debugger to view warnings',
  'ViewPropTypes',
  'ColorPropType',
  'EdgeInsetsPropType',
]);
if (!__DEV__) {
  LogBox.ignoreAllLogs(true);
}

import React, { useEffect, useState, useCallback, Suspense, lazy } from 'react';
import { StyleSheet, View, Text, ActivityIndicator, TouchableOpacity, Linking, AppState } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';
import ErrorBoundary from './src/components/ErrorBoundary';
import AppDialogHost from './src/components/dialog/AppDialogHost';
import DiagnosticsNotice from './src/components/DiagnosticsNotice';
import FeedbackButton from './src/feedback/FeedbackButton';
import TouchObserver from './src/diagnostics/TouchObserver';
import { Alert } from './src/components/dialog/dialogStore';
import { useActiveTheme } from './src/state/useThemeStore';
import { handleNavigationStateChange } from './src/diagnostics/navigation';

// Static screen imports to avoid chunk loading failures in bare React Native CLI
import HomeScreen from './src/screens/HomeScreen';
import GroceryListScreen from './src/screens/GroceryListScreen';
import ItemEditScreen from './src/screens/ItemEditScreen';
import PairingScreen from './src/screens/PairingScreen';
import SettingsScreen from './src/screens/SettingsScreen';
import FamilyScreen from './src/screens/FamilyScreen';
import RecoveryScreen from './src/screens/RecoveryScreen';
import PrivacyScreen from './src/screens/PrivacyScreen';
import HelpScreen from './src/screens/HelpScreen';
import WelcomeScreen from './src/screens/WelcomeScreen';
import { linkingConfig } from './src/navigation/deepLinks';

const Stack = createNativeStackNavigator();
const navigationRef = createNavigationContainerRef();

function LoadingView() {
  return (
    <SafeAreaProvider>
      <View style={styles.centered}>
        <ActivityIndicator size="large" color="#7CB342" />
        <Text style={styles.loadingText}>Loading PantryRun...</Text>
      </View>
    </SafeAreaProvider>
  );
}

function App() {
  const [ready, setReady] = useState(false);
  const [showSplash, setShowSplash] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Set when startup stopped because the stored family key could not be read.
  // Restoring from the recovery phrase is then a way forward besides Retry.
  const [keyUnreadable, setKeyUnreadable] = useState(false);
  const [startRoute, setStartRoute] = useState<'Home' | 'Recovery'>('Home');
  const [showErrorDetails, setShowErrorDetails] = useState(false);
  // First route of the stack: new users start at Welcome, everyone else at Home.
  const [initialRoute, setInitialRoute] = useState<'Welcome' | 'Home'>('Home');
  const [Screens, setScreens] = useState<any>(null);
  // Status-bar icons must contrast with the theme: light icons on dark, dark
  // icons on light. Previously hardcoded "light", so icons vanished in light mode.
  const activeTheme = useActiveTheme();
  const statusBarStyle = activeTheme === 'dark' ? 'light' : 'dark';

  const screens = {
    Home: HomeScreen,
    GroceryList: GroceryListScreen,
    ItemEdit: ItemEditScreen,
    Pairing: PairingScreen,
    Settings: SettingsScreen,
    Family: FamilyScreen,
    Recovery: RecoveryScreen,
    Privacy: PrivacyScreen,
    Help: HelpScreen,
    Welcome: WelcomeScreen,
    linkingConfig: linkingConfig,
  };

  const runInit = useCallback(() => {
    setError(null);
    setKeyUnreadable(false);
    setStartRoute('Home');
    setInitialRoute('Home');
    async function init() {
      try {
        // 1. Init services (crypto, database)
        const crypto = await import('./src/crypto');
        await crypto.initCrypto();

        const database = await import('./src/storage/database');
        const db = database.getDatabase();
        await db.get('grocery_lists').query().fetchCount();

        // Load vector fonts dynamically
        const Font = await import('expo-font');
        const { Ionicons, Feather } = await import('@expo/vector-icons');
        const nunito = await import('@expo-google-fonts/nunito');
        await Font.loadAsync({
          ...Ionicons.font,
          ...Feather.font,
          Nunito_400Regular: nunito.Nunito_400Regular,
          Nunito_600SemiBold: nunito.Nunito_600SemiBold,
          Nunito_700Bold: nunito.Nunito_700Bold,
          Nunito_800ExtraBold: nunito.Nunito_800ExtraBold,
        });

        // Init device identity
        const device = await import('./src/identity/device');
        await device.initDeviceIdentity();

        // Init settings store (loads from SecureStore → populates cache).
        // Also purges any Turso credentials persisted by earlier versions.
        const { initSettings } = await import('./src/config/settings');
        await initSettings();

        // Start tester diagnostics and crash capture once settings (and so the
        // consent choice) are available. Never fatal: diagnostics are optional.
        try {
          const diagnostics = await import('./src/diagnostics');
          await diagnostics.initDiagnostics();
          const { startCrashCapture } = await import('./src/diagnostics/crash');
          await startCrashCapture();
          const { startFreezeMonitor } = await import('./src/diagnostics/freezeMonitor');
          startFreezeMonitor();
        } catch {
          // Non-fatal
        }

        // Configure foreground alert behavior, Android channel (with badge support),
        // and restore persisted unread badge count before sync connects.
        try {
          const [
            { configureForegroundNotificationBehavior },
            { ensureNotificationChannel },
            { useNotificationStore },
          ] = await Promise.all([
            import('./src/notifications/notificationHandler'),
            import('./src/notifications/NotificationManager'),
            import('./src/state/useNotificationStore'),
          ]);
          configureForegroundNotificationBehavior();
          await ensureNotificationChannel();
          await useNotificationStore.getState().init();
        } catch (e) {
          console.warn('[init] Notification setup failed:', e);
        }

        // Turso is NOT initialized in v1. A read-write JWT was previously
        // committed in this file, and the later env-var fallback shipped the
        // same credential inside every release bundle. Any client-held Turso
        // credential is extractable from the built app, so v1 ships with the
        // Turso-backed deals/price surfaces gated off entirely (Option B —
        // see GOAL_PROMPT_NOTES.md). Post-v1 these features return through a
        // narrow relay-side endpoint whose credential never leaves the server.

        // Restore persisted lists into Yjs and connect family sync (if
        // enrolled). Without this call nothing ever hydrated from
        // WatermelonDB and the relay never connected.
        try {
          const { bootstrapSync } = await import('./src/sync/bootstrap');
          const mode = await bootstrapSync();
          console.log(`[init] Sync bootstrap: ${mode}`);
        } catch (e) {
          // An unreadable stored key is not a sync hiccup: carrying on would
          // show an empty app with sync silently off. Stop on the error screen.
          if (e instanceof Error && e.name === 'KeyReadError') throw e;
          console.warn('[init] Sync bootstrap failed:', e);
        }

        // Resolve the PantryRun Plus entitlement (local table + family-doc
        // observer). Entitlement state is computed ONLY inside
        // src/config/entitlements.ts; everything else reads its store.
        try {
          const { resolveEntitlement, startEntitlementLifecycle } = await import('./src/config/entitlements');
          await resolveEntitlement();
          void startEntitlementLifecycle(); // store listener + launch/foreground re-check; never throws
        } catch (e) {
          console.warn('[init] Entitlement resolution failed:', e);
        }

        // Hydrate Smart Brand Preference Learning (encrypted local settings +
        // E2EE family Yjs document).
        try {
          const { initBrandPreferences } = await import('./src/pricing/brand-preferences');
          await initBrandPreferences();
        } catch (e) {
          console.warn('[init] Brand preferences init failed:', e);
        }

        // Announce this phone to the family (name + whose family it is in)
        // through the E2EE family document, and load everyone else's record.
        try {
          const { refreshFamilyMembers } = await import('./src/identity/familyMembers');
          await refreshFamilyMembers();
        } catch (e) {
          console.warn('[init] Family members refresh failed:', e);
        }

        // Store branding comes from the static fallback maps in
        // src/pricing/store-branding.ts; the remote (Turso-backed) branding
        // fetch is gated off in v1 along with the rest of the Turso surface.

        // Init Sentry (respects user's sentryEnabled opt-out)
        try {
          const { initSentry } = await import('./src/services/sentry');
          await initSentry();
        } catch {
          // Sentry init failure is non-fatal
        }

        // Decide the first route. Existing users (any list, or a multi-member
        // family) are marked as having completed Welcome so they never see it.
        // Any failure here falls back to Home.
        let route: 'Welcome' | 'Home' = 'Home';
        try {
          const { getSettings, updateSettings } = await import('./src/config/settings');
          const { shouldShowWelcome } = await import('./src/navigation/shouldShowWelcome');
          const { useListStore } = await import('./src/state/useListStore');
          const { extractFamilyMembers } = await import('./src/sync/yjs-adapter');
          const flag = getSettings().hasCompletedWelcome;
          if (flag !== true) {
            await useListStore.getState().loadLists();
            const listCount = Object.values(useListStore.getState().lists).filter(
              (l) => !l.isDeleted,
            ).length;
            const familyMemberCount = extractFamilyMembers().length;
            if (shouldShowWelcome({ hasCompletedWelcome: flag, listCount, familyMemberCount })) {
              route = 'Welcome';
            } else {
              await updateSettings({ hasCompletedWelcome: true });
            }
          }
        } catch (e) {
          console.warn('[init] Welcome check failed:', e);
        }
        setInitialRoute(route);

        // Automatic family-key backup to the phone's Apple / Google account.
        // Fire-and-forget AFTER the Welcome decision: it never blocks startup,
        // never throws, logs no secrets, and retries on the next launch. It
        // saves when nothing is backed up yet (first run, and existing users
        // on their first launch of this build) but never overwrites another
        // family's copy — that may be the one Welcome is about to offer back.
        import('./src/identity/keyBackup')
          .then(({ reconcileFamilyKeyBackup }) => reconcileFamilyKeyBackup())
          .catch(() => {});

        setScreens(screens);
        setReady(true);
      } catch (err) {
        console.error('[init] Failed:', err);
        import('./src/diagnostics/crash')
          .then(({ reportCrash }) => reportCrash('init', err, true))
          .catch(() => {});
        setKeyUnreadable(
          err instanceof Error &&
            err.name === 'KeyReadError' &&
            (err as { subject?: string }).subject === 'master-key',
        );
        setError(err instanceof Error ? err.message : String(err));
      }
    }
    init();
  }, []);

  useEffect(() => {
    runInit();
  }, [runInit]);

  // Handle Google Assistant App Actions (`pantryrun://add?item=...`) and
  // 1-tap voice-assistant OAuth linking (`pantryrun://link-voice?code=XXXXXX`).
  useEffect(() => {
    if (!ready || startRoute !== 'Home') return;
    const handleIncomingUrl = async (url: string | null) => {
      if (!url) return;
      try {
        // 1. Check 1-tap voice-assistant linking deep link first
        const {
          parseVoiceLinkDeepLink,
          shouldProcessVoiceLinkUrl,
          linkVoiceAssistantWithCode,
        } = await import('./src/voice/voiceLinkHandler');
        const linkReq = parseVoiceLinkDeepLink(url);
        if (linkReq) {
          if (!shouldProcessVoiceLinkUrl(url)) return;
          Alert.alert(
            'Connect Alexa to PantryRun?',
            'Tap Allow to securely link your Alexa voice assistant to your family’s shopping list. Items you ask Alexa to add will automatically sync to all connected devices.\n\nPrivacy: this seals a copy of your family key for the voice assistant webhook so it can add items. The relay still cannot read your lists.',
            [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Allow & Connect',
                onPress: () => {
                  void linkVoiceAssistantWithCode(linkReq.code).then((res) => {
                    if (res.ok) {
                      Alert.alert(
                        'Alexa Connected',
                        'Return to the Alexa app to finish — you can now ask Alexa to add items to PantryRun.',
                      );
                    } else {
                      Alert.alert('Could Not Link Alexa', res.error);
                    }
                  });
                },
              },
            ],
          );
          return;
        }

        // 2. Otherwise check Google Assistant App Actions quick-add deep link
        const {
          parseAddDeepLink,
          shouldProcessAddDeepLink,
          executeVoiceQuickAdd,
        } = await import('./src/voice/quickAddHandler');
        const req = parseAddDeepLink(url);
        if (!req || !shouldProcessAddDeepLink(url)) return;
        const result = await executeVoiceQuickAdd(req);
        if (!result) return;
        const allAdded = [...result.addedItems, ...result.mergedItems];
        if (navigationRef.isReady()) {
          (navigationRef as any).navigate('GroceryList', { listId: result.listId });
        }
        if (allAdded.length > 0) {
          Alert.alert(
            'Added via Google Assistant',
            `Added ${allAdded.join(', ')} to ${result.listName} and synced with your family.`,
          );
        }
      } catch (err) {
        console.warn('[voice-deep-link] Failed to process incoming URL:', err);
      }
    };

    Linking.getInitialURL().then(handleIncomingUrl).catch(() => {});
    const sub = Linking.addEventListener('url', ({ url }) => {
      void handleIncomingUrl(url);
    });
    return () => {
      sub.remove();
    };
  }, [ready, startRoute]);

  // Check for over-the-air JS/UI updates in the background on launch & resume
  // and prompt the user to restart when an update has been downloaded.
  useEffect(() => {
    if (!ready) return;
    let active = true;
    const triggerCheck = async () => {
      if (!active) return;
      try {
        const { checkAndPromptForUpdate } = await import('./src/updates/otaUpdates');
        await checkAndPromptForUpdate({ silent: true });
      } catch {
        // Non-fatal — never block app usage on update check failure
      }
    };
    void triggerCheck();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void triggerCheck();
      }
    });
    return () => {
      active = false;
      sub.remove();
    };
  }, [ready]);

  // Prompt for OS notification permission once the main UI is visible.
  useEffect(() => {
    if (!ready || showSplash) return;
    import('./src/notifications/NotificationManager')
      .then(({ requestNotificationPermissions }) => requestNotificationPermissions())
      .catch(() => {});
  }, [ready, showSplash]);

  if (error) {
    return (
      <SafeAreaProvider>
        <View style={styles.centered}>
          <Text style={styles.errorTitle}>PantryRun couldn't start</Text>
          <Text style={styles.errorMsg}>
            {keyUnreadable
              ? "Your family's encryption key couldn't be read on this device. " +
                'Try again in a moment, or restore it with your recovery phrase.'
              : 'Something went wrong while getting things ready. This is usually ' +
                'temporary — please try again.'}
          </Text>
          <TouchableOpacity
            style={styles.retryBtn}
            onPress={() => {
              setShowErrorDetails(false);
              runInit();
            }}
            accessibilityRole="button"
            accessibilityLabel="Retry starting the app"
          >
            <Text style={styles.retryBtnText}>Retry</Text>
          </TouchableOpacity>
          {keyUnreadable ? (
            <TouchableOpacity
              onPress={() => {
                setShowErrorDetails(false);
                setError(null);
                setStartRoute('Recovery');
                setScreens(screens);
                setReady(true);
              }}
              accessibilityRole="button"
              accessibilityLabel="Restore with recovery phrase"
            >
              <Text style={styles.detailsToggle}>Restore with recovery phrase</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            onPress={() => setShowErrorDetails((v) => !v)}
            accessibilityRole="button"
            accessibilityLabel="Show technical details"
          >
            <Text style={styles.detailsToggle}>
              {showErrorDetails ? 'Hide details' : 'Show details'}
            </Text>
          </TouchableOpacity>
          {showErrorDetails ? (
            <Text style={styles.errorDetails}>{error}</Text>
          ) : null}
        </View>
        <AppDialogHost />
      </SafeAreaProvider>
    );
  }

  // 3D Motion Graphics Splash — shown before any other screen. The motion
  // sequence LOOPS while `ready` is false: on a first launch that covers the
  // whole account-creation flow (device keypair, family membership, recovery
  // phrase — all provisioned inside runInit → bootstrapSync). Once init has
  // settled the splash exits at its next scene boundary and calls onFinish.
  if (showSplash) {
    const SplashScreen = require('./src/screens/SplashScreen').default;
    return (
      <SafeAreaProvider>
        <SplashScreen canFinish={ready} onFinish={() => setShowSplash(false)} />
      </SafeAreaProvider>
    );
  }

  if (!ready || !Screens) return <LoadingView />;

  return (
    <SafeAreaProvider>
      <ErrorBoundary>
        <TouchObserver>
          <NavigationContainer
            ref={navigationRef}
          linking={Screens.linkingConfig}
          onStateChange={handleNavigationStateChange}
          onReady={() => {
            if (startRoute === 'Recovery') {
              (navigationRef as any).navigate('Recovery', { mode: 'recover' });
            }
            // Wire notification taps → navigate to the relevant list.
            import('./src/navigation/useNotificationNavigation')
              .then(({ registerNotificationNavigation }) =>
                registerNotificationNavigation(navigationRef),
              )
              .catch(() => {});
          }}
        >
          <Stack.Navigator
            initialRouteName={initialRoute}
            screenOptions={{ headerShown: false, animation: 'slide_from_right' }}
          >
            <Stack.Screen name="Welcome" component={Screens.Welcome} options={{ gestureEnabled: false }} />
            <Stack.Screen name="Home" component={Screens.Home} />
            <Stack.Screen name="GroceryList" component={Screens.GroceryList} />
            <Stack.Screen name="ItemEdit" component={Screens.ItemEdit} />
            <Stack.Screen name="Pairing" component={Screens.Pairing} />
            <Stack.Screen name="Settings" component={Screens.Settings} />
            <Stack.Screen name="Family" component={Screens.Family} />
            <Stack.Screen name="Privacy" component={Screens.Privacy} />
            <Stack.Screen name="Help" component={Screens.Help} />
            <Stack.Screen name="Recovery" component={Screens.Recovery} />
          </Stack.Navigator>
          </NavigationContainer>
        </TouchObserver>
        <FeedbackButton />
        <AppDialogHost />
        <DiagnosticsNotice />
        <StatusBar style={statusBarStyle} />
      </ErrorBoundary>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#FDF8F0' },
  loadingText: { color: '#1A1A1A', fontSize: 16, marginTop: 16 },
  errorTitle: { color: '#E53935', fontSize: 24, fontWeight: 'bold', marginBottom: 16 },
  errorMsg: { color: '#1A1A1A', fontSize: 16, textAlign: 'center', paddingHorizontal: 32 },
  retryBtn: { marginTop: 24, backgroundColor: '#10B981', paddingVertical: 12, paddingHorizontal: 32, borderRadius: 12 },
  retryBtnText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  detailsToggle: { color: '#6B7280', fontSize: 13, marginTop: 16, textDecorationLine: 'underline' },
  errorDetails: { color: '#6B7280', fontSize: 12, textAlign: 'center', paddingHorizontal: 32, marginTop: 8, fontFamily: 'System' },
});

export default App;
