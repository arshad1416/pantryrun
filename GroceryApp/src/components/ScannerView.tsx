/**
 * ScannerView — full-screen camera that reads a code: a dimmed preview with a
 * clear window, one line saying what to point at, and a close button. Without
 * camera access it explains how to turn it on and still offers `fallback`.
 */

import React, { useEffect } from 'react';
import { Linking, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { CameraView, useCameraPermissions, type BarcodeType } from 'expo-camera';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PageButton, PageCard, PageHeader, PageText, usePageTheme } from './PageKit';
import { fonts } from './typography';

const WINDOW = { wide: { width: 280, height: 170 }, square: { width: 250, height: 250 } };
const DIM = 'rgba(12, 18, 14, 0.62)';

interface ScannerViewProps {
  types: BarcodeType[];
  onData: (data: string) => void;
  onClose: () => void;
  hint: string;
  shape: keyof typeof WINDOW;
  /** What to do instead of scanning, e.g. type the number. */
  fallback?: { label: string; onPress: () => void };
}

export default function ScannerView({ types, onData, onClose, hint, shape, fallback }: ScannerViewProps) {
  const [permission, request] = useCameraPermissions();
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (permission && !permission.granted && permission.canAskAgain) void request();
    // Ask once, when the current answer is first known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [permission === null]);

  if (permission && !permission.granted) {
    return <CameraOff onClose={onClose} canAsk={permission.canAskAgain} onAsk={request} fallback={fallback} />;
  }

  return (
    <View style={styles.fill}>
      {permission?.granted ? (
        <CameraView
          style={StyleSheet.absoluteFill}
          facing="back"
          barcodeScannerSettings={{ barcodeTypes: types }}
          onBarcodeScanned={({ data }) => onData(data)}
        />
      ) : null}
      <View style={styles.dim} />
      <View style={styles.middle}>
        <View style={styles.dim} />
        <View style={[styles.window, WINDOW[shape]]} />
        <View style={styles.dim} />
      </View>
      <View style={[styles.dim, styles.bottom, { paddingBottom: insets.bottom + 24 }]}>
        <Text style={styles.hint}>{hint}</Text>
        {fallback ? (
          <TouchableOpacity style={styles.fallback} onPress={fallback.onPress} accessibilityRole="button">
            <Text style={styles.fallbackText}>{fallback.label}</Text>
          </TouchableOpacity>
        ) : null}
      </View>
      <CameraClose onPress={onClose} />
    </View>
  );
}

export function CameraClose({ onPress }: { onPress: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <TouchableOpacity
      style={[styles.close, { top: insets.top + 8 }]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Close camera"
    >
      <Ionicons name="close" size={26} color="#FFFFFF" />
    </TouchableOpacity>
  );
}

interface CameraOffProps {
  onClose: () => void;
  canAsk: boolean;
  onAsk: () => void;
  fallback?: { label: string; onPress: () => void };
}

export function CameraOff({ onClose, canAsk, onAsk, fallback }: CameraOffProps) {
  const theme = usePageTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.fill, { backgroundColor: theme.bg, paddingTop: insets.top }]}>
      <PageHeader title="Camera is off" onBack={onClose} />
      <PageCard>
        <PageText>
          {canAsk
            ? 'PantryRun needs the camera to scan.'
            : 'To scan, allow the camera for PantryRun in your phone settings.'}
        </PageText>
        {canAsk ? (
          <PageButton label="Allow camera" onPress={onAsk} />
        ) : (
          <PageButton label="Open phone settings" onPress={() => void Linking.openSettings()} />
        )}
        {fallback ? <PageButton label={fallback.label} kind="link" onPress={fallback.onPress} /> : null}
      </PageCard>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: '#0C120E' },
  dim: { flex: 1, backgroundColor: DIM },
  middle: { flexDirection: 'row' },
  window: { borderWidth: 3, borderColor: '#FFFFFF' },
  bottom: { alignItems: 'center', justifyContent: 'space-between', paddingTop: 20, paddingHorizontal: 32 },
  hint: { color: '#FFFFFF', fontFamily: fonts.semibold, fontSize: 17, lineHeight: 24, textAlign: 'center' },
  fallback: {
    minHeight: 52,
    borderRadius: 26,
    paddingHorizontal: 24,
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
  },
  fallbackText: { color: '#FFFFFF', fontFamily: fonts.bold, fontSize: 17 },
  close: {
    position: 'absolute',
    left: 12,
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(12, 18, 14, 0.55)',
  },
});
