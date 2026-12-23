/** FlyerCamera — photograph one or more flyer pages, or pick them from the library. */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { friendlyError } from '../utils/friendlyError';
import { Alert } from './dialog/dialogStore';
import { PageButton } from './PageKit';
import { CameraClose, CameraOff } from './ScannerView';
import { fonts } from './typography';

interface FlyerCameraProps {
  onDone: (images: string[]) => void;
  onCancel: () => void;
}

export default function FlyerCamera({ onDone, onCancel }: FlyerCameraProps) {
  const [permission, request] = useCameraPermissions();
  const insets = useSafeAreaInsets();
  const camera = useRef<CameraView>(null);
  const [pages, setPages] = useState<string[]>([]);
  const [capturing, setCapturing] = useState(false);

  useEffect(() => {
    if (permission && !permission.granted && permission.canAskAgain) void request();
    // Ask once, when the current answer is first known.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [permission === null]);

  const takePhoto = useCallback(async () => {
    setCapturing(true);
    try {
      const photo = await camera.current?.takePictureAsync({ quality: 0.7, skipProcessing: true });
      if (photo?.uri) setPages((p) => [...p, photo.uri]);
    } catch (err) {
      Alert.alert('Could not take the photo', friendlyError(err, 'Try again, or choose one from your photos.'));
    } finally {
      setCapturing(false);
    }
  }, []);

  const pickPhotos = useCallback(async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        quality: 0.7,
      });
      if (!result.canceled) setPages((p) => [...p, ...result.assets.map((a) => a.uri)]);
    } catch (err) {
      Alert.alert('Could not add that photo', friendlyError(err));
    }
  }, []);

  const cameraOff = permission !== null && !permission.granted;

  return (
    <View style={styles.fill}>
      {cameraOff ? (
        <CameraOff
          onClose={onCancel}
          canAsk={permission.canAskAgain}
          onAsk={request}
          fallback={{ label: 'Choose from your photos', onPress: pickPhotos }}
        />
      ) : (
        <>
          {permission ? <CameraView ref={camera} style={StyleSheet.absoluteFill} facing="back" /> : null}
          <CameraClose onPress={onCancel} />
        </>
      )}
      <View style={[styles.controls, { paddingBottom: insets.bottom + 16 }]}>
        {pages.length > 0 ? (
          <>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pages}>
              {pages.map((uri, i) => (
                <TouchableOpacity
                  key={uri}
                  onPress={() => setPages((p) => p.filter((u) => u !== uri))}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove page ${i + 1}`}
                >
                  <Image source={{ uri }} style={styles.page} />
                  <Ionicons name="close-circle" size={24} color="#FFFFFF" style={styles.remove} />
                </TouchableOpacity>
              ))}
            </ScrollView>
            <PageButton
              label={pages.length === 1 ? 'Read this page' : `Read ${pages.length} pages`}
              onPress={() => onDone(pages)}
            />
          </>
        ) : cameraOff ? null : (
          <Text style={styles.hint}>Fill the screen with one flyer page</Text>
        )}
        {cameraOff ? null : (
          <View style={styles.row}>
            <TouchableOpacity style={styles.side} onPress={pickPhotos} accessibilityRole="button" accessibilityLabel="Choose from your photos">
              <Ionicons name="images-outline" size={28} color="#FFFFFF" />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.shutter}
              onPress={takePhoto}
              disabled={capturing || !permission}
              accessibilityRole="button"
              accessibilityLabel="Take photo"
            >
              {capturing ? <ActivityIndicator color="#15803D" /> : <View style={styles.shutterInner} />}
            </TouchableOpacity>
            <View style={styles.side} />
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: '#0C120E' },
  controls: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 20, paddingTop: 16, backgroundColor: 'rgba(12, 18, 14, 0.62)' },
  hint: { color: '#FFFFFF', fontFamily: fonts.semibold, fontSize: 17, textAlign: 'center', marginBottom: 14 },
  pages: { gap: 10, paddingBottom: 12 },
  page: { width: 60, height: 80, borderRadius: 8 },
  remove: { position: 'absolute', top: 2, right: 2 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  side: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center' },
  shutter: { width: 76, height: 76, borderRadius: 38, borderWidth: 4, borderColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  shutterInner: { width: 58, height: 58, borderRadius: 29, backgroundColor: '#FFFFFF' },
});
