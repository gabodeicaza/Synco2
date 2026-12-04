// Reporte diario a directivos: PDF interno con una portada "one page" (indicadores,
// cronograma, dinero y restricciones) y después el detalle. Avance y dinero solo de Dirac.
// Aquí el Coordinador define a qué hora (CDMX), a qué correos y WhatsApp se envía, descarga
// el PDF de cualquier fecha o lo manda en el momento para probar.
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '@/src/components/Button';
import { InlineError } from '@/src/components/InlineError';
import { InlineWarning } from '@/src/components/InlineWarning';
import { ScreenHeader } from '@/src/components/ScreenHeader';
import { api, ReporteDirectivosConfig } from '@/src/api';
import { colors, radius, spacing } from '@/src/theme';
import { downloadBlob } from '@/src/utils/downloadBlob';
import { fechaTecleadaOk, FECHA_AYUDA } from '@/src/utils/fecha';
import { showToast } from '@/src/utils/toast';

const CORREO_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const GRUPO_WA_RE = /^[\d-]{10,31}@g\.us$/;

/** Número con lada de país (solo dígitos) o ID de grupo; null si no sirve. */
function destinoWhatsapp(valor: string): string | null {
  const v = valor.trim();
  if (v.includes('@')) return GRUPO_WA_RE.test(v) ? v : null;
  if (/[^\d\s+()-]/.test(v)) return null;
  const d = v.replace(/\D/g, '');
  return d.length >= 11 && d.length <= 15 ? d : null;
}

function hoyISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function ReporteDirectivosScreen({ projectId }: { projectId: string }) {
  const insets = useSafeAreaInsets();
  const [cfg, setCfg] = useState<ReporteDirectivosConfig | null>(null);
  const [activo, setActivo] = useState(false);
  const [hora, setHora] = useState('19:00');
  const [dias, setDias] = useState<'lun_vie' | 'todos'>('lun_vie');
  const [correos, setCorreos] = useState<string[]>([]);
  const [nuevo, setNuevo] = useState('');
  const [whatsapp, setWhatsapp] = useState<string[]>([]);
  const [nuevoWa, setNuevoWa] = useState('');
  const [fecha, setFecha] = useState(hoyISO());
  const [cargando, setCargando] = useState(true);
  const [ocupado, setOcupado] = useState<'guardar' | 'pdf' | 'enviar' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const aplicar = (c: ReporteDirectivosConfig) => {
    setCfg(c); setActivo(c.activo); setHora(c.hora); setDias(c.dias); setCorreos(c.correos); setWhatsapp(c.whatsapp || []);
  };

  const cargar = useCallback(async () => {
    try {
      setError(null);
      aplicar(await api.reporteDirGetConfig(projectId));
    } catch (e: any) {
      setError(e?.message || 'No se pudo cargar la configuración.');
    } finally {
      setCargando(false);
    }
  }, [projectId]);

  useEffect(() => { cargar(); }, [cargar]);

  function agregarCorreo() {
    const c = nuevo.trim().toLowerCase();
    if (!c) return;
    if (!CORREO_RE.test(c)) { Alert.alert('Correo inválido', 'Revisa que tenga el formato nombre@dominio.com'); return; }
    if (!correos.includes(c)) setCorreos([...correos, c]);
    setNuevo('');
  }

  function agregarWhatsapp() {
    if (!nuevoWa.trim()) return;
    const d = destinoWhatsapp(nuevoWa);
    if (!d) { Alert.alert('WhatsApp inválido', 'Escribe el número con lada de país (ej. 5215512345678) o el ID del grupo (1203634…@g.us).'); return; }
    if (!whatsapp.includes(d)) setWhatsapp([...whatsapp, d]);
    setNuevoWa('');
  }

  const horaOk = /^([01]\d|2[0-3]):[0-5]\d$/.test(hora);
  const cambios = !!cfg && (activo !== cfg.activo || hora !== cfg.hora || dias !== cfg.dias || correos.join() !== cfg.correos.join() || whatsapp.join() !== (cfg.whatsapp || []).join());

  async function guardar(): Promise<boolean> {
    if (!horaOk) { Alert.alert('Hora inválida', 'Usa el formato HH:MM de 24 horas, por ejemplo 19:00.'); return false; }
    if (activo && correos.length + whatsapp.length === 0) { Alert.alert('Faltan destinatarios', 'Agrega al menos un correo o un WhatsApp antes de activar el envío automático.'); return false; }
    try {
      setOcupado('guardar'); setError(null);
      aplicar(await api.reporteDirPutConfig(projectId, { activo, hora, dias, correos, whatsapp }));
      showToast('Configuración guardada');
      return true;
    } catch (e: any) {
      setError(e?.message || 'No se pudo guardar.');
      return false;
    } finally {
      setOcupado(null);
    }
  }

  async function descargar() {
    if (!fechaTecleadaOk(fecha)) { Alert.alert('Fecha inválida', FECHA_AYUDA); return; }
    try {
      setOcupado('pdf'); setError(null);
      const { blob, filename } = await api.reporteDirDescargar(projectId, fecha.trim());
      await downloadBlob(blob, filename, 'application/pdf');
    } catch (e: any) {
      setError(e?.message || 'No se pudo generar el PDF.');
    } finally {
      setOcupado(null);
    }
  }

  async function enviarAhora() {
    if (!fechaTecleadaOk(fecha)) { Alert.alert('Fecha inválida', FECHA_AYUDA); return; }
    if (cambios && !(await guardar())) return;
    try {
      setOcupado('enviar'); setError(null);
      const r = await api.reporteDirEnviar(projectId, fecha.trim());
      showToast(`Enviado a ${r.enviados} correo(s) y ${r.whatsapp_enviados} WhatsApp`);
      if (r.errores.length) setError(`No todo salió. ${r.errores.join('; ')}`);
    } catch (e: any) {
      setError(e?.message || 'No se pudo enviar.');
    } finally {
      setOcupado(null);
    }
  }

  const ultimo = cfg?.ultimo_envio_estado;
  const puedeEnviar = !!cfg && ((correos.length > 0 && cfg.smtp_configurado) || (whatsapp.length > 0 && cfg.whatsapp_configurado));

  return (
    <View style={st.flex}>
      <ScreenHeader title="Reporte diario a directivos" fallbackHref="/(coord)" />
      <ScrollView contentContainerStyle={[st.scroll, { paddingBottom: insets.bottom + 32 }]} keyboardShouldPersistTaps="handled">
        <View style={st.col}>
          <Text style={st.intro}>
            PDF interno: la portada es un one page (indicadores, cronograma por semana, dinero y restricciones); después va el detalle. El avance y el dinero salen solo de Dirac.
          </Text>
          {cargando ? <ActivityIndicator color={colors.primary} style={{ marginVertical: spacing.md }} /> : null}
          {error ? <InlineError message={error} /> : null}
          {cfg && !cfg.smtp_configurado ? (
            <InlineWarning message="El servidor aún no tiene configurado el correo (SMTP). Puedes descargar el PDF, pero no saldrá por correo hasta configurarlo." />
          ) : null}
          {cfg && !cfg.whatsapp_configurado ? (
            <InlineWarning message="El servidor aún no tiene configurado WhatsApp (Whapi)." />
          ) : null}

          {cfg ? (
            <>
              <View style={st.card}>
                <View style={st.fila}>
                  <View style={{ flex: 1 }}>
                    <Text style={st.titulo}>Envío automático diario</Text>
                    <Text style={st.sub}>{activo ? `Se envía a las ${hora} (hora CDMX)` : 'Apagado'}</Text>
                  </View>
                  <Switch value={activo} onValueChange={setActivo} trackColor={{ true: colors.primary, false: colors.borderStrong }} />
                </View>

                <Text style={st.label}>Hora de envío (HH:MM, 24 h)</Text>
                <TextInput value={hora} onChangeText={setHora} placeholder="19:00" placeholderTextColor={colors.textMuted}
                  style={[st.input, !horaOk && { borderColor: colors.error }]} maxLength={5} autoCapitalize="none" />

                <Text style={st.label}>Días</Text>
                <View style={st.fila}>
                  {([['lun_vie', 'Lunes a viernes'], ['todos', 'Todos los días']] as const).map(([k, l]) => (
                    <Pressable key={k} accessibilityRole="button" onPress={() => setDias(k)} style={[st.chip, dias === k && st.chipOn]}>
                      <Text style={[st.chipTxt, dias === k && { color: '#fff' }]}>{l}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>

              <View style={st.card}>
                <Text style={st.titulo}>Destinatarios ({correos.length})</Text>
                <Text style={st.sub}>Cada persona recibe el PDF en copia oculta: no ven los correos de los demás.</Text>
                <View style={[st.fila, { marginTop: spacing.sm }]}>
                  <TextInput value={nuevo} onChangeText={setNuevo} placeholder="correo@dirac.mx" placeholderTextColor={colors.textMuted}
                    style={[st.input, { flex: 1 }]} autoCapitalize="none" keyboardType="email-address" autoCorrect={false}
                    onSubmitEditing={agregarCorreo} />
                  <Pressable accessibilityRole="button" accessibilityLabel="Agregar correo" onPress={agregarCorreo} style={st.add}>
                    <Ionicons name="add" size={22} color="#fff" />
                  </Pressable>
                </View>
                {correos.length === 0 ? <Text style={[st.sub, { marginTop: spacing.sm }]}>Aún no hay correos.</Text> : null}
                {correos.map((c) => (
                  <View key={c} style={st.correo}>
                    <Ionicons name="mail-outline" size={16} color={colors.textMuted} />
                    <Text style={st.correoTxt} numberOfLines={1}>{c}</Text>
                    <Pressable accessibilityRole="button" accessibilityLabel={`Quitar ${c}`} hitSlop={8} onPress={() => setCorreos(correos.filter((x) => x !== c))}>
                      <Ionicons name="close-circle" size={20} color={colors.error} />
                    </Pressable>
                  </View>
                ))}
              </View>

              <View style={st.card}>
                <Text style={st.titulo}>WhatsApp ({whatsapp.length})</Text>
                <Text style={st.sub}>Número con lada de país o ID de grupo. Reciben el PDF con las cifras clave.</Text>
                <View style={[st.fila, { marginTop: spacing.sm }]}>
                  <TextInput value={nuevoWa} onChangeText={setNuevoWa} placeholder="5215512345678" placeholderTextColor={colors.textMuted}
                    style={[st.input, { flex: 1 }]} autoCapitalize="none" autoCorrect={false} onSubmitEditing={agregarWhatsapp} />
                  <Pressable accessibilityRole="button" accessibilityLabel="Agregar WhatsApp" onPress={agregarWhatsapp} style={st.add}>
                    <Ionicons name="add" size={22} color="#fff" />
                  </Pressable>
                </View>
                {whatsapp.length === 0 ? <Text style={[st.sub, { marginTop: spacing.sm }]}>Aún no hay destinos de WhatsApp.</Text> : null}
                {whatsapp.map((w) => (
                  <View key={w} style={st.correo}>
                    <Ionicons name="logo-whatsapp" size={16} color={colors.textMuted} />
                    <Text style={st.correoTxt} numberOfLines={1}>{w}</Text>
                    <Pressable accessibilityRole="button" accessibilityLabel={`Quitar ${w}`} hitSlop={8} onPress={() => setWhatsapp(whatsapp.filter((x) => x !== w))}>
                      <Ionicons name="close-circle" size={20} color={colors.error} />
                    </Pressable>
                  </View>
                ))}
              </View>

              <Button label={cambios ? 'Guardar cambios' : 'Guardado'} loading={ocupado === 'guardar'} disabled={!cambios} onPress={guardar} />

              {ultimo ? (
                <View style={[st.card, { marginTop: spacing.md }]}>
                  <Text style={st.titulo}>Último envío automático</Text>
                  <Text style={st.sub}>{ultimo}{cfg.ultimo_envio_fecha ? ` · ${cfg.ultimo_envio_fecha}` : ''}</Text>
                </View>
              ) : null}

              <View style={[st.card, { marginTop: spacing.md }]}>
                <Text style={st.titulo}>Ver o probar</Text>
                <Text style={st.label}>Fecha del reporte (AAAA-MM-DD)</Text>
                <TextInput value={fecha} onChangeText={setFecha} placeholder={hoyISO()} placeholderTextColor={colors.textMuted}
                  style={st.input} autoCapitalize="none" />
                <View style={[st.fila, { marginTop: spacing.sm }]}>
                  <Button label="Descargar PDF" variant="secondary" loading={ocupado === 'pdf'} onPress={descargar} style={{ flex: 1 }} />
                  <Button label="Enviar ahora" loading={ocupado === 'enviar'} onPress={enviarAhora} style={{ flex: 1 }}
                    disabled={!puedeEnviar} />
                </View>
                <Text style={[st.sub, { marginTop: spacing.xs }]}>
                  "Enviar ahora" manda el PDF de esa fecha a los correos y WhatsApp de arriba, sin afectar el envío automático de hoy.
                </Text>
              </View>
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
  intro: { fontSize: 13, color: colors.textBody, lineHeight: 18 },
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: spacing.md },
  fila: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  titulo: { fontSize: 14, fontWeight: '800', color: colors.text },
  sub: { fontSize: 12, color: colors.textMuted },
  label: { fontSize: 12, fontWeight: '700', color: colors.textMuted, marginTop: spacing.md, marginBottom: 6 },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: 10, fontSize: 14, color: colors.text, backgroundColor: colors.bg },
  chip: { paddingHorizontal: spacing.md, paddingVertical: 8, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipTxt: { fontSize: 12, fontWeight: '700', color: colors.text },
  add: { width: 44, height: 44, borderRadius: radius.md, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  correo: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.border, marginTop: 6 },
  correoTxt: { flex: 1, fontSize: 13, color: colors.text },
});
