/**
 * ContributeConsentModal — Privacy consent dialog for anonymous contributions.
 *
 * Phase F (Stage 3): Informed consent before enabling the contribution pipeline.
 *
 * This modal displays:
 *   - Exactly what data IS sent (§3-allowed fields)
 *   - What data is NEVER sent (deviceId, location, IP, name)
 *   - A choice of store granularity (chain+region vs exact branch)
 *
 * Design: plain-language, honest copy. No dark patterns. The user must
 * explicitly choose one of three options before dismissing the modal.
 */

import React from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  Modal,
  StyleSheet,
  ScrollView,
} from 'react-native';
import { fonts } from './typography';
import { themeColors, type ThemeColors } from './groceryTheme';
import { useActiveTheme } from '../state/useThemeStore';
import { dialogMetrics } from './dialog/dialogStyles';

// ─── Props ──────────────────────────────────────────────────────────────────

export interface ContributeConsentModalProps {
  /** Whether the modal is visible */
  visible: boolean;
  /** User confirmed with the given store granularity */
  onConfirm: (granularity: 'region' | 'branch') => void;
  /** User declined contribution entirely */
  onCancel: () => void;
  /** User declined but might want to revisit later (alternative to cancel) */
  onSkip: () => void;
}

// ─── Component ───────────────────────────────────────────────────────────────

/**
 * Consent modal for the anonymous contribution feature.
 *
 * Displays exactly what is and isn't sent with the contributed price data,
 * and lets the user choose their preferred store granularity.
 */
export default function ContributeConsentModal({
  visible,
  onConfirm,
  onCancel,
  onSkip,
}: ContributeConsentModalProps) {
  const c = themedColors(themeColors[useActiveTheme()]);
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onCancel}
    >
      <View style={[styles.overlay, c.overlay]}>
        <View style={[styles.modalContainer, c.modalContainer]}>
          <ScrollView
            style={styles.scrollArea}
            contentContainerStyle={styles.scrollContent}
          >
            <Text style={[styles.title, c.title]}>Help Improve Prices for Everyone</Text>

            <Text style={[styles.body, c.body]}>
              When you scan a flyer, you can optionally share anonymized
              price information to a shared pool. Other users who search for
              the same items will benefit from prices you've seen.
            </Text>

            {/* ── What's Sent ──────────────────────────────────── */}
            <View style={[styles.dataBox, c.dataBox]}>
              <Text style={[styles.dataBoxTitle, c.dataBoxTitle]}>✓ What's sent:</Text>
              <Text style={[styles.dataBoxText, c.dataBoxText]}>
                • Item name and normalized name{'\n'}
                • Price and unit price{'\n'}
                • Unit of measurement and size{'\n'}
                • Optional brand name{'\n'}
                • Optional regular price (if on sale){'\n'}
                • Sale end date (ISO week){'\n'}
                • Flyer week identifier{'\n'}
                • Store chain and region (see below)
              </Text>
            </View>

            {/* ── What's NEVER Sent ─────────────────────────────── */}
            <View style={[styles.dataBox, c.dataBox, c.dataBoxNever]}>
              <Text style={[styles.dataBoxTitle, c.dataBoxTitle, c.dataBoxTitleNever]}>
                ✗ NEVER sent:
              </Text>
              <Text style={[styles.dataBoxTextNever, c.dataBoxTextNever]}>
                • Your device ID{'\n'}
                • Your family ID{'\n'}
                • Your GPS location{'\n'}
                • Your IP address{'\n'}
                • Your name or account info{'\n'}
                • Exact scan time (coarsened to week){'\n'}
                • Exact store branch (unless you choose below)
              </Text>
            </View>

            <Text style={[styles.body, c.body]}>
              All timestamps are coarsened to ISO week granularity (e.g.
              "2026-W22") so that your precise scan time cannot be used
              for fingerprinting.
            </Text>

            {/* ── Granularity Choice ─────────────────────────────── */}
            <Text style={[styles.choiceLabel, c.choiceLabel]}>
              How specific should the store information be?
            </Text>

            <TouchableOpacity
              style={[styles.primaryButton, c.primaryButton]}
              onPress={() => onConfirm('region')}
              accessibilityRole="button"
              accessibilityLabel="Share chain and region only"
            >
              <Text style={[styles.primaryButtonText, c.primaryButtonText]}>
                🌍 Chain + Region only (recommended)
              </Text>
              <Text style={[styles.primaryButtonSubtext, c.primaryButtonSubtext]}>
                e.g. "Walmart — Toronto" — protects your exact branch
                location
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.secondaryButton, c.secondaryButton]}
              onPress={() => onConfirm('branch')}
              accessibilityRole="button"
              accessibilityLabel="Include exact branch"
            >
              <Text style={[styles.secondaryButtonText, c.secondaryButtonText]}>
                🏪 Include exact branch
              </Text>
              <Text style={[styles.secondaryButtonSubtext, c.secondaryButtonSubtext]}>
                e.g. "Walmart — 123 Main St." — more precise, but reveals
                your specific store
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.skipButton, c.skipButton]}
              onPress={onCancel}
              accessibilityRole="button"
              accessibilityLabel="Scan for yourself only"
            >
              <Text style={[styles.skipButtonText, c.skipButtonText]}>
                🔒 Scan for yourself only
              </Text>
              <Text style={[styles.skipButtonSubtext, c.skipButtonSubtext]}>
                No data shared. You can enable this later in Settings.
              </Text>
            </TouchableOpacity>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalContainer: {
    borderRadius: dialogMetrics.cardRadius,
    maxHeight: '90%',
    width: '100%',
    maxWidth: 440,
    overflow: 'hidden',
  },
  scrollArea: {
    flexGrow: 0,
  },
  scrollContent: {
    padding: 24,
  },
  title: {
    fontSize: 20,
    fontFamily: fonts.extrabold,
    lineHeight: 26,
    marginBottom: 12,
  },
  body: {
    fontFamily: fonts.regular,
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 12,
  },
  dataBox: {
    borderRadius: 18,
    padding: 14,
    marginBottom: 10,
  },
  dataBoxTitle: {
    fontSize: 14,
    fontFamily: fonts.bold,
    marginBottom: 6,
  },
  dataBoxText: {
    fontFamily: fonts.regular,
    fontSize: 13,
    lineHeight: 20,
  },
  dataBoxTextNever: {
    fontFamily: fonts.regular,
    fontSize: 13,
    lineHeight: 20,
  },
  choiceLabel: {
    fontSize: 15,
    fontFamily: fonts.semibold,
    marginBottom: 12,
    marginTop: 8,
  },
  primaryButton: {
    borderRadius: 18,
    padding: 14,
    marginBottom: 10,
    alignItems: 'center',
  },
  primaryButtonText: {
    fontSize: 15,
    fontFamily: fonts.bold,
    marginBottom: 4,
  },
  primaryButtonSubtext: {
    fontFamily: fonts.regular,
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 16,
  },
  secondaryButton: {
    borderRadius: 18,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1.5,
    alignItems: 'center',
  },
  secondaryButtonText: {
    fontSize: 15,
    fontFamily: fonts.bold,
    marginBottom: 4,
  },
  secondaryButtonSubtext: {
    fontFamily: fonts.regular,
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 16,
  },
  skipButton: {
    borderRadius: 18,
    padding: 14,
    alignItems: 'center',
    marginBottom: 4,
  },
  skipButtonText: {
    fontSize: 15,
    fontFamily: fonts.semibold,
    marginBottom: 4,
  },
  skipButtonSubtext: {
    fontFamily: fonts.regular,
    fontSize: 12,
    textAlign: 'center',
    lineHeight: 16,
  },
});

/** Theme colours for the consent popup, in the shared popup look. */
function themedColors(t: ThemeColors) {
  return {
    overlay: { backgroundColor: t.modalOverlay },
    modalContainer: { backgroundColor: t.cardBg },
    title: { color: t.title },
    body: { color: t.secondaryText },
    dataBox: { backgroundColor: t.noteBg, borderWidth: 1, borderColor: t.noteBorder },
    dataBoxTitle: { color: t.savingsText },
    dataBoxText: { color: t.savingsText },
    dataBoxNever: { backgroundColor: t.danger + '1A', borderColor: t.danger + '40' },
    dataBoxTitleNever: { color: t.danger },
    dataBoxTextNever: { color: t.danger },
    choiceLabel: { color: t.text },
    primaryButton: { backgroundColor: t.primary },
    primaryButtonText: { color: t.onPrimary },
    primaryButtonSubtext: { color: t.onPrimary, opacity: 0.85 },
    secondaryButton: { backgroundColor: t.cardBg, borderColor: t.primary },
    secondaryButtonText: { color: t.primary },
    secondaryButtonSubtext: { color: t.secondaryText },
    skipButton: { backgroundColor: t.btnBg },
    skipButtonText: { color: t.btnText },
    skipButtonSubtext: { color: t.secondaryText },
  };
}
