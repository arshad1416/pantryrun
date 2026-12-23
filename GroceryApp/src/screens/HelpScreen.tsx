/**
 * Help Screen — contact support and read quick answers.
 *
 * Accessible from Settings → Help & Contact and from the Recovery screen.
 * The support email only carries non-identifying diagnostics (app version,
 * platform, OS version, update tag).
 */

import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  ScrollView,
  StyleSheet,
  Linking,
  Platform,
} from 'react-native';
import { Alert } from '../components/dialog/dialogStore';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import { PageButton, PageCard, PageHeader, PageText, usePageTheme } from '../components/PageKit';
import type { RootStackParamList } from '../navigation/deepLinks';
import { PLUS_EARLY_ACCESS_PROMISE, PLUS_FREE_EARLY_ACCESS } from '../config/earlyAccess';
import { SUPPORT_EMAIL, SUPPORT_URL, buildSupportMailto } from '../config/support';
import { fonts } from '../components/typography';

type Props = NativeStackScreenProps<RootStackParamList, 'Help'>;

const FAQ: ReadonlyArray<{ q: string; a: string }> = [
  {
    q: 'How do I share my list with family?',
    a: 'Open the Family tab and tap Show QR code. On the other phone, tap Join a family and scan it. Not together? Tap Send invite link.',
  },
  {
    q: 'I got a new phone, how do I get my lists back?',
    a: 'If your lists were backed up, sign in to the same Google or Apple account and PantryRun offers to bring them back when you first open it. Or tap Family, then Join a family, and use your 12 recovery words.',
  },
  {
    q: "Why didn't I get a notification?",
    a: 'Alerts arrive when the app is open or was used recently.',
  },
  {
    q: 'Is my list private?',
    a: "Lists are encrypted on your phone and only your family's phones can read them. If you link a voice assistant, PantryRun's voice service gets a key so it can add items you speak.",
  },
  {
    q: 'What does PantryRun cost?',
    a: PLUS_FREE_EARLY_ACCESS
      ? `Nothing. ${PLUS_EARLY_ACCESS_PROMISE}`
      : 'Lists and family sharing are free. Plus is a yearly subscription: cancel any time on the subscriptions page in Google Play or the App Store.',
  },
];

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

export default function HelpScreen({ navigation }: Props) {
  const [appVersion, setAppVersion] = useState<string>(FALLBACK_APP_VERSION);
  const [otaTag, setOtaTag] = useState<string>('unknown');

  const theme = usePageTheme();
  const insets = useSafeAreaInsets();

  useEffect(() => {
    let active = true;
    (async () => {
      let version = FALLBACK_APP_VERSION;
      let build: string | null = null;
      try {
        const Application = await import('expo-application');
        if (
          typeof Application.nativeApplicationVersion === 'string' &&
          Application.nativeApplicationVersion.length > 0
        ) {
          version = Application.nativeApplicationVersion;
        }
        if (
          typeof Application.nativeBuildVersion === 'string' &&
          Application.nativeBuildVersion.length > 0
        ) {
          build = Application.nativeBuildVersion;
        }
      } catch {
        // keep fallback version
      }
      if (!active) return;
      setAppVersion(build ? `${version} (${build})` : version);
      try {
        const { getUpdateChannelInfo, formatVersionFooter } = await import('../updates/otaUpdates');
        if (!active) return;
        setOtaTag(formatVersionFooter(version, build, getUpdateChannelInfo()).detail);
      } catch {
        // optional OTA metadata
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const showMailFallback = () => {
    Alert.alert('Email not available', `Write to us at ${SUPPORT_EMAIL}`, [{ text: 'OK' }]);
  };

  const handleEmail = async () => {
    const url = buildSupportMailto({
      appVersion,
      platform: Platform.OS,
      osVersion: String(Platform.Version),
      otaTag,
    });
    try {
      const can = await Linking.canOpenURL(url);
      if (!can) {
        showMailFallback();
        return;
      }
      await Linking.openURL(url);
    } catch {
      showMailFallback();
    }
  };

  const handleWebsite = async () => {
    try {
      await Linking.openURL(SUPPORT_URL);
    } catch {
      Alert.alert('Could not open website', `Visit ${SUPPORT_URL} in your browser.`, [{ text: 'OK' }]);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: theme.bg, paddingTop: insets.top }]}>
    <ScrollView style={styles.container} contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
      <PageHeader title="Help" onBack={() => navigation.goBack()} />

      <PageCard title="How can we help?">
        <PageText>Check the quick answers below, or write to us and we'll get back to you.</PageText>
        <PageButton label="Email support" icon="mail-outline" onPress={handleEmail} />
        <PageButton label="Visit help website" kind="link" onPress={handleWebsite} />
      </PageCard>

      <PageCard title="Quick answers">
        {FAQ.map((item) => (
          <View key={item.q} style={styles.faqItem}>
            <Text style={[styles.faqQ, { color: theme.text }]}>{item.q}</Text>
            <PageText tone="quiet">{item.a}</PageText>
          </View>
        ))}
      </PageCard>
    </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  faqItem: { marginTop: 8 },
  faqQ: { fontFamily: fonts.bold, fontSize: 17, lineHeight: 23, marginBottom: 2 },
});
