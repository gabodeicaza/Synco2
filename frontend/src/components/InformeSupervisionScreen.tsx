// Informe de supervisión mensual (formato Innova / plantilla LabDirac): elige el mes,
// revisa qué datos ya llegaron (Dirac, ficha, módulos) y cuáles faltan, y descarga el PPTX.
// Lo que falta no bloquea la descarga: el informe sale con "[__]" como la plantilla.
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '@/src/components/Button';
import { FormField } from '@/src/components/FormField';
import { InlineError } from '@/src/components/InlineError';
import { InlineWarning } from '@/src/components/InlineWarning';
import { ScreenHeader } from '@/src/components/ScreenHeader';
import { api, InformeSupervisionEstado } from '@/src/api';
import { t } from '@/src/i18n';
import { colors, radius, spacing } from '@/src/theme';
import { downloadBlob } from '@/src/utils/downloadBlob';
import { showToast } from '@/src/utils/toast';

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

export function mesActual(): string {
  const h = new Date();
  return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}`;
}

export function moverMes(mes: string, delta: number): string {
  const [y, m] = mes.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function etiquetaMes(mes: string): string {
  const [y, m] = mes.split('-').map(Number);
  return `${MESES[m - 1].charAt(0).toUpperCase()}${MESES[m - 1].slice(1)} ${y}`;
}

export default function InformeSupervisionScreen({ projectId }: { projectId: string }) {
  const insets = useSafeAreaInsets();
  const [mes, setMes] = useState(mesActual());
  const [numero, setNumero] = useState('');
  const [estado, setEstado] = useState<InformeSupervisionEstado | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [generando, setGenerando] = useState(false);

  const cargar = useCallback(async () => {
    setCargando(true);
    setError(null);
    try {
      setEstado(await api.informeSupervisionEstado(projectId, mes));
    } catch (e: any) {
      setEstado(null);
      setError(e?.message || t('informeSupervision.errorEstado'));
    } finally {
      setCargando(false);
    }
  }, [projectId, mes]);

  useEffect(() => { cargar(); }, [cargar]);

  async function descargar() {
    setGenerando(true);
    setError(null);
    try {
      const { blob, filename } = await api.downloadInformeSupervision(projectId, mes, numero);
      await downloadBlob(blob, filename, 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
      showToast(t('informeSupervision.descargado'));
    } catch (e: any) {
      setError(e?.message || t('informeSupervision.error'));
    } finally {
      setGenerando(false);
    }
  }

  return (
    <View style={styles.flex}>
      <ScreenHeader title={t('informeSupervision.titulo')} fallbackHref="/(coord)" />
      <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 32 }]} keyboardShouldPersistTaps="handled">
        <Text style={styles.label}>{t('informeSupervision.mes')}</Text>
        <View style={styles.mesFila}>
          <Pressable onPress={() => setMes(moverMes(mes, -1))} style={styles.flecha} accessibilityLabel="Mes anterior" accessibilityRole="button">
            <Ionicons name="chevron-back" size={22} color={colors.text} />
          </Pressable>
          <Text style={styles.mes}>{etiquetaMes(mes)}</Text>
          <Pressable onPress={() => setMes(moverMes(mes, 1))} style={styles.flecha} accessibilityLabel="Mes siguiente" accessibilityRole="button">
            <Ionicons name="chevron-forward" size={22} color={colors.text} />
          </Pressable>
        </View>

        <FormField
          label={t('informeSupervision.numero')} ayuda={t('informeSupervision.numeroAyuda')} value={numero}
          onChangeText={(v) => setNumero(v.replace(/[^0-9A-Za-z-]/g, '').slice(0, 12))}
          placeholder={estado?.numero?.replace('No. ', '') || '06'} editable={!generando}
        />

        {cargando ? <ActivityIndicator color={colors.primary} style={{ marginVertical: spacing.md }} /> : null}

        {estado ? (
          <View style={styles.tarjeta}>
            <Text style={styles.resumen}>
              {t('informeSupervision.resumenEstado', { avance: estado.avance_fisico, fotos: String(estado.fotos), frentes: String(estado.frentes) })}
            </Text>
            {estado.dirac_conectado ? (
              <Text style={styles.ok}>{t('informeSupervision.diracConectado')}</Text>
            ) : (
              <>
                <InlineWarning message={t('informeSupervision.diracNoConectado')} />
                <Pressable
                  onPress={() => router.push({ pathname: '/(coord)/dirac-config' as any, params: { project_id: projectId } })}
                  accessibilityRole="button" style={styles.enlace}
                >
                  <Text style={styles.enlaceTxt}>{t('informeSupervision.conectarDirac')}</Text>
                </Pressable>
              </>
            )}
            {estado.faltantes.length === 0 ? (
              <Text style={styles.ok}>{t('informeSupervision.completo')}</Text>
            ) : (
              <View style={{ gap: spacing.sm }}>
                <Text style={styles.subtitulo}>{t('informeSupervision.faltan')}</Text>
                {estado.faltantes.filter((f) => f.clave !== 'dirac').map((f) => (
                  <View key={f.clave} style={styles.faltante}>
                    <Ionicons name="ellipse-outline" size={14} color={colors.warning} style={{ marginTop: 3 }} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.faltanteTitulo}>{f.etiqueta}</Text>
                      <Text style={styles.faltanteFuente}>{f.fuente}</Text>
                    </View>
                  </View>
                ))}
              </View>
            )}
          </View>
        ) : null}

        <InlineError message={error} />
        <Button label={generando ? t('informeSupervision.descargando') : t('informeSupervision.descargar')} onPress={descargar} loading={generando} fullWidth />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.bg },
  scroll: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, gap: spacing.md },
  label: { fontSize: 13, fontWeight: '700', color: colors.textBody },
  mesFila: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.xs },
  flecha: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  mes: { fontSize: 17, fontWeight: '800', color: colors.text },
  tarjeta: { backgroundColor: colors.surface, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: spacing.md, gap: spacing.md },
  resumen: { fontSize: 14, color: colors.textBody, fontWeight: '600' },
  ok: { fontSize: 13, color: colors.success, fontWeight: '600' },
  subtitulo: { fontSize: 13, fontWeight: '800', color: colors.text },
  faltante: { flexDirection: 'row', gap: spacing.sm },
  faltanteTitulo: { fontSize: 14, fontWeight: '700', color: colors.text },
  faltanteFuente: { fontSize: 12, color: colors.textMuted },
  enlace: { alignSelf: 'flex-start', paddingVertical: 4 },
  enlaceTxt: { color: colors.primary, fontWeight: '700', fontSize: 14 },
});
