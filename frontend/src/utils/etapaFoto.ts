// Fotos de un control correctivo: la etapa (antes / después) se guarda al inicio de la
// descripción de la foto, así sale en todos los informes sin campos nuevos.
export type EtapaFoto = 'ANTES' | 'DESPUÉS';
export const ETAPAS_FOTO: EtapaFoto[] = ['ANTES', 'DESPUÉS'];

const PREFIJO = /^(ANTES|DESPUÉS)(?:: |$)/;

export function etapaDe(caption?: string): EtapaFoto | null {
  return ((caption || '').match(PREFIJO)?.[1] as EtapaFoto) || null;
}

/** Descripción sin la etapa. No recorta espacios: se usa mientras se escribe. */
export function sinEtapa(caption?: string): string {
  return (caption || '').replace(PREFIJO, '');
}

export function conEtapa(descripcion: string, etapa: EtapaFoto | null): string {
  if (!etapa) return descripcion;
  return descripcion ? `${etapa}: ${descripcion}` : etapa;
}
