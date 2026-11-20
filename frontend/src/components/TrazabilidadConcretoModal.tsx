// Trazabilidad de control y contraste de concreto fresco (formato DIR-CAL-008).
// Lista los colados por tipo (concreto, relleno fluido, MR, plantilla) como
// tarjetas: fecha, ubicación, volumen, cumplimiento y, al abrirlas, cada olla
// con sus horarios y resultados. Se puede importar el Excel del formato y editar
// cada colado (ver TrazabilidadConcretoEditor).
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, Alert, Modal } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as DocumentPicker from 'expo-document-picker';
import { api, TrazConcreto, TrazConcretoTipo } from '@/src/api';
import { colors, radius, spacing } from '@/src/theme';
import { Button } from '@/src/components/Button';
import { confirm } from '@/src/utils/confirm';
import { downloadBlob } from '@/src/utils/downloadBlob';
import FiltrosCalidadBar, { FILTROS_VACIOS, FiltrosCalidad, filtrosActivos, pasaFiltros } from '@/src/components/FiltrosCalidadBar';
import TrazabilidadConcretoEditor, { TRAZ_TIPOS, ollasDe } from '@/src/components/TrazabilidadConcretoEditor';

const MESES = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];
const MESES_LARGO = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const mesHoy = () => { const h = new Date(); return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}`; };
function moverMes(mes: string, delta: number): string {
  const [y, m] = mes.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
const etiquetaMes = (mes: string) => `${MESES_LARGO[Number(mes.slice(5, 7)) - 1]} ${mes.slice(0, 4)}`;
const LIMITE_MIN = 150; // garantía del concreto: tiempo máximo de salida de planta a término del colado

function partesFecha(iso?: string | null) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  return m ? { dia: m[3], mes: MESES[Number(m[2]) - 1] || m[2], anio: m[1] } : { dia: '--', mes: '', anio: '' };
}

const aMin = (h: string) => { const m = /^(\d{1,2}):(\d{2})/.exec(h || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
/** Minutos entre dos horarios; si cruza la medianoche suma un día. */
function minutosEntre(a: string, b: string): number | null {
  const x = aMin(a), y = aMin(b);
  if (x === null || y === null) return null;
  return y >= x ? y - x : y + 1440 - x;
}
const num = (t: string) => { const n = parseFloat((t || '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const fmtDur = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min` : `${m} min`);

function Pill({ icon, text, tone = 'neutral' }: { icon?: keyof typeof Ionicons.glyphMap; text: string; tone?: 'neutral' | 'ok' | 'bad' | 'warn' | 'info' }) {
  const t = {
    neutral: { bg: colors.bg, fg: colors.textBody, bd: colors.border },
    ok: { bg: colors.successBg, fg: '#047857', bd: colors.successBg },
    bad: { bg: colors.errorBg, fg: '#B91C1C', bd: colors.errorBg },
    warn: { bg: colors.warningBg, fg: '#92400E', bd: colors.warningBg },
    info: { bg: colors.primaryLight, fg: colors.primaryDark, bd: colors.primaryLight },
  }[tone];
  return (
    <View style={[st.pill, { backgroundColor: t.bg, borderColor: t.bd }]}>
      {icon ? <Ionicons name={icon} size={12} color={t.fg} /> : null}
      <Text style={[st.pillTxt, { color: t.fg }]}>{text}</Text>
    </View>
  );
}

function Stat({ icon, valor, label }: { icon: keyof typeof Ionicons.glyphMap; valor: string; label: string }) {
  return (
    <View style={st.stat}>
      <Ionicons name={icon} size={18} color={colors.primary} />
      <Text style={st.statV}>{valor}</Text>
      <Text style={st.statL}>{label}</Text>
    </View>
  );
}

function Medida({ label, valor, aviso }: { label: string; valor: string; aviso?: boolean }) {
  if (!valor) return null;
  return (
    <View style={[st.medida, aviso && { borderColor: colors.warning }]}>
      <Text style={st.medidaL}>{label}</Text>
      <Text style={st.medidaV}>{valor}</Text>
    </View>
  );
}

function Hito({ label, hora }: { label: string; hora: string }) {
  return (
    <View style={st.hito}>
      <Text style={st.hitoL}>{label}</Text>
      <Text style={st.hitoV}>{hora || '--:--'}</Text>
    </View>
  );
}

function Tarjeta({ it, abierto, onToggle, onEditar, onBorrar, puedeEscribir, puedeBorrar }: {
  it: TrazConcreto; abierto: boolean; onToggle: () => void; onEditar: () => void; onBorrar: () => void; puedeEscribir: boolean; puedeBorrar: boolean;
}) {
  const f = partesFecha(it.fecha);
  const ollas = ollasDe(it);
  const cumple = (it.cumplimiento || '').toUpperCase();
  const mal = cumple.includes('NO');
  const titulo = it.ubicacion || it.elemento || 'Sin ubicación';
  const sub = [it.tipo_elemento, it.elemento].filter(Boolean).join(' · ');
  const durMax = Math.max(0, ...ollas.map((o) => minutosEntre(o.salida, o.termino) ?? 0));
  const resC = it.contratista, resS = it.supervision;
  return (
    <View style={st.card}>
      <Pressable accessibilityRole="button" onPress={onToggle} style={st.cardHead}>
        <View style={st.fechaBox}>
          <Text style={st.fechaDia}>{f.dia}</Text>
          <Text style={st.fechaMes}>{f.mes}</Text>
          <Text style={st.fechaAnio}>{f.anio}</Text>
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={st.titulo} numberOfLines={abierto ? undefined : 1}>{titulo}</Text>
          {sub ? <Text style={st.sub} numberOfLines={abierto ? undefined : 1}>{sub}</Text> : null}
          <View style={st.pills}>
            {it.vol_total ? <Pill icon="cube-outline" text={`${it.vol_total} m³`} tone="info" /> : null}
            <Pill icon="bus-outline" text={`${ollas.length} ${ollas.length === 1 ? 'olla' : 'ollas'}`} />
            {cumple ? <Pill icon={mal ? 'close-circle' : 'checkmark-circle'} text={cumple} tone={mal ? 'bad' : 'ok'} /> : null}
            {durMax > LIMITE_MIN ? <Pill icon="time-outline" text={`${fmtDur(durMax)} (> ${LIMITE_MIN} min)`} tone="warn" /> : null}
            {it.observaciones ? <Pill icon="alert-circle-outline" text="Con observaciones" tone="warn" /> : null}
          </View>
        </View>
        <Ionicons name={abierto ? 'chevron-up' : 'chevron-down'} size={20} color={colors.textMuted} />
      </Pressable>

      {abierto ? (
        <View style={st.detalle}>
          {ollas.map((o, i) => {
            const dur = minutosEntre(o.salida, o.termino);
            const larga = dur !== null && dur > LIMITE_MIN;
            return (
              <View key={i} style={st.olla}>
                <View style={st.ollaHead}>
                  <View style={st.ollaNum}><Text style={st.ollaNumTxt}>{i + 1}</Text></View>
                  <View style={{ flex: 1 }}>
                    <Text style={st.ollaTit}>Remisión {o.remision || 's/n'}</Text>
                    <Text style={st.ollaSub}>Unidad {o.unidad || 's/n'}{o.vol ? ` · ${o.vol} m³` : ''}</Text>
                  </View>
                  {dur !== null ? <Pill icon="time-outline" text={fmtDur(dur)} tone={larga ? 'warn' : 'neutral'} /> : null}
                </View>
                <View style={st.hitos}>
                  <Hito label="Salida planta" hora={o.salida} />
                  <Ionicons name="arrow-forward" size={12} color={colors.textMuted} />
                  <Hito label="Llegada obra" hora={o.llegada} />
                  <Ionicons name="arrow-forward" size={12} color={colors.textMuted} />
                  <Hito label="Inicio colado" hora={o.inicio} />
                  <Ionicons name="arrow-forward" size={12} color={colors.textMuted} />
                  <Hito label="Término" hora={o.termino} />
                </View>
                {o.revC || o.tempC || o.revS || o.tempS ? (
                  <View style={st.medidas}>
                    <Medida label="Rev. contratista" valor={o.revC} />
                    <Medida label="Temp. contratista" valor={o.tempC ? `${o.tempC} °C` : ''} />
                    <Medida label="Rev. supervisión" valor={o.revS} />
                    <Medida label="Temp. supervisión" valor={o.tempS ? `${o.tempS} °C` : ''} />
                  </View>
                ) : null}
              </View>
            );
          })}

          {[['Contratista', resC], ['Supervisión', resS]].map(([nombre, r]: any) => {
            const val = { 'Masa unitaria': r.masa.join(', '), 'Contenido de aire': r.aire.join(', '), 'No. de informe': r.informe.join(', '), 'No. de muestra': r.muestra.join(', ') };
            if (!Object.values(val).some(Boolean)) return null;
            return (
              <View key={nombre} style={st.bloque}>
                <Text style={st.bloqueT}>Resultados · {nombre}</Text>
                <View style={st.medidas}>
                  {Object.entries(val).map(([k, v]) => <Medida key={k} label={k} valor={v as string} />)}
                </View>
              </View>
            );
          })}

          {it.observaciones ? (
            <View style={[st.bloque, st.obs]}>
              <Ionicons name="alert-circle-outline" size={18} color="#92400E" />
              <Text style={st.obsTxt}>{it.observaciones}</Text>
            </View>
          ) : null}

          <View style={st.bloque}>
            <Text style={st.bloqueT}>Especificación del formato</Text>
            <View style={st.pills}>
              {[
                ['cia_premezcladora', 'Premezcladora'], ['planta', 'Planta'], ['resistencia', "f'c"], ['edad', 'Edad'],
                ['rev_req', 'Rev.'], ['masa_unitaria_req', 'Masa unit.'], ['lab_contratista', 'Lab. contratista'], ['lab_supervision', 'Lab. supervisión'],
                ['periodo', 'Periodo'], ['clave_documento', 'Documento'],
              ].filter(([k]) => it.enc[k]).map(([k, l]) => <Pill key={k} text={`${l}: ${it.enc[k]}`} />)}
            </View>
          </View>

          {puedeEscribir ? (
            <View style={st.acciones}>
              <Pressable accessibilityRole="button" onPress={onEditar} style={st.btnEditar}>
                <Ionicons name="create-outline" size={16} color="#fff" />
                <Text style={st.btnEditarTxt}>Editar</Text>
              </Pressable>
              {puedeBorrar ? (
                <Pressable accessibilityRole="button" onPress={onBorrar} style={st.btnBorrar}>
                  <Ionicons name="trash-outline" size={16} color={colors.error} />
                  <Text style={st.btnBorrarTxt}>Eliminar</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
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
  const [editando, setEditando] = useState<TrazConcreto | null>(null);
  const [creando, setCreando] = useState(false);
  const [filtros, setFiltros] = useState<FiltrosCalidad>(FILTROS_VACIOS);
  const [mesExport, setMesExport] = useState(mesHoy());
  const [exportando, setExportando] = useState(false);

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

  // Ubicaciones registradas (texto libre del formato), sin repetir aunque cambien mayúsculas o espacios.
  const ubicaciones = useMemo(() => {
    const vistas = new Map<string, string>();
    for (const it of items) {
      const u = (it.ubicacion || '').trim();
      if (u && !vistas.has(u.toLowerCase())) vistas.set(u.toLowerCase(), u);
    }
    return Array.from(vistas.values()).sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
  }, [items]);
  const visibles = useMemo(() => items.filter((i) => pasaFiltros(i.fecha, i.ubicacion || '', filtros)), [items, filtros]);
  const cuenta = useMemo(() => {
    const c: Record<string, number> = {};
    for (const it of visibles) c[it.tipo] = (c[it.tipo] || 0) + 1;
    return c;
  }, [visibles]);
  const filas = useMemo(() => visibles.filter((i) => i.tipo === tipo), [visibles, tipo]);
  const resumen = useMemo(() => ({
    m3: filas.reduce((a, i) => a + num(i.vol_total), 0),
    ollas: filas.reduce((a, i) => a + ollasDe(i).length, 0),
    dias: new Set(filas.map((i) => i.fecha)).size,
  }), [filas]);

  // La lista llega ordenada del más reciente al más antiguo: el primero de cada tipo es el último registrado.
  // Sin colados de ese tipo se usa el último de cualquier tipo (premezcladora, laboratorios y normativa suelen repetirse).
  const encSugerido = useCallback((t: TrazConcretoTipo) => {
    const con = (i: TrazConcreto) => Object.keys(i.enc || {}).length > 0;
    return (items.find((i) => i.tipo === t && con(i)) || items.find(con))?.enc || null;
  }, [items]);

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

  async function exportar() {
    try {
      setExportando(true);
      const { blob, filename } = await api.exportTrazConcretoXlsx(projectId, mesExport);
      await downloadBlob(blob, filename, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    } catch (e: any) {
      Alert.alert('No se pudo exportar', e?.message || 'Intentalo nuevamente.');
    } finally {
      setExportando(false);
    }
  }

  async function borrar(it: TrazConcreto) {
    const d = partesFecha(it.fecha);
    const ok = await confirm('Eliminar colado', `¿Eliminar el colado del ${d.dia} ${d.mes} ${d.anio} (${it.ubicacion || it.elemento})?`, {
      confirmText: 'Eliminar', destructive: true,
    });
    if (!ok) return;
    try {
      await api.deleteTrazConcreto(projectId, it.id);
      setAbierto(null);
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
        <ScrollView contentContainerStyle={{ padding: spacing.md, paddingBottom: insets.bottom + spacing.xl, alignItems: 'center' }}>
          <View style={{ width: '100%', maxWidth: 960 }}>
            {puedeEscribir ? (
              <Pressable accessibilityRole="button" onPress={() => setCreando(true)} style={st.nuevo}>
                <Ionicons name="add-circle-outline" size={20} color="#fff" />
                <Text style={st.nuevoTxt}>Nuevo colado ({TRAZ_TIPOS.find((t) => t.key === tipo)?.label})</Text>
              </Pressable>
            ) : null}
            {puedeEscribir ? (
              <Pressable accessibilityRole="button" onPress={importar} disabled={importing} style={[st.importar, { marginTop: spacing.sm }]}>
                {importing ? <ActivityIndicator color={colors.primary} /> : <Ionicons name="cloud-upload-outline" size={20} color={colors.primary} />}
                <View style={{ flex: 1 }}>
                  <Text style={st.importarT}>{importing ? 'Importando…' : 'Importar Excel DIR-CAL-008'}</Text>
                  <Text style={st.importarS}>Si un colado ya existe, se omite sin duplicarlo.</Text>
                </View>
              </Pressable>
            ) : null}

            <View style={st.exportar}>
              <Ionicons name="download-outline" size={20} color={colors.primary} />
              <View style={{ flex: 1 }}>
                <Text style={st.importarT}>Exportar a Excel (DIR-CAL-008)</Text>
                <Text style={st.importarS}>Mismo formato de referencia: las 4 hojas del mes elegido.</Text>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel="Mes anterior" hitSlop={8} onPress={() => setMesExport(moverMes(mesExport, -1))}>
                <Ionicons name="chevron-back" size={20} color={colors.text} />
              </Pressable>
              <Text style={st.mesTxt}>{etiquetaMes(mesExport)}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel="Mes siguiente" hitSlop={8} onPress={() => setMesExport(moverMes(mesExport, 1))}>
                <Ionicons name="chevron-forward" size={20} color={colors.text} />
              </Pressable>
              <Pressable accessibilityRole="button" onPress={exportar} disabled={exportando} style={st.btnExportar}>
                {exportando ? <ActivityIndicator color="#fff" /> : <Text style={st.btnExportarTxt}>Exportar</Text>}
              </Pressable>
            </View>

            {items.length > 0 ? (
              <View style={{ marginTop: spacing.sm }}>
                <FiltrosCalidadBar filtros={filtros} onChange={setFiltros} ubicaciones={ubicaciones} total={items.length} mostrados={visibles.length} />
              </View>
            ) : null}

            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: items.length > 0 ? 0 : spacing.md }}>
              {TRAZ_TIPOS.map((t) => (
                <Pressable key={t.key} accessibilityRole="button" onPress={() => { setTipo(t.key); setAbierto(null); }}
                  style={[st.chip, tipo === t.key && st.chipOn]}>
                  <Text style={[st.chipTxt, tipo === t.key && { color: '#fff' }]}>{t.label}</Text>
                  <View style={[st.chipN, tipo === t.key && { backgroundColor: 'rgba(255,255,255,0.25)' }]}>
                    <Text style={[st.chipNTxt, tipo === t.key && { color: '#fff' }]}>{cuenta[t.key] || 0}</Text>
                  </View>
                </Pressable>
              ))}
            </ScrollView>

            {filas.length > 0 ? (
              <View style={st.stats}>
                <Stat icon="calendar-outline" valor={String(resumen.dias)} label="días de colado" />
                <Stat icon="cube-outline" valor={`${Math.round(resumen.m3 * 10) / 10}`} label="m³ totales" />
                <Stat icon="bus-outline" valor={String(resumen.ollas)} label="ollas" />
              </View>
            ) : null}

            {loading ? <ActivityIndicator color={colors.primary} style={{ marginTop: spacing.md }} /> : null}
            {!loading && filas.length === 0 ? (
              <View style={st.vacioBox}>
                <Ionicons name="flask-outline" size={28} color={colors.textMuted} />
                <Text style={st.vacio}>
                  {items.length > 0 && filtrosActivos(filtros)
                    ? 'Ningún colado de este tipo coincide con los filtros.'
                    : puedeEscribir ? 'Aún no hay colados de este tipo. Importa el Excel del formato DIR-CAL-008.' : 'Aún no hay colados de este tipo.'}
                </Text>
              </View>
            ) : null}

            {filas.map((it) => (
              <Tarjeta key={it.id} it={it} abierto={abierto === it.id}
                onToggle={() => setAbierto(abierto === it.id ? null : it.id)}
                onEditar={() => setEditando(it)} onBorrar={() => borrar(it)}
                puedeEscribir={puedeEscribir} puedeBorrar={puedeBorrarTodo || it.created_by === userId} />
            ))}
          </View>
        </ScrollView>
      </View>
      {editando || creando ? (
        <TrazabilidadConcretoEditor key={editando?.id ?? 'nuevo'} projectId={projectId} item={editando} tipoNuevo={tipo} encSugerido={encSugerido}
          onClose={() => { setEditando(null); setCreando(false); }}
          onSaved={(saved, nuevo) => {
            setItems((l) => (nuevo ? [saved, ...l] : l.map((x) => (x.id === saved.id ? saved : x))));
            if (nuevo) { setTipo(saved.tipo); setAbierto(saved.id); }
            setEditando(null); setCreando(false);
          }} />
      ) : null}
    </Modal>
  );
}

const st = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: spacing.md, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface },
  title: { fontSize: 16, fontWeight: '800', color: colors.text, flex: 1, textAlign: 'center' },
  nuevo: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, padding: spacing.md, borderRadius: radius.lg, backgroundColor: colors.primary },
  nuevoTxt: { color: '#fff', fontWeight: '800', fontSize: 14 },
  exportar: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm, padding: spacing.md, marginTop: spacing.sm, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  mesTxt: { minWidth: 110, textAlign: 'center', fontSize: 13, fontWeight: '800', color: colors.text },
  btnExportar: { paddingHorizontal: spacing.md, paddingVertical: 9, borderRadius: radius.md, backgroundColor: colors.primary, minWidth: 84, alignItems: 'center' },
  btnExportarTxt: { color: '#fff', fontWeight: '800', fontSize: 13 },
  importar: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.md, borderRadius: radius.lg, borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.primary, backgroundColor: colors.primaryLight },
  importarT: { fontSize: 14, fontWeight: '800', color: colors.primaryDark },
  importarS: { fontSize: 12, color: colors.textBody },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: spacing.md, paddingRight: 8, paddingVertical: 8, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, marginRight: spacing.sm },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipTxt: { fontSize: 13, fontWeight: '700', color: colors.text },
  chipN: { minWidth: 22, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 10, backgroundColor: colors.bg, alignItems: 'center' },
  chipNTxt: { fontSize: 11, fontWeight: '800', color: colors.textBody },
  stats: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  stat: { flex: 1, backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: spacing.sm, alignItems: 'center', gap: 2 },
  statV: { fontSize: 20, fontWeight: '800', color: colors.text },
  statL: { fontSize: 11, color: colors.textMuted, fontWeight: '600' },
  vacioBox: { alignItems: 'center', gap: 8, padding: spacing.xl },
  vacio: { color: colors.textMuted, fontSize: 13, textAlign: 'center' },
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, marginTop: spacing.sm, overflow: 'hidden' },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md },
  fechaBox: { width: 56, paddingVertical: 6, borderRadius: radius.md, backgroundColor: colors.primaryLight, alignItems: 'center' },
  fechaDia: { fontSize: 22, fontWeight: '800', color: colors.primaryDark, lineHeight: 24 },
  fechaMes: { fontSize: 11, fontWeight: '800', color: colors.primary },
  fechaAnio: { fontSize: 10, color: colors.textMuted },
  titulo: { fontSize: 15, fontWeight: '800', color: colors.text },
  sub: { fontSize: 13, color: colors.textBody },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, borderWidth: 1 },
  pillTxt: { fontSize: 11, fontWeight: '700' },
  detalle: { borderTopWidth: 1, borderTopColor: colors.border, padding: spacing.md, gap: spacing.sm, backgroundColor: colors.bg },
  olla: { backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.sm, gap: spacing.sm },
  ollaHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  ollaNum: { width: 26, height: 26, borderRadius: 13, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  ollaNumTxt: { color: '#fff', fontWeight: '800', fontSize: 12 },
  ollaTit: { fontSize: 13, fontWeight: '800', color: colors.text },
  ollaSub: { fontSize: 12, color: colors.textMuted },
  hitos: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 4 },
  hito: { alignItems: 'center', minWidth: 62 },
  hitoL: { fontSize: 10, color: colors.textMuted, fontWeight: '600' },
  hitoV: { fontSize: 14, fontWeight: '800', color: colors.text },
  medidas: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  medida: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bg },
  medidaL: { fontSize: 10, color: colors.textMuted, fontWeight: '600' },
  medidaV: { fontSize: 13, fontWeight: '800', color: colors.text },
  bloque: { gap: 6 },
  bloqueT: { fontSize: 11, fontWeight: '800', color: colors.textMuted, textTransform: 'uppercase', letterSpacing: 0.5 },
  obs: { flexDirection: 'row', gap: 8, padding: spacing.sm, borderRadius: radius.md, backgroundColor: colors.warningBg, borderWidth: 1, borderColor: colors.warning },
  obsTxt: { flex: 1, fontSize: 13, color: '#92400E', lineHeight: 18 },
  acciones: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs },
  btnEditar: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: spacing.md, paddingVertical: 10, borderRadius: radius.md, backgroundColor: colors.primary },
  btnEditarTxt: { color: '#fff', fontWeight: '800', fontSize: 13 },
  btnBorrar: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: spacing.md, paddingVertical: 10, borderRadius: radius.md, borderWidth: 1, borderColor: colors.error, backgroundColor: colors.surface },
  btnBorrarTxt: { color: colors.error, fontWeight: '800', fontSize: 13 },
});
