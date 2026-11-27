// Envíos del reporte a los módulos: una actividad puede registrarse además en
// Seguridad (Cruz de Seguridad), Calidad o Ambiental sin capturarla dos veces.
// Las reglas de acceso repiten las del backend (`_envio_permitido`).
import type { JerarquiaInforme, SeguridadTipoRegistro } from '@/src/api';

export type DestinoEnvio = 'seguridad' | 'control_calidad' | 'prueba_calidad' | 'ambiental';

export interface Envio {
  uid: string;
  destino: DestinoEnvio;
  datos: Record<string, string>;
  /** Informe al que llega el registro; sin elegir, sigue al del reporte. */
  jerarquia?: JerarquiaInforme | null;
  /** Ya creó su registro (al editar): quitarlo del reporte no lo borra del módulo. */
  enviado?: boolean;
}

export const DESTINOS: { key: DestinoEnvio; modulo: string; label: string }[] = [
  { key: 'seguridad', modulo: 'seguridad_higiene', label: 'Accidente (Seguridad)' },
  { key: 'control_calidad', modulo: 'control_calidad', label: 'Control de calidad' },
  { key: 'prueba_calidad', modulo: 'pruebas_calidad', label: 'Prueba de calidad' },
  { key: 'ambiental', modulo: 'impacto_ambiental', label: 'Ambiental' },
];

export const TIPOS_ACCIDENTE: { key: SeguridadTipoRegistro; label: string }[] = [
  { key: 'dano_propiedad', label: 'Daño a la propiedad' },
  { key: 'incidente', label: 'Incidente' },
  { key: 'accidente_leve', label: 'Leve / primeros auxilios' },
  { key: 'incapacitante', label: 'Incapacitante' },
  { key: 'grave', label: 'Grave' },
];

const ROLES_COORDINACION = ['coordinador_general', 'sub_coordinador', 'jefe_proyecto'];

interface ProyectoEnvio {
  modulos?: Record<string, any> | null;
  modulos_areas?: Record<string, string> | null;
}

/** Destinos que ve este usuario: módulo encendido y asignado a su área (o es coordinación). */
export function destinosPermitidos(
  project: ProyectoEnvio | null | undefined,
  user: { role?: string; area_id?: string | null } | null | undefined,
): typeof DESTINOS {
  if (!project || !user) return [];
  const coordinacion = ROLES_COORDINACION.includes(user.role || '');
  return DESTINOS.filter(({ modulo }) => {
    const encendido = Object.values(project.modulos || {}).some((cat: any) => !!cat?.[modulo]);
    const area = project.modulos_areas?.[modulo];
    return encendido && (coordinacion || (!!area && area === user.area_id));
  });
}

export function nuevoEnvio(destino: DestinoEnvio): Envio {
  return { uid: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, destino, datos: {} };
}

/** El informe del reporte manda: Diario antes que Semanal y Mensual. */
export function jerarquiaDeReporte(severidad: Set<string>): JerarquiaInforme {
  if (severidad.has('Diario')) return 'diario';
  if (severidad.has('Semanal')) return 'semanal';
  if (severidad.has('Mensual')) return 'mensual';
  return 'diario';
}

/** Mensaje del primer envío incompleto, o null si todo está listo. */
export function errorDeEnvios(items: { texto: string; envios?: Envio[] }[]): string | null {
  for (const a of items) {
    for (const e of a.envios || []) {
      if (!a.texto.trim()) return 'Describe la actividad que vas a enviar a un módulo.';
      if (e.destino === 'seguridad' && !e.datos.tipo_registro) return 'Elige el tipo de accidente.';
      if (e.destino === 'ambiental' && !e.datos.tipo) return 'Indica si lo ambiental es cumplimiento o incumplimiento.';
    }
  }
  return null;
}

export function enviosParaPayload(items: { texto: string; envios?: Envio[] }[], jerarquia: JerarquiaInforme) {
  return items.flatMap((a) => (!a.texto.trim() ? [] : (a.envios || []).map((e) => ({
    uid: e.uid, destino: e.destino, texto: a.texto.trim(), datos: e.datos, jerarquia: e.jerarquia || jerarquia,
  }))));
}

/** Al editar: vuelve a poner cada envío en su actividad (por texto; si cambió, en la primera). */
export function repartirEnvios<T extends { texto: string; envios?: Envio[] }>(
  items: T[],
  guardados: { uid: string; destino: string; texto?: string; datos?: Record<string, string>; jerarquia?: string; estado?: string }[],
): T[] {
  const out: T[] = items.map((a) => ({ ...a, envios: [] as Envio[] }));
  for (const g of guardados) {
    const destino = out.find((a) => a.texto.trim() === (g.texto || '').trim()) || out[0];
    if (!destino) continue;
    destino.envios!.push({
      uid: g.uid,
      destino: g.destino as DestinoEnvio,
      datos: g.datos || {},
      jerarquia: (g.jerarquia as JerarquiaInforme) || null,
      enviado: g.estado === 'creado',
    });
  }
  return out;
}
