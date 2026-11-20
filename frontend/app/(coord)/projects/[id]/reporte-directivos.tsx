import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import ReporteDirectivosScreen from '@/src/components/ReporteDirectivosScreen';

export default function ReporteDirectivosRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const pid = (Array.isArray(id) ? id[0] : id) || '';
  return <ReporteDirectivosScreen projectId={pid} />;
}
