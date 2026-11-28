import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import WhatsappReenvioScreen from '@/src/components/WhatsappReenvioScreen';

export default function WhatsappReenvioRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const pid = (Array.isArray(id) ? id[0] : id) || '';
  return <WhatsappReenvioScreen projectId={pid} />;
}
