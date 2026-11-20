// Módulo "Control de Calidad" — registro fotográfico de las actividades de
// control de calidad: una FOTO con la descripción de la actividad (que el
// reporte imprime arriba) y un pie de foto (abajo), agrupado por estación o
// por un grupo libre (ej. "Suministro Gefsa-Puebla"). El export semanal
// acomoda dos registros por diapositiva. Mismo patrón "un componente hace
// todo, rutas delgadas por rol" que FotosLidarScreen.tsx. Captura abierta a
// cualquier rol de escritura; borrar: Coordinador/Sub-Coordinador o quien lo
// capturó (el backend aplica el mismo criterio, ver `delete_control_calidad`).
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, TextInput, Alert, Modal,
  KeyboardAvoidingView, Platform, Image,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import * as DocumentPicker from 'expo-document-picker';
import { downloadBlob } from '@/src/utils/downloadBlob';
import { api, ControlCalidad, JerarquiaInforme, LocationNode, Project } from '@/src/api';
import { JerarquiaInformePicker, JERARQUIA_DEFAULT } from '@/src/components/JerarquiaInformePicker';
import { EstacionPicker } from '@/src/components/EstacionPicker';
import { colors, radius, shadow, spacing, contrastText } from '@/src/theme';
import { Button } from '@/src/components/Button';
import { confirm } from '@/src/utils/confirm';
import { fechaTecleadaOk, FECHA_AYUDA } from '@/src/utils/fecha';
import { useAuth } from '@/src/auth-context';
import { pickPhotosDataUrls, pickPhotoDataUrl } from '@/src/utils/photoPicker';
import PostesCalidadModal from '@/src/components/PostesCalidadModal';
import TrazabilidadConcretoModal from '@/src/components/TrazabilidadConcretoModal';
import FiltrosCalidadBar, { FILTROS_VACIOS, FiltrosCalidad, filtrosActivos, pasaFiltros } from '@/src/components/FiltrosCalidadBar';
import { ROLE_COORD, ROLE_SUB, ROLE_JEFE } from '@/src/utils/roles';

function hoyISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function fmtFecha(iso?: string | null): string {
  if (!iso) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

type Draft = {
  id: string | null;
  node_id: string | null;
  grupo: string;
  descripcion: string;
  pie: string;
  fecha: string;
  jerarquia: JerarquiaInforme;
  image: string | null; // data URL de la foto NUEVA (null = conservar la actual al editar)
  preview: string | null; // lo que se muestra: la foto nueva o la vigente
  pdfNuevo: { uri: string; name: string; mimeType?: string | null } | null; // PDF elegido, aún sin subir
  pdfActual: string | null; // nombre del PDF ya guardado
};

const emptyDraft = (): Draft => ({
  id: null, node_id: null, grupo: '', descripcion: '', pie: '', fecha: hoyISO(), jerarquia: JERARQUIA_DEFAULT, image: null, preview: null, pdfNuevo: null, pdfActual: null,
});

// Alta por lote: varias fotos a la vez. El reporte las acomoda de 2 en 2 por diapositiva.
type LoteFoto = { image: string; descripcion: string; pie: string };
type Lote = {
  node_id: string | null; grupo: string; fecha: string; jerarquia: JerarquiaInforme; fotos: LoteFoto[];
};
const emptyLote = (): Lote => ({ node_id: null, grupo: '', fecha: hoyISO(), jerarquia: JERARQUIA_DEFAULT, fotos: [] });

/** Valida la regla de parejas. Devuelve el mensaje de error o null si todo está bien. */
export function validarLote(fotos: Array<{ pie: string }>): string | null {
  const n = fotos.length;
  if (n === 0) return 'Elige al menos una foto.';
  if (n === 1) return null;
  for (let i = 0; i < 2; i++) {
    if (!fotos[i].pie.trim()) return `El pie de foto de la foto ${i + 1} es obligatorio (primera diapositiva).`;
  }
  if (n % 2 === 1 && fotos[n - 1].pie.trim()) {
    return `La foto ${n} tiene pie de foto, pero va sola en su diapositiva. Agrega otra foto para completar la pareja (${n + 1} fotos) o borra ese pie de foto.`;
  }
  return null;
}

export default function ControlCalidadScreen({ projectId }: { projectId: string }) {
  const insets = useSafeAreaInsets();
  const { user } = useAuth();
  const puedeEscribir = user?.role !== ROLE_JEFE;
  const [postesOpen, setPostesOpen] = useState(false);
  const [trazOpen, setTrazOpen] = useState(false);
  const [filtros, setFiltros] = useState<FiltrosCalidad>(FILTROS_VACIOS);
  const puedeBorrarTodo = user?.role === ROLE_COORD || user?.role === ROLE_SUB;

  const [loading, setLoading] = useState(true);
  const [project, setProject] = useState<Project | null>(null);
  const [items, setItems] = useState<ControlCalidad[]>([]);
  const [nodes, setNodes] = useState<LocationNode[]>([]);

  const [draft, setDraft] = useState<Draft | null>(null);
  const [lote, setLote] = useState<Lote | null>(null);
  const [loteBusy, setLoteBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadingFoto, setLoadingFoto] = useState(false);

  const headerColor = project?.color_institucional || project?.color_tema || colors.primary;
  const headerTextColor = contrastText(headerColor);

  const load = useCallback(async () => {
    if (!projectId) return;
    try {
      const [proj, list, nodeList] = await Promise.all([
        api.getProject(projectId), api.listControlCalidad(projectId), api.listNodes(projectId),
      ]);
      setProject(proj);
      setItems(list);
      setNodes(nodeList);
    } catch (e: any) {
      Alert.alert('Error', e?.message || 'No se pudo cargar el control de calidad.');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => { load(); }, [load]);

  // Agrupa por estación/intertramo o por el texto libre `grupo` — igual que el
  // export, que imprime un bloque de diapositivas por cada grupo.
  const tituloDe = useCallback((it: ControlCalidad) => {
    const nombre = new Map(nodes.map((n) => [n.id, n.name]));
    return (it.node_id && nombre.get(it.node_id)) || (it.grupo || '').trim() || 'General';
  }, [nodes]);
  // Ubicaciones disponibles para filtrar: las que ya tienen registros.
  const ubicaciones = useMemo(
    () => Array.from(new Set(items.map(tituloDe))).sort((a, b) => a.localeCompare(b, 'es', { numeric: true })),
    [items, tituloDe],
  );
  const itemsVisibles = useMemo(
    () => items.filter((it) => pasaFiltros(it.fecha, tituloDe(it), filtros)),
    [items, filtros, tituloDe],
  );
  const grupos = useMemo(() => {
    const out = new Map<string, ControlCalidad[]>();
    for (const it of itemsVisibles) {
      const titulo = tituloDe(it);
      if (!out.has(titulo)) out.set(titulo, []);
      out.get(titulo)!.push(it);
    }
    return Array.from(out.entries());
  }, [itemsVisibles, tituloDe]);

  async function openEdit(it: ControlCalidad) {
    setDraft({
      id: it.id, node_id: it.node_id || null, grupo: it.grupo || '', descripcion: it.descripcion || '',
      pie: it.pie || '', fecha: it.fecha, jerarquia: it.jerarquia || JERARQUIA_DEFAULT, image: null, preview: it.thumb ? `data:image/jpeg;base64,${it.thumb}` : null,
      pdfNuevo: null, pdfActual: it.pdf_nombre || null,
    });
    // La miniatura sirve de vista previa; la foto completa se baja en segundo plano.
    try {
      setLoadingFoto(true);
      const full = await api.getControlCalidad(projectId, it.id);
      setDraft((d) => (d && d.id === it.id && !d.image ? { ...d, preview: full.foto || d.preview } : d));
    } catch {
      // se queda la miniatura
    } finally {
      setLoadingFoto(false);
    }
  }

  async function pickPhoto(source: 'camera' | 'library') {
    try {
      if (Platform.OS !== 'web') {
        const perm = source === 'camera'
          ? await ImagePicker.requestCameraPermissionsAsync()
          : await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!perm.granted) {
          Alert.alert('Sin permiso', source === 'camera' ? 'No hay permiso para usar la cámara.' : 'No hay permiso para acceder a la galería.');
          return;
        }
      }
      const opts = { mediaTypes: ImagePicker.MediaTypeOptions.Images, allowsEditing: false, quality: 0.9, exif: false };
      const result = source === 'camera'
        ? await ImagePicker.launchCameraAsync(opts)
        : await ImagePicker.launchImageLibraryAsync(opts);
      if (result.canceled || !result.assets?.[0]) return;
      // Se reduce en el dispositivo (ancho 1800 px); el backend la normaliza otra vez.
      const manipulated = await ImageManipulator.manipulateAsync(
        result.assets[0].uri, [{ resize: { width: 1800 } }],
        { compress: 0.85, format: ImageManipulator.SaveFormat.JPEG, base64: true },
      );
      if (!manipulated.base64) throw new Error('No se pudo leer la imagen.');
      const dataUrl = `data:image/jpeg;base64,${manipulated.base64}`;
      setDraft((d) => (d ? { ...d, image: dataUrl, preview: dataUrl } : d));
    } catch (e: any) {
      Alert.alert('No se pudo cargar la foto', e?.message || 'Intentalo nuevamente.');
    }
  }

  async function pickPdf() {
    try {
      const r = await DocumentPicker.getDocumentAsync({ type: ['application/pdf'], copyToCacheDirectory: true });
      if (r.canceled || !r.assets?.[0]) return;
      const a = r.assets[0];
      setDraft((d) => (d ? { ...d, pdfNuevo: { uri: a.uri, name: a.name || 'documento.pdf', mimeType: a.mimeType } } : d));
    } catch (e: any) {
      Alert.alert('No se pudo cargar el PDF', e?.message || 'Intentalo nuevamente.');
    }
  }

  async function verPdf(rid: string) {
    try {
      const { blob, filename } = await api.downloadControlCalidadPdf(projectId, rid);
      await downloadBlob(blob, filename, blob.type || 'application/pdf');
    } catch (e: any) {
      Alert.alert('No se pudo abrir el PDF', e?.message || 'Intentalo nuevamente.');
    }
  }

  async function quitarPdf() {
    if (!draft) return;
    if (draft.pdfNuevo) { setDraft({ ...draft, pdfNuevo: null }); return; }
    if (!draft.id) return;
    const ok = await confirm('Quitar PDF', '¿Quitar el PDF adjunto de este registro?', { confirmText: 'Quitar', destructive: true });
    if (!ok) return;
    try {
      await api.deleteControlCalidadPdf(projectId, draft.id);
      setDraft((d) => (d ? { ...d, pdfActual: null } : d));
      await load();
    } catch (e: any) {
      Alert.alert('No se pudo quitar el PDF', e?.message || 'Intentalo nuevamente.');
    }
  }

  async function onSave() {
    if (!draft) return;
    if (!draft.id && !draft.image && !draft.pdfNuevo) {
      Alert.alert('Falta el archivo', 'Toma o elige una foto, o adjunta un PDF.');
      return;
    }
    if (!fechaTecleadaOk(draft.fecha)) {
      Alert.alert('Fecha inválida', FECHA_AYUDA);
      return;
    }
    const texto = { node_id: draft.node_id, grupo: draft.grupo, descripcion: draft.descripcion, pie: draft.pie, fecha: draft.fecha.trim(), jerarquia: draft.jerarquia };
    try {
      setSaving(true);
      let rid = draft.id;
      if (rid) await api.updateControlCalidad(projectId, rid, draft.image ? { ...texto, image: draft.image } : texto);
      else rid = (await api.createControlCalidad(projectId, draft.image ? { ...texto, image: draft.image } : texto)).id;
      if (draft.pdfNuevo) {
        try {
          await api.uploadControlCalidadPdf(projectId, rid, draft.pdfNuevo);
        } catch (e: any) {
          // El registro ya existe: pasa a edición para reintentar solo el PDF.
          setDraft((d) => (d ? { ...d, id: rid } : d));
          await load();
          Alert.alert('Se guardó, pero el PDF no se subió', e?.message || 'Intentalo nuevamente.');
          return;
        }
      }
      setDraft(null);
      await load();
    } catch (e: any) {
      Alert.alert('No se pudo guardar', e?.message || 'Intentalo nuevamente.');
    } finally {
      setSaving(false);
    }
  }

  async function loteAgregar(source: 'library' | 'camera') {
    setLoteBusy(true);
    try {
      const nuevas = source === 'library'
        ? await pickPhotosDataUrls({ maxDim: 1800, quality: 0.85 })
        : ([await pickPhotoDataUrl('camera', { maxDim: 1800, quality: 0.85 })].filter(Boolean) as string[]);
      if (nuevas.length) {
        setLote((l) => (l ? { ...l, fotos: [...l.fotos, ...nuevas.map((image) => ({ image, descripcion: '', pie: '' }))] } : l));
      }
    } finally {
      setLoteBusy(false);
    }
  }

  function loteCambiar(i: number, k: 'descripcion' | 'pie', v: string) {
    setLote((l) => (l ? { ...l, fotos: l.fotos.map((f, j) => (j === i ? { ...f, [k]: v } : f)) } : l));
  }

  async function onSaveLote() {
    if (!lote) return;
    const err = validarLote(lote.fotos);
    if (err) { Alert.alert('Revisa las fotos', err); return; }
    if (!fechaTecleadaOk(lote.fecha)) { Alert.alert('Fecha inválida', FECHA_AYUDA); return; }
    let hechas = 0;
    try {
      setSaving(true);
      for (const f of lote.fotos) {
        await api.createControlCalidad(projectId, {
          node_id: lote.node_id, grupo: lote.grupo, descripcion: f.descripcion, pie: f.pie,
          fecha: lote.fecha.trim(), jerarquia: lote.jerarquia, image: f.image,
        });
        hechas += 1;
      }
      setLote(null);
      await load();
    } catch (e: any) {
      // Las ya guardadas se quitan del lote para no duplicarlas al reintentar.
      setLote((l) => (l ? { ...l, fotos: l.fotos.slice(hechas) } : l));
      await load();
      Alert.alert('No se pudo guardar todo', `${hechas} foto(s) se guardaron. ${e?.message || 'Intentalo nuevamente.'}`);
    } finally {
      setSaving(false);
    }
  }

  async function onDelete(it: ControlCalidad) {
    const ok = await confirm('Eliminar registro', `¿Eliminar este registro de control de calidad del ${fmtFecha(it.fecha)}?`, {
      confirmText: 'Eliminar', destructive: true,
    });
    if (!ok) return;
    try {
      await api.deleteControlCalidad(projectId, it.id);
      await load();
    } catch (e: any) {
      Alert.alert('No se pudo eliminar', e?.message || 'Intentalo nuevamente.');
    }
  }

  function field(label: string, key: 'grupo' | 'descripcion' | 'pie' | 'fecha', placeholder: string, multiline = false) {
    return (
      <>
        <Text style={styles.fieldLabel}>{label}</Text>
        <TextInput
          value={draft ? draft[key] : ''}
          onChangeText={(t) => setDraft((d) => (d ? { ...d, [key]: t } : d))}
          placeholder={placeholder}
          placeholderTextColor={colors.textMuted}
          style={[styles.input, multiline && { minHeight: 64, textAlignVertical: 'top' }]}
          multiline={multiline}
          autoCapitalize={key === 'fecha' ? 'none' : 'sentences'}
        />
      </>
    );
  }

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={[styles.headerWrap, { backgroundColor: headerColor, paddingTop: insets.top + spacing.xs }]}>
        <View style={styles.headerTopRow}>
          <Pressable accessibilityRole="button" accessibilityLabel="Volver" onPress={() => router.back()} hitSlop={10} style={styles.iconBtn}>
            <Ionicons name="chevron-back" size={22} color={headerTextColor} />
          </Pressable>
          <Text style={[styles.titleBar, { color: headerTextColor }]} numberOfLines={1}>Control de Calidad</Text>
          <View style={{ width: 32 }} />
        </View>
      </View>

      <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + spacing.xl }]}>
        <Pressable accessibilityRole="button" onPress={() => setPostesOpen(true)}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: spacing.md, marginBottom: spacing.md, backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border }}>
          <Ionicons name="list-outline" size={20} color={colors.primary} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 13, fontWeight: '700', color: colors.text }}>Postes: fabricación, almacén e instalados</Text>
            <Text style={{ fontSize: 12, color: colors.textMuted }}>Las tres tablas de la lámina de Aseguramiento de calidad</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
        </Pressable>
        <PostesCalidadModal projectId={projectId} visible={postesOpen} onClose={() => setPostesOpen(false)} puedeEscribir={puedeEscribir} />
        <Pressable accessibilityRole="button" onPress={() => setTrazOpen(true)}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: spacing.md, marginBottom: spacing.md, backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border }}>
          <Ionicons name="flask-outline" size={20} color={colors.primary} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 13, fontWeight: '700', color: colors.text }}>Trazabilidad de concreto fresco</Text>
            <Text style={{ fontSize: 12, color: colors.textMuted }}>Formato DIR-CAL-008: consulta e importa el Excel</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
        </Pressable>
        <TrazabilidadConcretoModal projectId={projectId} visible={trazOpen} onClose={() => setTrazOpen(false)}
          puedeEscribir={puedeEscribir} puedeBorrarTodo={puedeBorrarTodo} userId={user?.id} />
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionTitle}>Registro fotográfico</Text>
          {puedeEscribir ? (
            <View style={{ flexDirection: 'row', gap: spacing.md }}>
              <Pressable accessibilityRole="button" onPress={() => setDraft(emptyDraft())} style={styles.addBtn}>
                <Ionicons name="document-attach-outline" size={16} color={colors.primary} />
                <Text style={styles.addBtnTxt}>PDF</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => setLote(emptyLote())} style={styles.addBtn}>
                <Ionicons name="add" size={16} color={colors.primary} />
                <Text style={styles.addBtnTxt}>Nuevas fotos</Text>
              </Pressable>
            </View>
          ) : null}
        </View>

        {items.length > 0 ? (
          <FiltrosCalidadBar filtros={filtros} onChange={setFiltros} ubicaciones={ubicaciones} total={items.length} mostrados={itemsVisibles.length}
            etiquetaUbicacion="Estación / ubicación" />
        ) : null}

        {grupos.length === 0 ? (
          <View style={[styles.card, styles.empty]}>
            <Ionicons name="camera-outline" size={22} color={colors.textMuted} />
            <Text style={styles.emptyTxt}>
              {items.length > 0 && filtrosActivos(filtros)
                ? 'Ningún registro coincide con los filtros.'
                : puedeEscribir
                ? 'Aún no hay fotos. Registra cada actividad de control de calidad con su foto, descripción y pie de foto.'
                : 'Aún no hay registros de control de calidad.'}
            </Text>
          </View>
        ) : (
          grupos.map(([titulo, rows]) => (
            <View key={titulo} style={{ marginBottom: spacing.md }}>
              <Text style={styles.groupTitle}>{titulo}</Text>
              {rows.map((it) => {
                const puedeBorrar = puedeEscribir && (puedeBorrarTodo || it.created_by === user?.id);
                return (
                  <Pressable accessibilityRole="button"
                    key={it.id} style={[styles.card, styles.row]}
                    onPress={puedeEscribir ? () => openEdit(it) : undefined}
                  >
                    {it.thumb ? (
                      <Image source={{ uri: `data:image/jpeg;base64,${it.thumb}` }} style={styles.thumb} resizeMode="cover" />
                    ) : (
                      <View style={[styles.thumb, styles.thumbEmpty]}>
                        <Ionicons name="image-outline" size={22} color={colors.textMuted} />
                      </View>
                    )}
                    <View style={{ flex: 1 }}>
                      <Text style={styles.fecha}>{fmtFecha(it.fecha)}</Text>
                      <Text style={styles.desc} numberOfLines={3}>{it.descripcion || 'Sin descripción'}</Text>
                      {it.pie ? <Text style={styles.pie} numberOfLines={2}>{it.pie}</Text> : null}
                      {it.pdf_nombre ? (
                        <Pressable accessibilityRole="button" accessibilityLabel="Abrir PDF" hitSlop={6} onPress={() => verPdf(it.id)}
                          style={{ flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 4 }}>
                          <Ionicons name="document-text-outline" size={14} color={colors.primary} />
                          <Text style={[styles.pie, { color: colors.primary, flexShrink: 1 }]} numberOfLines={1}>{it.pdf_nombre}</Text>
                        </Pressable>
                      ) : null}
                    </View>
                    {puedeBorrar ? (
                      <Pressable accessibilityRole="button" accessibilityLabel="Eliminar" hitSlop={8} onPress={() => onDelete(it)}>
                        <Ionicons name="trash-outline" size={18} color={colors.error} />
                      </Pressable>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          ))
        )}
      </ScrollView>

      <Modal visible={!!lote} transparent animationType="slide" onRequestClose={() => setLote(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { maxHeight: '94%' }]}>
            <ScrollView keyboardShouldPersistTaps="handled">
              <Text style={styles.modalTitle}>Nuevas fotos de control de calidad</Text>
              <View style={styles.aviso}>
                <Ionicons name="information-circle-outline" size={18} color="#92400E" />
                <Text style={styles.avisoTxt}>
                  Puedes elegir varias fotos a la vez. En el reporte salen de 2 en 2 por diapositiva, así que:{'\n'}
                  • El pie de foto de las 2 primeras fotos es obligatorio.{'\n'}
                  • Los pies de las demás son opcionales.{'\n'}
                  • Si el total es impar (por ejemplo 5), la última foto va sola; si le escribes un pie de foto, debes agregar otra foto para completar la pareja (6 fotos).
                </Text>
              </View>
              <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm }}>
                <Button label="Elegir varias de galería" variant="secondary" loading={loteBusy} onPress={() => loteAgregar('library')} style={{ flex: 1 }} />
                <Button label="Tomar foto" loading={loteBusy} onPress={() => loteAgregar('camera')} style={{ flex: 1 }} />
              </View>

              {lote?.fotos.map((f, i) => {
                const n = lote.fotos.length;
                const obligatorio = n >= 2 && i < 2;
                const sola = n >= 3 && n % 2 === 1 && i === n - 1;
                return (
                  <View key={i} style={[styles.card, { padding: spacing.sm, marginTop: spacing.sm }]}>
                    <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                      <Image source={{ uri: f.image }} style={styles.thumb} resizeMode="cover" />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.fecha}>Foto {i + 1} · diapositiva {Math.floor(i / 2) + 1}</Text>
                        <TextInput
                          value={f.descripcion} onChangeText={(t) => loteCambiar(i, 'descripcion', t)}
                          placeholder="Actividades de control de calidad" placeholderTextColor={colors.textMuted}
                          style={[styles.input, { marginTop: 4 }]} multiline
                        />
                      </View>
                      <Pressable accessibilityRole="button" accessibilityLabel="Quitar foto" hitSlop={8}
                        onPress={() => setLote((l) => (l ? { ...l, fotos: l.fotos.filter((_, j) => j !== i) } : l))}>
                        <Ionicons name="close-circle" size={20} color={colors.error} />
                      </Pressable>
                    </View>
                    <TextInput
                      value={f.pie} onChangeText={(t) => loteCambiar(i, 'pie', t)}
                      placeholder={obligatorio ? 'Pie de foto (obligatorio)' : sola ? 'Pie de foto (solo si agregas otra foto)' : 'Pie de foto (opcional)'}
                      placeholderTextColor={colors.textMuted}
                      style={[styles.input, { marginTop: spacing.xs }, obligatorio && !f.pie.trim() ? { borderColor: colors.error } : null]}
                    />
                  </View>
                );
              })}

              <Text style={styles.fieldLabel}>Estación / intertramo (para todas)</Text>
              <EstacionPicker nodes={nodes} value={lote?.node_id ?? null} onChange={(id) => setLote((l) => (l ? { ...l, node_id: id } : l))} />
              {lote && !lote.node_id ? (
                <>
                  <Text style={styles.fieldLabel}>Grupo (si no es una estación)</Text>
                  <TextInput value={lote.grupo} onChangeText={(t) => setLote((l) => (l ? { ...l, grupo: t } : l))}
                    placeholder="Ej. Suministro Gefsa-Puebla" placeholderTextColor={colors.textMuted} style={styles.input} />
                </>
              ) : null}
              <Text style={styles.fieldLabel}>Fecha (AAAA-MM-DD)</Text>
              <TextInput value={lote?.fecha ?? ''} onChangeText={(t) => setLote((l) => (l ? { ...l, fecha: t } : l))}
                placeholder="2026-06-26" placeholderTextColor={colors.textMuted} style={styles.input} autoCapitalize="none" />
              <JerarquiaInformePicker value={lote?.jerarquia} onChange={(j) => setLote((l) => (l ? { ...l, jerarquia: j } : l))} />
              <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md }}>
                <Button label="Cancelar" variant="secondary" onPress={() => setLote(null)} style={{ flex: 1 }} />
                <Button label={`Guardar${lote?.fotos.length ? ` (${lote.fotos.length})` : ''}`} loading={saving} onPress={onSaveLote} style={{ flex: 1 }} />
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <Modal visible={!!draft}transparent animationType="slide" onRequestClose={() => setDraft(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.modalBackdrop}>
          <View style={[styles.modalCard, { maxHeight: '92%' }]}>
            <ScrollView keyboardShouldPersistTaps="handled">
              <Text style={styles.modalTitle}>{draft?.id ? 'Editar registro' : 'Nuevo registro de control de calidad'}</Text>

              {draft?.preview ? (
                <Image source={{ uri: draft.preview }} style={styles.preview} resizeMode="contain" />
              ) : (
                <View style={[styles.preview, styles.thumbEmpty]}>
                  <Ionicons name="camera-outline" size={28} color={colors.textMuted} />
                  <Text style={styles.emptyTxt}>Sin foto todavía</Text>
                </View>
              )}
              {loadingFoto ? <ActivityIndicator color={colors.primary} style={{ marginTop: 4 }} /> : null}
              <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm }}>
                <Button
                  label={draft?.preview ? 'Cambiar (galería)' : 'Elegir de galería'}
                  variant="secondary" onPress={() => pickPhoto('library')} style={{ flex: 1 }}
                />
                <Button
                  label={draft?.preview ? 'Cambiar (cámara)' : 'Tomar foto'}
                  onPress={() => pickPhoto('camera')} style={{ flex: 1 }}
                />
              </View>

              <Text style={styles.fieldLabel}>PDF adjunto (opcional)</Text>
              {draft?.pdfNuevo || draft?.pdfActual ? (
                <View style={[styles.input, { flexDirection: 'row', alignItems: 'center', gap: 8 }]}>
                  <Ionicons name="document-text-outline" size={18} color={colors.primary} />
                  <Pressable accessibilityRole="button" style={{ flex: 1 }} disabled={!!draft?.pdfNuevo || !draft?.id}
                    onPress={() => draft?.id && verPdf(draft.id)}>
                    <Text numberOfLines={1} style={{ color: colors.text, fontSize: 14 }}>
                      {draft.pdfNuevo ? `${draft.pdfNuevo.name} (se sube al guardar)` : draft.pdfActual}
                    </Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel="Quitar PDF" hitSlop={8} onPress={quitarPdf}>
                    <Ionicons name="close-circle" size={20} color={colors.error} />
                  </Pressable>
                </View>
              ) : null}
              <Button
                label={draft?.pdfNuevo || draft?.pdfActual ? 'Cambiar PDF' : 'Adjuntar PDF'}
                variant="secondary" onPress={pickPdf} style={{ marginTop: spacing.xs }}
              />

              <Text style={styles.fieldLabel}>Estación / intertramo</Text>
              <EstacionPicker
                nodes={nodes} value={draft?.node_id ?? null}
                onChange={(id) => setDraft((d) => (d ? { ...d, node_id: id } : d))}
              />
              {draft && !draft.node_id ? field('Grupo (si no es una estación)', 'grupo', 'Ej. Suministro Gefsa-Puebla') : null}
              {field('Actividades de control de calidad', 'descripcion', 'Ej. Verificación de hincado de pila habilitada de acuerdo a especificación', true)}
              {field('Pie de foto', 'pie', 'Ej. Se verifica proceso de habilitado de acuerdo a plano')}
              {field('Fecha (AAAA-MM-DD)', 'fecha', '2026-06-26')}
              <JerarquiaInformePicker
                value={draft?.jerarquia}
                onChange={(j) => setDraft((d) => (d ? { ...d, jerarquia: j } : d))}
              />
              <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md }}>
                <Button label="Cancelar" variant="secondary" onPress={() => setDraft(null)} style={{ flex: 1 }} />
                <Button label="Guardar" loading={saving} onPress={onSave} style={{ flex: 1 }} />
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
  headerWrap: { paddingHorizontal: spacing.md, paddingBottom: spacing.sm },
  headerTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  iconBtn: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  titleBar: { fontWeight: '800', fontSize: 16, letterSpacing: 0.3 },
  scroll: { padding: spacing.md },
  sectionHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.xs },
  sectionTitle: { fontSize: 13, fontWeight: '800', color: colors.textMuted, textTransform: 'uppercase', letterSpacing: 0.5 },
  addBtn: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  addBtnTxt: { fontSize: 12, fontWeight: '700', color: colors.primary },
  groupTitle: { fontSize: 12, fontWeight: '800', color: colors.text, textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: spacing.xs },
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, ...shadow.card, marginBottom: spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.sm },
  thumb: { width: 72, height: 72, borderRadius: radius.md },
  thumbEmpty: { backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.border },
  empty: { alignItems: 'center', gap: 8, padding: spacing.lg },
  emptyTxt: { color: colors.textMuted, fontSize: 13, textAlign: 'center' },
  fecha: { fontSize: 11, fontWeight: '700', color: colors.textMuted },
  desc: { fontSize: 13, fontWeight: '600', color: colors.text },
  pie: { fontSize: 12, color: colors.textMuted },
  aviso: { flexDirection: 'row', gap: 8, padding: spacing.sm, borderRadius: radius.md, backgroundColor: '#FEF3C7', borderWidth: 1, borderColor: '#F59E0B' },
  avisoTxt: { flex: 1, fontSize: 12, color: '#92400E', lineHeight: 17 },
  preview: { width: '100%', height: 200, borderRadius: radius.md, backgroundColor: colors.bg },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'flex-end' },
  modalCard: { backgroundColor: colors.surface, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: spacing.lg, width: '100%' },
  modalTitle: { fontSize: 16, fontWeight: '800', color: colors.text, marginBottom: spacing.sm },
  fieldLabel: { fontSize: 12, fontWeight: '700', color: colors.textMuted, marginBottom: 6, marginTop: spacing.sm },
  input: {
    borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.md,
    paddingVertical: 10, fontSize: 14, color: colors.text, backgroundColor: colors.bg,
  },
});
