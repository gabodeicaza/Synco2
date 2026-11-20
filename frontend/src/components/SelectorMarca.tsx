// Marca del proyecto: Dirac o LabDirac. Solo cambia los logos que llevan los informes y exportaciones.
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { t } from '@/src/i18n';
import { colors, radius, spacing } from '@/src/theme';

export type Marca = 'dirac' | 'labdirac';
export const MARCA_DEFECTO: Marca = 'dirac';
const MARCAS: Marca[] = ['dirac', 'labdirac'];

export function SelectorMarca({
  value, onChange, disabled = false,
}: {
  value: Marca;
  onChange: (m: Marca) => void;
  disabled?: boolean;
}) {
  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>{t('marcaProyecto.titulo')}</Text>
      <Text style={styles.ayuda}>{t('marcaProyecto.ayuda')}</Text>
      <View style={styles.chips} accessibilityRole="radiogroup">
        {MARCAS.map((m) => {
          const activo = m === value;
          return (
            <Pressable
              key={m}
              accessibilityRole="radio"
              accessibilityState={{ selected: activo, disabled }}
              accessibilityLabel={t(`marcaProyecto.${m}`)}
              disabled={disabled}
              onPress={() => onChange(m)}
              style={[styles.chip, activo && styles.chipActivo]}
            >
              <Text style={[styles.chipTxt, activo && styles.chipTxtActivo]}>{t(`marcaProyecto.${m}`)}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginBottom: spacing.md },
  label: { fontSize: 13, fontWeight: '700', color: colors.textBody },
  ayuda: { fontSize: 12, color: colors.textMuted, marginTop: 2, marginBottom: spacing.sm },
  chips: { flexDirection: 'row', gap: spacing.sm },
  chip: {
    flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center',
    borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
  },
  chipActivo: { borderColor: colors.primary, backgroundColor: colors.primaryLight },
  chipTxt: { fontSize: 14, fontWeight: '700', color: colors.text },
  chipTxtActivo: { color: colors.primaryDark },
});
