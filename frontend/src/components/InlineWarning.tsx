// Advertencia en línea (ámbar): algo no impide continuar pero conviene saberlo, por ejemplo un
// dato que todavía no se tiene. Mismo formato que InlineError, sin bloquear nada.
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius } from '@/src/theme';

const TEXTO_AMBAR = '#92400E';

export function InlineWarning({ message, style }: { message?: string | null; style?: any }) {
  if (!message) return null;
  return (
    <View style={[styles.box, style]} accessibilityRole="alert" accessibilityLiveRegion="polite">
      <Ionicons name="warning-outline" size={16} color={TEXTO_AMBAR} />
      <Text style={styles.text}>{message}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.warningBg, padding: 10, borderRadius: radius.md },
  text: { color: TEXTO_AMBAR, fontSize: 13, flex: 1, fontWeight: '600' },
});
