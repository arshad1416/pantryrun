/**
 * PriceSetup — first visit to the Shop tab: ask for the postal area, and say
 * plainly what turning on prices does.
 */

import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { getSettings, updateSettings } from '../config/settings';
import { normalizeFsa } from '../pricing/live-prices';
import { PageButton, PageCard, PageInput, PageText, usePageTheme } from './PageKit';
import { fonts } from './typography';

export default function PriceSetup({ onReady }: { onReady: () => void }) {
  const theme = usePageTheme();
  const [postalCode, setPostalCode] = useState(getSettings().flippFsa ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const turnOn = async (typed: string = postalCode) => {
    const fsa = normalizeFsa(typed);
    if (!fsa) {
      setError('Enter a Canadian postal code, like M5V 2T6.');
      return;
    }
    setError('');
    setBusy(true);
    try {
      const { connectToServer } = await import('../identity/serverConnection');
      const outcome = await connectToServer();
      if (outcome !== 'connected') {
        setError(
          outcome === 'offline'
            ? "Couldn't reach PantryRun. Check your internet connection and try again."
            : "Prices aren't available right now. Please try again later.",
        );
        return;
      }
      await updateSettings({ flippFsa: fsa, pricingOptedIn: true });
      onReady();
    } finally {
      setBusy(false);
    }
  };

  return (
    <View>
      <Text style={[styles.lead, { color: theme.text }]}>
        See which store has your list for less, and whether a second stop is worth it.
      </Text>
      <PageCard title="Where do you shop?">
        <PageInput
          value={postalCode}
          onChangeText={(text) => {
            setPostalCode(text);
            setError('');
          }}
          placeholder="Postal code"
          accessibilityLabel="Postal code"
          autoCapitalize="characters"
          maxLength={7}
          returnKeyType="done"
          onSubmitEditing={(e) => void turnOn(e.nativeEvent.text)}
          invalid={!!error}
        />
        {error ? <PageText tone="danger">{error}</PageText> : null}
        <PageText>
          Prices come from PantryRun's server, so this also keeps a locked backup of your lists there. Only your family can
          open it.
        </PageText>
        <PageButton label={busy ? 'One moment…' : 'Show prices near me'} onPress={() => void turnOn()} busy={busy} />
        <PageText tone="quiet">
          Only the first three characters are used. Your items are matched on this phone and never sent.
        </PageText>
      </PageCard>
    </View>
  );
}

const styles = StyleSheet.create({
  lead: { fontFamily: fonts.regular, fontSize: 18, lineHeight: 26, marginHorizontal: 20, marginTop: 4, marginBottom: 16 },
});
