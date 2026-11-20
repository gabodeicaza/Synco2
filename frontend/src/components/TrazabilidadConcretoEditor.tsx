// Editor de un colado de la trazabilidad de concreto fresco (DIR-CAL-008).
// Las ollas se editan como filas (una por camión); al guardar se convierten de
// nuevo a las listas paralelas que guarda el backend.
import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, TextInput, Alert, Modal, KeyboardAvoidingView, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { api, TrazConcreto, TrazConcretoTipo } from '@/src/api';
import { colors, radius, spacing } from '@/src/theme';
import { Button } from '@/src/components/Button';
import { fechaTecleadaOk, FECHA_AYUDA } from '@/src/utils/fecha';

export const TRAZ_TIPOS: { key: TrazConcretoTipo; label: string }[] = [
  { key: 'concreto', label: 'Concreto fresco' }, { key: 'relleno_fluido', label: 'Relleno fluido' },
  { key: 'mr', label: 'MR' }, { key: 'plantilla', label: 'Plantilla' },
];

type Olla = {
  vol: string; remision: string; unidad: string; salida: string; llegada: string; inicio: string; termino: string;
  revC: string; tempC: string; revS: string; tempS: string;
};
const OLLA_VACIA: Olla = { vol: '', remision: '', unidad: '', salida: '', llegada: '', inicio: '', termino: '', revC: '', tempC: '', revS: '', tempS: '' };

/** Número de ollas = la lista más larga: así no se pierde ningún dato al editar. */
export function ollasDe(it: TrazConcreto): Olla[] {
  const n = Math.max(
    it.vol_arribo.length, it.remisiones.length, it.unidades.length, it.hora_salida.length, it.hora_llegada.length,
    it.hora_inicio.length, it.hora_termino.length, it.contratista.rev.length, it.contratista.temp.length,
    it.supervision.rev.length, it.supervision.temp.length,
  );
  return Array.from({ length: n }, (_, i) => ({
    vol: it.vol_arribo[i] || '', remision: it.remisiones[i] || '', unidad: it.unidades[i] || '',
    salida: it.hora_salida[i] || '', llegada: it.hora_llegada[i] || '', inicio: it.hora_inicio[i] || '', termino: it.hora_termino[i] || '',
    revC: it.contratista.rev[i] || '', tempC: it.contratista.temp[i] || '', revS: it.supervision.rev[i] || '', tempS: it.supervision.temp[i] || '',
  }));
}

const lista = (ollas: Olla[], k: keyof Olla) => ollas.map((o) => o[k].trim());
// Quita vacíos al final para no guardar listas de "" cuando no hay resultados.
const recorta = (l: string[]) => { const c = [...l]; while (c.length && !c[c.length - 1]) c.pop(); return c; };
const comas = (l: string[]) => l.join(', ');
const desdeComas = (t: string) => t.split(',').map((x) => x.trim()).filter(Boolean);

function hoyISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const vaciaRes = () => ({ rev: [], temp: [], masa: [], aire: [], informe: [], muestra: [] });
const colado = (tipo: TrazConcretoTipo): TrazConcreto => ({
  id: '', project_id: '', tipo, enc: {}, ubicacion: '', tipo_elemento: '', elemento: '', fecha: hoyISO(), vol_total: '',
  vol_arribo: [], remisiones: [], unidades: [], hora_salida: [], hora_llegada: [], hora_inicio: [], hora_termino: [],
  contratista: vaciaRes(), supervision: vaciaRes(), cumplimiento: '', observaciones: '', created_by: '',
});

function formDe(item: TrazConcreto) {
  return {
    tipo: item.tipo, ubicacion: item.ubicacion, tipo_elemento: item.tipo_elemento, elemento: item.elemento, fecha: item.fecha,
    vol_total: item.vol_total, cumplimiento: item.cumplimiento, observaciones: item.observaciones,
    enc: { ...item.enc } as Record<string, string>, ollas: ollasDe(item),
    masaC: comas(item.contratista.masa), aireC: comas(item.contratista.aire), infC: comas(item.contratista.informe), muC: comas(item.contratista.muestra),
    masaS: comas(item.supervision.masa), aireS: comas(item.supervision.aire), infS: comas(item.supervision.informe), muS: comas(item.supervision.muestra),
  };
}

const ENC_CAMPOS: [string, string][] = [
  ['cia_premezcladora', 'Compañía premezcladora'], ['planta', 'Planta'], ['clave_producto', 'Clave de producto'],
  ['resistencia', "Resistencia (f'c)"], ['edad', 'Edad'], ['tolerancia_temp', 'Tolerancia de temperatura'],
  ['masa_unitaria_req', 'Masa unitaria requerida'], ['rev_req', 'Revenimiento requerido'], ['aire_req', 'Contenido de aire requerido'],
  ['lab_contratista', 'Laboratorio de la contratista'], ['lab_supervision', 'Laboratorio de supervisión'],
  ['edades_ensaye', 'Edades de ensaye (días)'], ['periodo', 'Periodo'], ['clave_documento', 'Clave del documento'],
];

function Campo({ label, value, onChange, placeholder, multiline, flex, keyboardType }: {
  label: string; value: string; onChange: (t: string) => void; placeholder?: string; multiline?: boolean; flex?: number; keyboardType?: 'default' | 'numeric';
}) {
  return (
    <View style={{ flex, minWidth: flex ? 0 : undefined }}>
      <Text style={st.label}>{label}</Text>
      <TextInput value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor={colors.textMuted}
        style={[st.input, multiline && { minHeight: 72, textAlignVertical: 'top' }]} multiline={multiline} keyboardType={keyboardType} />
    </View>
  );
}

/** Montar con `key={item?.id ?? 'nuevo'}`. `item` null = alta manual de un colado del `tipoNuevo`. */
export default function TrazabilidadConcretoEditor({ projectId, item, tipoNuevo = 'concreto', encSugerido, onClose, onSaved }: {
  projectId: string; item: TrazConcreto | null; tipoNuevo?: TrazConcretoTipo;
  /** Encabezado con el que arranca un colado nuevo de ese tipo (el del último registrado). */
  encSugerido?: (tipo: TrazConcretoTipo) => Record<string, string> | null;
  onClose: () => void; onSaved: (it: TrazConcreto, nuevo: boolean) => void;
}) {
  const [f, setF] = useState<any>(() => {
    const base = formDe(item ?? colado(tipoNuevo));
    if (!item) base.enc = { ...(encSugerido?.(tipoNuevo) || {}) };
    return base;
  });
  const [encPrecargado, setEncPrecargado] = useState(() => !item && Object.keys(encSugerido?.(tipoNuevo) || {}).length > 0);
  const [encTocado, setEncTocado] = useState(false);
  const [saving, setSaving] = useState(false);
  const [encAbierto, setEncAbierto] = useState(false);

  // Al cambiar el tipo de un colado nuevo, el encabezado sigue al del último de ese tipo (si no se ha tocado).
  function cambiarTipo(t: TrazConcretoTipo) {
    if (item || encTocado) { set('tipo', t); return; }
    const sug = encSugerido?.(t) || {};
    setEncPrecargado(Object.keys(sug).length > 0);
    setF((p: any) => ({ ...p, tipo: t, enc: { ...sug } }));
  }
  const resumenEnc = ['cia_premezcladora', 'planta', 'resistencia', 'edad', 'periodo'].map((k) => f.enc[k]).filter(Boolean).join(' · ');
  const set = (k: string, v: any) => setF((p: any) => ({ ...p, [k]: v }));
  const setOlla = (i: number, k: keyof Olla, v: string) => set('ollas', f.ollas.map((o: Olla, j: number) => (j === i ? { ...o, [k]: v } : o)));

  async function guardar() {
    if (!fechaTecleadaOk(f.fecha)) { Alert.alert('Fecha inválida', FECHA_AYUDA); return; }
    const o: Olla[] = f.ollas;
    try {
      setSaving(true);
      const body = {
        tipo: f.tipo, ubicacion: f.ubicacion, tipo_elemento: f.tipo_elemento, elemento: f.elemento, fecha: f.fecha.trim(),
        vol_total: f.vol_total, cumplimiento: f.cumplimiento, observaciones: f.observaciones, enc: f.enc,
        vol_arribo: lista(o, 'vol'), remisiones: lista(o, 'remision'), unidades: lista(o, 'unidad'),
        hora_salida: lista(o, 'salida'), hora_llegada: lista(o, 'llegada'), hora_inicio: lista(o, 'inicio'), hora_termino: lista(o, 'termino'),
        contratista: { rev: recorta(lista(o, 'revC')), temp: recorta(lista(o, 'tempC')), masa: desdeComas(f.masaC), aire: desdeComas(f.aireC), informe: desdeComas(f.infC), muestra: desdeComas(f.muC) },
        supervision: { rev: recorta(lista(o, 'revS')), temp: recorta(lista(o, 'tempS')), masa: desdeComas(f.masaS), aire: desdeComas(f.aireS), informe: desdeComas(f.infS), muestra: desdeComas(f.muS) },
      };
      const saved = item ? await api.updateTrazConcreto(projectId, item.id, body) : await api.createTrazConcreto(projectId, body);
      onSaved(saved, !item);
    } catch (e: any) {
      Alert.alert('No se pudo guardar', e?.message || 'Intentalo nuevamente.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={st.backdrop}>
        <View style={st.sheet}>
          <View style={st.sheetHead}>
            <Text style={st.sheetTitle}>{item ? 'Editar colado' : 'Nuevo colado'}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Cerrar" hitSlop={10} onPress={onClose}>
              <Ionicons name="close" size={22} color={colors.text} />
            </Pressable>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: spacing.md, paddingBottom: spacing.xl }}>
            <Text style={st.seccion}>Tipo</Text>
            <View style={st.fila}>
              {TRAZ_TIPOS.map((t) => (
                <Pressable key={t.key} accessibilityRole="button" onPress={() => cambiarTipo(t.key)} style={[st.chip, f.tipo === t.key && st.chipOn]}>
                  <Text style={[st.chipTxt, f.tipo === t.key && { color: '#fff' }]}>{t.label}</Text>
                </Pressable>
              ))}
            </View>

            <Text style={st.seccion}>Datos generales</Text>
            <Campo label="Ubicación" value={f.ubicacion} onChange={(t) => set('ubicacion', t)} placeholder="Ej. Estación Pedregal" />
            <View style={st.fila}>
              <Campo flex={1} label="Tipo de elemento" value={f.tipo_elemento} onChange={(t) => set('tipo_elemento', t)} placeholder="Ej. Pila #9" />
              <Campo flex={1} label="Elemento" value={f.elemento} onChange={(t) => set('elemento', t)} placeholder="Ej. Entre ejes 2 y B-D" />
            </View>
            <View style={st.fila}>
              <Campo flex={1} label="Fecha de colado (AAAA-MM-DD)" value={f.fecha} onChange={(t) => set('fecha', t)} placeholder="2026-11-03" />
              <Campo flex={1} label="Volumen total (m³)" value={f.vol_total} onChange={(t) => set('vol_total', t)} keyboardType="numeric" />
            </View>

            <Text style={st.seccion}>Evaluación de cumplimiento</Text>
            <View style={st.fila}>
              {['CUMPLE', 'NO CUMPLE', ''].map((v) => (
                <Pressable key={v || 'ninguno'} accessibilityRole="button" onPress={() => set('cumplimiento', v)}
                  style={[st.chip, f.cumplimiento === v && (v === 'NO CUMPLE' ? st.chipMal : st.chipOn)]}>
                  <Text style={[st.chipTxt, f.cumplimiento === v && { color: '#fff' }]}>{v || 'Sin evaluar'}</Text>
                </Pressable>
              ))}
            </View>

            <View style={[st.fila, { alignItems: 'center', justifyContent: 'space-between' }]}>
              <Text style={st.seccion}>Ollas ({f.ollas.length})</Text>
              <Pressable accessibilityRole="button" onPress={() => set('ollas', [...f.ollas, { ...OLLA_VACIA }])} style={st.addBtn}>
                <Ionicons name="add" size={16} color={colors.primary} />
                <Text style={st.addTxt}>Agregar olla</Text>
              </Pressable>
            </View>
            {f.ollas.length === 0 ? <Text style={st.vacio}>Sin ollas. Agrega la primera.</Text> : null}
            {f.ollas.map((ol: Olla, i: number) => (
              <View key={i} style={st.olla}>
                <View style={[st.fila, { alignItems: 'center', justifyContent: 'space-between' }]}>
                  <Text style={st.ollaN}>Olla {i + 1}</Text>
                  <Pressable accessibilityRole="button" accessibilityLabel={`Quitar olla ${i + 1}`} hitSlop={8}
                    onPress={() => set('ollas', f.ollas.filter((_: Olla, j: number) => j !== i))}>
                    <Ionicons name="trash-outline" size={18} color={colors.error} />
                  </Pressable>
                </View>
                <View style={st.fila}>
                  <Campo flex={1} label="Remisión" value={ol.remision} onChange={(t) => setOlla(i, 'remision', t)} />
                  <Campo flex={1} label="Unidad" value={ol.unidad} onChange={(t) => setOlla(i, 'unidad', t)} />
                  <Campo flex={1} label="Vol. (m³)" value={ol.vol} onChange={(t) => setOlla(i, 'vol', t)} keyboardType="numeric" />
                </View>
                <View style={st.fila}>
                  <Campo flex={1} label="Salida planta" value={ol.salida} onChange={(t) => setOlla(i, 'salida', t)} placeholder="HH:MM" />
                  <Campo flex={1} label="Llegada obra" value={ol.llegada} onChange={(t) => setOlla(i, 'llegada', t)} placeholder="HH:MM" />
                  <Campo flex={1} label="Inicio" value={ol.inicio} onChange={(t) => setOlla(i, 'inicio', t)} placeholder="HH:MM" />
                  <Campo flex={1} label="Término" value={ol.termino} onChange={(t) => setOlla(i, 'termino', t)} placeholder="HH:MM" />
                </View>
                <View style={st.fila}>
                  <Campo flex={1} label="Rev. contratista" value={ol.revC} onChange={(t) => setOlla(i, 'revC', t)} keyboardType="numeric" />
                  <Campo flex={1} label="Temp. contratista" value={ol.tempC} onChange={(t) => setOlla(i, 'tempC', t)} keyboardType="numeric" />
                  <Campo flex={1} label="Rev. supervisión" value={ol.revS} onChange={(t) => setOlla(i, 'revS', t)} keyboardType="numeric" />
                  <Campo flex={1} label="Temp. supervisión" value={ol.tempS} onChange={(t) => setOlla(i, 'tempS', t)} keyboardType="numeric" />
                </View>
              </View>
            ))}

            <Text style={st.seccion}>Resultados de la contratista</Text>
            <View style={st.fila}>
              <Campo flex={1} label="Masa unitaria" value={f.masaC} onChange={(t) => set('masaC', t)} placeholder="2275" />
              <Campo flex={1} label="Contenido de aire" value={f.aireC} onChange={(t) => set('aireC', t)} />
            </View>
            <View style={st.fila}>
              <Campo flex={1} label="No. de informe" value={f.infC} onChange={(t) => set('infC', t)} />
              <Campo flex={1} label="No. de muestra" value={f.muC} onChange={(t) => set('muC', t)} />
            </View>
            <Text style={st.hint}>Si hay varios valores, sepáralos con comas.</Text>
            <Text style={st.seccion}>Resultados de la supervisión</Text>
            <View style={st.fila}>
              <Campo flex={1} label="Masa unitaria" value={f.masaS} onChange={(t) => set('masaS', t)} />
              <Campo flex={1} label="Contenido de aire" value={f.aireS} onChange={(t) => set('aireS', t)} />
            </View>
            <View style={st.fila}>
              <Campo flex={1} label="No. de informe" value={f.infS} onChange={(t) => set('infS', t)} />
              <Campo flex={1} label="No. de muestra" value={f.muS} onChange={(t) => set('muS', t)} />
            </View>

            <Text style={st.seccion}>Observaciones</Text>
            <Campo label="" value={f.observaciones} onChange={(t) => set('observaciones', t)} multiline placeholder="Incidencias del colado, minutas, etc." />

            <Pressable accessibilityRole="button" onPress={() => setEncAbierto((v) => !v)} style={[st.fila, { alignItems: 'center', marginTop: spacing.md }]}>
              <Ionicons name={encAbierto ? 'chevron-down' : 'chevron-forward'} size={16} color={colors.textMuted} />
              <Text style={[st.seccion, { marginTop: 0 }]}>Encabezado del formato</Text>
            </Pressable>
            {encPrecargado && !encTocado ? (
              <View style={st.precarga}>
                <Ionicons name="checkmark-circle" size={16} color="#047857" />
                <Text style={st.precargaTxt}>Precargado del último colado registrado: {resumenEnc || 'sin datos'}. Ábrelo solo si algo cambió.</Text>
              </View>
            ) : !encAbierto && resumenEnc ? <Text style={st.hint}>{resumenEnc}</Text> : null}
            {encAbierto ? ENC_CAMPOS.map(([k, label]) => (
              <Campo key={k} label={label} value={f.enc[k] || ''} onChange={(t) => { setEncTocado(true); set('enc', { ...f.enc, [k]: t }); }} />
            )) : null}

            <View style={[st.fila, { marginTop: spacing.lg }]}>
              <Button label="Cancelar" variant="secondary" onPress={onClose} style={{ flex: 1 }} />
              <Button label="Guardar" loading={saving} onPress={guardar} style={{ flex: 1 }} />
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const st = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'flex-end', alignItems: 'center' },
  sheet: { backgroundColor: colors.bg, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, width: '100%', maxWidth: 820, maxHeight: '94%' },
  sheetHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border },
  sheetTitle: { fontSize: 16, fontWeight: '800', color: colors.text },
  seccion: { fontSize: 12, fontWeight: '800', color: colors.textMuted, textTransform: 'uppercase', letterSpacing: 0.5, marginTop: spacing.md, marginBottom: 4 },
  label: { fontSize: 11, fontWeight: '700', color: colors.textMuted, marginBottom: 4, marginTop: spacing.xs },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.sm, paddingVertical: 9, fontSize: 14, color: colors.text, backgroundColor: colors.surface },
  fila: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  chip: { paddingHorizontal: spacing.md, paddingVertical: 8, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipMal: { backgroundColor: colors.error, borderColor: colors.error },
  chipTxt: { fontSize: 12, fontWeight: '700', color: colors.text },
  addBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: spacing.md },
  addTxt: { fontSize: 12, fontWeight: '700', color: colors.primary },
  vacio: { color: colors.textMuted, fontSize: 13 },
  olla: { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: spacing.sm, marginTop: spacing.sm },
  ollaN: { fontSize: 13, fontWeight: '800', color: colors.primary },
  precarga: { flexDirection: 'row', gap: 6, alignItems: 'flex-start', padding: spacing.sm, borderRadius: radius.md, backgroundColor: colors.successBg },
  precargaTxt: { flex: 1, fontSize: 12, color: '#047857', lineHeight: 16 },
  hint: { fontSize: 11, color: colors.textMuted, marginTop: 4 },
});
