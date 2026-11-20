// Barra de filtros de Control de Calidad: rango de fechas (con atajos) y ubicación.
// Es solo de vista: los registros ya están cargados, aquí se decide cuáles se muestran.
import React from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, TextInput } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, spacing } from '@/src/theme';
import { dmyAIso } from '@/src/utils/fecha';

export type FiltrosCalidad = { desde: string; hasta: string; ubicacion: string | null };
export const FILTROS_VACIOS: FiltrosCalidad = { desde: '', hasta: '', ubicacion: null };

const norm = (t: string) => (t || '').trim().toLowerCase();

export function filtrosActivos(f: FiltrosCalidad): boolean {
  return !!(f.desde.trim() || f.hasta.trim() || f.ubicacion);
}

/** `fecha` en AAAA-MM-DD. Una fecha tecleada incompleta o inválida no filtra (el campo se marca en rojo). */
export function pasaFiltros(fecha: string, ubicacion: string, f: FiltrosCalidad): boolean {
  const d = dmyAIso(f.desde), h = dmyAIso(f.hasta);
  const dia = (fecha || '').slice(0, 10);
  if (d && dia < d) return false;
  if (h && dia > h) return false;
  if (f.ubicacion && norm(ubicacion) !== norm(f.ubicacion)) return false;
  return true;
}

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function atajos(): { label: string; desde: string; hasta: string }[] {
  const hoy = new Date();
  const hace7 = new Date(hoy); hace7.setDate(hoy.getDate() - 6);
  const mes = new Date(hoy.getFullYear(), hoy.getMonth(), 1);
  return [
    { label: 'Todo', desde: '', hasta: '' },
    { label: 'Hoy', desde: iso(hoy), hasta: iso(hoy) },
    { label: '7 días', desde: iso(hace7), hasta: iso(hoy) },
    { label: 'Este mes', desde: iso(mes), hasta: iso(hoy) },
  ];
}

export default function FiltrosCalidadBar({ filtros, onChange, ubicaciones, total, mostrados, etiquetaUbicacion = 'Ubicación' }: {
  filtros: FiltrosCalidad; onChange: (f: FiltrosCalidad) => void; ubicaciones: string[]; total: number; mostrados: number;
  etiquetaUbicacion?: string;
}) {
  const activo = filtrosActivos(filtros);
  const malD = !!filtros.desde.trim() && !dmyAIso(filtros.desde);
  const malH = !!filtros.hasta.trim() && !dmyAIso(filtros.hasta);
  const d = dmyAIso(filtros.desde), h = dmyAIso(filtros.hasta);

  return (
    <View style={st.box}>
      <View style={st.fila}>
        <Ionicons name="filter-outline" size={16} color={colors.primary} />
        <Text style={st.titulo}>Filtros</Text>
        <Text style={st.cuenta}>{activo ? `${mostrados} de ${total}` : `${total} registro(s)`}</Text>
        {activo ? (
          <Pressable accessibilityRole="button" onPress={() => onChange(FILTROS_VACIOS)} hitSlop={8} style={st.limpiar}>
            <Ionicons name="close-circle" size={14} color={colors.error} />
            <Text style={st.limpiarTxt}>Limpiar</Text>
          </Pressable>
        ) : null}
      </View>

      <Text style={st.label}>Fecha</Text>
      <View style={st.fila}>
        {atajos().map((a) => {
          const on = (filtros.desde === a.desde && filtros.hasta === a.hasta);
          return (
            <Pressable key={a.label} accessibilityRole="button" onPress={() => onChange({ ...filtros, desde: a.desde, hasta: a.hasta })}
              style={[st.chip, on && st.chipOn]}>
              <Text style={[st.chipTxt, on && { color: '#fff' }]}>{a.label}</Text>
            </Pressable>
          );
        })}
      </View>
      <View style={[st.fila, { marginTop: spacing.xs }]}>
        <TextInput value={filtros.desde} onChangeText={(t) => onChange({ ...filtros, desde: t })} placeholder="Desde (AAAA-MM-DD)"
          placeholderTextColor={colors.textMuted} autoCapitalize="none" style={[st.input, malD && { borderColor: colors.error }]} />
        <Text style={st.guion}>–</Text>
        <TextInput value={filtros.hasta} onChangeText={(t) => onChange({ ...filtros, hasta: t })} placeholder="Hasta (AAAA-MM-DD)"
          placeholderTextColor={colors.textMuted} autoCapitalize="none" style={[st.input, malH && { borderColor: colors.error }]} />
      </View>
      {d && h && d > h ? <Text style={st.error}>La fecha inicial es posterior a la final.</Text> : null}

      {ubicaciones.length > 0 ? (
        <>
          <Text style={st.label}>{etiquetaUbicacion}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            {[null, ...ubicaciones].map((u) => {
              const on = (filtros.ubicacion ?? null) === u;
              return (
                <Pressable key={u ?? 'todas'} accessibilityRole="button" onPress={() => onChange({ ...filtros, ubicacion: u })}
                  style={[st.chip, on && st.chipOn, { marginRight: spacing.xs }]}>
                  <Text style={[st.chipTxt, on && { color: '#fff' }]} numberOfLines={1}>{u ?? 'Todas'}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </>
      ) : null}
    </View>
  );
}

const st = StyleSheet.create({
  box: { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: spacing.sm, marginBottom: spacing.md },
  fila: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexWrap: 'wrap' },
  titulo: { fontSize: 12, fontWeight: '800', color: colors.text, textTransform: 'uppercase', letterSpacing: 0.5 },
  cuenta: { flex: 1, fontSize: 12, color: colors.textMuted, textAlign: 'right' },
  limpiar: { flexDirection: 'row', alignItems: 'center', gap: 2, marginLeft: spacing.xs },
  limpiarTxt: { fontSize: 12, fontWeight: '700', color: colors.error },
  label: { fontSize: 11, fontWeight: '700', color: colors.textMuted, marginTop: spacing.sm, marginBottom: 4 },
  chip: { paddingHorizontal: spacing.sm, paddingVertical: 6, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bg, maxWidth: 220 },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipTxt: { fontSize: 12, fontWeight: '700', color: colors.text },
  input: { flex: 1, minWidth: 130, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.sm, paddingVertical: 8, fontSize: 13, color: colors.text, backgroundColor: colors.bg },
  guion: { color: colors.textMuted },
  error: { fontSize: 11, color: colors.error, marginTop: 4 },
});
