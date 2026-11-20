// Trazabilidad de control y contraste de concreto fresco (formato DIR-CAL-008).
// Lista los colados por tipo (concreto, relleno fluido, MR, plantilla) y permite
// importar el Excel del formato: una hoja por tipo, una fila por colado, con las
// ollas (remisión, unidad, horarios) y los resultados de contratista/supervisión.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, Alert, Modal } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import { api, TrazConcreto, TrazConcretoTipo, TrazResultados } from '@/src/api';
import { colors, radius, spacing } from '@/src/theme';
import { Button } from '@/src/components/Button';
import { confirm } from '@/src/utils/confirm';

const TIPOS: { key: TrazConcretoTipo; label: string }[] = [
  { key: 'concreto', label: 'Concreto fresco' }, { key: 'relleno_fluido', label: 'Relleno fluido' },
  { key: 'mr', label: 'MR' }, { key: 'plantilla', label: 'Plantilla' },
];

function fmtFecha(iso?: string | null): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso || '';
}

const unir = (l?: string[]) => (l && l.length ? l.join(' · ') : '—');
const hayResultados = (r?: TrazResultados) => !!r && Object.values(r).some((l) => l && l.length);

function Dato({ k, v }: { k: string; v: string }) {
  return (
    <View style={st.dato}>
      <Text style={st.datoK}>{k}</Text>
      <Text style={st.datoV}>{v}</Text>
    </View>
  );
}

function Resultados({ titulo, r }: { titulo: string; r?: TrazResultados }) {
  if (!hayResultados(r)) return null;
  return (
    <>
      <Text style={st.sub}>{titulo}</Text>
      <Dato k="Revenimiento" v={unir(r!.rev)} />
      <Dato k="Temperatura" v={unir(r!.temp)} />
      <Dato k="Masa unitaria" v={unir(r!.masa)} />
      <Dato k="Contenido de aire" v={unir(r!.aire)} />
      <Dato k="No. de informe" v={unir(r!.informe)} />
      <Dato k="No. de muestra" v={unir(r!.muestra)} />
    </>
  );
}

export default function TrazabilidadConcretoModal({ projectId, visible, onClose, puedeEscribir, puedeBorrarTodo, userId }: {
  projectId: string; visible: boolean; onClose: () => void; puedeEscribir: boolean; puedeBorrarTodo: boolean; userId?: string;
}) {
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState<TrazConcreto[]>([]);
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [tipo, setTipo] = useState<TrazConcretoTipo>('concreto');
  const [abierto, setAbierto] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setLoading(true);
      setItems(await api.listTrazConcreto(projectId));
    } catch (e: any) {
      Alert.alert('Error', e?.message || 'No se pudo cargar la trazabilidad.');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => { if (visible) load(); }, [visible, load]);

  const cuenta = useMemo(() => {
    const c: Record<string, number> = {};
    for (const it of items) c[it.tipo] = (c[it.tipo] || 0) + 1;
    return c;
  }, [items]);
  const filas = useMemo(() => items.filter((i) => i.tipo === tipo), [items, tipo]);

  async function importar() {
    try {
      const r = await DocumentPicker.getDocumentAsync({
        type: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.ms-excel', '*/*'],
        copyToCacheDirectory: true,
      });
      if (r.canceled || !r.assets?.[0]) return;
      const a = r.assets[0];
      setImporting(true);
      const res = await api.importTrazConcreto(projectId, { uri: a.uri, name: a.name || 'trazabilidad.xlsx', mimeType: a.mimeType });
      await load();
      const extra = [
        res.duplicados ? `${res.duplicados} ya estaban registrados y se omitieron.` : '',
        ...res.omitidas.map((o) => `Omitida: ${o}`),
      ].filter(Boolean).join('\n');
      Alert.alert('Importación lista', `${res.creados} colado(s) importados.${extra ? `\n${extra}` : ''}`);
    } catch (e: any) {
      Alert.alert('No se pudo importar', e?.message || 'Intentalo nuevamente.');
    } finally {
      setImporting(false);
    }
  }

  async function borrar(it: TrazConcreto) {
    const ok = await confirm('Eliminar colado', `¿Eliminar el colado del ${fmtFecha(it.fecha)} (${it.ubicacion || it.elemento})?`, {
      confirmText: 'Eliminar', destructive: true,
    });
    if (!ok) return;
    try {
      await api.deleteTrazConcreto(projectId, it.id);
      await load();
    } catch (e: any) {
      Alert.alert('No se pudo eliminar', e?.message || 'Intentalo nuevamente.');
    }
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
        <View style={st.header}>
          <Pressable accessibilityRole="button" accessibilityLabel="Cerrar" hitSlop={10} onPress={onClose}>
            <Ionicons name="close" size={24} color={colors.text} />
          </Pressable>
          <Text style={st.title} numberOfLines={1}>Trazabilidad de concreto fresco</Text>
          <View style={{ width: 24 }} />
        </View>
        <ScrollView contentContainerStyle={{ padding: spacing.md, paddingBottom: insets.bottom + spacing.xl }}>
          {puedeEscribir ? (
            <Button label="Importar Excel (DIR-CAL-008)" loading={importing} onPress={importar} />
          ) : null}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: spacing.md }}>
            {TIPOS.map((t) => (
              <Pressable key={t.key} accessibilityRole="button" onPress={() => { setTipo(t.key); setAbierto(null); }}
                style={[st.chip, tipo === t.key && st.chipOn]}>
                <Text style={[st.chipTxt, tipo === t.key && { color: '#fff' }]}>{t.label} ({cuenta[t.key] || 0})</Text>
              </Pressable>
            ))}
          </ScrollView>
          {loading ? <ActivityIndicator color={colors.primary} style={{ marginTop: spacing.md }} /> : null}
          {!loading && filas.length === 0 ? (
            <Text style={st.vacio}>
              {puedeEscribir ? 'Sin colados de este tipo. Importa el Excel del formato DIR-CAL-008.' : 'Sin colados de este tipo.'}
            </Text>
          ) : null}
          {filas.map((it) => {
            const open = abierto === it.id;
            const puedeBorrar = puedeEscribir && (puedeBorrarTodo || it.created_by === userId);
            return (
              <View key={it.id} style={st.card}>
                <Pressable accessibilityRole="button" onPress={() => setAbierto(open ? null : it.id)} style={st.cardHead}>
                  <View style={{ flex: 1 }}>
                    <Text style={st.fecha}>{fmtFecha(it.fecha)} · {it.vol_total ? `${it.vol_total} m³` : 'sin volumen'} · {it.remisiones.length} olla(s)</Text>
                    <Text style={st.desc} numberOfLines={open ? undefined : 2}>
                      {[it.ubicacion, it.tipo_elemento, it.elemento].filter(Boolean).join(' — ') || 'Sin ubicación'}
                    </Text>
                    {it.cumplimiento ? <Text style={st.cumple}>{it.cumplimiento}</Text> : null}
                  </View>
                  {puedeBorrar ? (
                    <Pressable accessibilityRole="button" accessibilityLabel="Eliminar" hitSlop={8} onPress={() => borrar(it)}>
                      <Ionicons name="trash-outline" size={18} color={colors.error} />
                    </Pressable>
                  ) : null}
                  <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.textMuted} />
                </Pressable>
                {open ? (
                  <View style={{ marginTop: spacing.sm }}>
                    <Dato k="Volumen por unidad (m³)" v={unir(it.vol_arribo)} />
                    <Dato k="No. de remisión" v={unir(it.remisiones)} />
                    <Dato k="No. de unidad" v={unir(it.unidades)} />
                    <Dato k="Salida de planta" v={unir(it.hora_salida)} />
                    <Dato k="Llegada a obra" v={unir(it.hora_llegada)} />
                    <Dato k="Inicio de colado" v={unir(it.hora_inicio)} />
                    <Dato k="Término de colado" v={unir(it.hora_termino)} />
                    <Resultados titulo="Resultados de la contratista" r={it.contratista} />
                    <Resultados titulo="Resultados de la supervisión" r={it.supervision} />
                    {it.observaciones ? (<><Text style={st.sub}>Observaciones</Text><Text style={st.datoV}>{it.observaciones}</Text></>) : null}
                    <Text style={st.sub}>Encabezado del formato</Text>
                    {[
                      ['Premezcladora', it.enc.cia_premezcladora], ['Planta', it.enc.planta], ['Resistencia', it.enc.resistencia],
                      ['Edad', it.enc.edad], ['Revenimiento requerido', it.enc.rev_req], ['Masa unitaria requerida', it.enc.masa_unitaria_req],
                      ['Lab. contratista', it.enc.lab_contratista], ['Lab. supervisión', it.enc.lab_supervision],
                      ['Periodo', it.enc.periodo], ['Clave del documento', it.enc.clave_documento],
                    ].filter(([, v]) => v).map(([k, v]) => <Dato key={k} k={k as string} v={v as string} />)}
                  </View>
                ) : null}
              </View>
            );
          })}
        </ScrollView>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  title: { fontSize: 16, fontWeight: '800', color: colors.text, flex: 1, textAlign: 'center' },
  chip: { paddingHorizontal: spacing.md, paddingVertical: 8, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, marginRight: spacing.sm },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipTxt: { fontSize: 12, fontWeight: '700', color: colors.text },
  vacio: { color: colors.textMuted, fontSize: 13, textAlign: 'center', marginTop: spacing.lg },
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: spacing.sm, marginTop: spacing.sm },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  fecha: { fontSize: 11, fontWeight: '700', color: colors.textMuted },
  desc: { fontSize: 13, fontWeight: '600', color: colors.text },
  cumple: { fontSize: 11, fontWeight: '800', color: colors.primary, marginTop: 2 },
  sub: { fontSize: 12, fontWeight: '800', color: colors.text, textTransform: 'uppercase', marginTop: spacing.sm, marginBottom: 2 },
  dato: { flexDirection: 'row', gap: spacing.sm, paddingVertical: 2 },
  datoK: { width: 140, fontSize: 12, color: colors.textMuted, fontWeight: '700' },
  datoV: { flex: 1, fontSize: 12, color: colors.text },
});
