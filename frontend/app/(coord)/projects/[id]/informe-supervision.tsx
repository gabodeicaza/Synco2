import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import InformeSupervisionScreen from '@/src/components/InformeSupervisionScreen';

export default function InformeSupervisionRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const pid = (Array.isArray(id) ? id[0] : id) || '';
  return <InformeSupervisionScreen projectId={pid} />;
}
