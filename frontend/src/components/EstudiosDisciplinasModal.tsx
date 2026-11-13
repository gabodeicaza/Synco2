// Captura del "Seguimiento a Estudios y Análisis" de la Presentación: % de avance y estatus de
// las 10 disciplinas fijas, en el seguimiento GLOBAL del proyecto o por estación / intertramo.
// Hay un solo valor vigente por (alcance, disciplina): guardar lo sustituye, no apila filas.
import React, { useEffect, useMemo, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, TextInput, Alert, Modal, KeyboardAvoidingView, Platform,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { api, EstudioDisciplinaAvance, EstudioDisciplinaAvanceEstatus, LocationNode } from '@/src/api';
import { ESTUDIO_DISCIPLINA_AVANCE_KEYS, ESTUDIO_DISCIPLINA_AVANCE_LABEL } from '@/src/utils/estudioDisciplinas';
import { colors, radius, spacing } from '@/src/theme';
import { Button } from '@/src/components/Button';

const GLOBAL = '__global__';

interface Borrador { pct: string; estatus: EstudioDisciplinaAvanceEstatus }

const clave = (scope: string, disciplina: string) => `${scope}|${disciplina}`;

export default function EstudiosDisciplinasModal({ projectId, visible, onClose, puedeEscribir }: {
  projectId: string; visible: boolean; onClose: () => void; puedeEscribir: boolean;
}) {
  const insets = useSafeAreaInsets();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [estaciones, setEstaciones] = useState<LocationNode[]>([]);
  const [datos, setDatos] = useState<Record<string, Borrador>>({});
  const [sucias, setSucias] = useState<Set<string>>(new Set());
  const [scope, setScope] = useState<string>(GLOBAL);

  useEffect(() => {
    if (!visible) return;
    (async () => {
      try {
        setLoading(true);
        const [filas, nodos] = await Promise.all([
          api.listEstudioDisciplinaAvance(projectId),
          api.listNodes(projectId),
        ]);
        const mapa: Record<string, Borrador> = {};
        filas.forEach((f: EstudioDisciplinaAvance) => {
          mapa[clave(f.node_id || GLOBAL, f.disciplina)] = { pct: String(f.porcentaje), estatus: f.estatus };
        });
        const conDatos = new Set(filas.filter((f) => f.node_id).map((f) => f.node_id as string));
        setDatos(mapa);
        setSucias(new Set());
        setScope(GLOBAL);
        setEstaciones(
          nodos
            .filter((n) => n.tipo_nodo === 'estacion' || n.tipo_nodo === 'intertramo' || conDatos.has(n.id))
            .sort((a, b) => (a.order - b.order) || a.name.localeCompare(b.name)),
        );
      } catch (e: any) {
        Alert.alert('Error', e?.message || 'No se pudo cargar el seguimiento.');
      } finally {
        setLoading(false);
      }
    })();
  }, [visible, projectId]);

  const nombreScope = useMemo(
    () => (scope === GLOBAL ? 'Global' : estaciones.find((n) => n.id === scope)?.name || 'Estación'),
    [scope, estaciones],
  );

  function cambiar(disciplina: string, patch: Partial<Borrador>) {
    if (!puedeEscribir) return;
    const k = clave(scope, disciplina);
    setDatos((cur) => ({ ...cur, [k]: { ...{ pct: '', estatus: 'en_proceso' as const }, ...cur[k], ...patch } }));
    setSucias((cur) => new Set(cur).add(k));
  }

  function onPct(disciplina: string, txt: string) {
    const limpio = txt.replace(/[^0-9]/g, '').slice(0, 3);
    const n = parseInt(limpio, 10);
    // Al llegar a 100 % la disciplina queda terminada; si baja de 100, vuelve a en proceso.
    if (!Number.isNaN(n) && n >= 100) cambiar(disciplina, { pct: '100', estatus: 'terminado' });
    else cambiar(disciplina, { pct: limpio, estatus: datos[clave(scope, disciplina)]?.estatus === 'terminado' ? 'en_proceso' : (datos[clave(scope, disciplina)]?.estatus || 'en_proceso') });
  }

  function alternarEstatus(disciplina: string) {
    const actual = datos[clave(scope, disciplina)]?.estatus || 'en_proceso';
    cambiar(disciplina, { estatus: actual === 'terminado' ? 'en_proceso' : 'terminado' });
  }

  async function guardar() {
    const pendientes = Array.from(sucias);
    if (!pendientes.length) { onClose(); return; }
    const cuerpos = pendientes.map((k) => {
      const [sc, disciplina] = k.split('|');
      const b = datos[k];
      const porcentaje = Math.min(100, Math.max(0, parseInt(b.pct, 10) || 0));
      return { node_id: sc === GLOBAL ? null : sc, disciplina, porcentaje, estatus: b.estatus };
    });
    try {
      setSaving(true);
      for (const c of cuerpos) await api.upsertEstudioDisciplinaAvance(projectId, c);
      Alert.alert('Guardado', 'Seguimiento actualizado.');
      onClose();
    } catch (e: any) {
      Alert.alert('No se pudo guardar', e?.message || 'Inténtalo nuevamente.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
        <View style={styles.header}>
          <Pressable accessibilityRole="button" accessibilityLabel="Cerrar" onPress={onClose} hitSlop={10}>
            <Ionicons name="close" size={22} color={colors.text} />
          </Pressable>
          <Text style={styles.title}>Seguimiento a estudios y análisis</Text>
          <View style={{ width: 22 }} />
        </View>
        {loading ? <ActivityIndicator color={colors.primary} style={{ marginTop: spacing.xl }} /> : (
          <ScrollView contentContainerStyle={{ padding: spacing.md, paddingBottom: insets.bottom + spacing.xl }} keyboardShouldPersistTaps="handled">
            <Text style={styles.hint}>
              Avance de cada disciplina para la lámina de la Presentación. Elige Global o una estación; el valor guardado
              reemplaza al anterior.
            </Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, marginVertical: spacing.sm }}>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                {[{ id: GLOBAL, name: 'Global' }, ...estaciones].map((n) => (
                  <Pressable accessibilityRole="button" key={n.id} onPress={() => setScope(n.id)} style={[styles.chip, scope === n.id && styles.chipOn]}>
                    <Text style={[styles.chipTxt, scope === n.id && { color: '#fff' }]} numberOfLines={1}>{n.name}</Text>
                  </Pressable>
                ))}
              </View>
            </ScrollView>

            <Text style={styles.scopeTitle}>{nombreScope}</Text>
            <View style={styles.card}>
              {ESTUDIO_DISCIPLINA_AVANCE_KEYS.map((k, idx) => {
                const b = datos[clave(scope, k)];
                const terminado = b?.estatus === 'terminado';
                return (
                  <View key={k} style={[styles.fila, idx > 0 && styles.filaBorde]}>
                    <Text style={styles.disc} numberOfLines={2}>{ESTUDIO_DISCIPLINA_AVANCE_LABEL[k]}</Text>
                    <TextInput
                      value={b?.pct ?? ''}
                      onChangeText={(v) => onPct(k, v)}
                      editable={puedeEscribir}
                      keyboardType="number-pad"
                      placeholder="0"
                      placeholderTextColor={colors.textMuted}
                      maxLength={3}
                      style={styles.pct}
                    />
                    <Text style={styles.pctSigno}>%</Text>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={terminado ? 'Marcar en proceso' : 'Marcar terminado'}
                      onPress={() => alternarEstatus(k)}
                      disabled={!puedeEscribir}
                      style={[styles.estatus, terminado && styles.estatusOn]}
                    >
                      <Text style={[styles.estatusTxt, terminado && { color: '#fff' }]}>{terminado ? 'Terminado' : 'En proceso'}</Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>
            {puedeEscribir ? <Button label="Guardar" loading={saving} onPress={guardar} style={{ marginTop: spacing.lg }} /> : null}
          </ScrollView>
        )}
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  title: { fontSize: 16, fontWeight: '800', color: colors.text },
  hint: { fontSize: 12, color: colors.textMuted },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: radius.full, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, maxWidth: 200 },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipTxt: { fontSize: 12, fontWeight: '700', color: colors.text },
  scopeTitle: { fontSize: 13, fontWeight: '800', color: colors.textMuted, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: spacing.xs },
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border },
  fila: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: spacing.md },
  filaBorde: { borderTopWidth: 1, borderTopColor: colors.border },
  disc: { flex: 1, fontSize: 13, fontWeight: '700', color: colors.text },
  pct: { width: 52, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: 8, paddingVertical: 6, fontSize: 14, textAlign: 'right', color: colors.text, backgroundColor: colors.bg },
  pctSigno: { fontSize: 13, color: colors.textMuted, marginLeft: -4 },
  estatus: { minWidth: 86, paddingVertical: 6, paddingHorizontal: 8, borderRadius: radius.full, borderWidth: 1, borderColor: colors.border, alignItems: 'center', backgroundColor: colors.surface },
  estatusOn: { backgroundColor: colors.success, borderColor: colors.success },
  estatusTxt: { fontSize: 11, fontWeight: '700', color: colors.text },
});
