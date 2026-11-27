// Equipos repetidos: el Coordinador confirma qué nombres son el mismo equipo y cuál se
// conserva. Nada se reescribe en los reportes; el servidor suma al calcular, así que
// "Separar" deshace la unión. La app solo sugiere, nunca une por su cuenta.
import React, { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { api, EquivalenciasEquipo as Estado } from '@/src/api';
import { colors, radius, spacing } from '@/src/theme';
import { normalizarNombre } from '@/src/utils/nombres';

export function EquivalenciasEquipo({ projectId }: { projectId: string }) {
  const [abierto, setAbierto] = useState(false);
  const [estado, setEstado] = useState<Estado | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState('');
  const [buscar, setBuscar] = useState('');
  const [elegidos, setElegidos] = useState<string[]>([]);

  async function correr(accion: () => Promise<Estado>) {
    if (ocupado) return;
    setOcupado(true);
    setError('');
    try {
      setEstado(await accion());
    } catch (e: any) {
      setError(e?.message || 'No se pudo guardar. Intenta de nuevo.');
    } finally {
      setOcupado(false);
    }
  }

  function abrir() {
    setAbierto(true);
    setElegidos([]);
    setBuscar('');
    void correr(() => api.getEquivalenciasEquipo(projectId));
  }

  const guardar = (equivalencias: Estado['equivalencias'], distintos: Estado['distintos']) =>
    correr(() => api.saveEquivalenciasEquipo(projectId, { equivalencias, distintos }));

  function unir(alias: string, oficial: string) {
    if (!estado) return;
    setElegidos([]);
    setBuscar('');
    void guardar([...estado.equivalencias, { alias, oficial }], estado.distintos);
  }

  function tarjeta(a: string, b: string, descartar: () => void, textoDescartar: string) {
    return (
      <View key={`${a}|${b}`} style={styles.card}>
        <Text style={styles.ayuda}>¿Son el mismo? Toca el nombre que quieres conservar.</Text>
        {([[a, b], [b, a]] as const).map(([conservar, otro]) => (
          <Pressable key={conservar} style={styles.opcion} onPress={() => unir(otro, conservar)} disabled={ocupado} accessibilityRole="button">
            <Ionicons name="checkmark-circle-outline" size={18} color={colors.primary} />
            <Text style={styles.opcionTxt}>{conservar}</Text>
          </Pressable>
        ))}
        <Pressable onPress={descartar} disabled={ocupado} accessibilityRole="button">
          <Text style={styles.descartar}>{textoDescartar}</Text>
        </Pressable>
      </View>
    );
  }

  const filtro = normalizarNombre(buscar);
  const opciones = filtro
    ? (estado?.nombres || []).filter((n) => !elegidos.includes(n) && normalizarNombre(n).includes(filtro)).slice(0, 8)
    : [];

  return (
    <>
      <Pressable style={styles.btnAbrir} onPress={abrir} accessibilityRole="button">
        <Ionicons name="git-merge-outline" size={18} color={colors.primary} />
        <Text style={styles.btnAbrirTxt}>Equipos repetidos</Text>
      </Pressable>

      <Modal visible={abierto} animationType="slide" onRequestClose={() => setAbierto(false)}>
        <View style={styles.modal}>
          <View style={styles.head}>
            <Text style={styles.titulo}>Equipos repetidos</Text>
            <Pressable onPress={() => setAbierto(false)} hitSlop={10} accessibilityLabel="Cerrar">
              <Ionicons name="close" size={24} color={colors.text} />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={styles.cuerpo} keyboardShouldPersistTaps="handled">
            <Text style={styles.ayuda}>
              Los equipos unidos suman en una sola fila del Excel y salen una sola vez en el menú de los
              especialistas. Los reportes no se modifican.
            </Text>
            {ocupado ? <ActivityIndicator color={colors.primary} /> : null}
            {error ? <Text style={styles.error}>{error}</Text> : null}

            {estado ? (
              <>
                <Text style={styles.seccion}>Posibles repetidos ({estado.sugerencias.length})</Text>
                {estado.sugerencias.length === 0 ? <Text style={styles.ayuda}>No hay sugerencias pendientes.</Text> : null}
                {estado.sugerencias.map(({ a, b }) => tarjeta(
                  a, b, () => void guardar(estado.equivalencias, [...estado.distintos, [a, b]]), 'Son distintos',
                ))}

                <Text style={styles.seccion}>Unir otros dos a mano</Text>
                {elegidos.length === 2
                  ? tarjeta(elegidos[0], elegidos[1], () => setElegidos([]), 'Cancelar')
                  : (
                    <>
                      {elegidos.map((n) => <Text key={n} style={styles.opcionTxt}>Elegido: {n}</Text>)}
                      <TextInput
                        style={styles.input}
                        placeholder={elegidos.length ? 'Busca el segundo equipo' : 'Busca el primer equipo'}
                        value={buscar}
                        onChangeText={setBuscar}
                      />
                      {opciones.map((n) => (
                        <Pressable key={n} style={styles.opcion} onPress={() => { setElegidos([...elegidos, n]); setBuscar(''); }} accessibilityRole="button">
                          <Text style={styles.opcionTxt}>{n}</Text>
                        </Pressable>
                      ))}
                    </>
                  )}

                <Text style={styles.seccion}>Ya unidos ({estado.equivalencias.length})</Text>
                {estado.equivalencias.map((e) => (
                  <View key={e.alias} style={styles.fila}>
                    <Text style={[styles.opcionTxt, { flex: 1 }]}>{e.alias} → {e.oficial}</Text>
                    <Pressable
                      onPress={() => void guardar(estado.equivalencias.filter((x) => x.alias !== e.alias), estado.distintos)}
                      disabled={ocupado}
                      hitSlop={8}
                      accessibilityRole="button"
                    >
                      <Text style={styles.descartar}>Separar</Text>
                    </Pressable>
                  </View>
                ))}
              </>
            ) : null}
          </ScrollView>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  btnAbrir: {
    flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start', marginBottom: spacing.sm,
    borderWidth: 1, borderColor: colors.primary, borderRadius: radius.md, paddingVertical: 8, paddingHorizontal: 12,
    backgroundColor: colors.surface,
  },
  btnAbrirTxt: { color: colors.primary, fontWeight: '700', fontSize: 13 },
  modal: { flex: 1, backgroundColor: colors.bg, paddingTop: spacing.xl },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  titulo: { fontSize: 18, fontWeight: '800', color: colors.text },
  cuerpo: { padding: spacing.lg, gap: spacing.sm, paddingBottom: 80 },
  ayuda: { color: colors.textMuted, fontSize: 12 },
  error: { color: colors.error, fontSize: 13 },
  seccion: { marginTop: spacing.md, fontWeight: '800', color: colors.text, fontSize: 14 },
  card: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.md, gap: 8 },
  opcion: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: 10 },
  opcionTxt: { color: colors.text, fontSize: 14, flexShrink: 1 },
  descartar: { color: colors.primaryDark, fontWeight: '700', fontSize: 13, paddingVertical: 4 },
  input: {
    borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, backgroundColor: colors.surface,
    paddingHorizontal: 12, paddingVertical: 9, fontSize: 14, color: colors.text,
  },
  fila: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 8 },
});
