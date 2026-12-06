import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import QRCodeSVG from 'react-native-qrcode-svg';
import { fonts } from './typography';

interface QRCodeProps {
  data: string;
  size?: number;
  testID?: string;
}

export default function QRCode({ data, size = 200, testID }: QRCodeProps) {
  if (!data) {
    return (
      <View style={styles.fallback} testID={testID}>
        <Text style={styles.fallbackText}>No data</Text>
      </View>
    );
  }

  return (
    <View style={styles.container} testID={testID}>
      <QRCodeSVG
        value={data}
        size={size}
        ecl="L"
        quietZone={8}
        backgroundColor="white"
        color="black"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    padding: 16,
    borderRadius: 12,
    overflow: 'hidden',
  },
  fallback: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  fallbackText: {
    color: '#999',
    fontFamily: fonts.regular,
    fontSize: 14,
  },
});