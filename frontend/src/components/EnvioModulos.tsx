// Debajo de cada actividad del reporte: "También va a…" Seguridad, Calidad o
// Ambiental. Solo aparecen los destinos del área del usuario.
import React from 'react';
import { View, Text, Pressable, TextInput, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { JerarquiaInforme } from '@/src/api';
import { JerarquiaInformePicker } from '@/src/components/JerarquiaInformePicker';
import { colors, radius, spacing } from '@/src/theme';
import { DESTINOS, Envio, nuevoEnvio, TIPOS_ACCIDENTE } from '@/src/utils/envioModulos';

const CAMPOS: Record<string, { key: string; label: string }[]> = {
  seguridad: [{ key: 'trabajador', label: 'Nombre del trabajador (opcional)' }],
  prueba_calidad: [
    { key: 'tipo', label: 'Tipo de prueba' },
    { key: 'elemento', label: 'Elemento' },
    { key: 'localizacion', label: 'Localización / eje' },
    { key: 'muestra_no', label: 'Muestra No.' },
  ],
};

const OPCIONES: Record<string, { campo: string; opciones: { key: string; label: string }[] }> = {
  seguridad: { campo: 'tipo_registro', opciones: TIPOS_ACCIDENTE },
  ambiental: {
    campo: 'tipo',
    opciones: [{ key: 'cumplimiento', label: 'Cumplimiento' }, { key: 'incumplimiento', label: 'Incumplimiento' }],
  },
};

export function EnvioModulos({
  envios, destinos, jerarquiaReporte, sinFotos, onChange,
}: {
  envios: Envio[];
  destinos: typeof DESTINOS;
  jerarquiaReporte: JerarquiaInforme;
  sinFotos: boolean;
  onChange: (envios: Envio[]) => void;
}) {
  const libres = destinos.filter((d) => !envios.some((e) => e.destino === d.key));
  if (!envios.length && !libres.length) return null;
  const patch = (uid: string, cambio: Partial<Envio>) =>
    onChange(envios.map((e) => (e.uid === uid ? { ...e, ...cambio } : e)));
  const setDato = (e: Envio, key: string, value: string) => patch(e.uid, { datos: { ...e.datos, [key]: value } });

  return (
    <View style={styles.wrap}>
      {envios.map((e) => (
        <View key={e.uid} style={styles.card}>
          <View style={styles.head}>
            <Text style={styles.title}>{DESTINOS.find((d) => d.key === e.destino)?.label || e.destino}</Text>
            {e.enviado ? (
              <Text style={styles.hint}>Ya enviado</Text>
            ) : (
              <Pressable accessibilityRole="button" accessibilityLabel="Quitar envío" hitSlop={8} onPress={() => onChange(envios.filter((x) => x.uid !== e.uid))}>
                <Ionicons name="close-circle" size={20} color={colors.textMuted} />
              </Pressable>
            )}
          </View>
          {OPCIONES[e.destino] ? (
            <View style={styles.row}>
              {OPCIONES[e.destino].opciones.map((o) => {
                const on = e.datos[OPCIONES[e.destino].campo] === o.key;
                return (
                  <Pressable accessibilityRole="button" key={o.key} onPress={() => setDato(e, OPCIONES[e.destino].campo, o.key)} style={[styles.chip, on && styles.chipOn]}>
                    <Text style={[styles.chipTxt, on && styles.chipTxtOn]}>{o.label}</Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
          {(CAMPOS[e.destino] || []).map((c) => (
            <TextInput key={c.key} value={e.datos[c.key] || ''} onChangeText={(v) => setDato(e, c.key, v)} placeholder={c.label} accessibilityLabel={c.label} style={styles.input} />
          ))}
          {e.destino === 'control_calidad' && sinFotos ? (
            <Text style={styles.warn}>Agrega fotos al reporte: Control de calidad sin foto no sale en el informe.</Text>
          ) : null}
          <JerarquiaInformePicker value={e.jerarquia || jerarquiaReporte} onChange={(j) => patch(e.uid, { jerarquia: j })} />
          {e.enviado ? <Text style={styles.hint}>Para borrarlo, hazlo en el módulo.</Text> : null}
        </View>
      ))}
      {libres.length ? (
        <View style={styles.row}>
          <Text style={styles.hint}>También va a:</Text>
          {libres.map((d) => (
            <Pressable accessibilityRole="button" key={d.key} onPress={() => onChange([...envios, nuevoEnvio(d.key)])} style={styles.chip}>
              <Text style={styles.chipTxt}>+ {d.label}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6, marginBottom: spacing.md },
  card: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.sm, gap: 6, backgroundColor: colors.surface },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  title: { fontSize: 13, fontWeight: '800', color: colors.text },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  chip: { paddingHorizontal: spacing.md, paddingVertical: 7, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bg },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipTxt: { fontSize: 12, fontWeight: '700', color: colors.text },
  chipTxtOn: { color: '#fff' },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.sm, paddingVertical: 8, fontSize: 13, color: colors.text, backgroundColor: colors.bg },
  hint: { fontSize: 11, color: colors.textMuted },
  warn: { fontSize: 11, color: colors.error },
});
