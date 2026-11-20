// Accesos directos a las pantallas donde se captura la información que alimenta
// la presentación (avance, financiero, estudios, calidad, seguridad, etc.).
// Las rutas cambian según el rol: coordinador/jefe usan /(coord)/projects/[id]/…
// (param `id`); sub-coordinador y especialista usan /(subcoord)/… y /(spec)/…
// (param `project_id`).
import React from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, spacing } from '@/src/theme';
import { useAuth } from '@/src/auth-context';
import { ROLE_COORD, ROLE_JEFE, ROLE_SUB } from '@/src/utils/roles';

type Acceso = { slug: string; label: string; icon: keyof typeof Ionicons.glyphMap };
type Grupo = { titulo: string; accesos: Acceso[] };

// Cada slug existe en las tres familias de rutas (coord / subcoord / spec).
const GRUPOS: Grupo[] = [
  {
    titulo: 'Avance y actividades',
    accesos: [
      { slug: 'registrar-avance', label: 'Registrar avance', icon: 'create-outline' },
      { slug: 'control-obra', label: 'Control de obra', icon: 'construct-outline' },
      { slug: 'plano-avance', label: 'Avance gráfico (plano)', icon: 'map-outline' },
      { slug: 'actividades-generales', label: 'Actividades generales', icon: 'list-outline' },
      { slug: 'actividades-particulares', label: 'Actividades particulares', icon: 'list-circle-outline' },
      { slug: 'fotos-lidar', label: 'Fotos LiDAR', icon: 'images-outline' },
    ],
  },
  {
    titulo: 'Financiero y estudios',
    accesos: [
      { slug: 'estimaciones', label: 'Estimaciones', icon: 'cash-outline' },
      { slug: 'catalogo-conceptos', label: 'Catálogo de conceptos', icon: 'albums-outline' },
      { slug: 'pendientes-generales', label: 'Pendientes generales', icon: 'alert-circle-outline' },
      { slug: 'estudios-proyecto', label: 'Estudios y proyecto', icon: 'document-text-outline' },
    ],
  },
  {
    titulo: 'Calidad, seguridad y ambiente',
    accesos: [
      { slug: 'control-calidad', label: 'Control de calidad', icon: 'ribbon-outline' },
      { slug: 'pruebas-calidad', label: 'Pruebas de calidad', icon: 'flask-outline' },
      { slug: 'seguridad-higiene', label: 'Seguridad e higiene', icon: 'shield-checkmark-outline' },
      { slug: 'indicadores-seguridad', label: 'Indicadores de seguridad', icon: 'stats-chart-outline' },
      { slug: 'impacto-ambiental', label: 'Impacto ambiental', icon: 'leaf-outline' },
      { slug: 'supervision-ambiental', label: 'Supervisión ambiental', icon: 'eye-outline' },
      { slug: 'forestal-arbolado', label: 'Forestal y arbolado', icon: 'flower-outline' },
    ],
  },
  {
    titulo: 'Social y electromecánico',
    accesos: [
      { slug: 'aspectos-sociales', label: 'Aspectos sociales', icon: 'people-outline' },
      { slug: 'electromecanica', label: 'Sistema electromecánico', icon: 'hardware-chip-outline' },
    ],
  },
];

export function AccesosCargaPresentacion({ projectId }: { projectId: string }) {
  const { user } = useAuth();

  function abrir(slug: string) {
    if (user?.role === ROLE_COORD || user?.role === ROLE_JEFE) {
      router.push({ pathname: `/(coord)/projects/[id]/${slug}` as any, params: { id: projectId } });
    } else if (user?.role === ROLE_SUB) {
      router.push({ pathname: `/(subcoord)/${slug}` as any, params: { project_id: projectId } });
    } else {
      router.push({ pathname: `/(spec)/${slug}` as any, params: { project_id: projectId } });
    }
  }

  return (
    <View>
      {GRUPOS.map((g) => (
        <View key={g.titulo} style={{ marginTop: spacing.sm }}>
          <Text style={styles.grupo}>{g.titulo}</Text>
          <View style={styles.fila}>
            {g.accesos.map((a) => (
              <Pressable
                key={a.slug}
                accessibilityRole="button"
                accessibilityLabel={a.label}
                onPress={() => abrir(a.slug)}
                style={styles.acceso}
              >
                <Ionicons name={a.icon} size={15} color={colors.primary} />
                <Text style={styles.accesoTxt} numberOfLines={1}>{a.label}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grupo: { fontSize: 11, fontWeight: '700', color: colors.textMuted, marginBottom: 6 },
  fila: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  acceso: {
    flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 8,
    borderRadius: radius.full, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bg,
  },
  accesoTxt: { fontSize: 12, fontWeight: '700', color: colors.text },
});
