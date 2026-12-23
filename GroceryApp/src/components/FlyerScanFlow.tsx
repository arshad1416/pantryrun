/**
 * FlyerScanFlow — end-to-end flyer scanning UI.
 *
 * Ties together the pieces that already existed but were never wired:
 *   1. Store picker (flyer prices are per-store; the extractor can't know
 *      which store a photographed flyer belongs to)
 *   2. FlyerCamera (multi-page capture)
 *   3. processFlyerImage() pipeline (EXIF strip → RelayExtractor → confidence
 *      gate → image discard)
 *   4. flyerScanAdapter.submitScannedPrices() so prices surface through the
 *      normal price registry
 *
 * PRIVACY: the flyer image is sent to the relay's extract endpoint in
 * plaintext over TLS (EXIF-stripped). This channel is NOT zero-knowledge —
 * see src/pricing/relay-extractor.ts. The disclosure below is shown in the
 * store-picker step every time.
 */

import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  Modal,
  StyleSheet,
  ActivityIndicator,
  ScrollView,
} from 'react-native';

import { Ionicons } from '@expo/vector-icons';
import FlyerCamera from './FlyerCamera';
import { PageButton, PageCard, PageHeader, PageText } from './PageKit';
import { processFlyerImage } from '../pricing/flyer-pipeline';
import { relayExtractor } from '../pricing/relay-extractor';
import { flyerScanAdapter } from '../pricing/flyer-scan';
import type { ScannedFlyerPrice } from '../pricing/flyer-types';
import { themeColors } from './groceryTheme';
import { fonts } from './typography';
import { friendlyError } from '../utils/friendlyError';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

// ─── Props ──────────────────────────────────────────────────────────────────

export interface FlyerScanFlowProps {
  visible: boolean;
  onClose: () => void;
  /** Stores the user can attribute the flyer to (from availableStores). */
  stores: { storeId: string; storeName: string }[];
  /** Called after prices were submitted so the caller can refresh price state. */
  onComplete: (priceCount: number, storeName: string) => void;
  theme: typeof themeColors.light;
}

type Step = 'store' | 'capture' | 'processing' | 'done' | 'error';

// ─── Component ──────────────────────────────────────────────────────────────

export default function FlyerScanFlow({
  visible,
  onClose,
  stores,
  onComplete,
  theme,
}: FlyerScanFlowProps) {
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<Step>('store');
  const [store, setStore] = useState<{ storeId: string; storeName: string } | null>(null);
  const [resultCount, setResultCount] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const reset = useCallback(() => {
    setStep('store');
    setStore(null);
    setResultCount(0);
    setErrorMessage(null);
  }, []);

  const handleClose = useCallback(() => {
    reset();
    onClose();
  }, [onClose, reset]);

  const handleImages = useCallback(
    async (images: string[]) => {
      if (!store) return;
      setStep('processing');
      try {
        const allPrices: ScannedFlyerPrice[] = [];
        let pipelineError: string | null = null;

        for (const uri of images) {
          const result = await processFlyerImage(uri, relayExtractor);
          if (result.error) pipelineError = result.error;
          // Attribute every extracted price to the user-selected store
          for (const price of result.prices) {
            allPrices.push({
              ...price,
              storeId: store.storeId,
              storeName: store.storeName,
            });
          }
        }

        if (allPrices.length === 0) {
          if (pipelineError) {
            console.warn('[flyer-scan] extraction error:', pipelineError);
          }
          setErrorMessage(
            "We couldn't read any prices from that photo. Try a sharper, well-lit photo of one page at a time.",
          );
          setStep('error');
          return;
        }

        await flyerScanAdapter.submitScannedPrices(allPrices);
        setResultCount(allPrices.length);
        setStep('done');
        onComplete(allPrices.length, store.storeName);
      } catch (err) {
        setErrorMessage(friendlyError(err, "We couldn't read that photo. Try again in a moment."));
        setStep('error');
      }
    },
    [store, onComplete],
  );

  const renderBody = () => {
    switch (step) {
      case 'store':
        return (
          <PageCard title="Which store is this flyer from?">
            <ScrollView style={styles.storeList}>
              {stores.map((s) => (
                <TouchableOpacity
                  key={s.storeId}
                  style={[styles.storeRow, { borderColor: theme.border }]}
                  onPress={() => {
                    setStore(s);
                    setStep('capture');
                  }}
                  accessibilityRole="button"
                >
                  <Text style={[styles.storeName, { color: theme.text }]}>{s.storeName}</Text>
                  <Ionicons name="chevron-forward" size={20} color={theme.secondaryText} />
                </TouchableOpacity>
              ))}
              {stores.length === 0 ? <PageText tone="quiet">Look up prices on the Shop tab first, then come back.</PageText> : null}
            </ScrollView>
            <PageText tone="quiet">
              Your photo is sent to PantryRun’s server (or your own, if you run one) to read the prices, then deleted. Unlike your
              lists, the server can see it. Location details are removed first.
            </PageText>
          </PageCard>
        );
      case 'capture':
        return <FlyerCamera onDone={handleImages} onCancel={handleClose} />;
      case 'processing':
        return (
          <PageCard>
            <ActivityIndicator size="large" color={theme.link} style={styles.spinner} />
            <PageText>Reading the prices. This can take a minute.</PageText>
          </PageCard>
        );
      case 'done':
        return (
          <PageCard title={resultCount === 1 ? 'Found 1 price' : `Found ${resultCount} prices`}>
            <PageText>{store?.storeName} prices now count when you compare stores and plan a trip.</PageText>
            <PageButton label="Done" onPress={handleClose} />
          </PageCard>
        );
      case 'error':
        return (
          <PageCard title="No prices found">
            <PageText>{errorMessage}</PageText>
            <PageButton label="Try another photo" onPress={() => setStep('capture')} />
          </PageCard>
        );
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      onRequestClose={handleClose}
      statusBarTranslucent
      navigationBarTranslucent
    >
      {step === 'capture' ? (
        renderBody()
      ) : (
        <View style={[styles.container, { backgroundColor: theme.bg, paddingTop: insets.top, paddingBottom: insets.bottom }]}>
          <PageHeader title="Scan a flyer" onBack={handleClose} />
          {renderBody()}
        </View>
      )}
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  storeList: { maxHeight: 360, marginBottom: 14 },
  storeRow: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  storeName: { fontSize: 17, fontFamily: fonts.semibold },
  spinner: { marginVertical: 20 },
});
