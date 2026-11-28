import React from 'react';
import { Stack } from 'expo-router';
import { colors } from '@/src/theme';

export default function ProjectLayout() {
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="tree" />
      <Stack.Screen name="areas" />
      <Stack.Screen name="invitations" />
      <Stack.Screen name="announcements" />
      <Stack.Screen name="events" />
      <Stack.Screen name="minutas" />
      <Stack.Screen name="catalogo-conceptos" />
      <Stack.Screen name="registrar-avance" />
      <Stack.Screen name="visualizar-avance" />
      <Stack.Screen name="actividades-generales" />
      <Stack.Screen name="dashboard" />
      <Stack.Screen name="modulos" />
      <Stack.Screen name="modulos-personalizados" />
      <Stack.Screen name="modulo-personalizado" />
      <Stack.Screen name="forestal-arbolado" />
      <Stack.Screen name="seguridad-higiene" />
      <Stack.Screen name="gestion-riesgos" />
      <Stack.Screen name="estudios-proyecto" />
      <Stack.Screen name="impacto-ambiental" />
      <Stack.Screen name="tabla-resumen" />
      <Stack.Screen name="fotos-lidar" />
      <Stack.Screen name="pruebas-calidad" />
      <Stack.Screen name="control-calidad" />
      <Stack.Screen name="estimaciones" />
      <Stack.Screen name="supervision-ambiental" />
      <Stack.Screen name="actividades-particulares" />
      <Stack.Screen name="pendientes-generales" />
      <Stack.Screen name="resumen-periodo" />
      <Stack.Screen name="informe-supervision" />
      <Stack.Screen name="reporte-directivos" />
      <Stack.Screen name="whatsapp-reenvio" />
      <Stack.Screen name="aspectos-sociales" />
      <Stack.Screen name="electromecanica" />
      <Stack.Screen name="indicadores-seguridad" />
      <Stack.Screen name="tapial" />
      <Stack.Screen name="asistencia" />
      <Stack.Screen name="informes-diarios" />
      <Stack.Screen name="imagenes" />
      <Stack.Screen name="capacidades" />
      <Stack.Screen name="estado-tiempo" />
      <Stack.Screen name="control-obra" />
      <Stack.Screen name="plano-avance" />
      <Stack.Screen name="presentacion" />
      <Stack.Screen name="presentacion-preview" />
      <Stack.Screen name="trazabilidad" />
    </Stack>
  );
}
