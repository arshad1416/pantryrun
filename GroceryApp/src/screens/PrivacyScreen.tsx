/**
 * Privacy: what stays on the phone, what is sent and to whom, and the two
 * lookups people can switch on or off.
 */

import React, { useEffect, useState } from 'react';
import { Linking, ScrollView, StyleSheet, Switch, Text, TouchableOpacity, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { getSettings, updateSettings } from '../config/settings';
import type { AppSettings } from '../types';
import type { RootStackParamList } from '../navigation/deepLinks';
import { PageCard, PageHeader, PageText, usePageTheme } from '../components/PageKit';
import { fonts } from '../components/typography';

type Props = NativeStackScreenProps<RootStackParamList, 'Privacy'>;
type IconName = React.ComponentProps<typeof Ionicons>['name'];

const PRIVACY_URL = 'https://www.pantryrun.app/privacy';
const TERMS_URL = 'https://www.pantryrun.app/terms';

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

function Fact({ icon, title, children }: { icon: IconName; title: string; children: string }) {
  const theme = usePageTheme();
  return (
    <View style={styles.fact}>
      <View style={[styles.factIcon, { backgroundColor: theme.sectionBg }]}>
        <Ionicons name={icon} size={20} color={theme.title} />
      </View>
      <View style={styles.flex}>
        <Text style={[styles.factTitle, { color: theme.text }]}>{title}</Text>
        <Text textBreakStrategy="simple" style={[styles.factText, { color: theme.secondaryText }]}>{children}</Text>
      </View>
    </View>
  );
}

interface LookupProps {
  label: string;
  description: string;
  value: boolean;
  onChange: (value: boolean) => void;
}

function Lookup({ label, description, value, onChange }: LookupProps) {
  const theme = usePageTheme();
  return (
    <View style={styles.lookup}>
      <View style={styles.flex}>
        <Text style={[styles.factTitle, { color: theme.text }]}>{label}</Text>
        <Text textBreakStrategy="simple" style={[styles.factText, { color: theme.secondaryText }]}>{description}</Text>
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ false: theme.control, true: theme.primary }}
        thumbColor="#FFFFFF"
        accessibilityLabel={label}
      />
    </View>
  );
}

function LinkRow({ icon, label, url }: { icon: IconName; label: string; url: string }) {
  const theme = usePageTheme();
  return (
    <TouchableOpacity style={styles.link} onPress={() => Linking.openURL(url).catch(() => {})} accessibilityRole="link">
      <Ionicons name={icon} size={22} color={theme.link} />
      <Text style={[styles.linkText, { color: theme.text }]}>{label}</Text>
      <Ionicons name="open-outline" size={18} color={theme.secondaryText} />
    </TouchableOpacity>
  );
}

export default function PrivacyScreen({ navigation }: Props) {
  const theme = usePageTheme();
  const insets = useSafeAreaInsets();
  const [settings, setSettings] = useState<AppSettings>(getSettings);
  const [appVersion, setAppVersion] = useState(FALLBACK_APP_VERSION);

  useEffect(() => {
    let active = true;
    import('expo-application')
      .then(({ nativeApplicationVersion }) => {
        if (active && nativeApplicationVersion) setAppVersion(nativeApplicationVersion);
      })
      .catch(() => {}); // Keep the version from app.json.
    return () => {
      active = false;
    };
  }, []);

  const change = async (partial: Partial<AppSettings>) => setSettings(await updateSettings(partial));

  return (
    <View style={[styles.container, { backgroundColor: theme.bg, paddingTop: insets.top }]}>
      <PageHeader title="Privacy" onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>

        <PageCard title="The short version">
          <Fact icon="person-outline" title="No account">
            {'No name, email or phone number. No ads.'}
          </Fact>
          <Fact icon="lock-closed-outline" title="We can't read your lists">
            {'They are locked on your phone before they sync, and only your family has the key.'}
          </Fact>
          <Fact icon="phone-portrait-outline" title="Prices are matched on your phone">
            {'To find prices, the app sends the first 3 characters of your postal code, never your items.'}
          </Fact>
        </PageCard>

        <PageCard title="You choose">
          <Lookup
            label="Barcode names"
            description="Sends only the barcode number to Open Food Facts, a public database, to get the product's name."
            value={settings.barcodeScanningEnabled ?? false}
            onChange={(barcodeScanningEnabled) => void change({ barcodeScanningEnabled })}
          />
          <Lookup
            label="Store prices"
            description="Sends only the first 3 characters of your postal code to get prices from stores near you."
            value={settings.pricingOptedIn ?? false}
            onChange={(pricingOptedIn) => void change({ pricingOptedIn })}
          />
          <PageText tone="quiet">
            Crash reports and feedback have their own switch in Settings, “Share feedback & diagnostics”. They never include
            item names.
          </PageText>
        </PageCard>

        <PageCard title="What leaves your phone">
          <Fact icon="sync-outline" title="Your lists, locked">
            {'Only if you back up or share. They sync through PantryRun\'s server, or your own if you run one. Each change is deleted after 30 days. The latest locked copy stays so a new phone can get your lists back.'}
          </Fact>
          <Fact icon="newspaper-outline" title="Flyer photos you scan">
            {'The server has to see the photo to read its prices, so it isn\'t locked like your lists. Location details are removed first, and the photo is thrown away afterwards.'}
          </Fact>
          <Fact icon="mic-outline" title="Alexa, if you connect it">
            {'PantryRun\'s voice service gets a copy of your family\'s key so it can add what you say. It is used only for that.'}
          </Fact>
          <Fact icon="key-outline" title="A spare key for a new phone">
            {'Your recovery words are saved, locked, to your phone\'s own Google or Apple account, never to us. You can turn this off in Settings → Advanced.'}
          </Fact>
        </PageCard>

        <PageCard title="What stays on your phone">
          <PageText tone="quiet">
            List and item names are encrypted. Amounts, categories, times and past notifications are not, and rely on your
            phone's screen lock. The camera is used only while you scan.
          </PageText>
        </PageCard>

        <PageCard title="Deleting your data">
          <PageText tone="quiet">
            Settings → Erase this phone clears this phone. The phone's secure storage may still hold old key
            entries. Copies on your family's phones and the server are not erased.
          </PageText>
          <PageText tone="quiet">
            To remove the locked copy on the server too, first use Settings → Delete the server's copy. If you no longer
            have the app, write to privacy@pantryrun.app.
          </PageText>
        </PageCard>

        <PageCard>
          <LinkRow icon="document-text-outline" label="Full privacy policy" url={PRIVACY_URL} />
          <LinkRow icon="reader-outline" label="Terms of service" url={TERMS_URL} />
          <LinkRow icon="mail-outline" label="privacy@pantryrun.app" url="mailto:privacy@pantryrun.app" />
        </PageCard>

        <Text style={[styles.version, { color: theme.secondaryText }]}>PantryRun {appVersion}</Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flex: { flex: 1 },
  fact: { flexDirection: 'row', gap: 14, paddingVertical: 10 },
  factIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  factTitle: { fontFamily: fonts.bold, fontSize: 16, lineHeight: 22 },
  factText: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 21, marginTop: 2 },
  lookup: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 10 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 52 },
  linkText: { flex: 1, fontFamily: fonts.semibold, fontSize: 16 },
  version: { fontFamily: fonts.regular, fontSize: 13, textAlign: 'center', marginTop: 4 },
});
