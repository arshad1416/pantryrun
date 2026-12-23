/**
 * BarcodeScannerScreen — scan a product barcode (EAN-13/8, UPC-A/E), or type
 * the number printed under it.
 */

import React, { useCallback, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PageButton, PageCard, PageHeader, PageInput, PageText, usePageTheme } from './PageKit';
import ScannerView from './ScannerView';

interface BarcodeScannerScreenProps {
  onScan: (barcode: string) => void;
  onCancel: () => void;
}

const isBarcode = (code: string) => /^\d{8,14}$/.test(code);

export default function BarcodeScannerScreen({ onScan, onCancel }: BarcodeScannerScreenProps) {
  const theme = usePageTheme();
  const insets = useSafeAreaInsets();
  const [typing, setTyping] = useState(false);
  const [code, setCode] = useState('');
  // The camera reports the same barcode many times a second; only the first counts.
  const done = useRef(false);

  const submit = useCallback(
    (raw: string) => {
      const barcode = raw.trim();
      if (done.current || !isBarcode(barcode)) return;
      done.current = true;
      onScan(barcode);
    },
    [onScan],
  );

  if (!typing) {
    return (
      <ScannerView
        types={['ean13', 'ean8', 'upc_a', 'upc_e']}
        shape="wide"
        hint="Point at the barcode"
        onData={submit}
        onClose={onCancel}
        fallback={{ label: 'Type the number', onPress: () => setTyping(true) }}
      />
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: theme.bg, paddingTop: insets.top }]}>
      <PageHeader title="Type the barcode" onBack={() => setTyping(false)} />
      <PageCard>
        <PageText>It’s the number printed under the lines.</PageText>
        <PageInput
          value={code}
          onChangeText={(t) => setCode(t.replace(/\D/g, ''))}
          onSubmitEditing={(e) => submit(e.nativeEvent.text)}
          keyboardType="number-pad"
          maxLength={14}
          accessibilityLabel="Barcode number"
          autoFocus
        />
        <PageButton label="Look it up" onPress={() => submit(code)} disabled={!isBarcode(code)} />
      </PageCard>
    </View>
  );
}

const styles = StyleSheet.create({ container: { flex: 1 } });
