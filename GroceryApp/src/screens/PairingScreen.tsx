/**
 * Join a family — scan the family's QR code, paste the invite message, or
 * bring lists back with recovery words. People who run their own server can
 * enter its address at the bottom.
 */

import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  View,
  Text,
  type ScrollView,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Alert } from '../components/dialog/dialogStore';
import FormScrollView from '../components/FormScrollView';
import { PageButton, PageCard, PageHeader, PageInput, PageText, usePageTheme } from '../components/PageKit';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { testRelayConnection, updateSettings } from '../config/settings';
import { parsePairingCode } from '../setup/self-host';
import { expandInvite, findInvite } from '../setup/invite-url';
import type { ConnectionStatus, PairingCode, FamilyInviteToken } from '../types';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/deepLinks';

import InviteScanner from '../components/InviteScanner';
import { fonts } from '../components/typography';

// ─── Props ──────────────────────────────────────────────────────────────────

type Props = NativeStackScreenProps<RootStackParamList, 'Pairing'>;

// ─── Main Screen ─────────────────────────────────────────────────────────────

export default function PairingScreen({ navigation, route }: Props) {
  const insets = useSafeAreaInsets();
  const theme = usePageTheme();
  // Extract token from route params if navigated from Invite screen
  const inviteToken = (route.params as any)?.token;
  const [pastedInvite, setPastedInvite] = useState('');
  const [manualUrl, setManualUrl] = useState('');
  const [manualPort, setManualPort] = useState('8080');
  const [connectionStatus, setConnectionStatus] =
    useState<ConnectionStatus>('disconnected');
  const [testingConnection, setTestingConnection] = useState(false);
  const [scannerActive, setScannerActive] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [joining, setJoining] = useState(false);
  const [showServer, setShowServer] = useState(false);
  const joiningRef = useRef(false);

  /**
   * Complete a scanned/linked invite end-to-end.
   *
   * Combined payloads ({ pairingCode, invite }) do the FULL family join:
   * verify pairing code → test relay connection → save settings → enroll
   * with the relay (obtains the relayToken that sync auth requires) → store
   * family membership → route to recovery-phrase entry for the shared key
   * (or start sync immediately if this device already has it).
   *
   * Legacy bare pairing codes just configure the relay connection.
   */
  // Family can now add things, so this is when hearing about it makes sense.
  const seeLists = useCallback(() => {
    navigation.navigate('Home');
    import('../notifications/NotificationManager')
      .then(({ requestNotificationPermissions }) => requestNotificationPermissions())
      .catch(() => {});
  }, [navigation]);

  const completeJoin = useCallback(
    async (tokenStr: string) => {
      if (joiningRef.current) return;
      joiningRef.current = true;
      setJoining(true);
      try {
        setStatusMessage('Checking the invite…');

        let payload: any;
        try {
          payload = JSON.parse(expandInvite(tokenStr));
        } catch {
          throw new Error("That invite link isn't valid. Ask for a new one.");
        }

        const isCombined = payload && typeof payload === 'object' && payload.pairingCode;
        const codeInput: PairingCode = isCombined ? payload.pairingCode : payload;
        const invite: FamilyInviteToken | null = isCombined ? payload.invite : null;

        const code = await parsePairingCode(codeInput);
        setManualUrl(code.relayUrl);
        const portMatch = code.relayUrl.match(/:(\d+)$/);
        const port = portMatch
          ? parseInt(portMatch[1], 10)
          : code.relayUrl.startsWith('wss:')
            ? 443
            : 8080;
        setManualPort(String(port));
        setStatusMessage('Connecting…');

        setConnectionStatus('connecting');
        const ok = await testRelayConnection(code.relayUrl, port);
        if (!ok) {
          import('../diagnostics/crash')
            .then(({ reportCrash }) =>
              reportCrash('pairing', new Error('Could not connect to the relay server'), false),
            )
            .catch(() => {});
          setConnectionStatus('error');
          setStatusMessage("Couldn't reach PantryRun. Check your internet connection and try again.");
          return;
        }

        // A family invite is single-use and belongs to the inviter. Saved as
        // this device's pairingCode, Settings showed it as "Scan to join your
        // family list", and anyone scanning it was refused as already used.
        // A legacy bare relay code is reusable, so that one is still kept.
        await updateSettings({
          relayUrl: code.relayUrl,
          relayPort: port,
          ...(invite ? {} : { pairingCode: tokenStr }),
        });
        setConnectionStatus('connected');

        if (!invite) {
          // Legacy relay-only pairing (first device / self-host setup)
          setStatusMessage('Connected to your server');
          Alert.alert('Connected', 'This phone now uses your server.', [
            { text: 'OK', onPress: () => navigation.navigate('Home') },
          ]);
          return;
        }

        // ── Family join: enroll with the relay, then store membership ──
        setStatusMessage('Joining…');
        const { enrollWithRelay } = await import('../identity/enroll');
        const { acceptFamilyInvite } = await import('../identity/family');
        const { getDeviceId, getDeviceKeypair } = await import('../identity/device');

        const httpBase = code.relayUrl
          .replace(/^ws:/, 'http:')
          .replace(/^wss:/, 'https:');
        // Passing the keypair registers this device's signing key with the
        // relay, so it can invite the next family member itself.
        await enrollWithRelay(httpBase, getDeviceId(), JSON.stringify(invite), getDeviceKeypair());
        await acceptFamilyInvite(invite, getDeviceKeypair());

        const { getMasterKey, getMasterKeyType, setMasterKey } = await import('../crypto');
        const { extractInPersonFamilyKey } = await import('../identity/invite-link');
        const inPersonKey = extractInPersonFamilyKey(payload);
        if (inPersonKey) {
          await setMasterKey(inPersonKey);
          // The in-person QR carries the family's key but not its recovery
          // words, so there is nothing new to back up — and the account
          // backup still holds the family this device just left. Delete it so
          // a new phone is not offered that abandoned family. Best effort:
          // any device still in a family re-saves its own copy at launch.
          import('../identity/keyBackup')
            .then(({ clearFamilyKeyBackup }) => clearFamilyKeyBackup())
            .catch(() => {});
          const { useSyncStore } = await import('../state/useSyncStore');
          useSyncStore.setState({ undecryptableLists: [], error: null });
          const { bootstrapSync } = await import('../sync/bootstrap');
          await bootstrapSync();
          const { useListStore } = await import('../state/useListStore');
          await useListStore.getState().loadLists().catch(() => {});
          // Tell the family this phone joined (best effort).
          import('../identity/familyMembers')
            .then(({ refreshFamilyMembers }) => refreshFamilyMembers())
            .catch(() => {});
          setStatusMessage('You joined the family');
          Alert.alert(
            "You're in",
            'Your family\'s lists are on their way to this phone.',
            [{ text: 'See the lists', onPress: seeLists }],
          );
          return;
        }

        // A key this device minted for its own family-of-one on first launch
        // is not the key to the family it just joined, so an invitee holding
        // one still needs the family's phrase (for remote Share Invite links).
        const keyType = await getMasterKeyType();
        const hasKey = !!(await getMasterKey()) && keyType !== 'device';
        if (!hasKey) {
          setStatusMessage('One step left: the 12 family words');
          Alert.alert(
            'One more step',
            "To unlock the shared lists, type your family's 12 words. The person who invited you can find them under Family → Show recovery words.\n\nLists you made on this phone before joining won't carry over.",
            [
              {
                text: 'Enter the words',
                onPress: () => navigation.navigate('Recovery', { mode: 'recover' }),
              },
            ],
          );
        } else {
          const { bootstrapSync } = await import('../sync/bootstrap');
          bootstrapSync()
            .then(() => import('../identity/familyMembers'))
            .then(({ refreshFamilyMembers }) => refreshFamilyMembers())
            .catch(() => {});
          setStatusMessage('You joined the family');
          Alert.alert(
            "You're in",
            "Your family's lists are on their way to this phone. If they don't appear, go to Family → Join a family → Use recovery words, and type your family's 12 words.",
            [{ text: 'See the lists', onPress: seeLists }],
          );
        }
      } catch (err) {
        import('../diagnostics/crash')
          .then(({ reportCrash }) => reportCrash('pairing', err, false))
          .catch(() => {});
        const message = err instanceof Error ? err.message : "That invite didn't work. Ask for a new one.";
        setConnectionStatus('error');
        setStatusMessage(message);
        Alert.alert("Couldn't join", message);
      } finally {
        joiningRef.current = false;
        setJoining(false);
      }
    },
    [navigation, seeLists],
  );

  // Process invite token if present (deep link / share sheet)
  useEffect(() => {
    if (inviteToken) {
      completeJoin(inviteToken);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inviteToken]);

  // The status card is at the top; the buttons that change it may not be.
  const page = useRef<ScrollView>(null);
  useEffect(() => {
    if (statusMessage) page.current?.scrollTo({ y: 0, animated: true });
  }, [statusMessage]);

  // Handle manual test connection
  const handleManualTest = useCallback(async () => {
    if (!manualUrl) {
      Alert.alert('Address missing', 'Enter the address of your server.');
      return;
    }

    setTestingConnection(true);
    setConnectionStatus('connecting');
    setStatusMessage('Connecting…');

    const port = parseInt(manualPort, 10) || 8080;
    const ok = await testRelayConnection(manualUrl, port);

    if (ok) {
      setConnectionStatus('connected');
      setStatusMessage('Connected to your server');

      await updateSettings({
        relayUrl: manualUrl,
        relayPort: port,
      });
    } else {
      setConnectionStatus('error');
      setStatusMessage("Couldn't reach your server. Check the address and port.");
    }

    setTestingConnection(false);
  }, [manualUrl, manualPort]);

  return (
    <View style={[styles.container, { backgroundColor: theme.bg, paddingTop: insets.top }]}>
    <PageHeader title="Join a family" onBack={() => navigation.goBack()} />
    <FormScrollView ref={page} style={styles.container} contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>

      {statusMessage ? (
        <PageCard>
          <View style={styles.status} accessibilityLiveRegion="polite">
            {connectionStatus === 'connecting' || joining ? (
              <ActivityIndicator size="small" color={theme.link} />
            ) : (
              <Ionicons
                name={connectionStatus === 'error' ? 'alert-circle-outline' : 'checkmark-circle'}
                size={24}
                color={connectionStatus === 'error' ? theme.danger : theme.primary}
              />
            )}
            <Text style={[styles.statusText, { color: theme.text }]}>{statusMessage}</Text>
          </View>
        </PageCard>
      ) : null}

      <PageCard title="Scan their code">
        <PageText>On their phone, open PantryRun, go to Family and tap Show QR code. Then point this phone at it.</PageText>
        <PageButton label="Scan QR code" icon="qr-code-outline" onPress={() => setScannerActive(true)} disabled={joining} />
      </PageCard>

      <PageCard title="Or paste an invite">
        <PageText>Copy the whole message they sent you and paste it here.</PageText>
        <PageInput
          value={pastedInvite}
          onChangeText={setPastedInvite}
          placeholder="Paste the message"
          accessibilityLabel="Invite message"
          multiline
          style={styles.pasteInput}
        />
        <PageButton
          label={joining ? 'Joining…' : 'Join family'}
          kind="secondary"
          disabled={!pastedInvite.trim()}
          busy={joining}
          onPress={() => completeJoin(findInvite(pastedInvite) ?? pastedInvite.trim())}
        />
      </PageCard>

      <PageCard title="Lost your old phone?">
        <PageText>Your 12 recovery words bring your lists back on this one.</PageText>
        <PageButton
          label="Use recovery words"
          kind="secondary"
          icon="key-outline"
          onPress={() => navigation.navigate('Recovery', { mode: 'recover' })}
        />
      </PageCard>

      <View style={styles.advanced}>
        <PageButton
          label="I run my own server"
          kind="link"
          expanded={showServer}
          onPress={() => setShowServer((v) => !v)}
        />
      </View>
      {showServer ? (
        <PageCard title="Your server">
          <PageInput
            value={manualUrl}
            onChangeText={setManualUrl}
            placeholder="ws://192.168.1.100"
            accessibilityLabel="Server address"
            keyboardType="url"
          />
          <PageInput
            value={manualPort}
            onChangeText={setManualPort}
            placeholder="8080"
            accessibilityLabel="Port"
            keyboardType="numeric"
          />
          <PageButton label="Connect" kind="secondary" onPress={handleManualTest} busy={testingConnection} />
        </PageCard>
      ) : null}
    </FormScrollView>
      <InviteScanner
        visible={scannerActive}
        onScan={(token) => {
          setScannerActive(false);
          completeJoin(token);
        }}
        onCancel={() => setScannerActive(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  statusText: { flex: 1, fontFamily: fonts.semibold, fontSize: 16, lineHeight: 22 },
  pasteInput: { minHeight: 88, maxHeight: 160, textAlignVertical: 'top' },
  advanced: { alignItems: 'center' },
});
