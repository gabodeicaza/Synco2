// Reenvío de reportes al grupo de WhatsApp del proyecto: si WhatsApp se desconecta,
// el Coordinador elige desde qué día, marca los que faltaron y se vuelven a publicar.
// Van de uno en uno, en orden de captura, y se detiene al primer fallo.
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '@/src/components/Button';
import { InlineError } from '@/src/components/InlineError';
import { InlineWarning } from '@/src/components/InlineWarning';
import { ScreenHeader } from '@/src/components/ScreenHeader';
import { api, WhatsappReporte } from '@/src/api';
import { colors, radius, spacing } from '@/src/theme';
import { fechaTecleadaOk, FECHA_AYUDA } from '@/src/utils/fecha';
import { dayjs, CDMX_TZ } from '@/src/utils/tz';
import { showToast } from '@/src/utils/toast';

const hoy = () => dayjs().tz(CDMX_TZ).format('YYYY-MM-DD');
const cuando = (iso: string | null) => (iso ? dayjs(iso).tz(CDMX_TZ).format('DD/MM HH:mm') : '');

export default function WhatsappReenvioScreen({ projectId }: { projectId: string }) {
  const insets = useSafeAreaInsets();
  const [desde, setDesde] = useState(hoy());
  const [reportes, setReportes] = useState<WhatsappReporte[]>([]);
  const [configurado, setConfigurado] = useState(true);
  const [marcados, setMarcados] = useState<string[]>([]);
  const [cargando, setCargando] = useState(true);
  const [progreso, setProgreso] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const buscar = useCallback(async (fecha: string) => {
    if (!fechaTecleadaOk(fecha)) { setError(FECHA_AYUDA); return; }
    try {
      setCargando(true); setError(null);
      const r = await api.whatsappReportes(projectId, fecha.trim());
      setReportes(r.reportes);
      setConfigurado(r.configurado);
      setMarcados([]);
    } catch (e: any) {
      setError(e?.message || 'No se pudieron cargar los reportes.');
    } finally {
      setCargando(false);
    }
  }, [projectId]);

  useEffect(() => { buscar(hoy()); }, [buscar]);

  const alternar = (id: string) =>
    setMarcados((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id]));
  const todos = reportes.length > 0 && marcados.length === reportes.length;

  async function reenviar() {
    const cola = reportes.filter((r) => marcados.includes(r.id));
    setError(null);
    let enviados = 0;
    try {
      for (const r of cola) {
        setProgreso(`Enviando ${enviados + 1} de ${cola.length}…`);
        await api.whatsappReenviar(r.id);
        enviados += 1;
        // Se desmarca al salir: si algo falla, quedan marcados solo los pendientes.
        setMarcados((m) => m.filter((x) => x !== r.id));
        setReportes((rs) => rs.map((x) => (x.id === r.id ? { ...x, enviado_at: new Date().toISOString(), error: null } : x)));
      }
      showToast(`${enviados} reporte(s) reenviado(s)`);
    } catch (e: any) {
      setError(`Se enviaron ${enviados} de ${cola.length}. ${e?.message || 'No se pudo enviar.'} Revisa que WhatsApp esté conectado e inténtalo de nuevo.`);
    } finally {
      setProgreso(null);
    }
  }

  return (
    <View style={st.flex}>
      <ScreenHeader title="Reenviar a WhatsApp" fallbackHref="/(coord)" />
      <ScrollView contentContainerStyle={[st.scroll, { paddingBottom: insets.bottom + 32 }]} keyboardShouldPersistTaps="handled">
        <View style={st.col}>
          <Text style={st.sub}>
            Marca los reportes que no llegaron al grupo. Se vuelven a publicar con su texto y fotos, en el orden en que se capturaron.
          </Text>
          {!configurado ? <InlineWarning message="Este proyecto no tiene grupo de WhatsApp o el servidor no tiene WhatsApp configurado." /> : null}

          <View style={st.card}>
            <Text style={st.titulo}>Reportes desde (AAAA-MM-DD)</Text>
            <View style={[st.fila, { marginTop: spacing.sm }]}>
              <TextInput value={desde} onChangeText={setDesde} placeholder={hoy()} placeholderTextColor={colors.textMuted}
                style={st.input} autoCapitalize="none" editable={!progreso} onSubmitEditing={() => buscar(desde)} />
              <Button label="Buscar" variant="secondary" loading={cargando} disabled={!!progreso} onPress={() => buscar(desde)} />
            </View>
          </View>

          {error ? <InlineError message={error} /> : null}
          {cargando ? <ActivityIndicator color={colors.primary} /> : null}
          {!cargando && reportes.length === 0 ? <Text style={st.sub}>No hay reportes desde esa fecha.</Text> : null}

          {reportes.length > 0 ? (
            <>
              <Button
                label={progreso || `Reenviar (${marcados.length})`}
                disabled={!!progreso || !configurado || marcados.length === 0}
                onPress={reenviar}
              />
              <Pressable accessibilityRole="button" disabled={!!progreso}
                onPress={() => setMarcados(todos ? [] : reportes.map((r) => r.id))}>
                <Text style={st.link}>{todos ? 'Quitar selección' : `Marcar todos (${reportes.length})`}</Text>
              </Pressable>
              {reportes.map((r) => {
                const on = marcados.includes(r.id);
                return (
                  <Pressable key={r.id} accessibilityRole="checkbox" accessibilityState={{ checked: on }}
                    disabled={!!progreso} onPress={() => alternar(r.id)} style={[st.card, st.fila]}>
                    <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? colors.primary : colors.textMuted} />
                    <View style={{ flex: 1 }}>
                      <Text style={st.titulo} numberOfLines={1}>{r.titulo || r.nodo || 'Reporte'}</Text>
                      <Text style={st.sub}>{cuando(r.created_at)} · {r.autor} · {r.fotos} foto(s)</Text>
                      {r.error ? <Text style={[st.sub, { color: colors.error }]}>No llegó: {r.error}</Text> : null}
                      {!r.error && r.enviado_at ? <Text style={st.sub}>Enviado {cuando(r.enviado_at)}</Text> : null}
                    </View>
                  </Pressable>
                );
              })}
            </>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}

const st = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  scroll: { padding: spacing.md, alignItems: 'center' },
  col: { width: '100%', maxWidth: 720, gap: spacing.sm },
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: spacing.md },
  fila: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  titulo: { fontSize: 14, fontWeight: '800', color: colors.text },
  sub: { fontSize: 12, color: colors.textMuted },
  link: { fontSize: 13, fontWeight: '700', color: colors.primary, paddingVertical: 4 },
  input: { flex: 1, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: 10, fontSize: 14, color: colors.text, backgroundColor: colors.bg },
});
