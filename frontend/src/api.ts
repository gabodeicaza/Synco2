// Dirac v2.0 REST client.
// Reads JWT from secure storage on every call.
import { Alert, Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { storage } from '@/src/utils/storage';
import { mensajeDeError } from '@/src/utils/errores';
import { BACKEND_URL, BASE, ApiError, setAuthTokenCache, setOnSesionVencida, request, safeJson, getToken, authHeader } from '@/src/httpClient';
import { generateClientId, enqueueReport, isLikelyOnline } from '@/src/utils/offlineQueue';
import { generateAvanceClientId, enqueueAvance, isAvanceLikelyOnline } from '@/src/utils/avanceQueue';
import { enqueueCustomRecord, generateCustomClientId, isCustomLikelyOnline } from '@/src/utils/customRecordQueue';

// [DIAG 2026-07-08] Toggle para mostrar Alert diagnostico en dispositivo
// cuando falla un upload. Poner en `false` cuando termine la investigacion.
const UPLOAD_DIAG_ALERT = __DEV__;

// Extrae el mensaje real de error de una respuesta no-2xx (el backend manda
// `{"detail": "..."}` via HTTPException). Antes, las descargas de
// PDF/DOCX/PPTX/XLSX descartaban el body y mostraban siempre un texto
// generico ("Error al descargar PDF"), lo que hacia imposible saber la
// causa real (403/404/422/500) tanto para el usuario como para depurar.
async function _downloadErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const text = await res.text();
    const data = text ? safeJson(text) : null;
    const detail = data && (data as any).detail;
    if (typeof detail === 'string' && detail.trim()) return `${fallback} (${res.status}): ${detail}`;
    if (detail) return `${fallback} (${res.status}): ${mensajeDeError(detail)}`;
  } catch {
    // noop: nos quedamos con el fallback
  }
  return `${fallback} (HTTP ${res.status})`;
}

// Descarga autenticada de un archivo binario (Excel/CSV): {blob, filename}.
async function _downloadFile(url: string, filenameFallback: string, errorFallback: string): Promise<{ blob: Blob; filename: string }> {
  const tok = await getToken();
  const res = await fetch(url, { method: 'GET', headers: tok ? { Authorization: `Bearer ${tok}` } : {} });
  if (!res.ok) throw new ApiError(res.status, await _downloadErrorMessage(res, errorFallback));
  const cd = res.headers.get('Content-Disposition') || '';
  const m = cd.match(/filename="?([^"]+)"?/);
  return { blob: await res.blob(), filename: (m && m[1]) || filenameFallback };
}

// Re-exports: `BACKEND_URL`/`BASE`/`ApiError`/`setAuthTokenCache` vivian aqui
// antes de moverse a `httpClient.ts` (para que `offlineQueue.ts` pueda usar
// `request`/`ApiError` sin generar un import circular). Se re-exportan para
// que auth-context.tsx y coordinators.tsx no necesiten cambiar su import.
// Asistencia: una fila por persona del proyecto y un registro por "userId|AAAA-MM-DD".
export interface EquivalenciaEquipo { alias: string; oficial: string }
export interface EquivalenciasEquipo {
  equivalencias: EquivalenciaEquipo[];
  distintos: string[][];
  nombres: string[];
  sugerencias: { a: string; b: string }[];
}

export interface ImportFTHoja { filas: number; con_datos: number; total: number; fuera_de_lista: string[] }
export interface ImportFTResp {
  mes: string;
  aplicado: boolean;
  resumen: { personal?: ImportFTHoja; maquinaria?: ImportFTHoja; material?: { filas: number; omitidos: string[] } };
}

export type MaterialFTInput = { mes: string; estacion: string; insumo: string; unidad: string; cantidad: number };
export type MaterialFT = MaterialFTInput & { id: string; project_id: string };
export type AsistenciaEstado = 'asistio' | 'justificada' | 'falta';
export type AsistenciaPersona = {
  id: string; name: string; role: string; puesto?: string | null; area_name?: string | null;
  alta?: string | null; // fecha de alta: antes de ella no cuenta falta
};
export type AsistenciaRegistro = {
  estado: AsistenciaEstado; hora?: string | null; ubicacion?: string | null;
  lat?: number | null; lon?: number | null;
  fuente: 'reporte' | 'registro' | 'manual'; nota?: string | null; editado_por?: string | null;
};
// Hub de Imágenes: fotos de los reportes de un periodo, agrupadas por nodo.
export type ImagenHub = {
  report_id: string; index: number; titulo: string; node_id?: string | null; node_path_names: string[];
  area?: string | null; capturado_por?: string | null; fecha: string; caption: string;
  actividades: string; observaciones: string; incidencias: string;
  lat?: number | null; lon?: number | null; n_fotos_reporte: number; thumb?: string | null;
};
export type ImagenUbicacion = { id: string; nombre: string; n_fotos: number };
export type ImagenesHubResp = { total: number; skip: number; has_more: boolean; items: ImagenHub[] };
export type AsistenciaResp = {
  desde: string; hasta: string; hoy: string;
  personas: AsistenciaPersona[]; registros: Record<string, AsistenciaRegistro>;
};
// Capacidades de operadores: catálogos por proyecto, operadores con constancias y semáforo de aptitud.
export type CapSemaforo = 'verde' | 'amarillo' | 'rojo' | 'sin_reglas';
export type CapEstadoCert = 'vigente' | 'por_vencer' | 'vencida' | 'faltante';
export type CapCert = {
  id: string; nombre: string; aliases: string[]; vigencia_meses?: number | null;
  obligatoria: boolean; descripcion?: string | null; activo?: boolean;
};
export type CapTipo = {
  id: string; nombre: string; aliases: string[]; cert_ids: string[]; descripcion?: string | null; activo?: boolean;
};
export type CapCertDetalle = {
  cert_id: string; nombre: string; requerida: boolean; estado: CapEstadoCert;
  constancia_id?: string | null; folio?: string | null; vencimiento?: string | null; tiene_archivo: boolean;
};
export type CapEquipoMini = { id: string; nombre: string; modelo?: string | null; ubicacion?: string | null };
export type CapConstancia = {
  id: string; cert_id: string; folio?: string | null; emision?: string | null; vencimiento?: string | null;
  notas?: string | null; archivo?: { nombre: string; mime_type: string; size: number } | null;
};
export type CapOperador = {
  id: string; persona_id: string; nombre: string; aliases: string[];
  puesto?: string | null; tipo_id?: string | null; tipo?: string | null;
  frente?: string | null; empresa?: string | null; estatus: 'activo' | 'baja'; notas?: string | null;
  extras: Record<string, any>; equipos: CapEquipoMini[];
  semaforo: CapSemaforo; faltantes: string[]; vencidas: string[]; por_vencer: string[];
  certificaciones: CapCertDetalle[];
  constancias?: CapConstancia[];
};
export type CapEquipo = {
  id: string; nombre: string; modelo?: string | null; tipo_id?: string | null; tipo?: string | null;
  ubicacion?: string | null; estado: 'activo' | 'inactivo'; operador_id?: string | null;
  fecha_ingreso?: string | null; fecha_salida?: string | null; notas?: string | null;
  operador?: { id: string; nombre: string; semaforo: CapSemaforo; faltantes: string[]; vencidas: string[] } | null;
};
export type CapResumen = {
  total_activos: number; alerta_dias: number;
  por_semaforo: Record<CapSemaforo, number>;
  por_frente: Record<string, Record<CapSemaforo, number>>;
  brechas: { id: string; nombre: string; frente?: string | null; faltantes: string[]; vencidas: string[] }[];
  vencimientos: { id: string; nombre: string; cert: string; vencimiento?: string | null; estado: string }[];
};
export type CapConfig = { alerta_dias: number; campos_extra: { clave: string; etiqueta: string }[] };
export type CapPersonaCoincidencia = { persona_id: string; nombre: string; similitud: number; operador_id?: string | null };

// Importador masivo de capacidades (Excel/CSV con conciliación de nombres).
export type CapImportTipo = 'personal' | 'certificaciones' | 'equipos';
export type CapImportHoja = {
  nombre: string; filas: number; header_row: number;
  columnas: { idx: number; nombre: string }[]; muestra: string[][];
  sugerido: Record<CapImportTipo, Record<string, number>>;
};
export type CapImportAnalisis = { archivo_id: string; nombre: string; hojas: CapImportHoja[] };
export type CapImportValorNuevo = { valor: string; filas: number };
export type CapImportPreview = {
  import_id: string;
  resumen: {
    filas_validas: number; errores: number; nombres_distintos: number; filas_omitidas: number;
    por_estado: { exacto: number; alto: number; dudoso: number; nuevo: number }; dudosos_pendientes: number;
  };
  errores: { fila: number; motivo: string; nombre?: string }[];
  valores_nuevos: { puestos: CapImportValorNuevo[]; certificaciones: CapImportValorNuevo[]; tipos: CapImportValorNuevo[] };
};
export type CapImportGrupo = {
  grupo: string; nombre_origen: string; filas: number; estado: 'exacto' | 'alto' | 'dudoso' | 'nuevo';
  persona_id?: string | null; candidatos: { persona_id: string; nombre: string; similitud: number }[];
  decision: { accion: 'ligar' | 'crear' | 'omitir'; persona_id?: string | null } | null;
};
export type CapImportResultado = {
  import_id: string; estado: string; personas_creadas: number; personas_ligadas: number;
  creados: number; actualizados: number; sin_cambios: number; omitidos: number; errores: number;
};
export type CapImportHistorial = {
  id: string; tipo: CapImportTipo; hoja: string; estado: string; created_at: string; created_by_name?: string;
  stats?: Partial<CapImportResultado>;
};
export type CapImportPlantilla = {
  id: string; nombre: string; tipo: CapImportTipo; mapeo: Record<string, string>; header_row: number; opciones: Record<string, any>;
};

export { BACKEND_URL, BASE, ApiError, setAuthTokenCache, setOnSesionVencida };

/**
 * Normaliza el objeto que va a `FormData.append` en React Native (Android/iOS)
 * para evitar el bug "Network Request Failed" al enviar multipart/form-data.
 */
async function normalizeFileForFormData(
  file: { uri: string; name?: string | null; mimeType?: string | null },
  fallbackName: string,
  fallbackMime: string,
  cachePrefix: string = 'upload',
): Promise<{ uri: string; name: string; type: string; size: number }> {
  const rawName = (file.name && file.name.trim()) || fallbackName;
  const safeName = rawName.replace(/[^A-Za-z0-9._-]/g, '_') || fallbackName;
  const type = (file.mimeType && file.mimeType.trim()) || fallbackMime;
  const originalUri = file.uri || '';
  if (!originalUri) {
    throw new ApiError(0, 'URI de archivo vacia');
  }

  if (Platform.OS === 'web') {
    return { uri: originalUri, name: safeName, type, size: 0 };
  }

  const preferredRoot = FileSystem.cacheDirectory || FileSystem.documentDirectory || '';
  if (!preferredRoot) {
    throw new ApiError(0, 'No hay directorio local disponible (cacheDirectory/documentDirectory vacio).');
  }
  const dest = `${preferredRoot}${cachePrefix}_${Date.now()}_${safeName}`;

  let copiedUri = dest;
  try {
    await FileSystem.copyAsync({ from: originalUri, to: dest });
  } catch (e1: any) {
    if (FileSystem.documentDirectory && preferredRoot !== FileSystem.documentDirectory) {
      const dest2 = `${FileSystem.documentDirectory}${cachePrefix}_${Date.now()}_${safeName}`;
      try {
        await FileSystem.copyAsync({ from: originalUri, to: dest2 });
        copiedUri = dest2;
      } catch (e2: any) {
        throw new ApiError(0, `Copia a cache fallo. from="${originalUri}" err1="${e1?.message || e1}" err2="${e2?.message || e2}"`);
      }
    } else {
      throw new ApiError(0, `Copia a cache fallo. from="${originalUri}" err="${e1?.message || e1}"`);
    }
  }

  if (Platform.OS === 'android' && copiedUri.startsWith('/')) {
    copiedUri = 'file://' + copiedUri;
  }

  let size = 0;
  try {
    // `size` ya viene incluido por defecto en FileInfo (expo-file-system 19+);
    // la opcion `{ size: true }` de versiones viejas ya no existe en InfoOptions.
    const info = await FileSystem.getInfoAsync(copiedUri);
    if (!info.exists) {
      throw new ApiError(0, `Archivo no existe tras copia: ${copiedUri}`);
    }
    size = info.size || 0;
  } catch (e: any) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(0, `No se pudo verificar el archivo copiado: ${e?.message || e}`);
  }
  if (size <= 0) {
    throw new ApiError(0, `El archivo copiado esta vacio (0 bytes) en ${copiedUri}`);
  }

  return { uri: copiedUri, name: safeName, type, size };
}

/**
 * Ejecuta una subida multipart en React Native usando `FileSystem.uploadAsync`.
 */
async function nativeMultipartUpload<T>(
  url: string,
  fileUri: string,
  fileName: string,
  mime: string,
  cachePrefix: string,
): Promise<T> {
  let normalized: { uri: string; name: string; type: string; size: number };
  try {
    normalized = await normalizeFileForFormData(
      { uri: fileUri, name: fileName, mimeType: mime },
      fileName,
      mime,
      cachePrefix,
    );
  } catch (err: any) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(0, `Fallo la preparación del archivo: ${err?.message || err}`);
  }

  if (!url || url === '/api' || url.startsWith('/api/')) {
    throw new ApiError(0, `Backend no configurado. url="${url}"`);
  }

  const authHeaders = await authHeader();

  let response: FileSystem.FileSystemUploadResult;
  try {
    response = await FileSystem.uploadAsync(url, normalized.uri, {
      fieldName: 'file',
      httpMethod: 'POST',
      uploadType: FileSystem.FileSystemUploadType.MULTIPART,
      mimeType: normalized.type,
      headers: authHeaders,
      parameters: {},
    });
  } catch (err: any) {
    const nativeMsg = err?.message || String(err);
    if (UPLOAD_DIAG_ALERT) {
      try {
        Alert.alert(
          'DIAG upload',
          `native="${nativeMsg}"\n\nurl="${url}"\n\nlocalUri="${normalized.uri}"\nsize=${normalized.size}\nmime="${normalized.type}"\nplatform=${Platform.OS} ${Platform.Version}`,
        );
      } catch { /* noop */ }
    }
    if (__DEV__) console.warn(`[upload] uploadAsync falló -> ${nativeMsg}. url=${url} localUri=${normalized.uri} size=${normalized.size} mime=${normalized.type}`);
    throw new ApiError(0, 'No se pudo subir el archivo. Revisa tu conexión e inténtalo de nuevo.');
  }

  const { status, body } = response;
  const data = body ? safeJson(body) : null;
  if (status < 200 || status >= 300) {
    const detail = (data && (data as any).detail) || body?.slice(0, 200) || 'sin cuerpo';
    if (__DEV__) console.warn(`[upload] HTTP ${status} url=${url} size=${normalized.size} mime=${normalized.type}`);
    throw new ApiError(status, mensajeDeError(detail));
  }
  return data as T;
}

// ---- Types -----------------------------------------------------------------
export interface User {
  id: string;
  email: string;
  name: string;
  role: 'coordinador_general' | 'jefe_proyecto' | 'sub_coordinador' | 'especialista';
  area?: string | null;
  area_id?: string | null;
  puesto?: string | null;
  /** Subperfil Coordinador de área (firma el informe diario de su área y edita lo de su gente). */
  es_coord_area?: boolean;
  scope_node_id?: string | null;
  scope_node_ids: string[];
  project_ids: string[];
  expo_push_tokens?: string[];
  created_at: string;
}

// ── Trazabilidad (archivos adjuntos al árbol de nodos del proyecto) ──
export interface TrazNodo {
  id: string;
  parent_id: string | null;
  name: string;
  order?: number;
  depth?: number;
  tipo_nodo?: 'estacion' | 'intertramo' | null;
  is_leaf?: boolean;
}
export interface TrazArchivo {
  id: string;
  node_id: string;
  categoria: string;
  name: string;
  ext: string;
  size: number;
  rev: string;
  oficio: string;
  fecha: string; // AAAA-MM-DD
  obs: string;
  uploaded_at?: string | null;
  uploaded_by_name?: string | null;
}
export interface TrazData { nodes: TrazNodo[]; files: TrazArchivo[]; categorias: string[] }

export interface ReferenceFile {
  name: string;
  url: string;
  file_id?: string;
  original_name?: string;
  mime_type?: string;
  size?: number;
  uploaded_by?: string;
  uploaded_by_name?: string;
  uploaded_at?: string;
}

// === Sistema Multi-Proyecto Modular =========================================
// Espejo de MODULOS_KEYS en server.py. Cada plantilla puede encenderse
// independientemente en cualquiera de las 3 categorías (son 3 interruptores
// por módulo, no una cadencia fija) — ver src/utils/modulos.ts para el
// catálogo y el criterio de "módulo activo". Si se agrega una plantilla
// nueva, se declara aquí Y en el backend (server.py MODULOS_KEYS), nunca
// solo en un lado.
export interface ModulosConfig {
  reportes_diarios: Record<string, boolean>;
  reportes_semanales: Record<string, boolean>;
  reportes_mensuales: Record<string, boolean>;
}

export const MODULOS_VACIOS: ModulosConfig = {
  reportes_diarios: { seguridad_higiene: false, forestal_arbolado: false },
  reportes_semanales: { seguridad_higiene: false, forestal_arbolado: false },
  reportes_mensuales: { seguridad_higiene: false, forestal_arbolado: false },
};

export type ModuloCategoria = keyof ModulosConfig;

// === Índice editable de los informes PDF/PPTX (uno por periodo) ===
export type IndicePeriodo = 'diario' | 'semanal' | 'mensual';

export interface IndiceConfig {
  enabled: boolean;
  titulo: string;
  order: string[];               // claves de sección en el orden deseado
  titles: Record<string, string>; // título personalizado por clave
  hidden: string[];              // claves que no aparecen en el índice
  portadillas_area?: boolean;    // imprimir portadillas de Área (default true)
}

export interface IndiceSeccion {
  key: string;
  title: string;                 // título por defecto, calculado por el servidor
}

export interface IndicePreview {
  disponible: boolean;
  habilitado?: boolean;
  titulo?: string;
  entradas?: { titulo: string; pagina: number }[];
  paginas_portada?: number;
  paginas_indice?: number;
  total_paginas?: number;
}

export type IndiceFormato = 'pdf' | 'pptx';

export interface IndiceImagen {
  disponible: boolean;
  habilitado?: boolean;
  formato?: IndiceFormato;
  paginas?: string[];            // PNG (data URL) de las primeras hojas del indice
  total_paginas_indice?: number;
  ancho?: number;
  alto?: number;
}

export interface IndiceResponse {
  periodo: IndicePeriodo;
  config: IndiceConfig;
  estructura: IndiceSeccion[];   // ultima estructura conocida del informe
}

// Jerarquía por registro en los módulos de captura (misma regla que los reportes:
// cada registro llega a UN solo informe; "informativo" a ninguno). Un registro
// anterior a la regla viene sin jerarquía y sale en todos los informes.
export type JerarquiaInforme = 'informativo' | 'diario' | 'semanal' | 'mensual';

export interface ForestalRegistro {
  id: string;
  project_id: string;
  node_id?: string | null;
  estacion_nombre?: string | null;
  tipo: 'poda' | 'trasplante' | 'derribo';
  cantidad: number;
  fecha: string;
  notas?: string | null;
  images: string[];
  jerarquia?: JerarquiaInforme | null;
  captured_by: string;
  captured_by_name: string;
  created_at: string;
}

export interface ForestalResumen {
  tabla: { estacion: string; poda: number; trasplante: number; derribo: number }[];
  contadores: { poda: number; trasplante: number; derribo: number };
}

export interface ForestalAutorizadoRow {
  id: string;
  project_id: string;
  estacion: string;
  orden: number;
  poda: number;
  trasplante: number;
  derribo: number;
  total_dictaminados: number;
  updated_by: string;
  updated_by_name: string;
  updated_at: string;
}

export interface ForestalSemanalDia {
  fecha: string;
  poda: number;
  trasplante: number;
  derribo: number;
  total: number;
}

export interface ForestalSemanal {
  desde: string;
  hasta: string;
  dias: ForestalSemanalDia[];
  subtotal: { poda: number; trasplante: number; derribo: number; total: number };
}

export interface TablaResumenActividad {
  id: string;
  project_id: string;
  nombre: string;
  orden: number;
  // Fila separadora de grupo (ej. "INTER TRAMOS"): sin valores, no entra al promedio.
  es_seccion?: boolean;
  created_at: string;
}

export interface TablaResumenColumna {
  id: string;
  project_id: string;
  tipo: 'estacion' | 'intertramo';
  label: string;
  orden: number;
  created_at: string;
}

export interface TablaResumenCelda {
  id: string;
  project_id: string;
  actividad_id: string;
  columna_id: string;
  valor: number | null;
  no_aplica: boolean;
  updated_by: string;
  updated_by_name: string;
  updated_at: string;
}

export interface TablaResumenData {
  actividades: TablaResumenActividad[];
  columnas: TablaResumenColumna[];
  celdas: TablaResumenCelda[];
}

// Captura manual de la sección "ESTADO DEL TIEMPO" del resumen impreso por
// Subtramo (ver draw_subtramo_summary_page/`_slide` en server.py) — un doc
// por (nodo Estación, día CDMX, hora CDMX) — se captura cada hora. Nombres de campo idénticos a los que ya
// devuelve la consulta automática a Open-Meteo, para que el renderer no
// distinga de dónde salió el dato.
export interface WeatherLog {
  id: string;
  project_id: string;
  node_id: string;
  node_name: string;
  fecha_cdmx: string;
  // Hora CDMX ("00"-"23") de la captura; ausente en capturas anteriores al cambio a clima por hora.
  hora_cdmx?: string;
  temperature_c: number | null;
  wind_kmh: number | null;
  precipitation_mm: number | null;
  us_aqi: number | null;
  captured_by: string;
  captured_by_name: string;
  created_at: string;
  updated_at: string;
}

// Módulo "Control de Obra" — tablero "Cimentación por Estación": elementos
// (nombre libre, ej. "Zapata"/"Dado") capturados bajo una Estación existente
// (node_id), con conteos Total/Acumulado/En proceso — el % colado
// (acumulado_total/total) se calcula en el cliente, nunca se guarda.
export interface CimentacionElemento {
  id: string;
  project_id: string;
  node_id: string;
  node_name: string;
  elemento: string;
  total: number;
  acumulado_total: number;
  en_proceso: number;
  created_by: string;
  created_by_name: string;
  created_at: string;
}

// Módulo "Control de Obra" — tablero "Perforadoras": texto libre, sin
// referencia a nodo (la ubicación es descriptiva, ej. "Cerca del poste C1").
export interface Perforadora {
  id: string;
  project_id: string;
  nombre: string;
  serie: string;
  ubicacion: string;
  estatus: string;
  created_by: string;
  created_by_name: string;
  created_at: string;
}

// Registro de accidentes: los 6 tipos de la bitacora.
export type SeguridadTipoRegistro =
  | 'sin_accidentes' | 'dano_propiedad' | 'incidente' | 'accidente_leve' | 'incapacitante' | 'grave';

export interface SeguridadReporte {
  id: string;
  project_id: string;
  node_id?: string | null;
  fecha: string;
  mes: string;                         // derivado de la fecha (lo calcula el servidor)
  trabajador?: string | null;
  contratista?: string | null;
  tipo_registro?: SeguridadTipoRegistro | null;
  registro_label: string;              // etiqueta del tipo (o la severidad en reportes anteriores)
  ubicacion?: string | null;
  descripcion: string;
  seguimiento?: string | null;
  acciones_tomadas?: string | null;    // formato anterior
  severidad: 'leve' | 'moderado' | 'grave';
  images: string[];
  jerarquia?: JerarquiaInforme | null;
  captured_by: string;
  captured_by_name: string;
  created_at: string;
}

// Cruz de Seguridad: tablero mensual (una casilla por dia, pintada por el peor
// evento del dia; `tipo: null` = dia que aun no ocurre).
export interface CruzDia { dia: number; fila: number; col: number; tipo: SeguridadTipoRegistro | null }
export interface CruzResumen {
  tipo: SeguridadTipoRegistro; label: string; abrev: string; color: string; cantidad: number; porcentaje: number;
}
export interface CruzBitacora {
  n: number; mes: string; mes_num: number; trabajador: string; contratista: string; tipo: SeguridadTipoRegistro;
  abrev: string; ubicacion: string; fecha: string; descripcion: string;
}
export interface SeguridadCruz {
  mes: string;                 // AAAA-MM
  mes_label: string;           // "Marzo 2026"
  dias_transcurridos: number;
  dias_laborables: number;     // lunes a sabado transcurridos: base del porcentaje
  dias: CruzDia[];
  resumen: CruzResumen[];
  fuerza_trabajo: { personal: number | null; heredado?: boolean };
  parametros: { id: string; nombre: string; valor: number | null }[];
  registros: CruzBitacora[];   // bitacora del ano, sin "Sin accidentes"
}

export interface SeguridadChecklistItem {
  item: string;
  tipo: 'preventiva' | 'correctiva';
  cumplido: boolean;
  notas?: string | null;
}

export interface SeguridadChecklist {
  id: string;
  project_id: string;
  fecha: string;
  items: SeguridadChecklistItem[];
  captured_by: string;
  captured_by_name: string;
  created_at: string;
}

export interface RiesgoRegistro {
  id: string;
  project_id: string;
  node_id?: string | null;
  estacion_nombre?: string | null;
  descripcion_riesgo: string;
  propuesta_control: string;
  porcentaje_avance: number;
  notas?: string | null;
  // false = la fila no se numera en el mapa impreso (ej. la fila de postes).
  numerar?: boolean;
  jerarquia?: JerarquiaInforme | null;
  captured_by: string;
  captured_by_name: string;
  created_at: string;
  updated_at?: string;
}

export interface EstudioActividad {
  id: string;
  project_id: string;
  nombre: string;
  porcentaje_avance: number;
  orden: number;
  captured_by: string;
  captured_by_name: string;
  created_at: string;
  updated_at?: string;
}

export type EstudioDisciplina = 'mecanica_suelos' | 'topografia' | 'hidrologico' | 'instalaciones';

export const ESTUDIO_DISCIPLINA_LABEL: Record<EstudioDisciplina, string> = {
  mecanica_suelos: 'Mecánica de Suelos',
  topografia: 'Topografía',
  hidrologico: 'Hidrológico',
  instalaciones: 'Instalaciones',
};

export interface EstudioBitacoraEntry {
  id: string;
  project_id: string;
  disciplina: EstudioDisciplina;
  texto: string;
  fecha: string;
  jerarquia?: JerarquiaInforme | null;
  captured_by: string;
  captured_by_name: string;
  created_at: string;
}

// === Plano de Avance (marcadores de estado sobre un plano/blueprint) =====
// Marcadores EMBEBIDOS en el plano — sin historial, solo el estado vigente
// importa. Coordenadas en fracciones 0-1 del ancho/alto de la imagen base.
export type PlanoMarkerEstatus = 'sin_iniciar' | 'en_proceso' | 'terminado';

export interface PlanoMarker {
  id: string;
  // "tramo": polilínea (≥2 vértices en `puntos`) — un tramo de Tapial. Cada
  // tramo es independiente; los huecos entre tramos son la discontinuidad.
  tipo: 'punto' | 'segmento' | 'dado' | 'tramo';
  label: string;
  x: number;
  y: number;
  x2?: number | null;
  y2?: number | null;
  puntos?: number[][] | null;
  estatus: PlanoMarkerEstatus;
  updated_by: string;
  updated_by_name: string;
  updated_at: string;
}

export type PlanoCategoria = 'avance' | 'tapial';

export interface TapialAvance {
  tramos: number;
  pct_terminado: number | null;
  pct_en_proceso: number | null;
}

export interface PlanoAvance {
  id: string;
  project_id: string;
  nombre: string;
  categoria?: PlanoCategoria;
  // Estación a la que pertenece (Tapial): se empareja con la foto de Vuelo DRON de esa estación.
  node_id?: string | null;
  avance?: TapialAvance; // solo en el detalle de un plano de Tapial
  imagen?: string; // ausente en el listado (GET .../planos-avance), presente en el detalle
  markers: PlanoMarker[];
  created_by: string;
  created_by_name: string;
  created_at: string;
  updated_at: string;
}

// === Fotos LiDAR (foto ORIGINAL vs foto ACTUAL por frente) ================
export interface FotoLidar {
  id: string;
  project_id: string;
  titulo: string;
  node_id?: string | null;
  orden: number;
  tiene_original: boolean;
  tiene_actual: boolean;
  // Miniaturas (base64 SIN prefijo data:) — vienen en el listado.
  thumb_original?: string | null;
  thumb_actual?: string | null;
  // Foto completa (data URL) — solo en el detalle (GET .../fotos-lidar/{id}).
  foto_original?: string | null;
  foto_actual?: string | null;
  foto_original_fecha?: string | null;
  foto_actual_fecha?: string | null;
  updated_at: string;
}
export type FotoLidarSlot = 'original' | 'actual';

// === Concentrado de pruebas de calidad ====================================
export interface PruebaCalidad {
  id: string;
  project_id: string;
  node_id?: string | null;
  grupo?: string | null; // frente fuera del árbol (ej. "Suministro Gefsa-Puebla")
  frente: string;
  localizacion?: string | null;
  elemento?: string | null;
  muestra_no?: string | null;
  fecha: string; // YYYY-MM-DD
  tipo?: string | null;
  observaciones?: string | null;
  jerarquia?: JerarquiaInforme | null;
  created_by: string;
  created_by_name: string;
  updated_at: string;
}
// === Control de calidad con fotos =========================================
export interface ControlCalidad {
  id: string;
  project_id: string;
  node_id?: string | null;
  grupo?: string | null;
  descripcion?: string | null; // actividad de control (texto sobre la foto)
  pie?: string | null; // pie de foto
  fecha: string; // YYYY-MM-DD
  thumb?: string | null; // miniatura (base64 SIN prefijo data:) — listado
  foto?: string | null; // foto completa (data URL) — solo detalle
  pdf_nombre?: string | null; // nombre del PDF adjunto (null = sin PDF)
  jerarquia?: JerarquiaInforme | null;
  created_by: string;
  created_by_name: string;
  updated_at: string;
}
export interface ControlCalidadInput {
  image?: string;
  node_id?: string | null;
  grupo?: string;
  descripcion?: string;
  pie?: string;
  jerarquia?: JerarquiaInforme | null;
  fecha?: string;
}
// === Trazabilidad de concreto fresco (DIR-CAL-008) ========================
export type TrazConcretoTipo = 'concreto' | 'relleno_fluido' | 'mr' | 'plantilla';
export interface TrazResultados { rev: string[]; temp: string[]; masa: string[]; aire: string[]; informe: string[]; muestra: string[] }
export interface TrazConcreto {
  id: string;
  project_id: string;
  tipo: TrazConcretoTipo;
  enc: Record<string, string>; // encabezado de la hoja (premezcladora, planta, resistencia, laboratorios...)
  ubicacion: string;
  tipo_elemento: string;
  elemento: string;
  fecha: string; // YYYY-MM-DD
  vol_total: string;
  vol_arribo: string[];
  remisiones: string[];
  unidades: string[];
  hora_salida: string[];
  hora_llegada: string[];
  hora_inicio: string[];
  hora_termino: string[];
  contratista: TrazResultados;
  supervision: TrazResultados;
  cumplimiento: string;
  observaciones: string;
  created_by: string;
}
export interface TrazImportResultado { creados: number; duplicados: number; omitidas: string[]; hojas: Record<string, number> }
// === Reporte diario a directivos (PDF por correo y WhatsApp) ==============
export interface WhatsappReporte {
  id: string;
  created_at: string | null;
  autor: string;
  nodo: string;
  titulo: string | null;
  fotos: number;
  enviado_at: string | null;
  error: string | null;
}

export interface ReporteDirectivosConfig {
  activo: boolean;
  hora: string; // HH:MM, hora de CDMX
  dias: 'lun_vie' | 'todos';
  correos: string[];
  whatsapp: string[]; // números con lada de país o IDs de grupo (...@g.us)
  whatsapp_configurado: boolean;
  ultimo_envio_fecha?: string | null;
  ultimo_envio_en?: string | null;
  ultimo_envio_estado?: string | null;
  smtp_configurado: boolean;
}
// === Supervisión ambiental (todo editable) ================================
export type AmbientalSeccion = 'informe' | 'autorizacion' | 'arbolado' | 'resarcimiento' | 'avance_estudio' | 'monitoreo';
export interface AmbientalItem {
  id: string;
  seccion: AmbientalSeccion;
  orden?: number;
  nombre?: string | null; // informe / arbolado (grupo)
  tipo?: string | null; // autorizacion
  folio?: string | null;
  lugar?: string | null; // resarcimiento
  pie?: string | null;
  actividad?: string | null; // avance_estudio
  avance?: number | null; // informe / avance_estudio (0-100)
  fecha_cierre?: string | null;
  cantidad?: number | null;
  buena?: number | null; declinante_incipiente?: number | null; declinante_severo?: number | null; muertos?: number | null; // monitoreo
  poda_aut?: number | null; trasplante_aut?: number | null; derribo_aut?: number | null;
  poda_ej?: number | null; trasplante_ej?: number | null; derribo_ej?: number | null;
  thumb?: string | null; // miniatura base64 SIN prefijo data:
  created_by: string;
}
export interface AmbientalConfig { referencia: string | null; total_a_restituir: number | null; monitoreo_periodo?: string | null }
export interface AmbientalData { items: AmbientalItem[]; config: AmbientalConfig }
// === Actividades particulares (catálogo de categorías editable) ===========
export interface ActPartCategoria { id: string; nombre: string; subcategorias: string[]; orden: number }
export interface ActPartRegistro {
  id: string;
  node_id: string;
  categoria_id: string;
  categoria_nombre?: string | null;
  subcategoria?: string | null;
  texto: string;
  fecha: string; // YYYY-MM-DD
  jerarquia?: JerarquiaInforme | null;
  created_by: string;
  created_by_name: string;
}
export interface ActPartInput { node_id: string; categoria_id: string; subcategoria?: string | null; texto: string; fecha?: string; jerarquia?: JerarquiaInforme }
// === Capa financiera del reporte semanal =================================
export type ContratoFin = 'obra' | 'supervision';
export interface Estimacion {
  id: string;
  project_id: string;
  contrato: ContratoFin;
  numero: number;
  periodo_inicio?: string | null;
  periodo_fin?: string | null;
  estatus?: string | null;
  // Importes como texto decimal (sin $ ni comas).
  obra_ejecutada?: string | null;
  amortizacion?: string | null;
  pct_amortizacion_anticipo?: string | null;
  total_deducciones?: string | null;
  iva?: string | null;
  total_neto?: string | null;
  fecha_pago?: string | null; // fecha o texto libre ("Por pagar")
  updated_at: string;
  // Estimaciones que vienen de Dirac: solo lectura (no se editan en SynCo).
  solo_lectura?: boolean;
  fuente?: string;
}
// === Electromecánica (Sistema Electromecánico del informe) ================
export type ElectromecEstatus = 'recibido' | 'en_revision' | 'pendiente' | 'emitido';
export interface ElectromecDocumento { id?: string | null; titulo: string; estatus?: ElectromecEstatus | null; nota?: string | null }
export interface ElectromecObservacion { id?: string | null; titulo?: string | null; texto: string; fotos?: string[] }
export interface ElectromecIn {
  /** Producción de pilonas por bucle (0-100): una gráfica de pilona por bucle en la Presentación. */
  pilonas_bucles?: { bucle: string; avance: number }[];
  pilonas_actividades?: string[];
  pilonas_foto?: string | null;
  /** {componente: {etapa: % 0-100 | null}} — componentes: estaciones, pilonas, cable, garage, cabinas. */
  avance: Record<string, Record<string, number | null>>;
  avance_general?: number | null;
  pilonas_total?: number | null;
  pilonas_suministradas?: number | null;
  patio_nota?: string | null;
  documentos: ElectromecDocumento[];
  observaciones: ElectromecObservacion[];
}
export interface PostesCalidad {
  titulo_fabricacion?: string | null;
  fabricacion: { bucle: string; num_postes?: number | null; corte?: number | null; armado?: number | null; soldadura?: number | null; galvanizado?: number | null }[];
  almacen: { almacen: string; danados: number; total?: number | null; bucles: { bucle: string; cantidad: number }[] }[];
  instalados: { bucle: string; poste: string; fecha?: string | null }[];
}

/** Portada de la plantilla PPTX (fondo + logos) y sus cuadros de texto, en proporciones del slide. */
export interface PortadaPresentacion {
  image: string | null;
  aspecto?: number;
  cuadros?: { x: number; y: number; w: number; h: number; pt_rel: number; negrita: boolean; color: string; texto: string }[];
}

export interface LevantamientoEstacion { nombre: string; dictamen: number; visita: number; fe_notarial: number; entrega: number }

export type EstudioMatrizEstado = 'validado' | 'observaciones' | 'revision' | 'pendiente' | 'na';
export interface EstudioMatriz {
  id?: string;
  titulo: string;
  forma: 'celdas' | 'puntos';
  columnas: string[];
  /** Una fila que empieza con "# " es un encabezado de grupo. */
  filas: string[];
  /** "fila,columna" -> estado; sin valor = pendiente. */
  celdas: Record<string, EstudioMatrizEstado>;
  /** "fila,columna" -> texto corto dentro de la celda. */
  textos?: Record<string, string>;
  leyenda?: string[] | null;
  descripcion?: string | null;
  notas: { titulo?: string | null; texto: string }[];
}

export interface Electromecanica extends ElectromecIn {
  avance_general_calculado?: number | null;
  updated_at?: string;
}

// === Aspectos sociales (reporte semanal) ==================================
export type LevantamientoTipo = 'dictamen_estructural' | 'fe_notarial';
export type SocialAmbito = 'estacion' | 'poste';
export interface LevantamientoSocial {
  id: string;
  tipo: LevantamientoTipo;
  ambito: SocialAmbito;
  total_requerido: number;
  realizados: number;
  updated_at: string;
}
export interface SalvamentoArqueologico {
  id: string;
  project_id: string;
  ambito: SocialAmbito;
  etiqueta: string; // ej. "UNIVERSIDAD PS2" o "S2"
  fecha_inicio: string; // YYYY-MM-DD
  fecha_liberacion?: string | null; // null = en curso
  observaciones?: string | null;
  orden: number;
  created_by: string;
  created_by_name?: string;
  updated_at: string;
}
// === Indicadores de seguridad e higiene (reporte semanal) =================
export type SeguridadIndicadorTipo = 'campo' | 'doc_mensual' | 'doc_semanal' | 'pipc' | 'nota_pipc';
export type SeguridadCategoria = 'seguridad' | 'proteccion_civil' | 'higiene_salud';
export interface SeguridadIndicador {
  id: string;
  tipo: SeguridadIndicadorTipo;
  fecha?: string; // campo
  mes?: string; // doc_mensual (AAAA-MM)
  semana?: string; // doc_semanal (lunes de la semana)
  categoria?: SeguridadCategoria;
  porcentaje?: number;
  dias_sin_accidentes?: number | null; // campo: fija a mano el contador
  etiqueta?: string; // pipc: "E1"…
  orden?: number;
  puntos?: number[]; // pipc: puntos de los 4 pasos
  texto?: string; // nota_pipc
  created_by?: string;
  updated_at: string;
}
export type SeguridadIndicadorInput = Partial<Omit<SeguridadIndicador, 'id' | 'updated_at' | 'created_by' | 'tipo'>> & {
  tipo: SeguridadIndicadorTipo;
};
export type EstimacionInput = Partial<Omit<Estimacion, 'id' | 'project_id' | 'updated_at' | 'contrato' | 'numero'>> & {
  contrato?: ContratoFin;
  numero: number;
};
// Ámbito de un pendiente general: obra, supervisión o aspectos sociales (el
// campo se llama `contrato` en la API por compatibilidad).
export type PendienteAmbito = ContratoFin | 'sociales' | 'seguridad' | 'calidad';
export interface PendienteGeneral {
  id: string;
  project_id: string;
  contrato: PendienteAmbito;
  titulo: string;
  descripcion?: string | null;
  orden: number;
  resuelto: boolean;
  created_by_name?: string;
  updated_at: string;
}
// === Creador de módulos (módulos personalizados) ===========================
// Espejo de `_cm_*` en backend/server.py. Cada módulo define sus CAMPOS y, por
// informe (Diario/Semanal/Mensual), cómo se imprime: texto, tabla, resumen,
// fotos u oculto. Ver src/utils/customModules.ts y CustomModuleBuilder.tsx.
export type CustomCampoTipo =
  | 'texto' | 'texto_largo' | 'numero' | 'moneda' | 'porcentaje' | 'fecha'
  | 'seleccion' | 'multiseleccion' | 'interruptor' | 'foto' | 'calculado' | 'ubicacion';
export type CustomModo = 'oculto' | 'texto' | 'tabla' | 'resumen' | 'fotos';
export type CustomPeriodo = 'periodo' | 'acumulado' | 'ultimo';
export type CustomAgregacion = 'ninguna' | 'suma' | 'promedio' | 'minimo' | 'maximo' | 'conteo';

export interface CustomCampo {
  id: string;
  etiqueta: string;
  tipo: CustomCampoTipo;
  requerido: boolean;
  en_informe: boolean;
  ayuda?: string;
  unidad?: string;
  decimales?: number | null;
  minimo?: number | null;
  maximo?: number | null;
  opciones?: string[];
  formula?: string;
  formato?: 'numero' | 'moneda' | 'porcentaje';
  // Lista de una opción usada como estatus de seguimiento: `cierre` = opciones
  // que cuentan como «cerrado» (se guarda la fecha de cierre).
  estatus?: boolean;
  cierre?: string[];
  agregacion?: CustomAgregacion;
  valor_defecto?: any;
  visible_si?: { campo: string; igual: string | boolean } | null;
}

export interface CustomSalidaCategoria { modo: CustomModo; periodo: CustomPeriodo }
export type CustomSalida = Record<ModuloCategoria, CustomSalidaCategoria>;

export interface CustomOpciones {
  folio_activo: boolean;
  folio_prefijo: string;
  folio_digitos: number;
  folio_inicio: number;
  mostrar_folio: boolean;
  ocultar_cerrados: boolean;
  titulo: string;
  intro: string;
  nota_pie: string;
  plantilla_texto: string;
  texto_vacio: string;
  mostrar_fecha: boolean;
  mostrar_autor: boolean;
  mostrar_totales: boolean;
  numerar: boolean;
  incluir_fotos: boolean;
  imprimir_vacio: boolean;
  orden: 'asc' | 'desc';
  limite: number;
  agrupar_por: string | null;
}

export type CustomGraficaTipo = 'barras' | 'barras_h' | 'pastel' | 'linea';
export interface CustomGrafica {
  id: string;
  titulo: string;
  tipo: CustomGraficaTipo;
  categoria: string; // id de campo, o '__fecha' (por fecha del registro)
  valor: string | null; // id de campo numérico; null = contar registros
  agregacion: 'suma' | 'promedio' | 'conteo';
  informes: ModuloCategoria[];
}

export interface CustomModule {
  id: string;
  key: string;
  project_id: string;
  nombre: string;
  descripcion: string;
  icono: string;
  area_id: string | null;
  activo: boolean;
  usar_jerarquia: boolean;
  solo_coordinacion: boolean;
  orden: number;
  campos: CustomCampo[];
  salida: CustomSalida;
  opciones: CustomOpciones;
  graficas: CustomGrafica[];
  folio_contador?: number;
  n_registros?: number;
}

// Lo editable de una definición (el backend rellena/sanea el resto).
export type CustomModuleInput = Partial<Omit<CustomModule, 'id' | 'key' | 'project_id' | 'orden' | 'n_registros'>>;

export interface CustomRecord {
  id: string;
  project_id: string;
  module_id: string;
  fecha: string;
  valores: Record<string, any>;
  thumbs?: Record<string, string>;
  tiene_fotos?: string[];
  fotos?: Record<string, string>;
  jerarquia?: JerarquiaInforme | null;
  folio?: string | null;
  cierres?: Record<string, string>;
  n_ediciones?: number;
  historial?: CustomHistorial[];
  created_by?: string;
  created_by_name?: string;
  created_at?: string;
  updated_at?: string;
  /** false = guardado solo en este dispositivo, esperando conexión. */
  sincronizado?: boolean;
}

export interface CustomHistorial {
  at: string;
  by: string;
  by_name: string;
  accion: 'creado' | 'editado' | 'importado';
  cambios: { campo: string; antes: string; despues: string }[];
}

export interface CustomBorrado {
  id: string;
  record_id: string;
  folio?: string | null;
  fecha: string;
  valores: Record<string, any>;
  created_by_name?: string;
  deleted_by_name: string;
  deleted_at: string;
}

export interface CustomTemplate {
  id: string;
  nombre: string;
  descripcion: string;
  definicion: CustomModuleInput;
  created_at: string;
}

export interface CustomImportFila { fila: number; fecha?: any; valores: Record<string, any> }
export interface CustomImportResult {
  total: number; validas: number; n_errores: number; importados: number;
  errores: { fila: number; mensaje: string }[];
}

export type CustomBloque =
  | { type: 'summary'; text: string }
  | { type: 'table'; heading?: string | null; headers: string[]; rows: string[][]; col_widths?: number[]; empty_text?: string }
  | { type: 'list'; heading?: string | null; items: { title?: string; body?: string; extra?: string | null; meta?: string }[]; empty_text?: string }
  | { type: 'fotos_comparativa'; items: any[] }
  | { type: 'imagen'; heading?: string | null; imagen: string; caption?: string };

export interface CustomPreview {
  seccion: { titulo: string; blocks: CustomBloque[] } | null;
  muestra: boolean;
  modo: CustomModo;
  periodo: { desde: string; hasta: string };
  n_registros: number;
}

export type PruebaCalidadInput = Partial<Omit<PruebaCalidad, 'id' | 'project_id' | 'created_by' | 'created_by_name' | 'updated_at' | 'frente' | 'jerarquia'>> & {
  jerarquia?: JerarquiaInforme;
  frente: string;
};

// === Presentación (Informe de Actividades semanal) =========================
export type EstudioDisciplinaAvanceEstatus = 'en_proceso' | 'terminado';

export interface EstudioDisciplinaAvance {
  id: string;
  project_id: string;
  node_id: string | null; // null = seguimiento GLOBAL del proyecto
  disciplina: string;
  porcentaje: number;
  estatus: EstudioDisciplinaAvanceEstatus;
  updated_by: string;
  updated_by_name: string;
  updated_at: string;
}

export interface InformacionParticularFoto {
  /** Gráficas: mostrar la imagen completa, sin recortar. */
  ajustar?: boolean;
  /** Foto subida a mano (data URL). Vacía cuando se eligió una foto de un reporte de la semana. */
  photo?: string | null;
  /** Foto elegida de un reporte de la semana: id del reporte e índice de la imagen. */
  report_id?: string | null;
  index?: number | null;
  /** Miniatura de la foto elegida (solo para mostrarla). */
  thumb?: string | null;
  caption: string;
  destacado: boolean;
  destacado_label?: string | null;
}

export interface InformacionParticularBloque {
  /** Lámina libre: 'registro' = fotos con su pie debajo y barra de registro fotográfico. */
  estilo?: 'tarjetas' | 'registro';
  /** Al exportar, completa hasta 8 fotos con las subidas esa semana (de la estación ligada). */
  auto_fotos?: boolean;
  banda?: string | null;
  titulo: string;
  node_id?: string | null;
  actividades: string[];
  fotos: InformacionParticularFoto[];
}

export type PresentacionSeccionTipo =
  | 'portada' | 'mapa_general' | 'divisor' | 'financiero'
  | 'seguimiento_estudios' | 'croquis_estacion' | 'informacion_particular' | 'avance_grafico'
  | 'reportes_semana' | 'cierre' | 'ambiental' | 'social' | 'seguridad'
  | 'proyecto' | 'calidad' | 'pendientes' | 'electromecanico' | 'lamina_imagenes';

export interface PresentacionPlantillaSeccion { tipo: PresentacionSeccionTipo; titulo?: string | null }
export interface PresentacionPlantillaInput {
  nombre: string; descripcion?: string | null; incluir_estaciones: boolean; secciones: PresentacionPlantillaSeccion[];
}
export interface PresentacionPlantilla extends PresentacionPlantillaInput {
  id: string; integrada: boolean; updated_at?: string | null;
}

export interface PresentacionSeccion {
  id: string;
  tipo: PresentacionSeccionTipo;
  orden: number;
  titulo?: string | null;
  node_id?: string | null;
  plano_id?: string | null;
  bloques?: InformacionParticularBloque[];
  /** 'reportes_semana': ids de los reportes que el usuario eligió destacar. */
  report_ids?: string[];
}

/** Foto subida en la semana de la presentación (con miniatura) para elegirla en una lámina. */
export interface FotoSemanaItem {
  report_id: string;
  index: number;
  titulo: string;
  ubicacion: string;
  fecha?: string | null;
  caption: string;
  thumb?: string | null;
}

/** Reporte de la semana (ligero, sin imágenes) para el selector de la sección 'reportes_semana'. */
export interface ReporteSemanaItem {
  id: string;
  titulo: string;
  ubicacion: string;
  area?: string | null;
  severidad: string[];
  capturado_por?: string | null;
  fecha?: string | null;
  n_fotos: number;
}

export type PresentacionSeccionTipoAuto = 'ambiental' | 'social' | 'seguridad' | 'proyecto' | 'calidad' | 'pendientes' | 'electromecanico';

/** Esquema de una sección automática (Ambiental/Social/Seguridad) para el preview. */
export interface ModuloAutoOutline {
  modulo: string;
  bloques: { type?: string | null; heading?: string | null; n: number }[];
}

/** Periodos del análisis financiero: los mismos en el tablero EVM y en la Presentación (A-05). */
export type PeriodoFinanciero = 'mes_actual' | 'ultimos_3_meses' | 'proyecto_completo';

export interface Presentacion {
  id: string;
  project_id: string;
  fecha: string;
  titulo: string;
  /** Periodo de la sección Financiero. Las presentaciones viejas no lo traen: se toma mes_actual. */
  periodo_financiero?: PeriodoFinanciero;
  /** Interruptor: al exportar, las láminas de cada estación se completan con fotos de la semana. */
  auto_fotos?: boolean;
  secciones: PresentacionSeccion[];
  created_by: string;
  created_by_name: string;
  created_at: string;
  updated_at: string;
}

export interface AmbientalAuditoriaItem {
  id: string;
  project_id: string;
  tipo: 'cumplimiento' | 'incumplimiento';
  descripcion: string;
  fecha: string;
  notas?: string | null;
  images: string[];
  jerarquia?: JerarquiaInforme | null;
  captured_by: string;
  captured_by_name: string;
  created_at: string;
}

export interface DatosContratoBloque {
  objeto?: string;
  empresa?: string;
  contrato?: string;
  ubicacion?: string;
  inicio?: string;
  fin?: string;
  monto?: string;
  iva?: string;
  monto_con_iva?: string;
  anticipo_label?: string;
  anticipo?: string;
  // Solo bloque SUPERVISIÓN: nombre que firma la hoja final del informe.
  superintendente?: string;
  // Solo alimentan la "Ficha del proyecto" de los informes (no la hoja de contrato).
  servicio?: string;
  plazo_dias?: string;
  residente?: string;
  correo?: string;
  telefono?: string;
}

export type ResumenJerarquia = 'diario' | 'semanal' | 'mensual';
export type ResumenSemaforo = 'verde' | 'ambar' | 'rojo';
export interface ResumenPeriodoInput {
  jerarquia: ResumenJerarquia;
  fecha_corte: string;
  avance_fisico: number | null;
  programado: number | null;
  avance_financiero: number | null;
  estimado: string | null;
  estatus: ResumenSemaforo | null;
  mensajes: string[];
  fuente?: 'manual' | 'externa';
}
export interface ResumenPeriodo extends ResumenPeriodoInput {
  id: string;
  fuente: 'manual' | 'externa';
  desviacion: number | null;
  estatus_efectivo: ResumenSemaforo | null;
  updated_at?: string | null;
}

export interface DatosContrato {
  obra?: DatosContratoBloque;
  supervision?: DatosContratoBloque;
}

export interface InformeSupervisionFaltante { clave: string; etiqueta: string; fuente: string }
export interface InformeSupervisionEstado {
  mes: string; mes_txt: string; corte: string; numero: string; dirac_conectado: boolean;
  faltantes: InformeSupervisionFaltante[]; fotos: number; frentes: number;
  estatus: ResumenSemaforo | null; avance_fisico: string;
}

export interface Project {
  id: string;
  name: string;
  constructora: string;
  contract_number: string;
  /** Datos base que todavía no se llenan (se permiten vacíos al crear el proyecto). */
  datos_pendientes?: { clave: string; etiqueta: string }[];
  objeto_contrato?: string | null;
  // Diapositiva "DATOS DE CONTRATO" del informe PPTX (obra y supervisión).
  datos_contrato?: DatosContrato | null;
  cliente_principal?: string | null;
  /** Logo del cliente para la portada de los informes diarios (base64 PNG; solo viene en el detalle). */
  cliente_logo?: string | null;
  /** Texto del pie de la portada (p. ej. "Formatos ID: …"). */
  informe_formato_pie?: string | null;
  // color_tema: ACOTADO a pintar SOLO el título de portada del Informe
  // PDF/PPTX exportado. Para color de marca en pantallas/tablas/acentos,
  // usa color_institucional (con fallback a color_tema si no está
  // configurado, ver cada headerColor de los componentes de pantalla).
  color_tema?: string | null;
  color_institucional?: string | null;
  report_text_color?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  description?: string | null;
  reference_files?: ReferenceFile[];
  contratistas_list?: string[];
  contratos_list?: string[];
  categorias_personal?: string[];
  categorias_equipo?: string[];
  equipo_alias?: { alias: string; oficial: string }[];
  minuta_code_prefix?: string | null;
  whatsapp_group_id?: string | null;
  template_pdf?: string | null;
  template_docx?: string | null;
  template_pptx?: string | null;
  template_map?: string | null;
  // GET /projects/{pid} ya NO trae el contenido de `general_data_images`
  // (puede pesar hasta ~12-16MB) — solo el conteo. El contenido real se pide
  // bajo demanda con api.getGeneralDataImages(pid) al abrir ese modal.
  general_data_images?: string[];
  general_data_images_count?: number;
  general_data_names?: string[];
  // Configuración de Catálogo de Conceptos / avance — ver server.py
  // (ProjectOut). tipo_contrato y modo_avance son ejes independientes.
  tipo_contrato?: 'PRECIO_ALZADO' | 'PRECIOS_UNITARIOS';
  modo_avance?: 'CANTIDAD' | 'PORCENTAJE' | 'MATRIZ';
  nombres_niveles_partida?: string[];
  nombre_nivel_concepto?: string;
  unidades_personalizadas?: string[];
  // Plantilla de elementos/actividades de Poste (tab "Postes" de Control
  // de Obra) — ver EtapaPosteElemento en server.py.
  etapas_poste?: EtapaPosteElemento[];
  // Título visible del módulo (pantalla, PDF, nombre de archivo). No se
  // deriva — fallback "Catálogo de Conceptos" si vacío (ver nombresNivel.ts
  // para el porqué de no derivarlo).
  titulo_modulo_catalogo?: string;
  // Cadencia de reporte (Etapa 4) — solo controla cómo se agrupa al
  // consultar; RegistroAvance.fecha siempre guarda la fecha exacta.
  cadencia_reporte?: 'DIARIA' | 'SEMANAL' | 'MENSUAL';
  dia_inicio_semana?: 'LUNES' | 'MARTES' | 'MIERCOLES' | 'JUEVES' | 'VIERNES' | 'SABADO' | 'DOMINGO';
  /** Zona horaria IANA del proyecto (defecto America/Mexico_City). */
  zona_horaria?: string;
  /** Turno nocturno del proyecto ("HH:MM", puede cruzar la medianoche). Vacío/null = sin turno nocturno. */
  turno_nocturno_inicio?: string | null;
  turno_nocturno_fin?: string | null;
  /** Separador decimal con que se capturan los números en el proyecto (defecto "."). */
  separador_decimal?: '.' | ',';
  /** Tipo de obra (decide módulos y plantillas por defecto). "legado" = proyecto anterior sin el campo. */
  tipo_obra?: TipoObra;
  /** Marca de la empresa: decide los logos de los informes. Sin valor = Dirac. */
  marca?: 'dirac' | 'labdirac';
  /** Género gramatical de los nombres de nivel configurados (clave = nombre del nivel). Sin clave = automático. */
  genero_niveles?: Record<string, 'm' | 'f'>;
  /** Hoy en la zona del proyecto (YYYY-MM-DD), al momento de la consulta. */
  hoy?: string;
  /** Desfase actual respecto a UTC en minutos (CDMX = -360). Lo usa fechas.ts. */
  tz_offset_min?: number;
  // Sistema Multi-Proyecto Modular: plantillas encendidas/apagadas, con un
  // interruptor independiente por categoría de informe (Diario/Semanal/
  // Mensual). Ver MODULOS_KEYS en server.py — claves no reconocidas ahí
  // nunca llegan aquí.
  modulos?: ModulosConfig;
  // Área (de `/projects/{pid}/areas`) a la que el Coordinador asignó cada
  // módulo: {clave_de_módulo: area_id}. El hub de módulos agrupa por ella.
  modulos_areas?: Record<string, string>;
  created_by: string;
  created_at: string;
  archived?: boolean;
}

export interface LocationNode {
  id: string;
  project_id: string;
  parent_id: string | null;
  name: string;
  depth: number;
  order: number;
  is_leaf: boolean;
  measurement_type: 'coord_latlon' | 'cadenamiento' | 'eje' | 'nivel' | null;
  target_lat?: number | null;
  target_lon?: number | null;
  target_elev?: number | null;
  /** Ubicación GPS real (grados decimales), independiente de target_* (que en la práctica son UTM). */
  gps_lat?: number | null;
  gps_lon?: number | null;
  avance_actual?: number | null;
  metadata?: Record<string, any> | null;
  cover_image?: string | null;
  // Estatus de acceso al predio y situacion social/liberacion fisica,
  // capturados a nivel de nodo Subtramo (profundidad 1). Usados en la
  // pagina de resumen por subtramo del export PDF/PPTX.
  acceso_predio?: string | null;
  situacion_social?: string | null;
  // null/undefined = usa el default (antes fijo: solo Subtramo, depth===1);
  // true/false = decisión explícita del Coordinador/Sub-Coordinador sobre
  // si ESTE nodo (a cualquier profundidad) participa en Acceso al Predio.
  acceso_predio_habilitado?: boolean | null;
  // Calculado por el servidor (nunca se envía al guardar): resuelve
  // acceso_predio_habilitado contra el default histórico. Ver
  // _acceso_predio_efectivo en server.py.
  acceso_predio_efectivo?: boolean;
  // Formato del resumen impreso por Subtramo (ver draw_subtramo_summary_page
  // / draw_intertramo_summary_page en server.py). null/undefined = "estacion"
  // (default histórico, compatibilidad con nodos viejos).
  tipo_nodo?: 'estacion' | 'intertramo' | null;
  // Solo aplica a hijos DIRECTOS de un nodo tipo "intertramo" (un "Poste"):
  // nombre de lugar mostrado en la columna UBICACIÓN de la tabla Actividad
  // en Postes.
  ubicacion?: string | null;
  // Estatus por actividad de este Poste (columnas de la tabla Actividad en
  // Postes del Intertramo padre). null = celda en blanco (sin capturar).
  estatus_pilas?: PosteEstatus | null;
  estatus_cabezal?: PosteEstatus | null;
  estatus_fuste?: PosteEstatus | null;
  estatus_poste?: PosteEstatus | null;
  // Estatus granular por actividad de la plantilla configurable (ver
  // EtapaPosteElemento), keyed por "Elemento::Actividad" — independiente
  // de los 4 campos estatus_* de arriba.
  estatus_actividades?: Record<string, PosteEstatus>;
}

// "cambio_trayectoria": 4to estado de excepción (módulo Control de Obra) —
// el poste cambió de posición planeada y necesita revisión; cuenta como
// "sin avance" en el % pero se resalta aparte como alerta.
export type PosteEstatus = 'sin_iniciar' | 'en_proceso' | 'concluido' | 'cambio_trayectoria';

// Plantilla configurable de elementos/actividades de Poste (Pilas/Cabezal/
// Fuste/Poste y sus pasos de construcción) — ver server.py EtapaPosteElemento.
// Propia de cada proyecto, editable desde el tab "Postes" de Control de Obra.
export interface EtapaPosteElemento {
  nombre: string;
  actividades: string[];
}

export interface LocationNodeTree extends LocationNode {
  children: LocationNodeTree[];
}

/** Campo libre que el Coordinador define para un Área (p. ej. Banderilleros). */
export interface AreaCampoExtra {
  /** Se asigna en el servidor al guardar; se conserva al renombrar. */
  id?: string;
  nombre: string;
  tipo: 'numero' | 'texto';
  unidad?: string | null;
}

export interface Area {
  id: string;
  project_id: string;
  name: string;
  color: string;
  /** Si los reportes del área llevan Personal / Equipo (por omisión sí). */
  captura_personal?: boolean;
  captura_equipo?: boolean;
  /** Si los reportes del área llevan Actividades / Observaciones (por omisión sí). */
  captura_actividades?: boolean;
  captura_observaciones?: boolean;
  campos_extra?: AreaCampoExtra[];
}

/** Valor capturado de un campo extra, tal como queda guardado en el reporte. */
export interface ReporteCampoExtra extends AreaCampoExtra {
  valor: number | string;
}

export interface Invitation {
  id: string;
  token: string;
  project_id: string;
  project_name: string;
  email: string;
  name: string;
  role: 'sub_coordinador' | 'especialista';
  area_id?: string | null;
  puesto?: string | null;
  no_control?: string | null;
  es_coord_area?: boolean;
  scope_node_id?: string | null;
  scope_node_ids: string[];
  status: 'pending' | 'accepted' | 'revoked' | 'removed';
  accepted_user_id?: string | null;
  created_at: string;
  expires_at: string;
}

// === Carga masiva de invitaciones por Excel ================================
export type InvitationBulkEstado = 'ok' | 'error' | 'duplicado';

export interface InvitationBulkRow {
  fila: number;
  no_control?: string | null;
  name: string;
  puesto?: string | null;
  area_name?: string | null;
  role?: 'sub_coordinador' | 'especialista' | null;
  email: string;
  area_id?: string | null;
  estado: InvitationBulkEstado;
  motivo?: string | null;
}

export interface InvitationBulkValidateResponse {
  resumen: { total: number; ok: number; error: number; duplicado: number };
  filas: InvitationBulkRow[];
}

export interface InvitationBulkCommitResult {
  creados: number;
  omitidos: number;
  con_error: number;
  invitations: Invitation[];
  errores: InvitationBulkRow[];
  duplicados: InvitationBulkRow[];
}

/** Una actividad del reporte con su semáforo de gravedad (verde informativo / amarillo relevante / rojo grave). */
export interface ActividadItem {
  texto: string;
  gravedad: 'verde' | 'amarillo' | 'rojo';
  /** Desviación que ya se atendió (siempre en verde). */
  correctivo?: boolean;
}

export interface Report {
  id: string;
  project_id: string;
  node_id: string;
  node_path_names: string[];
  node_path_ids?: string[];
  measurement_type: string;
  measurement_value: Record<string, any>;
  title?: string | null;
  nombre?: string | null; // Alias para compatibilidad con backend
  name?: string | null;   // Alias adicional por seguridad
  titulo?: string | null; // [P0] Alias 3
  description?: string | null; // [P0] Alias 4
  descripcion?: string | null; // [P0] Alias 5
  area_id?: string | null;
  area_name?: string | null;
  notes?: string | null;
  actividades?: string | null;
  avance?: string | null;
  observaciones?: string | null;
  incidencias?: string | null;
  // Selección múltiple de jerarquías (p.ej. ["diario", "urgente"] para que
  // el reporte aparezca en el informe Diario Y en el Mensual).
  severidad?: string[];
  /** Semáforo de gravedad: verde (informativo) / amarillo (relevante) / rojo (grave). */
  gravedad?: 'verde' | 'amarillo' | 'rojo';
  /** Actividades con su propio semáforo; `actividades` es su texto unido por saltos de línea. */
  actividades_items?: ActividadItem[];
  contratista?: string | null;
  personnel: string[];
  equipment: string[];
  images: string[];
  photo_captions?: string[];
  files: { filename: string; mime: string; data_base64: string }[];
  primera_lectura?: number | null;
  ultima_lectura?: number | null;
  unidad?: string | null;
  captured_by: string;
  captured_by_name: string;
  created_at: string;
  /** Última edición completa hecha por el autor (ver `updateReport`). */
  edited_at?: string | null;
  /** true si el reporte no pudo enviarse y quedo encolado para reintentar
   * cuando haya conexion (ver src/utils/offlineQueue.ts). El `id` en ese
   * caso es un placeholder local (`local-<client_id>`), no un id real del
   * backend todavia. */
  _queued?: boolean;
  /** Reporte estructurado (opcional): id de la plantilla elegida y los
   * valores capturados para sus campos dinámicos. Ver ReportTemplate. */
  template_id?: string | null;
  dynamic_data?: Record<string, any>;
  /** Campos libres del Área con su valor (p. ej. banderilleros). */
  campos_extra?: ReporteCampoExtra[];
  /** false cuando el Área del reporte no captura Personal / Equipo. */
  captura_personal?: boolean;
  captura_equipo?: boolean;
  captura_actividades?: boolean;
  captura_observaciones?: boolean;
}

export interface ReportTemplateField {
  key: string;
  label: string;
  type: 'string' | 'number' | 'boolean' | 'select' | 'multiselect';
  required: boolean;
  options: string[];
}

export interface ReportTemplate {
  id: string;
  code: string;
  name: string;
  category: string;
  fields: ReportTemplateField[];
  /** Tipos de obra a los que sirve la plantilla; ["*"] = cualquiera. */
  tipos_obra?: string[];
}

/** Tipo de obra del proyecto. "legado" solo se LEE (proyectos anteriores sin el campo); no se puede elegir. */
export type TipoObra = 'generica' | 'carretera' | 'edificacion' | 'hidraulica' | 'puente' | 'legado';

export interface TipoObraInfo {
  id: Exclude<TipoObra, 'legado'>;
  nombre: string;
  descripcion: string;
  /** Módulos activos por defecto para el tipo, con la misma forma que Project.modulos. */
  modulos_por_defecto: ModulosConfig;
  /** Códigos de plantillas de reporte recomendadas para el tipo. */
  plantillas_recomendadas: string[];
}

export interface PlantillaEtapasPoste {
  id: string;
  nombre: string;
  descripcion: string;
  etapas: EtapaPosteElemento[];
}

export interface FeedItem {
  id: string;
  project_id: string;
  node_id: string;
  node_path_names: string[];
  measurement_type: string;
  measurement_value: Record<string, any>;
  title?: string | null;
  nombre?: string | null; // Alias para compatibilidad con backend
  name?: string | null;   // Alias adicional por seguridad
  titulo?: string | null; // [P0] Alias 3
  description?: string | null; // [P0] Alias 4
  descripcion?: string | null; // [P0] Alias 5
  area_id?: string | null;
  area_name?: string | null;
  area_color?: string | null;
  avance?: string | null;
  contratista?: string | null;
  incidencias?: string | null;
  severidad?: string[] | null;
  gravedad?: 'verde' | 'amarillo' | 'rojo' | null;
  actividades_items?: ActividadItem[] | null;
  personnel: string[];
  equipment: string[];
  captured_by: string;
  captured_by_name: string;
  is_mine: boolean;
  images_count: number;
  thumbnail_base64?: string | null;
  created_at: string;
  notes?: string | null;
  observaciones?: string | null;
  actividades?: string | null;
  comment?: string | null;
}

export interface FeedResponse {
  range: string;
  skip: number;
  has_more: boolean;
  stats: { total: number; mine: number; others: number };
  reports: FeedItem[];
}

export interface FeedOptions {
  skip?: number;
  node?: string | null;
  area?: string | null;
  date?: string | null; // 'YYYY-MM-DD' (día natural CDMX), prioridad sobre range
  since?: string | null; // ISO datetime: solo reportes creados después de este momento
}

export interface InformeDiarioBloque {
  report_id: string;
  hora: string;
  ubicacion: string;
  area_name: string;
  estatus: string;
  gravedad: 'verde' | 'amarillo' | 'rojo';
  actividades: string[];
  fuerza_trabajo: string;
  equipo: string;
  observaciones: string;
  fotos: { idx: number; caption: string }[];
  resumen_ia: string;
}

export interface InformeDiario {
  id: string;
  project_id: string;
  user_id: string;
  user_name: string;
  /** Puesto y área ACTUALES del ingeniero (los rellena el servidor al listar). */
  user_puesto?: string | null;
  area_id?: string | null;
  area_name?: string;
  fecha: string; // YYYY-MM-DD
  estado: 'pendiente' | 'procesando' | 'listo' | 'sin_actividad';
  ia: boolean;
  resumen_general: string;
  reportes_count: number;
  bloques: InformeDiarioBloque[];
  generado_en?: string | null;
  visto_en?: string | null;
  confirmado_en?: string | null;
  comentario_ingeniero?: string;
}

export interface Announcement {
  id: string;
  project_id: string;
  title: string;
  body: string;
  pinned: boolean;
  jerarquia?: 'urgente' | 'importante' | 'informativo' | null;
  audiencia?: string | null;
  node_id?: string | null;
  node_name?: string | null;
  node_path_ids?: string[];
  author_id: string;
  author_name: string;
  author_role?: string;
  created_at: string;
  updated_at: string;
  // Toda noticia vence `vigencia_horas` después de creada o de su última edición de vigencia
  // (fijada o no); el backend la deja de listar (y Mongo la purga vía TTL index) al llegar esta fecha.
  expires_at?: string;
  /** Vigencia en horas: 6, 24 (por defecto), 48 o 168 (7 días). */
  vigencia_horas?: 6 | 24 | 48 | 168;
}

export interface Acuerdo {
  id: string;
  descripcion: string;
  responsable_id: string;
  responsable_name: string;
  responsable_role?: string | null;
  fecha_limite: string;
  estado: boolean;
  completed_at?: string | null;
  completed_by?: string | null;
  completed_by_name?: string | null;
}

export interface Minuta {
  id: string;
  project_id: string;
  codigo?: string;
  tipo?: 'informativo' | 'compromiso';
  titulo: string;
  descripcion: string;
  area_ids: string[];
  area_names: string[];
  involved_ids?: string[];
  involved_names?: string[];
  fecha_reunion: string;
  ubicacion_id?: string | null;
  ubicacion_name?: string | null;
  ubicacion_path_names?: string[];
  pendiente_id?: string | null;
  pendiente_titulo?: string | null;
  author_id: string;
  author_name: string;
  author_role?: string;
  acuerdos: Acuerdo[];
  pdf_file_id?: string | null;
  pdf_original_name?: string | null;
  pdf_mime_type?: string | null;
  pdf_size?: number | null;
  pdf_url?: string | null;
  pdf_uploaded_at?: string | null;
  pdf_uploaded_by?: string | null;
  pdf_uploaded_by_name?: string | null;
  created_at: string;
  updated_at: string;
}

export interface MinutaBadge {
  assigned_pending: number;
  urgent: number;
}

export interface Message {
  id: string;
  project_id: string;
  channel_id?: string;
  user_id: string;
  user_name: string;
  user_role: string;
  user_area?: string | null;
  text: string;
  created_at: string;
}

export interface ChannelPeer {
  id: string;
  name: string;
  role: string;
}

export interface Channel {
  id: string;
  project_id: string;
  type: 'general' | 'area' | 'direct';
  name: string;
  area_id?: string | null;
  color?: string | null;
  member_ids?: string[] | null;
  peer?: ChannelPeer | null;
  last_message?: {
    id?: string;
    text?: string | null;
    user_id?: string;
    user_name?: string;
    created_at?: string;
  } | null;
  created_at: string;
}

export interface ProjectEvent {
  id: string;
  project_id: string;
  title: string;
  description?: string | null;
  location?: string | null;
  start_at: string;
  end_at?: string | null;
  /** Evento de todo el día (minutas, inicio/fin de concepto): no lleva hora. */
  all_day?: boolean;
  fecha?: string | null;
  author_id: string;
  author_name: string;
  author_role?: string;
  area_id?: string | null;
  area_name?: string | null;
  area_color?: string | null;
  attendee_ids?: string[];
  attendee_names?: string[];
  created_at: string;
  updated_at: string;
}

export interface DailyGoal {
  id: string;
  project_id: string;
  text: string;
  is_completed: boolean;
  created_at: string;
  created_by: string;
  created_by_name?: string;
}

// ---- Clima (Open-Meteo, sin API key) ---------------------------------------
export interface WeatherNow {
  tempC: number;
  code: number;
  label: string;
  icon: string; // nombre de icono Ionicons
}

const WEATHER_CODE_MAP: Record<string, { label: string; icon: string }> = {
  default: { label: 'Clima', icon: 'partly-sunny-outline' },
  '0': { label: 'Despejado', icon: 'sunny-outline' },
  '1': { label: 'Mayormente despejado', icon: 'partly-sunny-outline' },
  '2': { label: 'Parcialmente nublado', icon: 'partly-sunny-outline' },
  '3': { label: 'Nublado', icon: 'cloud-outline' },
  '45': { label: 'Niebla', icon: 'cloud-outline' },
  '48': { label: 'Niebla', icon: 'cloud-outline' },
  '51': { label: 'Llovizna', icon: 'rainy-outline' },
  '53': { label: 'Llovizna', icon: 'rainy-outline' },
  '55': { label: 'Llovizna', icon: 'rainy-outline' },
  '61': { label: 'Lluvia', icon: 'rainy-outline' },
  '63': { label: 'Lluvia', icon: 'rainy-outline' },
  '65': { label: 'Lluvia fuerte', icon: 'rainy-outline' },
  '67': { label: 'Lluvia', icon: 'rainy-outline' },
  '80': { label: 'Chubascos', icon: 'rainy-outline' },
  '81': { label: 'Chubascos', icon: 'rainy-outline' },
  '82': { label: 'Chubascos fuertes', icon: 'rainy-outline' },
  '71': { label: 'Nieve', icon: 'snow-outline' },
  '73': { label: 'Nieve', icon: 'snow-outline' },
  '75': { label: 'Nieve fuerte', icon: 'snow-outline' },
  '77': { label: 'Nieve', icon: 'snow-outline' },
  '85': { label: 'Chubascos de nieve', icon: 'snow-outline' },
  '86': { label: 'Chubascos de nieve', icon: 'snow-outline' },
  '95': { label: 'Tormenta', icon: 'thunderstorm-outline' },
  '96': { label: 'Tormenta con granizo', icon: 'thunderstorm-outline' },
  '99': { label: 'Tormenta con granizo', icon: 'thunderstorm-outline' },
};

// Llamada directa a Open-Meteo (gratis, sin API key) desde el cliente RN —
// mismo patron que `aiSummary` (llamada directa a Gemini), no pasa por el
// backend porque no requiere auth ni datos propios del servidor.
export async function getWeather(lat: number, lon: number): Promise<WeatherNow | null> {
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&timezone=auto`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    const tempC = data?.current?.temperature_2m;
    const code = data?.current?.weather_code;
    if (tempC == null || code == null) return null;
    const meta = WEATHER_CODE_MAP[String(code)] ?? WEATHER_CODE_MAP.default;
    return { tempC, code, label: meta.label, icon: meta.icon };
  } catch {
    return null;
  }
}

// ---- Catálogo de Conceptos --------------------------------------------------
// Los campos de dinero/cantidades (cantidad, precio_unitario, meta, importe_*)
// viajan como STRING decimal exacto (ver backend/money_utils.py) — nunca los
// parsees con parseFloat para operar; usa src/utils/money.ts.
export interface Partida {
  id: string;
  project_id: string;
  /** C-01: partida creada por la migración con la clave como nombre; se limpia al renombrarla. */
  nombre_pendiente?: boolean;
  clave: string;
  nombre: string;
  orden: number;
  activo: boolean;
  partida_padre_id?: string | null;
  created_at: string;
  // Calculados por el servidor
  numero_conceptos: number;
  importe_contratado_partida: string;
  porcentaje_avance_partida: string;
  // Contrato EFECTIVO (el de su partida raíz; las subpartidas lo heredan).
  contrato?: ContratoFin;
}

export interface Concepto {
  id: string;
  partida_id: string;
  project_id: string;
  clave: string;
  descripcion: string;
  unidad: string;
  cantidad: string;
  precio_unitario: string;
  /** Ritmo objetivo por periodicidad_meta; "" si el concepto no tiene programa (C-06). */
  meta: string;
  periodicidad_meta: 'DIARIA' | 'SEMANAL' | 'MENSUAL';
  activo: boolean;
  created_at: string;
  // Calculados por el servidor
  importe_contratado: string;
  cantidad_ejecutada_acumulada: string;
  // ---- Etapa EVM (aditivo) — null mientras el concepto no tenga datos EVM
  // (importado por el Importador Maestro o editado a mano). Ver server.py,
  // _concepto_tiene_datos_evm. ----------------------------------------
  meta_cantidad?: string | null;
  importe_total_editable?: string | null;
  fecha_inicio?: string | null; // "YYYY-MM-DD"
  fecha_fin?: string | null; // "YYYY-MM-DD"
  /** precio_unitario_dinamico = importe_total_editable / meta_cantidad, calculado por el servidor — null si el concepto no tiene datos EVM. */
  precio_unitario_dinamico?: string | null;
  // ---- A-02: volumen excedente y conceptos extraordinarios ------------------
  /** Trabajo que no está en el catálogo contratado. */
  extraordinario?: boolean;
  /** Estatus del P.U. de un extraordinario (null en conceptos normales). */
  pu_estatus?: EstatusAutorizacion | null;
  /** Ejecutado por encima de lo contratado (en modo porcentaje: puntos sobre 100). */
  cantidad_excedente?: string;
  importe_excedente?: string;
  estatus_excedente?: EstatusAutorizacion | null;
}

export interface MigracionCatalogoItem {
  project_id: string;
  nombre: string;
  /** Cablebús Línea 4: la API se niega a migrarlo. */
  excluido: boolean;
  partidas_a_crear: number;
  conceptos_a_mover: number;
  ultima_migracion: { id: string; estado: 'aplicando' | 'aplicada' | 'revertida'; aplicada_en?: string | null; revertida_en?: string | null } | null;
}

export interface MigracionCatalogoVistaPrevia {
  project_id: string;
  partidas_a_crear: { clave: string; padre: string | null }[];
  conceptos_a_mover: number;
  muestra_movimientos: { clave: string; hacia: string }[];
  nota: string;
}

export type EstatusAutorizacion = 'pendiente_autorizacion' | 'autorizado' | 'rechazado';

export interface Excedente {
  concepto_id: string;
  clave: string;
  descripcion: string;
  unidad: string;
  extraordinario: boolean;
  cantidad_contratada: string;
  cantidad_ejecutada: string;
  cantidad_excedente: string;
  importe_excedente: string;
  estatus: EstatusAutorizacion;
  referencia?: string | null;
  comentario?: string | null;
  autorizado_por_nombre?: string | null;
  actualizado_en?: string | null;
}

export interface ConceptoSearchResult extends Concepto {
  partida_clave: string | null;
  partida_nombre: string | null;
}

// ---- Actividades Generales --------------------------------------------
export type NivelActividad = 'GENERAL' | 'SUBTRAMO' | 'NODO';

export interface ActividadHistorialEntry {
  accion: 'creada' | 'editada' | 'ocultada' | 'restaurada' | 'revertida' | 'movida';
  texto_anterior?: string | null;
  nivel_anterior?: string | null;
  node_id_anterior?: string | null;
  usuario_id: string;
  usuario_nombre?: string | null;
  en: string;
}

export interface ActividadCurada {
  // Id real (uuid) una vez materializada, o `virtual:{reporte_id}` mientras
  // solo exista como texto de un reporte sin tocar — ver backend server.py
  // sección "ACTIVIDADES GENERALES" para el porqué es seguro como clave 1:1.
  id: string;
  project_id: string;
  area_id: string | null;
  area_name?: string | null;
  nivel: NivelActividad;
  node_id: string | null;
  node_name?: string | null;
  node_path_names: string[];
  // Nodo REAL donde se capturó el reporte de origen — inmutable, incluso si
  // `node_id`/`nivel` cambian al "mover" la actividad a otro agrupador.
  node_id_origen: string | null;
  node_path_names_origen: string[];
  reporte_origen_id: string | null;
  texto_original: string;
  texto_editado: string | null;
  texto: string; // efectivo = texto_editado ?? texto_original
  editada: boolean;
  anadida_manual: boolean;
  /** Resumen de ~2 líneas generado con IA (se guarda como actividad General). */
  ia_resumen?: boolean;
  oculta: boolean;
  orden: number;
  dedup_count: number;
  dedup_report_ids: string[];
  reporte_fecha: string | null;
  reporte_autor: string | null;
  puede_editar: boolean;
  editado_por: string | null;
  editado_en: string | null;
  historial: ActividadHistorialEntry[];
  // El reporte de origen cambió/desapareció desde que se guardó el
  // snapshot: la UI debe ofrecer ver ambos, nunca resolverlo en silencio.
  origen_cambio: boolean;
  origen_eliminado: boolean;
  // El bloque del reporte ya no tiene esa cantidad de líneas (no se
  // intentó realinear por contenido) — distinto de origen_cambio simple
  // (misma línea, texto distinto). Cuando es true, texto_actual_reporte
  // viene null porque no hay una línea correspondiente que mostrar.
  origen_estructura_cambio: boolean;
  texto_actual_reporte: string | null;
}

export interface RegistroAvance {
  id: string;
  concepto_id: string;
  project_id: string;
  fecha: string;
  cantidad_ejecutada: string;
  nodo_id?: string | null;
  reporte_id?: string | null;
  fotos: string[];
  photo_captions: string[];
  capturado_por: string;
  capturado_por_nombre?: string | null;
  creado_en: string;
  sincronizado: boolean;
  editado_en?: string | null;
  // Línea base (ver server.py, sección PROGRAMA DESGLOSADO / línea base).
  origen?: 'APP' | 'LINEA_BASE';
  linea_base_batch_id?: string | null;
  // modo_avance=PORCENTAJE: true si este valor es menor que la captura
  // anterior del mismo concepto — se permite (nunca se rechaza), pero se
  // marca para que la UI lo muestre. Siempre false fuera de ese modo.
  es_retroceso?: boolean;
  // ---- Etapa EVM (aditivo) — congelado en el servidor al crear el avance,
  // null solo para avances capturados ANTES de esta etapa. ---------------
  precio_unitario_congelado?: string | null;
  importe_ganado_congelado?: string | null;
  /** A-01: `normal` (incremento > 0) o `ajuste` (corrección con signo y motivo obligatorio). */
  tipo?: 'normal' | 'ajuste';
  motivo?: string | null;
  /** true si `fecha` cayó fuera de [concepto.fecha_inicio, concepto.fecha_fin] al momento de capturar — nunca bloquea, solo se muestra en la Lista por Excepción. */
  fuera_de_ventana?: boolean;
}

export interface AvancesResumen {
  total_registros: number;
  /** Suma de cantidad_ejecutada x precio_unitario del concepto, en el periodo filtrado — string decimal exacto (ver src/utils/money.ts). */
  importe_total: string;
}

export interface BitacoraCambio {
  id: string;
  project_id: string;
  tipo: string;
  entidad_tipo: string;
  entidad_id: string;
  campo?: string | null;
  valor_anterior?: string | null;
  valor_nuevo?: string | null;
  usuario_id: string;
  usuario_nombre?: string | null;
  fecha: string;
}

export type ConvencionDecimal = 'coma' | 'punto';

export interface ImportSheetsResponse {
  import_id: string;
  sheet_names: string[];
  requiere_seleccion_hoja: boolean;
  convencion_detectada: ConvencionDecimal | null;
}

export interface ImportHeadersResponse {
  sheet: string;
  header_row_index: number;
  headers: string[];
  suggested_mapping: Record<string, string>;
  sample_rows: any[][];
  total_rows: number;
  convencion_detectada: ConvencionDecimal | null;
  // Primeras filas TAL CUAL vienen en el archivo, sin importar cuál se usa
  // como encabezado ahora mismo — para que el usuario elija con un toque
  // si el archivo trae filas de logo/título antes del encabezado real.
  preview_rows: any[][];
}

export interface ImportMapping {
  clave?: string;
  descripcion?: string;
  unidad?: string;
  cantidad?: string;
  precio_unitario?: string;
  importe?: string;
  /** C-03: columna opcional que marca las filas deductivas (SI, X, 1). */
  deductiva?: string;
}

// tipo: 'excel_error' | 'numero_ilegible' | 'numero_ambiguo' | 'campo_obligatorio_vacio'
//     | 'unidad_no_reconocida' | 'importe_no_coincide' | 'clave_duplicada_archivo' | 'clave_existente_proyecto'
export interface ImportProblema {
  tipo: string;
  campo: string | null;
  motivo: string;
  lectura_miles?: string;
  lectura_decimal?: string;
}

export type ImportEstadoFila = 'ok' | 'error' | 'advertencia' | 'duplicado' | 'descartado';

export interface ImportFila {
  fila: number;
  /** C-01: una fila sin cantidad ni P.U. es una partida (nodo del catálogo). */
  tipo_fila?: 'partida' | 'concepto';
  deductiva?: boolean;
  clave: string | null;
  descripcion: string | null;
  unidad: string;
  unidad_raw: string | null;
  cantidad: string | null;
  cantidad_raw: any;
  precio_unitario: string | null;
  precio_unitario_raw: any;
  importe_archivo: string | null;
  importe_calculado: string | null;
  concepto_existente_id: string | null;
  problemas: ImportProblema[];
  // Calculados por _calcular_vista_filas (overlay de correcciones aplicado):
  cantidad_efectiva: string | null;
  precio_unitario_efectivo: string | null;
  unidad_efectiva: string;
  problemas_activos: ImportProblema[];
  correccion: { cantidad?: string; precio_unitario?: string; unidad?: string; descartar?: boolean } | null;
  estado: ImportEstadoFila;
}

export interface ImportResumen {
  total: number;
  ok: number;
  advertencia: number;
  error: number;
  duplicado: number;
  descartado: number;
}

export interface ImportValidateResult {
  resumen: ImportResumen;
  convencion_usada: ConvencionDecimal | null;
}

export interface ImportPreviewResponse {
  resumen: ImportResumen;
  filas: ImportFila[];
  page: number;
  page_size: number;
  total_pages: number;
  total_rows: number;
  sheet: string | null;
  partida_id: string | null;
  convencion_usada: ConvencionDecimal | null;
  duplicados_accion: 'omitir' | 'actualizar';
}

export interface ImportCommitResult {
  /** C-01: partidas creadas a partir de las filas sin cantidad ni P.U. */
  partidas_creadas?: number;
  /** Conceptos que no se importaron por no tener partida padre ni destino. */
  sin_partida?: number;
  creados: number;
  actualizados: number;
  omitidos: number;
  con_error: number;
  descartados: number;
  import_batch_id: string;
}

export interface SesionPendiente {
  import_id: string;
  filename: string | null;
  created_at: string;
  sheet_names: string[];
  validado: boolean;
  validated_sheet: string | null;
  validated_header_row_index: number | null;
  validated_mapping: ImportMapping | null;
  validated_partida_id: string | null;
  convencion_usada: ConvencionDecimal | null;
}

// ---- Importador Maestro de Control de Obra (Etapa EVM) --------------------
// Mismo wizard de 4 pasos que el catálogo legado (subir -> mapear -> validar
// -> commit), pero mapea Clave/Descripción/Meta/Importe/Inicio/Fin en vez de
// Clave/Descripción/Unidad/Cantidad/PU — ver server.py, sección
// "Importador Maestro de Control de Obra". Colección de staging propia
// (no comparte sesión con el catálogo legado).
export interface ImportMappingEvm {
  clave?: string;
  descripcion?: string;
  meta?: string;
  importe?: string;
  inicio?: string;
  fin?: string;
}

// tipo incluye, además de los del catálogo legado: 'fecha_ilegible' | 'rango_fecha_invalido'
export interface ImportFilaEvm {
  fila: number;
  tipo_fila?: 'partida' | 'concepto';
  clave: string | null;
  descripcion: string | null;
  meta_cantidad: string | null;
  importe_total_editable: string | null;
  fecha_inicio: string | null;
  fecha_fin: string | null;
  concepto_existente_id: string | null;
  problemas: ImportProblema[];
  // Calculados por _calcular_vista_filas_evm (overlay de correcciones aplicado):
  meta_cantidad_efectiva: string | null;
  importe_total_editable_efectivo: string | null;
  fecha_inicio_efectiva: string | null;
  fecha_fin_efectiva: string | null;
  problemas_activos: ImportProblema[];
  correccion: { meta_cantidad?: string; importe_total_editable?: string; fecha_inicio?: string; fecha_fin?: string; descartar?: boolean } | null;
  estado: ImportEstadoFila;
}

export interface ImportValidateEvmResult {
  resumen: ImportResumen;
  convencion_usada: ConvencionDecimal | null;
}

export interface ImportPreviewEvmResponse {
  resumen: ImportResumen;
  filas: ImportFilaEvm[];
  page: number;
  page_size: number;
  total_pages: number;
  total_rows: number;
  sheet: string | null;
  partida_id: string | null;
  convencion_usada: ConvencionDecimal | null;
  duplicados_accion: 'omitir' | 'actualizar';
}

export interface ImportCommitEvmResult {
  creados: number;
  actualizados: number;
  omitidos: number;
  con_error: number;
  descartados: number;
  import_batch_id: string;
}

// ---- Análisis de Periodos EVM (Valor Ganado) -------------------------------
export interface AnalisisPeriodo {
  project_id: string;
  start: string;
  end: string;
  /** Valor Planeado (PV) — string decimal exacto, ver src/utils/money.ts. */
  pv: string;
  /** Valor Ganado TOTAL (alias de ev_total; se conserva por compatibilidad). */
  ev: string;
  /** EV contractual: topado al volumen contratado. */
  ev_contractual?: string;
  /** EV total: incluye el volumen excedente. */
  ev_total?: string;
  /** Presupuesto contratado (BAC). */
  bac?: string;
  ev_acumulado?: string;
  ac_acumulado?: string;
  /** Estimado al terminar = BAC / CPI. null mientras no haya gasto real. */
  eac?: string | null;
  /** Por gastar = EAC - AC. */
  etc?: string | null;
  /** Variación al terminar = BAC - EAC (negativo = sobrecosto proyectado). */
  vac?: string | null;
  /** Costo Real (AC), desde gastos_reales. */
  ac: string;
  /** SPI = EV contractual / PV — null si PV es 0 (nada planeado en la ventana). */
  spi: string | null;
  /** CPI = EV total / AC — null si AC es 0 (nada de gasto real capturado). */
  cpi: string | null;
  variacion_cronograma: string;
  /** CV = EV total − AC — null mientras AC es 0 (sin gasto real capturado), igual que el CPI. */
  variacion_costo: string | null;
  /** Conceptos activos sin fechas ni distribución en el programa (no aportan PV). */
  conceptos_sin_programa?: number;
}

export interface CurvaS {
  meses: string[]; // "YYYY-MM", mismo orden que los 3 arreglos siguientes
  planeado_acumulado: string[];
  ganado_acumulado: string[];
  real_acumulado: string[];
}

export interface ExcepcionEvm {
  concepto_id: string;
  clave: string;
  descripcion: string;
  tipo:
    | 'fuera_de_ventana' | 'atrasado' | 'excedente_volumen' | 'sobrecosto'
    | 'ajuste_negativo' | 'acuerdo_vencido' | 'sin_avance_en_ventana';
  detalle: string;
  /** Excedentes, sobrecosto, ajustes negativos, acuerdos vencidos y conceptos sin avance son informativos: nunca bloquean nada. */
  severidad?: 'alerta' | 'informativa';
  cantidad?: string | null;
  importe?: string | null;
  /** Solo `acuerdo_vencido`. */
  dias_atraso?: number | null;
  responsable?: string | null;
}

export interface ActividadEvm {
  concepto_id: string;
  clave: string;
  descripcion: string;
  fecha_inicio: string;
  fecha_fin: string;
  meta_cantidad: string;
  ejecutado: string;
  unidad: string;
  /** 0-100. */
  porcentaje_avance: string;
}

export interface ActividadesEvm {
  pendientes: ActividadEvm[];
  actuales: ActividadEvm[];
  por_venir: ActividadEvm[];
}

export interface GastoReal {
  id: string;
  project_id: string;
  fecha: string;
  monto: string;
  concepto_texto: string;
  /** Liga opcional a un Concepto del catálogo (null = gasto agregado, sin concepto específico). */
  concepto_id?: string | null;
  concepto_clave?: string | null;
  capturado_por: string;
  creado_en: string;
}

export interface GastoRealImportError {
  fila: number;
  motivo: string;
}

export interface GastoRealImportResult {
  total_filas: number;
  creados: number;
  errores: GastoRealImportError[];
  errores_truncados: boolean;
}

export interface RegistroAvanceImportError {
  fila: number;
  motivo: string;
}

export interface RegistroAvanceImportResult {
  total_filas: number;
  creados: number;
  /** Filas creadas en modo PORCENTAJE con valor menor al último conocido del concepto — no se rechazan, solo se cuentan para revisión. */
  retrocesos: number;
  errores: RegistroAvanceImportError[];
  errores_truncados: boolean;
}

// ---- Programa desglosado (Etapa 2 de la Ampliación del Catálogo) ----------
// Segundo destino del MISMO wizard de importación (subir -> hoja -> mapear ->
// validar/preview -> commit) — no crea/edita conceptos, adjunta una
// distribución mensual a conceptos que YA existen (emparejados por clave),
// agrupada en una ProgramaVersion versionada. Ver server.py, sección
// "PROGRAMA DESGLOSADO".
export interface ProgramaImportMapping {
  codigo?: string;
  importe?: string;
  inicio?: string;
  fin?: string;
  meses: string[];
}

export interface ProgramaImportHeadersResponse {
  sheet: string;
  header_row_index: number;
  headers: string[];
  suggested_mapping: { codigo?: string; importe?: string; inicio?: string; fin?: string; meses: string[] };
  fila_rango_fechas: any[];
  sample_rows: any[][];
  total_rows: number;
  convencion_detectada: ConvencionDecimal | null;
  preview_rows: any[][];
}

// tipo: 'importe_ilegible' | 'concepto_no_encontrado' | 'celda_mes_ilegible' | 'distribucion_no_cuadra'
//       | 'rango_mes_ilegible' | 'rango_fecha_invalido'
export interface ProgramaImportProblema {
  tipo: string;
  campo: string | null;
  motivo: string;
  importe_concepto?: string;
  suma_distribucion?: string;
  diferencia?: string;
}

export type ProgramaImportEstadoFila = 'ok' | 'error' | 'descartado' | 'sin_distribucion';

export interface ProgramaImportMes {
  fecha_inicio: string | null;
  fecha_fin: string | null;
  importe: string;
}

export interface ProgramaImportFila {
  fila: number;
  clave: string;
  concepto_id: string | null;
  importe_concepto: string;
  fecha_inicio_contractual: string | null;
  fecha_fin_contractual: string | null;
  tiene_distribucion_propia: boolean;
  meses: ProgramaImportMes[];
  problemas: ProgramaImportProblema[];
  correccion: { descartar?: boolean } | null;
  estado: ProgramaImportEstadoFila;
}

export interface ProgramaImportResumen {
  total: number;
  ok: number;
  error: number;
  descartado: number;
  sin_distribucion: number;
}

export interface ProgramaImportValidateResult {
  resumen: ProgramaImportResumen;
  etiqueta: string;
}

export interface ProgramaImportPreviewResponse {
  resumen: ProgramaImportResumen;
  filas: ProgramaImportFila[];
  page: number;
  page_size: number;
  total_pages: number;
  total_rows: number;
  sheet: string | null;
  etiqueta: string | null;
  convencion_usada: ConvencionDecimal | null;
}

export interface ProgramaImportCommitResult {
  version_id: string;
  conceptos_importados: number;
  sin_distribucion: number;
}

export interface ProgramaSesionPendiente {
  import_id: string;
  filename: string | null;
  created_at: string;
  sheet_names: string[];
  validado: boolean;
  validated_sheet: string | null;
  validated_header_row_index: number | null;
  validated_mapping: ProgramaImportMapping | null;
  convencion_usada: ConvencionDecimal | null;
}

export interface ProgramaVersion {
  id: string;
  project_id: string;
  etiqueta: string;
  fecha_importacion: string;
  vigente: boolean;
  creado_por: string;
  filename: string | null;
}

export interface PasswordResetRequest {
  id: string;
  user_id: string;
  email: string;
  name: string;
  role: string;
  project_ids: string[];
  status: string;
  created_at: string;
}

// ---- API client -----------------------------------------------------------
/** POST multipart de un solo archivo (campo `file`) en nativo y en web. */
async function postArchivo<T>(
  url: string,
  file: { uri: string; name: string; mimeType?: string | null },
  cachePrefix: string,
): Promise<T> {
  if (!file || !file.uri) throw new ApiError(0, 'No se seleccionó ningún archivo.');
  const fileName = file.name || 'archivo';
  const mime = file.mimeType || 'application/octet-stream';
  if (Platform.OS !== 'web') return nativeMultipartUpload<T>(url, file.uri, fileName, mime, cachePrefix);
  const form = new FormData();
  const blob = await (await fetch(file.uri)).blob();
  try {
    form.append('file', new File([blob], fileName, { type: mime }));
  } catch {
    form.append('file', blob, fileName);
  }
  const res = await fetch(url, { method: 'POST', headers: await authHeader(), body: form as any });
  const text = await res.text();
  const data = text ? safeJson(text) : null;
  if (!res.ok) {
    const msg = (data && (data as any).detail) || `HTTP ${res.status}`;
    throw new ApiError(res.status, mensajeDeError(msg));
  }
  return data as T;
}

export const api = {
  login: (email: string, password: string) =>
    request<{ token: string; user: User }>('POST', '/auth/login', { email, password }),
  me: () => request<User>('GET', '/auth/me'),
  changePassword: (new_password: string) =>
    request<{ ok: boolean }>('POST', '/auth/change_password', { new_password }),
  deleteAccount: (password: string) =>
    request<{ ok: boolean }>('POST', '/auth/delete_account', { password }),
  forgotPassword: (email: string) =>
    request<{ ok: boolean; message: string }>('POST', '/auth/forgot_password', { email }),

  listPasswordResetRequests: () => request<PasswordResetRequest[]>('GET', '/admin/password_reset_requests'),
  resolvePasswordResetRequest: (rid: string) =>
    request<{ ok: boolean; temp_password: string; user_name: string; user_email: string }>(
      'POST', `/admin/password_reset_requests/${rid}/resolve`, {},
    ),
  dismissPasswordResetRequest: (rid: string) =>
    request<{ ok: boolean }>('DELETE', `/admin/password_reset_requests/${rid}`),

  listCoordinators: () => request<User[]>('GET', '/admin/coordinators'),
  createCoordinator: (body: { name: string; email: string; password: string }) =>
    request<User>('POST', '/admin/coordinators', body),

  unreadCounts: () => request<Record<string, number>>('GET', '/messages/unread_counts'),
  markProjectMessagesSeen: (pid: string) =>
    request<{ ok: boolean; last_read_at: string }>('POST', `/projects/${pid}/messages/seen`, {}),

  registerPushToken: (token: string, platform?: string) =>
    request<{ ok: boolean; count: number }>('POST', '/users/push-token', { token, platform }),
  unregisterPushToken: (token: string) =>
    request<{ ok: boolean }>('DELETE', '/users/push-token', { token }),

  invitePreview: (token: string) =>
    request<{ project_name: string; email: string; name: string; role: string; puesto?: string | null; area_name?: string | null }>(
      'GET', `/invitations/by-token/${encodeURIComponent(token)}`,
    ),
  acceptInvite: (token: string, password: string) =>
    request<{ token: string; user: User }>('POST', '/invitations/accept', { token, password }),

  listProjects: () => request<Project[]>('GET', '/projects'),
  getProject: (pid: string) => request<Project>('GET', `/projects/${pid}`),
  createProject: (body: any) => request<Project>('POST', '/projects', body),
  updateProject: (pid: string, body: any) => request<Project>('PUT', `/projects/${pid}`, body),
  setProjectReferenceFiles: (pid: string, files: ReferenceFile[]) =>
    request<{ ok: boolean; reference_files: ReferenceFile[] }>(
      'PUT', `/projects/${pid}/reference-files`, { reference_files: files }
    ),
  archiveProject: (pid: string) => request<{ ok: boolean; archived: boolean }>('DELETE', `/projects/${pid}`),

  listNodes: (pid: string) => request<LocationNode[]>('GET', `/projects/${pid}/nodes`),
  getTree: (pid: string) => request<LocationNodeTree[]>('GET', `/projects/${pid}/nodes/tree`),
  createNode: (pid: string, body: any) => request<LocationNode>('POST', `/projects/${pid}/nodes`, body),
  updateNode: (nid: string, body: any) => request<LocationNode>('PATCH', `/nodes/${nid}`, body),
  deleteNode: (nid: string) => request<{ ok: boolean; deleted_count: number }>('DELETE', `/nodes/${nid}`),

  uploadNodeCover: async (
    pid: string,
    nid: string,
    file: { uri: string; name: string; mimeType?: string | null },
  ): Promise<LocationNode> => {
    if (!file || !file.uri) {
      Alert.alert('Error de Subida', 'No se ha seleccionado ninguna imagen para la portada.');
      throw new ApiError(0, 'Archivo o URI no proporcionado');
    }
    const isWeb = Platform.OS === 'web';
    const fileName = file.name || 'cover.jpg';
    const mime = file.mimeType || 'image/jpeg';
    const url = `${BASE}/projects/${pid}/nodes/${nid}/cover`;

    if (!isWeb) {
      return nativeMultipartUpload<LocationNode>(url, file.uri, fileName, mime, 'cover');
    }

    const form = new FormData();
    const resBlob = await fetch(file.uri);
    const blob = await resBlob.blob();
    try {
      const f = new File([blob], fileName, { type: mime });
      form.append('file', f);
    } catch {
      form.append('file', blob, fileName);
    }
    const headers = await authHeader();
    const res = await fetch(url, { method: 'POST', headers, body: form as any });
    const text = await res.text();
    const data = text ? safeJson(text) : null;
    if (!res.ok) {
      const msg = (data && (data as any).detail) || `HTTP ${res.status}`;
      throw new ApiError(res.status, mensajeDeError(msg));
    }
    return data as LocationNode;
  },

  // `nombre` va como QUERY PARAM (no campo de FormData): `nativeMultipartUpload`
  // arma el multipart solo con `file` y no soporta campos de texto extra — ver
  // nota en `upload_plano_avance` (backend/server.py).
  uploadPlanoAvance: async (
    pid: string,
    nombre: string,
    file: { uri: string; name: string; mimeType?: string | null },
    categoria: PlanoCategoria = 'avance',
    nodeId?: string | null,
  ): Promise<PlanoAvance> => {
    if (!file || !file.uri) {
      Alert.alert('Error de Subida', 'No se ha seleccionado ninguna imagen para el plano.');
      throw new ApiError(0, 'Archivo o URI no proporcionado');
    }
    const isWeb = Platform.OS === 'web';
    const fileName = file.name || 'plano.jpg';
    const mime = file.mimeType || 'image/jpeg';
    const url = `${BASE}/projects/${pid}/planos-avance?nombre=${encodeURIComponent(nombre)}&categoria=${categoria}${nodeId ? `&node_id=${nodeId}` : ''}`;

    if (!isWeb) {
      return nativeMultipartUpload<PlanoAvance>(url, file.uri, fileName, mime, 'plano');
    }

    const form = new FormData();
    const resBlob = await fetch(file.uri);
    const blob = await resBlob.blob();
    try {
      const f = new File([blob], fileName, { type: mime });
      form.append('file', f);
    } catch {
      form.append('file', blob, fileName);
    }
    const headers = await authHeader();
    const res = await fetch(url, { method: 'POST', headers, body: form as any });
    const text = await res.text();
    const data = text ? safeJson(text) : null;
    if (!res.ok) {
      const msg = (data && (data as any).detail) || `HTTP ${res.status}`;
      throw new ApiError(res.status, mensajeDeError(msg));
    }
    return data as PlanoAvance;
  },
  listPlanosAvance: (pid: string, categoria: PlanoCategoria = 'avance') =>
    request<PlanoAvance[]>('GET', `/projects/${pid}/planos-avance?categoria=${categoria}`),
  getPlanoAvance: (pid: string, planoId: string) => request<PlanoAvance>('GET', `/projects/${pid}/planos-avance/${planoId}`),
  updatePlanoAvance: (pid: string, planoId: string, body: Partial<{ nombre: string; node_id: string | null }>) =>
    request<PlanoAvance>('PATCH', `/projects/${pid}/planos-avance/${planoId}`, body),
  deletePlanoAvance: (pid: string, planoId: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/planos-avance/${planoId}`),
  createPlanoMarker: (pid: string, planoId: string, body: {
    tipo: 'punto' | 'segmento' | 'dado' | 'tramo'; label: string; x: number; y: number; x2?: number; y2?: number;
    puntos?: number[][]; estatus?: PlanoMarkerEstatus;
  }) => request<PlanoMarker>('POST', `/projects/${pid}/planos-avance/${planoId}/markers`, body),
  updatePlanoMarker: (pid: string, planoId: string, markerId: string, body: Partial<{
    label: string; x: number; y: number; x2: number; y2: number; puntos: number[][]; estatus: PlanoMarkerEstatus;
  }>) => request<PlanoMarker>('PATCH', `/projects/${pid}/planos-avance/${planoId}/markers/${markerId}`, body),
  deletePlanoMarker: (pid: string, planoId: string, markerId: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/planos-avance/${planoId}/markers/${markerId}`),
  planoSnapshotUrl: (pid: string, planoId: string) => `${BASE}/projects/${pid}/planos-avance/${planoId}/snapshot.png`,

  deleteNodeCover: (pid: string, nid: string) =>
    request<LocationNode>('DELETE', `/projects/${pid}/nodes/${nid}/cover`),

  bulkUploadNodes: async (
    pid: string,
    file: { uri: string; name: string; mimeType?: string | null },
  ): Promise<any> => {
    if (!file || !file.uri) {
      Alert.alert('Error de Subida', 'No se ha seleccionado ningún archivo para la carga masiva.');
      throw new ApiError(0, 'Archivo o URI no proporcionado');
    }
    const isWeb = Platform.OS === 'web';
    const fileName = file.name || 'nodos.xlsx';
    const mime = file.mimeType || (fileName.toLowerCase().endsWith('.csv') ? 'text/csv' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const url = `${BASE}/projects/${pid}/nodes/bulk-upload`;

    if (!isWeb) {
      return nativeMultipartUpload<any>(url, file.uri, fileName, mime, 'bulknodes');
    }

    const form = new FormData();
    const resBlob = await fetch(file.uri);
    const blob = await resBlob.blob();
    try {
      const f = new File([blob], fileName, { type: mime });
      form.append('file', f);
    } catch {
      form.append('file', blob, fileName);
    }
    const headers = await authHeader();
    const res = await fetch(url, { method: 'POST', headers, body: form as any });
    const text = await res.text();
    const data = text ? safeJson(text) : null;
    if (!res.ok) {
      const msg = (data && (data as any).detail) || `HTTP ${res.status}`;
      throw new ApiError(res.status, mensajeDeError(msg));
    }
    return data as any;
  },

  bulkUploadNodesTemplateUrl: (pid: string) => `${BASE}/projects/${pid}/nodes/bulk-upload/template`,

  uploadProjectFile: async (
    pid: string,
    file: { uri: string; name: string; mimeType?: string | null },
  ): Promise<any> => {
    if (!file || !file.uri) {
      Alert.alert('Error de Subida', 'No se ha seleccionado ningún archivo para subir al proyecto.');
      throw new ApiError(0, 'Archivo o URI no proporcionado');
    }
    const isWeb = Platform.OS === 'web';
    const fileName = file.name || 'archivo';
    const mime = file.mimeType || 'application/octet-stream';
    const url = `${BASE}/projects/${pid}/upload-file`;

    if (!isWeb) {
      return nativeMultipartUpload<any>(url, file.uri, fileName, mime, 'upload');
    }

    const form = new FormData();
    const resBlob = await fetch(file.uri);
    const blob = await resBlob.blob();
    try {
      const f = new File([blob], fileName, { type: mime });
      form.append('file', f);
    } catch {
      form.append('file', blob, fileName);
    }
    const headers = await authHeader();
    const res = await fetch(url, { method: 'POST', headers, body: form as any });
    const text = await res.text();
    const data = text ? safeJson(text) : null;
    if (!res.ok) {
      const msg = (data && (data as any).detail) || `HTTP ${res.status}`;
      throw new ApiError(res.status, mensajeDeError(msg));
    }
    return data as any;
  },

  // Trazabilidad
  trazListar: (pid: string) => request<TrazData>('GET', `/projects/${pid}/trazabilidad`),
  trazGuardarCategorias: (pid: string, categorias: string[]) =>
    request<{ categorias: string[] }>('PUT', `/projects/${pid}/trazabilidad-categorias`, { categorias }),
  trazSubirArchivo: (
    pid: string,
    nid: string,
    file: { uri: string; name: string; mimeType?: string | null },
    categoria: string,
  ) => postArchivo<{ ok: boolean; reemplazado: boolean; file: TrazArchivo }>(
    `${BASE}/projects/${pid}/trazabilidad/${nid}/archivos?categoria=${encodeURIComponent(categoria)}`, file, 'traz_file'),
  trazEditarArchivo: (
    pid: string,
    fid: string,
    body: Partial<Pick<TrazArchivo, 'categoria' | 'name' | 'rev' | 'oficio' | 'fecha' | 'obs'>>,
  ) => request<TrazArchivo>('PATCH', `/projects/${pid}/trazabilidad-archivos/${fid}`, body),
  trazBorrarArchivo: (pid: string, fid: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/trazabilidad-archivos/${fid}`),
  trazDescargarArchivo: async (pid: string, fid: string, fallback: string) => {
    const res = await fetch(`${BASE}/projects/${pid}/trazabilidad-archivos/${fid}`, {
      method: 'GET', headers: await authHeader(),
    });
    if (!res.ok) throw new ApiError(res.status, `HTTP ${res.status} al descargar el archivo`);
    const cd = res.headers.get('content-disposition') || '';
    const m = /filename\*?=(?:UTF-8'')?"?([^";\n]+)"?/i.exec(cd);
    let filename = fallback;
    if (m && m[1]) { try { filename = decodeURIComponent(m[1]); } catch { filename = m[1]; } }
    return { blob: await res.blob(), filename, mime: res.headers.get('content-type') || undefined };
  },

  deleteProjectFile: (pid: string, fileId: string) =>
    request<{ ok: boolean; file_id: string }>('DELETE', `/projects/${pid}/files/${fileId}`),

  uploadProjectTemplate: async (
    pid: string,
    kind: 'pdf' | 'docx' | 'pptx' | 'map',
    file: { uri: string; name: string; mimeType?: string | null },
  ): Promise<Project> => {
    if (!file || !file.uri) {
      Alert.alert('Error de Subida', 'No se ha seleccionado ninguna plantilla para subir.');
      throw new ApiError(0, 'Archivo o URI no proporcionado');
    }
    const isWeb = Platform.OS === 'web';
    const fileName = file.name || `template.${kind === 'map' ? 'jpg' : kind}`;
    const mime = file.mimeType || (kind === 'pdf' ? 'application/pdf' : kind === 'docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : kind === 'pptx' ? 'application/vnd.openxmlformats-officedocument.presentationml.presentation' : 'image/jpeg');
    const url = `${BASE}/projects/${pid}/template/${kind}`;

    if (!isWeb) {
      return nativeMultipartUpload<Project>(url, file.uri, fileName, mime, `template_${kind}`);
    }

    const form = new FormData();
    const resBlob = await fetch(file.uri);
    const blob = await resBlob.blob();
    try {
      const f = new File([blob], fileName, { type: mime });
      form.append('file', f);
    } catch {
      form.append('file', blob, fileName);
    }
    const headers = await authHeader();
    const res = await fetch(url, { method: 'POST', headers, body: form as any });
    const text = await res.text();
    const data = text ? safeJson(text) : null;
    if (!res.ok) {
      const msg = (data && (data as any).detail) || `HTTP ${res.status}`;
      throw new ApiError(res.status, mensajeDeError(msg));
    }
    return data as Project;
  },

  deleteProjectTemplate: (pid: string, kind: 'pdf' | 'docx' | 'pptx' | 'map') =>
    request<Project>('DELETE', `/projects/${pid}/template/${kind}`),

  // Carga bajo demanda del array completo (GET /projects/{pid} ya no lo trae
  // por peso). Pedir solo al abrir el modal "Datos Generales".
  getGeneralDataImages: (pid: string) =>
    request<{ general_data_images: string[]; general_data_names: string[] }>('GET', `/projects/${pid}/general-data-images`),

  // Nombre de cada imagen de Datos Generales (alineado por indice); es la
  // entrada que aparece en el indice del PDF/PPTX.
  setGeneralDataNames: (pid: string, names: string[]) =>
    request<Project>('PUT', `/projects/${pid}/general-data-names`, { names }),

  addGeneralDataImage: (pid: string, imageDataUrl: string) =>
    request<Project>('POST', `/projects/${pid}/general-data-images`, { image: imageDataUrl }),

  addGeneralDataImageFile: async (
    pid: string,
    file: { uri: string; name?: string; mimeType?: string | null },
  ): Promise<Project> => {
    if (!file || !file.uri) {
      Alert.alert('Error de Subida', 'No se ha seleccionado ninguna imagen para Datos Generales.');
      throw new ApiError(0, 'Archivo o URI no proporcionado');
    }
    const isWeb = Platform.OS === 'web';
    const fileName = file.name || `gd_${Date.now()}.jpg`;
    const mime = file.mimeType || 'image/jpeg';
    const url = `${BASE}/projects/${pid}/general-data-images/upload-file`;
    if (!isWeb) {
      return nativeMultipartUpload<Project>(url, file.uri, fileName, mime, 'gd');
    }
    const form = new FormData();
    const resBlob = await fetch(file.uri);
    const blob = await resBlob.blob();
    try {
      const f = new File([blob], fileName, { type: mime });
      form.append('file', f);
    } catch {
      form.append('file', blob, fileName);
    }
    const headers = await authHeader();
    const res = await fetch(url, { method: 'POST', headers, body: form as any });
    const text = await res.text();
    const data = text ? safeJson(text) : null;
    if (!res.ok) {
      const msg = (data && (data as any).detail) || `HTTP ${res.status}`;
      throw new ApiError(res.status, mensajeDeError(msg));
    }
    return data as Project;
  },

  uploadReportPhoto: async (file: { uri: string; name?: string; mimeType?: string | null }): Promise<{ data_url: string }> => {
    if (!file || !file.uri) {
      Alert.alert('Error de Subida', 'No se ha capturado o seleccionado ninguna foto para el reporte.');
      throw new ApiError(0, 'Archivo o URI no proporcionado');
    }
    const isWeb = Platform.OS === 'web';
    const fileName = file.name || `photo_${Date.now()}.jpg`;
    const mime = file.mimeType || 'image/jpeg';
    const url = `${BASE}/upload/photo`;
    if (!isWeb) {
      return nativeMultipartUpload<{ data_url: string }>(url, file.uri, fileName, mime, 'photo');
    }
    const form = new FormData();
    const resBlob = await fetch(file.uri);
    const blob = await resBlob.blob();
    try {
      const f = new File([blob], fileName, { type: mime });
      form.append('file', f);
    } catch {
      form.append('file', blob, fileName);
    }
    const headers = await authHeader();
    const res = await fetch(url, { method: 'POST', headers, body: form as any });
    const text = await res.text();
    const data = text ? safeJson(text) : null;
    if (!res.ok) {
      const msg = (data && (data as any).detail) || `HTTP ${res.status}`;
      throw new ApiError(res.status, mensajeDeError(msg));
    }
    return data as { data_url: string };
  },

  replaceGeneralDataImages: (pid: string, images: string[]) =>
    request<Project>('PUT', `/projects/${pid}/general-data-images`, { images }),
  deleteGeneralDataImage: (pid: string, index: number) =>
    request<Project>('DELETE', `/projects/${pid}/general-data-images/${index}`),

  projectFileUrl: (pid: string, fileId: string) => `${BASE}/projects/${pid}/files/${fileId}`,

  downloadNodesTemplate: async (pid: string): Promise<{ blob?: Blob; uri?: string; filename: string }> => {
    const headers = await authHeader();
    const url = `${BASE}/projects/${pid}/nodes/bulk-upload/template`;
    const filename = 'plantilla_nodos_dirac.xlsx';
    const res = await fetch(url, { method: 'GET', headers });
    if (!res.ok) {
      throw new ApiError(res.status, `HTTP ${res.status} al descargar la plantilla`);
    }
    const blob = await res.blob();
    return { blob, filename };
  },

  downloadProjectFile: async (pid: string, fileId: string, fallbackFilename?: string): Promise<{ blob: Blob; filename: string; mime?: string }> => {
    const headers = await authHeader();
    const url = `${BASE}/projects/${pid}/files/${fileId}`;
    const res = await fetch(url, { method: 'GET', headers });
    if (!res.ok) {
      throw new ApiError(res.status, `HTTP ${res.status} al descargar el archivo`);
    }
    let filename = fallbackFilename || 'archivo';
    const cd = res.headers.get('content-disposition') || res.headers.get('Content-Disposition') || '';
    const m = /filename\*?=(?:UTF-8'')?"?([^";\n]+)"?/i.exec(cd);
    if (m && m[1]) {
      try { filename = decodeURIComponent(m[1]); } catch { filename = m[1]; }
    }
    const mime = res.headers.get('content-type') || undefined;
    const blob = await res.blob();
    return { blob, filename, mime: mime || undefined };
  },

  listAreas: (pid: string) => request<Area[]>('GET', `/projects/${pid}/areas`),
  createArea: (pid: string, body: any) => request<Area>('POST', `/projects/${pid}/areas`, body),
  updateAreaConfig: (
    aid: string,
    body: {
      captura_personal?: boolean; captura_equipo?: boolean;
      captura_actividades?: boolean; captura_observaciones?: boolean;
      campos_extra?: AreaCampoExtra[];
    },
  ) => request<Area>('PATCH', `/areas/${aid}/config`, body),
  deleteArea: (aid: string) => request<{ ok: boolean }>('DELETE', `/areas/${aid}`),

  setProjectCatalogos: (pid: string, body: any) => request<Project>('PUT', `/projects/${pid}/catalogos`, body),
  // Sistema Multi-Proyecto Modular: PUT parcial — solo hay que mandar la(s)
  // categoria(s) que cambiaron (ver server.py set_project_modulos).
  setProjectModulos: (pid: string, body: Partial<ModulosConfig>) =>
    request<Project>('PUT', `/projects/${pid}/modulos`, body),
  // Asigna (area_id) o quita (null) el Área de cada módulo; parcial por clave.
  setProjectModulosAreas: (pid: string, body: Record<string, string | null>) =>
    request<Project>('PUT', `/projects/${pid}/modulos-areas`, body),

  // Indice editable de PDF/PPTX: una config independiente por periodo.
  getIndiceConfig: (pid: string, periodo: IndicePeriodo) =>
    request<IndiceResponse>('GET', `/projects/${pid}/indice/${periodo}`),
  putIndiceConfig: (pid: string, periodo: IndicePeriodo, config: IndiceConfig) =>
    request<{ periodo: IndicePeriodo; config: IndiceConfig }>('PUT', `/projects/${pid}/indice/${periodo}`, config),
  // Recalcula la estructura de secciones con datos actuales (el servidor
  // arma el informe completo y solo devuelve la lista de secciones).
  // Vista previa del indice con la config EN EDICION (no la guarda).
  previewIndice: (pid: string, periodo: IndicePeriodo, config: IndiceConfig) =>
    request<IndicePreview>('POST', `/projects/${pid}/indice/${periodo}/preview`, config),
  // Imagen de la(s) hoja(s) del indice como saldran en el PDF o en el PowerPoint.
  previewIndiceImagen: (pid: string, periodo: IndicePeriodo, formato: IndiceFormato, config: IndiceConfig) =>
    request<IndiceImagen>('POST', `/projects/${pid}/indice/${periodo}/preview-imagen?formato=${formato}`, config),
  refreshIndiceEstructura: (pid: string, periodo: IndicePeriodo) =>
    request<{ periodo: IndicePeriodo; estructura: IndiceSeccion[] }>(
      'GET',
      `/projects/${pid}/export/reports.pdf?period=today&period_type=${periodo}&estructura_solo=true`,
    ),

  // === Módulo piloto: Forestal y Arbolado ===
  listForestalRegistros: (pid: string) => request<ForestalRegistro[]>('GET', `/projects/${pid}/forestal-registros`),
  createForestalRegistro: (pid: string, body: {
    node_id?: string | null; estacion_nombre?: string | null; tipo: 'poda' | 'trasplante' | 'derribo';
    cantidad: number; fecha?: string; notas?: string | null; images?: string[]; jerarquia?: JerarquiaInforme;
  }) => request<ForestalRegistro>('POST', `/projects/${pid}/forestal-registros`, body),
  forestalResumen: (pid: string) => request<ForestalResumen>('GET', `/projects/${pid}/forestal-registros/resumen`),
  forestalSemanal: (pid: string, desde: string) =>
    request<ForestalSemanal>('GET', `/projects/${pid}/forestal-registros/semanal?desde=${desde}`),
  listForestalAutorizado: (pid: string) => request<ForestalAutorizadoRow[]>('GET', `/projects/${pid}/forestal-autorizado`),
  createForestalAutorizado: (pid: string, body: {
    estacion: string; orden?: number; poda?: number; trasplante?: number; derribo?: number; total_dictaminados?: number;
  }) => request<ForestalAutorizadoRow>('POST', `/projects/${pid}/forestal-autorizado`, body),
  updateForestalAutorizado: (pid: string, rowId: string, body: Partial<{
    estacion: string; orden: number; poda: number; trasplante: number; derribo: number; total_dictaminados: number;
  }>) => request<ForestalAutorizadoRow>('PATCH', `/projects/${pid}/forestal-autorizado/${rowId}`, body),
  deleteForestalAutorizado: (pid: string, rowId: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/forestal-autorizado/${rowId}`),

  // === Módulo: Tabla Resumen (matriz de avance 100% configurable) ===
  getTablaResumen: (pid: string) => request<TablaResumenData>('GET', `/projects/${pid}/tabla-resumen`),
  createTablaResumenActividad: (pid: string, body: { nombre: string; orden?: number; es_seccion?: boolean }) =>
    request<TablaResumenActividad>('POST', `/projects/${pid}/tabla-resumen/actividades`, body),
  updateTablaResumenActividad: (pid: string, aid: string, body: Partial<{ nombre: string; orden: number; es_seccion: boolean }>) =>
    request<TablaResumenActividad>('PATCH', `/projects/${pid}/tabla-resumen/actividades/${aid}`, body),
  deleteTablaResumenActividad: (pid: string, aid: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/tabla-resumen/actividades/${aid}`),
  createTablaResumenColumna: (pid: string, body: { tipo: 'estacion' | 'intertramo'; label: string; orden?: number }) =>
    request<TablaResumenColumna>('POST', `/projects/${pid}/tabla-resumen/columnas`, body),
  updateTablaResumenColumna: (pid: string, cid: string, body: Partial<{ tipo: 'estacion' | 'intertramo'; label: string; orden: number }>) =>
    request<TablaResumenColumna>('PATCH', `/projects/${pid}/tabla-resumen/columnas/${cid}`, body),
  deleteTablaResumenColumna: (pid: string, cid: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/tabla-resumen/columnas/${cid}`),
  upsertTablaResumenCelda: (pid: string, body: {
    actividad_id: string; columna_id: string; valor: number | null; no_aplica: boolean;
  }) => request<TablaResumenCelda>('PUT', `/projects/${pid}/tabla-resumen/celdas`, body),

  // === Módulo: Fotos LiDAR ===
  listFotosLidar: (pid: string) => request<FotoLidar[]>('GET', `/projects/${pid}/fotos-lidar`),
  getFotoLidar: (pid: string, fid: string) => request<FotoLidar>('GET', `/projects/${pid}/fotos-lidar/${fid}`),
  createFotoLidar: (pid: string, body: { titulo: string; node_id?: string | null; orden?: number }) =>
    request<FotoLidar>('POST', `/projects/${pid}/fotos-lidar`, body),
  updateFotoLidar: (pid: string, fid: string, body: Partial<{ titulo: string; node_id: string | null; orden: number }>) =>
    request<FotoLidar>('PATCH', `/projects/${pid}/fotos-lidar/${fid}`, body),
  // `image` = data URL o base64 (el backend la normaliza a JPEG ≤1800px).
  setFotoLidarFoto: (pid: string, fid: string, slot: FotoLidarSlot, body: { image: string; fecha?: string }) =>
    request<FotoLidar>('PUT', `/projects/${pid}/fotos-lidar/${fid}/foto/${slot}`, body),
  deleteFotoLidarFoto: (pid: string, fid: string, slot: FotoLidarSlot) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/fotos-lidar/${fid}/foto/${slot}`),
  deleteFotoLidar: (pid: string, fid: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/fotos-lidar/${fid}`),
  listPruebasCalidad: (pid: string, q: { desde?: string; hasta?: string; node_id?: string } = {}) => {
    const qs = new URLSearchParams(Object.entries(q).filter(([, v]) => !!v) as [string, string][]).toString();
    return request<PruebaCalidad[]>('GET', `/projects/${pid}/pruebas-calidad${qs ? `?${qs}` : ''}`);
  },
  createPruebaCalidad: (pid: string, body: PruebaCalidadInput) =>
    request<PruebaCalidad>('POST', `/projects/${pid}/pruebas-calidad`, body),
  updatePruebaCalidad: (pid: string, rid: string, body: Partial<PruebaCalidadInput>) =>
    request<PruebaCalidad>('PATCH', `/projects/${pid}/pruebas-calidad/${rid}`, body),
  deletePruebaCalidad: (pid: string, rid: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/pruebas-calidad/${rid}`),
  listEstimaciones: (pid: string) => request<Estimacion[]>('GET', `/projects/${pid}/estimaciones`),
  createEstimacion: (pid: string, body: EstimacionInput) =>
    request<Estimacion>('POST', `/projects/${pid}/estimaciones`, body),
  updateEstimacion: (pid: string, eid: string, body: Partial<EstimacionInput>) =>
    request<Estimacion>('PATCH', `/projects/${pid}/estimaciones/${eid}`, body),
  deleteEstimacion: (pid: string, eid: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/estimaciones/${eid}`),
  listPendientesGenerales: (pid: string) =>
    request<PendienteGeneral[]>('GET', `/projects/${pid}/pendientes-generales`),
  createPendienteGeneral: (pid: string, body: { contrato: PendienteAmbito; titulo: string; descripcion?: string; orden?: number }) =>
    request<PendienteGeneral>('POST', `/projects/${pid}/pendientes-generales`, body),
  updatePendienteGeneral: (pid: string, rid: string, body: Partial<{ titulo: string; descripcion: string; orden: number; resuelto: boolean }>) =>
    request<PendienteGeneral>('PATCH', `/projects/${pid}/pendientes-generales/${rid}`, body),
  deletePendienteGeneral: (pid: string, rid: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/pendientes-generales/${rid}`),
  // Asistencia (Coordinador / Sub-Coordinador): derivada de los reportes.
  downloadAsistenciaXlsx: (pid: string, vista: 'hoy' | 'semana' | 'mes' | 'total', desde: string, hasta: string) =>
    _downloadFile(`${BASE}/projects/${pid}/asistencia/export.xlsx?vista=${vista}&desde=${desde}&hasta=${hasta}`, 'asistencia.xlsx', 'Error al exportar la asistencia'),
  // Fuerza de Trabajo → Excel mensual (personal + maquinaria de los reportes + materiales del hub).
  downloadFuerzaTrabajoXlsx: (pid: string, mes: string) =>
    _downloadFile(`${BASE}/projects/${pid}/fuerza-trabajo/export.xlsx?mes=${mes}`, `fuerza_de_trabajo_${mes}.xlsx`, 'Error al exportar la fuerza de trabajo'),
  // Carga histórico desde el Excel A4.1 (con soloValidar=true solo regresa la vista previa).
  importarFuerzaTrabajoXlsx: async (pid: string, mes: string, file: { uri: string; name: string; mimeType?: string | null }, soloValidar: boolean) => {
    const fileName = file.name || 'fuerza_de_trabajo.xlsx';
    const mime = file.mimeType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const url = `${BASE}/projects/${pid}/fuerza-trabajo/importar-xlsx?mes=${mes}&solo_validar=${soloValidar}`;
    if (Platform.OS !== 'web') return nativeMultipartUpload<ImportFTResp>(url, file.uri, fileName, mime, 'ftimport');
    const form = new FormData();
    const blob = await (await fetch(file.uri)).blob();
    form.append('file', new File([blob], fileName, { type: mime }));
    const res = await fetch(url, { method: 'POST', headers: await authHeader(), body: form as any });
    const text = await res.text();
    const data = text ? safeJson(text) : null;
    if (!res.ok) {
      const msg = (data && (data as any).detail) || `HTTP ${res.status}`;
      throw new ApiError(res.status, typeof msg === 'string' ? msg : JSON.stringify(msg));
    }
    return data as ImportFTResp;
  },
  getEquivalenciasEquipo: (pid: string) =>
    request<EquivalenciasEquipo>('GET', `/projects/${pid}/equipo/equivalencias`),
  saveEquivalenciasEquipo: (pid: string, body: Pick<EquivalenciasEquipo, 'equivalencias' | 'distintos'>) =>
    request<EquivalenciasEquipo>('PUT', `/projects/${pid}/equipo/equivalencias`, body),
  listMaterialesFT: (pid: string, mes: string) =>
    request<MaterialFT[]>('GET', `/projects/${pid}/fuerza-trabajo/materiales?mes=${mes}`),
  addMaterialFT: (pid: string, body: MaterialFTInput) =>
    request<MaterialFT>('POST', `/projects/${pid}/fuerza-trabajo/materiales`, body),
  updateMaterialFT: (pid: string, id: string, body: MaterialFTInput) =>
    request<MaterialFT>('PUT', `/projects/${pid}/fuerza-trabajo/materiales/${id}`, body),
  deleteMaterialFT: (pid: string, id: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/fuerza-trabajo/materiales/${id}`),
  listImagenesHub: (pid: string, desde: string, hasta: string, skip = 0, limit = 60, ubicacion?: string | null) =>
    request<ImagenesHubResp>('GET', `/projects/${pid}/imagenes?desde=${desde}&hasta=${hasta}&skip=${skip}&limit=${limit}${ubicacion ? `&ubicacion=${encodeURIComponent(ubicacion)}` : ''}`),
  listImagenesUbicaciones: (pid: string, desde: string, hasta: string, padre?: string | null) =>
    request<{ items: ImagenUbicacion[]; total: number }>('GET', `/projects/${pid}/imagenes/ubicaciones?desde=${desde}&hasta=${hasta}${padre ? `&padre=${encodeURIComponent(padre)}` : ''}`),
  getImagenHub: (pid: string, rid: string, idx: number) =>
    request<{ image: string }>('GET', `/projects/${pid}/imagenes/${rid}/${idx}`),
  downloadImagenesZip: (pid: string, desde: string, hasta: string, ubicacion?: string | null) =>
    _downloadFile(`${BASE}/projects/${pid}/imagenes/zip?desde=${desde}&hasta=${hasta}${ubicacion ? `&ubicacion=${encodeURIComponent(ubicacion)}` : ''}`, `imagenes_${desde}_a_${hasta}.zip`, 'Error al descargar las imágenes'),
  getAsistencia: (pid: string, desde: string, hasta: string) =>
    request<AsistenciaResp>('GET', `/projects/${pid}/asistencia?desde=${desde}&hasta=${hasta}`),
  setAsistencia: (pid: string, uid: string, fecha: string, body: { estado: AsistenciaEstado | 'auto'; nota?: string }) =>
    request<{ ok: boolean }>('PUT', `/projects/${pid}/asistencia/${uid}/${fecha}`, body),
  registrarMiAsistencia: (pid: string, body: { lat?: number | null; lon?: number | null }) =>
    request<{ ok: boolean; ya_registrada: boolean }>('POST', `/projects/${pid}/asistencia/registrar`, body),
  // Capacidades de operadores (lectura: todos los roles del proyecto; edición: Coordinador / Sub-Coordinador).
  capConfig: (pid: string) => request<CapConfig>('GET', `/projects/${pid}/capacidades/config`),
  capResumen: (pid: string) => request<CapResumen>('GET', `/projects/${pid}/capacidades/resumen`),
  capListCerts: (pid: string) => request<CapCert[]>('GET', `/projects/${pid}/capacidades/certificaciones`),
  capSaveCert: (pid: string, id: string | null, body: Partial<CapCert>) =>
    id ? request<CapCert>('PUT', `/projects/${pid}/capacidades/certificaciones/${id}`, body)
       : request<CapCert>('POST', `/projects/${pid}/capacidades/certificaciones`, body),
  capDeleteCert: (pid: string, id: string) => request<{ ok: boolean }>('DELETE', `/projects/${pid}/capacidades/certificaciones/${id}`),
  capListTipos: (pid: string) => request<CapTipo[]>('GET', `/projects/${pid}/capacidades/tipos`),
  capSaveTipo: (pid: string, id: string | null, body: Partial<CapTipo>) =>
    id ? request<CapTipo>('PUT', `/projects/${pid}/capacidades/tipos/${id}`, body)
       : request<CapTipo>('POST', `/projects/${pid}/capacidades/tipos`, body),
  capDeleteTipo: (pid: string, id: string) => request<{ ok: boolean }>('DELETE', `/projects/${pid}/capacidades/tipos/${id}`),
  capCopiarCatalogos: (pid: string, origen: string) =>
    request<{ certificaciones_nuevas: number; tipos_nuevos: number }>('POST', `/projects/${pid}/capacidades/catalogos/copiar?origen_project_id=${origen}`),
  capListOperadores: (pid: string, f: { q?: string; frente?: string; tipo_id?: string; semaforo?: CapSemaforo; estatus?: string; cert_id?: string; skip?: number; limit?: number }) => {
    const qs = Object.entries(f).filter(([, v]) => v !== undefined && v !== '' && v !== null)
      .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');
    return request<{ total: number; items: CapOperador[] }>('GET', `/projects/${pid}/capacidades/operadores${qs ? `?${qs}` : ''}`);
  },
  capGetOperador: (pid: string, id: string) => request<CapOperador>('GET', `/projects/${pid}/capacidades/operadores/${id}`),
  capCreateOperador: (pid: string, body: Record<string, any>) => request<CapOperador>('POST', `/projects/${pid}/capacidades/operadores`, body),
  capUpdateOperador: (pid: string, id: string, body: Record<string, any>) => request<CapOperador>('PUT', `/projects/${pid}/capacidades/operadores/${id}`, body),
  capBajaOperador: (pid: string, id: string) => request<{ ok: boolean }>('DELETE', `/projects/${pid}/capacidades/operadores/${id}`),
  capBuscarPersonas: (pid: string, q: string) =>
    request<CapPersonaCoincidencia[]>('GET', `/projects/${pid}/capacidades/personas/buscar?q=${encodeURIComponent(q)}`),
  capAddConstancia: (pid: string, mid: string, body: { cert_id: string; folio?: string; emision?: string; vencimiento?: string; notas?: string }) =>
    request<CapConstancia>('POST', `/projects/${pid}/capacidades/operadores/${mid}/constancias`, body),
  capUpdateConstancia: (pid: string, cid: string, body: { cert_id: string; folio?: string; emision?: string; vencimiento?: string; notas?: string }) =>
    request<CapConstancia>('PUT', `/projects/${pid}/capacidades/constancias/${cid}`, body),
  capDeleteConstancia: (pid: string, cid: string) => request<{ ok: boolean }>('DELETE', `/projects/${pid}/capacidades/constancias/${cid}`),
  capUploadConstanciaArchivo: async (pid: string, cid: string, file: { uri: string; name: string; mimeType?: string | null }) => {
    const fileName = file.name || 'constancia.pdf';
    const mime = file.mimeType || 'application/pdf';
    const url = `${BASE}/projects/${pid}/capacidades/constancias/${cid}/archivo`;
    if (Platform.OS !== 'web') return nativeMultipartUpload<{ nombre: string; size: number }>(url, file.uri, fileName, mime, 'constancia');
    const form = new FormData();
    const blob = await (await fetch(file.uri)).blob();
    form.append('file', new File([blob], fileName, { type: mime }));
    const res = await fetch(url, { method: 'POST', headers: await authHeader(), body: form as any });
    const text = await res.text();
    const data = text ? safeJson(text) : null;
    if (!res.ok) {
      const msg = (data && (data as any).detail) || `HTTP ${res.status}`;
      throw new ApiError(res.status, typeof msg === 'string' ? msg : JSON.stringify(msg));
    }
    return data as { nombre: string; size: number };
  },
  capDownloadConstancia: (pid: string, cid: string) =>
    _downloadFile(`${BASE}/projects/${pid}/capacidades/constancias/${cid}/archivo`, 'constancia', 'No se pudo descargar la constancia'),
  capListEquipos: (pid: string, q?: string) =>
    request<CapEquipo[]>('GET', `/projects/${pid}/capacidades/equipos${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  capSaveEquipo: (pid: string, id: string | null, body: Partial<CapEquipo>) =>
    id ? request<CapEquipo>('PUT', `/projects/${pid}/capacidades/equipos/${id}`, body)
       : request<CapEquipo>('POST', `/projects/${pid}/capacidades/equipos`, body),
  capBajaEquipo: (pid: string, id: string) => request<{ ok: boolean }>('DELETE', `/projects/${pid}/capacidades/equipos/${id}`),
  // Importador masivo de capacidades (solo Coordinador / Sub-Coordinador).
  capImportAnalizar: async (pid: string, file: { uri: string; name: string; mimeType?: string | null }) => {
    const fileName = file.name || 'importacion.xlsx';
    const mime = file.mimeType || 'application/octet-stream';
    const url = `${BASE}/projects/${pid}/capacidades/importar/analizar`;
    if (Platform.OS !== 'web') return nativeMultipartUpload<CapImportAnalisis>(url, file.uri, fileName, mime, 'capimport');
    const form = new FormData();
    const blob = await (await fetch(file.uri)).blob();
    form.append('file', new File([blob], fileName, { type: mime }));
    const res = await fetch(url, { method: 'POST', headers: await authHeader(), body: form as any });
    const text = await res.text();
    const data = text ? safeJson(text) : null;
    if (!res.ok) {
      const msg = (data && (data as any).detail) || `HTTP ${res.status}`;
      throw new ApiError(res.status, typeof msg === 'string' ? msg : JSON.stringify(msg));
    }
    return data as CapImportAnalisis;
  },
  capImportPreview: (pid: string, body: {
    archivo_id: string; hoja: string; tipo: CapImportTipo; header_row: number; mapeo: Record<string, number>;
    opciones: Record<string, any>; mapa_valores?: Record<string, Record<string, string>>;
  }) => request<CapImportPreview>('POST', `/projects/${pid}/capacidades/importar/previsualizar`, body),
  capImportGrupos: (pid: string, iid: string, estado?: string, skip = 0, limit = 100) =>
    request<{ total: number; items: CapImportGrupo[] }>('GET',
      `/projects/${pid}/capacidades/importar/${iid}/grupos?skip=${skip}&limit=${limit}${estado ? `&estado=${estado}` : ''}`),
  capImportResolver: (pid: string, iid: string, decisiones: { grupo: string; accion: 'ligar' | 'crear' | 'omitir'; persona_id?: string | null }[]) =>
    request<{ dudosos_pendientes: number }>('PUT', `/projects/${pid}/capacidades/importar/${iid}/grupos`, decisiones),
  capImportConfirmar: (pid: string, iid: string, plantilla?: string) =>
    request<CapImportResultado>('POST', `/projects/${pid}/capacidades/importar/${iid}/confirmar${plantilla ? `?plantilla=${encodeURIComponent(plantilla)}` : ''}`),
  capImportDeshacer: (pid: string, iid: string) =>
    request<Record<string, any>>('POST', `/projects/${pid}/capacidades/importar/${iid}/deshacer`),
  capImportHistorial: (pid: string) => request<CapImportHistorial[]>('GET', `/projects/${pid}/capacidades/importar`),
  capImportPlantillas: (pid: string, tipo?: CapImportTipo) =>
    request<CapImportPlantilla[]>('GET', `/projects/${pid}/capacidades/importar-plantillas${tipo ? `?tipo=${tipo}` : ''}`),
  // Creador de módulos (módulos personalizados).
  listCustomModules: (pid: string, todos = false) =>
    request<CustomModule[]>('GET', `/projects/${pid}/custom-modules${todos ? '?todos=true' : ''}`),
  getCustomModule: (pid: string, mid: string) =>
    request<CustomModule>('GET', `/projects/${pid}/custom-modules/${mid}`),
  createCustomModule: (pid: string, body: CustomModuleInput) =>
    request<CustomModule>('POST', `/projects/${pid}/custom-modules`, body),
  updateCustomModule: (pid: string, mid: string, body: CustomModuleInput) =>
    request<CustomModule>('PATCH', `/projects/${pid}/custom-modules/${mid}`, body),
  duplicateCustomModule: (pid: string, mid: string, destinoProjectId?: string) =>
    request<CustomModule>('POST', `/projects/${pid}/custom-modules/${mid}/duplicar`, destinoProjectId ? { destino_project_id: destinoProjectId } : {}),
  deleteCustomModule: (pid: string, mid: string, confirmar = false) =>
    request<{ ok: boolean; registros_borrados: number }>('DELETE', `/projects/${pid}/custom-modules/${mid}${confirmar ? '?confirmar=true' : ''}`),
  reorderCustomModules: (pid: string, ids: string[]) =>
    request<{ ok: boolean }>('PUT', `/projects/${pid}/custom-modules-orden`, { ids }),
  previewCustomModule: (pid: string, body: { definicion?: CustomModuleInput; module_id?: string; categoria: ModuloCategoria; fecha?: string; muestra?: boolean }) =>
    request<CustomPreview>('POST', `/projects/${pid}/custom-modules/preview`, body),
  listCustomRecords: (pid: string, mid: string) =>
    request<CustomRecord[]>('GET', `/projects/${pid}/custom-modules/${mid}/records`),
  getCustomRecord: (pid: string, mid: string, rid: string) =>
    request<CustomRecord>('GET', `/projects/${pid}/custom-modules/${mid}/records/${rid}`),
  // Offline-first (como createReport/createAvance): sin señal, o con un error
  // de red crudo, el registro se encola en customRecordQueue.ts y el backend lo
  // recibe después por /custom-records/sync (idempotente por client_id).
  // `etiqueta` es solo el texto con que se ve en la lista de pendientes.
  createCustomRecord: async (
    pid: string, mid: string,
    body: { fecha?: string; valores: Record<string, any>; jerarquia?: JerarquiaInforme },
    etiqueta = 'Registro',
  ): Promise<CustomRecord> => {
    const client_id = generateCustomClientId();
    const captured_at = new Date().toISOString();
    const payload = { ...body, client_id, captured_at };
    const eco = (createdAt: string): CustomRecord => ({
      id: `local-${client_id}`, project_id: pid, module_id: mid, fecha: body.fecha || captured_at.slice(0, 10),
      valores: body.valores, jerarquia: body.jerarquia || null, created_at: createdAt, sincronizado: false,
    });
    const encolar = async () => {
      const q = await enqueueCustomRecord({ ...payload, op: 'create', project_id: pid, module_id: mid, etiqueta });
      return eco(q.created_at);
    };
    if (!(await isCustomLikelyOnline())) return encolar();
    try {
      return await request<CustomRecord>('POST', `/projects/${pid}/custom-modules/${mid}/records`, payload);
    } catch (e: any) {
      if (!(e instanceof ApiError)) return encolar();
      throw e;
    }
  },
  updateCustomRecord: async (
    pid: string, mid: string, rid: string,
    body: { fecha?: string; valores?: Record<string, any>; jerarquia?: JerarquiaInforme },
    etiqueta = 'Edición de registro',
  ): Promise<CustomRecord> => {
    const encolar = async () => {
      const q = await enqueueCustomRecord({ ...body, op: 'update', record_id: rid, project_id: pid, module_id: mid, etiqueta });
      return { id: rid, project_id: pid, module_id: mid, fecha: body.fecha || '', valores: body.valores || {}, created_at: q.created_at, sincronizado: false } as CustomRecord;
    };
    if (rid.startsWith('local-') || !(await isCustomLikelyOnline())) {
      if (rid.startsWith('local-')) throw new ApiError(0, 'Este registro aún no se sincroniza; espera a tener conexión para editarlo.');
      return encolar();
    }
    try {
      return await request<CustomRecord>('PATCH', `/projects/${pid}/custom-modules/${mid}/records/${rid}`, body);
    } catch (e: any) {
      if (!(e instanceof ApiError)) return encolar();
      throw e;
    }
  },
  listCustomBorrados: (pid: string, mid: string) =>
    request<CustomBorrado[]>('GET', `/projects/${pid}/custom-modules/${mid}/borrados`),
  listCustomTemplates: () => request<CustomTemplate[]>('GET', '/custom-module-templates'),
  createCustomTemplate: (body: { project_id: string; module_id: string; nombre?: string; descripcion?: string }) =>
    request<CustomTemplate>('POST', '/custom-module-templates', body),
  deleteCustomTemplate: (tid: string) => request<{ ok: boolean }>('DELETE', `/custom-module-templates/${tid}`),
  importCustomRecords: (pid: string, mid: string, body: { filas: CustomImportFila[]; simular?: boolean; importar_validas?: boolean }) =>
    request<CustomImportResult>('POST', `/projects/${pid}/custom-modules/${mid}/import`, body),
  // Descargas (Excel / CSV de registros, y plantilla de importación).
  downloadCustomExport: async (
    pid: string, mid: string, formato: 'xlsx' | 'csv', opts: { desde?: string; hasta?: string } = {},
  ): Promise<{ blob: Blob; filename: string }> => {
    const qs = new URLSearchParams({ formato });
    if (opts.desde) qs.set('desde', opts.desde);
    if (opts.hasta) qs.set('hasta', opts.hasta);
    return _downloadFile(`${BASE}/projects/${pid}/custom-modules/${mid}/export?${qs.toString()}`, `modulo.${formato}`, 'Error al exportar el módulo');
  },
  downloadCustomPlantilla: (pid: string, mid: string) =>
    _downloadFile(`${BASE}/projects/${pid}/custom-modules/${mid}/plantilla`, 'plantilla.xlsx', 'Error al descargar la plantilla'),
  deleteCustomRecord: (pid: string, mid: string, rid: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/custom-modules/${mid}/records/${rid}`),
  listSeguridadIndicadores: (pid: string) =>
    request<SeguridadIndicador[]>('GET', `/projects/${pid}/seguridad-indicadores`),
  setSeguridadIndicador: (pid: string, body: SeguridadIndicadorInput) =>
    request<SeguridadIndicador>('PUT', `/projects/${pid}/seguridad-indicadores`, body),
  deleteSeguridadIndicador: (pid: string, rid: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/seguridad-indicadores/${rid}`),
  getElectromecanica: (pid: string) => request<Electromecanica>('GET', `/projects/${pid}/electromecanica`),
  setElectromecanica: (pid: string, body: ElectromecIn) =>
    request<Electromecanica>('PUT', `/projects/${pid}/electromecanica`, body),
  listLevantamientosSociales: (pid: string) =>
    request<LevantamientoSocial[]>('GET', `/projects/${pid}/levantamientos-sociales`),
  setLevantamientoSocial: (pid: string, body: { tipo: LevantamientoTipo; ambito: SocialAmbito; total_requerido: number; realizados: number }) =>
    request<LevantamientoSocial>('PUT', `/projects/${pid}/levantamientos-sociales`, body),
  listSalvamentoArqueologico: (pid: string) =>
    request<SalvamentoArqueologico[]>('GET', `/projects/${pid}/salvamento-arqueologico`),
  createSalvamentoArqueologico: (pid: string, body: { ambito: SocialAmbito; etiqueta: string; fecha_inicio: string; fecha_liberacion?: string; observaciones?: string }) =>
    request<SalvamentoArqueologico>('POST', `/projects/${pid}/salvamento-arqueologico`, body),
  updateSalvamentoArqueologico: (pid: string, rid: string, body: Partial<{ etiqueta: string; fecha_inicio: string; fecha_liberacion: string; observaciones: string; quitar_liberacion: boolean }>) =>
    request<SalvamentoArqueologico>('PATCH', `/projects/${pid}/salvamento-arqueologico/${rid}`, body),
  deleteSalvamentoArqueologico: (pid: string, rid: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/salvamento-arqueologico/${rid}`),
  listActPartCatalogo: (pid: string) => request<ActPartCategoria[]>('GET', `/projects/${pid}/actividades-particulares/catalogo`),
  createActPartCategoria: (pid: string, body: { nombre: string; subcategorias?: string[] }) =>
    request<ActPartCategoria>('POST', `/projects/${pid}/actividades-particulares/catalogo`, body),
  updateActPartCategoria: (pid: string, cid: string, body: { nombre?: string; subcategorias?: string[]; orden?: number }) =>
    request<ActPartCategoria>('PATCH', `/projects/${pid}/actividades-particulares/catalogo/${cid}`, body),
  deleteActPartCategoria: (pid: string, cid: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/actividades-particulares/catalogo/${cid}`),
  cargarActPartSugeridas: (pid: string) =>
    request<{ agregadas: number; items: ActPartCategoria[] }>('POST', `/projects/${pid}/actividades-particulares/catalogo/sugeridas`),
  listActPart: (pid: string) => request<ActPartRegistro[]>('GET', `/projects/${pid}/actividades-particulares`),
  createActPart: (pid: string, body: ActPartInput) =>
    request<ActPartRegistro>('POST', `/projects/${pid}/actividades-particulares`, body),
  updateActPart: (pid: string, rid: string, body: Partial<ActPartInput>) =>
    request<ActPartRegistro>('PATCH', `/projects/${pid}/actividades-particulares/${rid}`, body),
  deleteActPart: (pid: string, rid: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/actividades-particulares/${rid}`),
  getAmbiental: (pid: string) => request<AmbientalData>('GET', `/projects/${pid}/ambiental`),
  createAmbiental: (pid: string, body: Record<string, any>) =>
    request<AmbientalItem>('POST', `/projects/${pid}/ambiental`, body),
  updateAmbiental: (pid: string, rid: string, body: Record<string, any>) =>
    request<AmbientalItem>('PATCH', `/projects/${pid}/ambiental/${rid}`, body),
  deleteAmbiental: (pid: string, rid: string) => request<{ ok: boolean }>('DELETE', `/projects/${pid}/ambiental/${rid}`),
  setAmbientalConfig: (pid: string, body: { referencia?: string | null; total_a_restituir?: number | null; monitoreo_periodo?: string | null }) =>
    request<AmbientalConfig>('PUT', `/projects/${pid}/ambiental-config`, body),
  listControlCalidad: (pid: string) => request<ControlCalidad[]>('GET', `/projects/${pid}/control-calidad`),
  getControlCalidad: (pid: string, rid: string) =>
    request<ControlCalidad>('GET', `/projects/${pid}/control-calidad/${rid}`),
  createControlCalidad: (pid: string, body: ControlCalidadInput) =>
    request<ControlCalidad>('POST', `/projects/${pid}/control-calidad`, body),
  updateControlCalidad: (pid: string, rid: string, body: Partial<ControlCalidadInput>) =>
    request<ControlCalidad>('PATCH', `/projects/${pid}/control-calidad/${rid}`, body),
  uploadControlCalidadPdf: async (pid: string, rid: string, file: { uri: string; name: string; mimeType?: string | null }) => {
    const fileName = file.name || 'documento.pdf';
    const mime = file.mimeType || 'application/pdf';
    const url = `${BASE}/projects/${pid}/control-calidad/${rid}/pdf`;
    if (Platform.OS !== 'web') return nativeMultipartUpload<{ nombre: string; size: number }>(url, file.uri, fileName, mime, 'ccpdf');
    const form = new FormData();
    const blob = await (await fetch(file.uri)).blob();
    form.append('file', new File([blob], fileName, { type: mime }));
    const res = await fetch(url, { method: 'POST', headers: await authHeader(), body: form as any });
    const text = await res.text();
    const data = text ? safeJson(text) : null;
    if (!res.ok) {
      const msg = (data && (data as any).detail) || `HTTP ${res.status}`;
      throw new ApiError(res.status, typeof msg === 'string' ? msg : JSON.stringify(msg));
    }
    return data as { nombre: string; size: number };
  },
  downloadControlCalidadPdf: (pid: string, rid: string) =>
    _downloadFile(`${BASE}/projects/${pid}/control-calidad/${rid}/pdf`, 'control-calidad.pdf', 'No se pudo descargar el PDF'),
  listTrazConcreto: (pid: string) => request<TrazConcreto[]>('GET', `/projects/${pid}/trazabilidad-concreto`),
  whatsappReportes: (pid: string, desde: string) =>
    request<{ configurado: boolean; reportes: WhatsappReporte[] }>('GET', `/projects/${pid}/whatsapp/reportes?desde=${encodeURIComponent(desde)}`),
  whatsappReenviar: (rid: string) => request<{ ok: boolean }>('POST', `/reports/${rid}/whatsapp/reenviar`),
  reporteDirGetConfig: (pid: string) => request<ReporteDirectivosConfig>('GET', `/projects/${pid}/reporte-directivos/config`),
  reporteDirPutConfig: (pid: string, body: Partial<Pick<ReporteDirectivosConfig, 'activo' | 'hora' | 'dias' | 'correos' | 'whatsapp'>>) =>
    request<ReporteDirectivosConfig>('PUT', `/projects/${pid}/reporte-directivos/config`, body),
  reporteDirDescargar: (pid: string, fecha?: string) =>
    _downloadFile(`${BASE}/projects/${pid}/reporte-directivos/pdf${fecha ? `?fecha=${encodeURIComponent(fecha)}` : ''}`, 'reporte-diario.pdf', 'No se pudo generar el PDF'),
  reporteDirEnviar: (pid: string, fecha?: string) =>
    request<{ enviados: number; whatsapp_enviados: number; errores: string[]; archivo: string }>('POST', `/projects/${pid}/reporte-directivos/enviar${fecha ? `?fecha=${encodeURIComponent(fecha)}` : ''}`),
  exportTrazConcretoXlsx: (pid: string, mes: string) =>
    _downloadFile(`${BASE}/projects/${pid}/trazabilidad-concreto/export.xlsx?mes=${encodeURIComponent(mes)}`, 'DIR-CAL-008.xlsx', 'No se pudo exportar el Excel'),
  createTrazConcreto: (pid: string, body: Partial<Omit<TrazConcreto, 'id' | 'project_id' | 'created_by'>>) =>
    request<TrazConcreto>('POST', `/projects/${pid}/trazabilidad-concreto`, body),
  updateTrazConcreto: (pid: string, rid: string, body: Partial<Omit<TrazConcreto, 'id' | 'project_id' | 'created_by'>>) =>
    request<TrazConcreto>('PATCH', `/projects/${pid}/trazabilidad-concreto/${rid}`, body),
  deleteTrazConcreto: (pid: string, rid: string) => request<{ ok: boolean }>('DELETE', `/projects/${pid}/trazabilidad-concreto/${rid}`),
  importTrazConcreto: async (pid: string, file: { uri: string; name: string; mimeType?: string | null }) => {
    const fileName = file.name || 'trazabilidad.xlsx';
    const mime = file.mimeType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const url = `${BASE}/projects/${pid}/trazabilidad-concreto/importar`;
    if (Platform.OS !== 'web') return nativeMultipartUpload<TrazImportResultado>(url, file.uri, fileName, mime, 'trazimp');
    const form = new FormData();
    const blob = await (await fetch(file.uri)).blob();
    form.append('file', new File([blob], fileName, { type: mime }));
    const res = await fetch(url, { method: 'POST', headers: await authHeader(), body: form as any });
    const text = await res.text();
    const data = text ? safeJson(text) : null;
    if (!res.ok) {
      const msg = (data && (data as any).detail) || `HTTP ${res.status}`;
      throw new ApiError(res.status, typeof msg === 'string' ? msg : JSON.stringify(msg));
    }
    return data as TrazImportResultado;
  },
  deleteControlCalidadPdf: (pid: string, rid: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/control-calidad/${rid}/pdf`),
  deleteControlCalidad: (pid: string, rid: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/control-calidad/${rid}`),

  // === Módulo piloto: Estado del Tiempo ===
  listWeatherLogs: (pid: string, date?: string) =>
    request<{ logs: WeatherLog[] }>('GET', `/projects/${pid}/weather-logs${date ? `?date=${date}` : ''}`),
  upsertWeatherLog: (pid: string, body: {
    node_id: string;
    temperature_c: number | null;
    wind_kmh: number | null;
    precipitation_mm: number | null;
    us_aqi: number | null;
  }) => request<WeatherLog>('PUT', `/projects/${pid}/weather-logs`, body),

  // === Módulo piloto: Control de Obra ===
  // "Postes por Intertramo" no tiene endpoints propios — reusa updateNode/
  // los nodos ya existentes, salvo el ciclo de estatus (rol más abierto):
  updatePosteEstatus: (nodeId: string, body: Partial<{
    estatus_pilas: PosteEstatus; estatus_cabezal: PosteEstatus; estatus_fuste: PosteEstatus; estatus_poste: PosteEstatus;
  }>) => request<LocationNode>('PATCH', `/nodes/${nodeId}/poste-estatus`, body),
  // Estatus granular por actividad (plantilla configurable, ver
  // EtapaPosteElemento) — actividad_key = "Elemento::Actividad".
  updatePosteActividadEstatus: (nodeId: string, actividad_key: string, estatus: PosteEstatus) =>
    request<LocationNode>('PATCH', `/nodes/${nodeId}/poste-actividad-estatus`, { actividad_key, estatus }),
  listCimentacionElementos: (pid: string) =>
    request<{ elementos: CimentacionElemento[] }>('GET', `/projects/${pid}/control-obra/cimentacion`),
  createCimentacionElemento: (pid: string, body: { node_id: string; elemento: string; total?: number; acumulado_total?: number; en_proceso?: number }) =>
    request<CimentacionElemento>('POST', `/projects/${pid}/control-obra/cimentacion`, body),
  updateCimentacionElemento: (pid: string, id: string, body: Partial<{ elemento: string; total: number; acumulado_total: number; en_proceso: number }>) =>
    request<CimentacionElemento>('PATCH', `/projects/${pid}/control-obra/cimentacion/${id}`, body),
  deleteCimentacionElemento: (pid: string, id: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/control-obra/cimentacion/${id}`),
  listPerforadoras: (pid: string) =>
    request<{ perforadoras: Perforadora[] }>('GET', `/projects/${pid}/control-obra/perforadoras`),
  createPerforadora: (pid: string, body: { nombre: string; serie?: string; ubicacion?: string; estatus?: string }) =>
    request<Perforadora>('POST', `/projects/${pid}/control-obra/perforadoras`, body),
  updatePerforadora: (pid: string, id: string, body: Partial<{ nombre: string; serie: string; ubicacion: string; estatus: string }>) =>
    request<Perforadora>('PATCH', `/projects/${pid}/control-obra/perforadoras/${id}`, body),
  deletePerforadora: (pid: string, id: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/control-obra/perforadoras/${id}`),
  // Puente app → panel externo: mismo formato de 3 hojas (POSTES/
  // CIMENTACION/PERFORADORAS) que ya sabe leer el panel HTML de obra que el
  // usuario usaba antes de este módulo — ver export_control_obra_xlsx en
  // server.py. Solo lectura, no requiere el módulo encendido.
  downloadControlObraXlsx: async (pid: string): Promise<{ blob: Blob; filename: string }> => {
    const tok = await getToken();
    const res = await fetch(`${BASE}/projects/${pid}/control-obra/export.xlsx`, {
      method: 'GET',
      headers: tok ? { Authorization: `Bearer ${tok}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, await _downloadErrorMessage(res, 'Error al exportar Control de Obra'));
    const cd = res.headers.get('Content-Disposition') || '';
    const m = cd.match(/filename="?([^"]+)"?/);
    return { blob: await res.blob(), filename: (m && m[1]) || 'control_obra.xlsx' };
  },

  // === Módulo piloto: Seguridad e Higiene ===
  listSeguridadReportes: (pid: string) => request<SeguridadReporte[]>('GET', `/projects/${pid}/seguridad-reportes`),
  createSeguridadReporte: (pid: string, body: {
    node_id?: string | null; fecha?: string; trabajador?: string | null; contratista?: string | null;
    tipo_registro?: SeguridadTipoRegistro; ubicacion?: string | null; descripcion?: string;
    seguimiento?: string | null; images?: string[]; jerarquia?: JerarquiaInforme;
  }) => request<SeguridadReporte>('POST', `/projects/${pid}/seguridad-reportes`, body),
  // Edicion parcial: tipicamente para ir agregando el Seguimiento.
  updateSeguridadReporte: (pid: string, rid: string, body: {
    fecha?: string; trabajador?: string | null; contratista?: string | null;
    tipo_registro?: SeguridadTipoRegistro; ubicacion?: string | null; descripcion?: string;
    seguimiento?: string | null; images?: string[]; jerarquia?: JerarquiaInforme;
  }) => request<SeguridadReporte>('PATCH', `/projects/${pid}/seguridad-reportes/${rid}`, body),
  getSeguridadCruz: (pid: string, mes?: string) =>
    request<SeguridadCruz>('GET', `/projects/${pid}/seguridad-cruz${mes ? `?mes=${mes}` : ''}`),
  // Fuerza de trabajo promedio del mes: numero capturado a mano (personal de
  // todos los frentes y contratistas). Devuelve la Cruz del mes recalculada.
  setSeguridadFuerzaTrabajo: (pid: string, mes: string, personal: number | null) =>
    request<SeguridadCruz>('PUT', `/projects/${pid}/seguridad-cruz/fuerza-trabajo`, { mes, personal }),
  getSeguridadParametros: (pid: string) =>
    request<{ parametros: { id?: string; nombre: string }[] }>('GET', `/projects/${pid}/seguridad-parametros`),
  putSeguridadParametros: (pid: string, parametros: { id?: string; nombre: string }[]) =>
    request<{ parametros: { id: string; nombre: string }[] }>('PUT', `/projects/${pid}/seguridad-parametros`, { parametros }),
  setSeguridadParametrosValores: (pid: string, mes: string, valores: Record<string, number | null>) =>
    request<SeguridadCruz>('PUT', `/projects/${pid}/seguridad-cruz/parametros`, { mes, valores }),
  // Excel con el formato de la hoja de referencia (cruz, resumen y bitacora).
  downloadSeguridadCruzXlsx: async (pid: string, mes?: string): Promise<{ blob: Blob; filename: string }> => {
    const tok = await getToken();
    const res = await fetch(`${BASE}/projects/${pid}/seguridad-cruz.xlsx${mes ? `?mes=${mes}` : ''}`, {
      method: 'GET',
      headers: tok ? { Authorization: `Bearer ${tok}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, await _downloadErrorMessage(res, 'Error al exportar la Cruz de Seguridad'));
    const cd = res.headers.get('Content-Disposition') || '';
    const m = cd.match(/filename="?([^"]+)"?/);
    return { blob: await res.blob(), filename: (m && m[1]) || 'cruz_de_seguridad.xlsx' };
  },
  listSeguridadChecklist: (pid: string) => request<SeguridadChecklist[]>('GET', `/projects/${pid}/seguridad-checklist`),
  createSeguridadChecklist: (pid: string, body: { fecha?: string; items: SeguridadChecklistItem[] }) =>
    request<SeguridadChecklist>('POST', `/projects/${pid}/seguridad-checklist`, body),

  // === Módulo piloto: Gestión de Riesgos ===
  listRiesgosRegistros: (pid: string) => request<RiesgoRegistro[]>('GET', `/projects/${pid}/riesgos-registros`),
  createRiesgoRegistro: (pid: string, body: {
    node_id?: string | null; estacion_nombre?: string | null; descripcion_riesgo: string;
    propuesta_control: string; porcentaje_avance?: number; notas?: string | null; numerar?: boolean;
    jerarquia?: JerarquiaInforme;
  }) => request<RiesgoRegistro>('POST', `/projects/${pid}/riesgos-registros`, body),
  updateRiesgoRegistro: (pid: string, rid: string, body: Partial<{
    estacion_nombre: string | null; descripcion_riesgo: string; propuesta_control: string;
    porcentaje_avance: number; notas: string | null; numerar: boolean; jerarquia: JerarquiaInforme;
  }>) => request<RiesgoRegistro>('PATCH', `/projects/${pid}/riesgos-registros/${rid}`, body),

  getPostesCalidad: (pid: string) => request<PostesCalidad>('GET', `/projects/${pid}/postes-calidad`),
  setPostesCalidad: (pid: string, body: PostesCalidad) => request<PostesCalidad>('PUT', `/projects/${pid}/postes-calidad`, body),
  // === Módulo piloto: Estudios y Proyecto Ejecutivo ===
  listEstudiosMatrices: (pid: string) => request<EstudioMatriz[]>('GET', `/projects/${pid}/estudios-matrices`),
  setEstudiosMatrices: (pid: string, matrices: EstudioMatriz[]) =>
    request<EstudioMatriz[]>('PUT', `/projects/${pid}/estudios-matrices`, { matrices }),
  listEstudiosActividades: (pid: string) => request<EstudioActividad[]>('GET', `/projects/${pid}/estudios-actividades`),
  createEstudioActividad: (pid: string, body: { nombre: string; porcentaje_avance?: number; orden?: number }) =>
    request<EstudioActividad>('POST', `/projects/${pid}/estudios-actividades`, body),
  updateEstudioActividad: (pid: string, aid: string, body: Partial<{ nombre: string; porcentaje_avance: number; orden: number }>) =>
    request<EstudioActividad>('PATCH', `/projects/${pid}/estudios-actividades/${aid}`, body),
  deleteEstudioActividad: (pid: string, aid: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/estudios-actividades/${aid}`),
  listEstudiosBitacora: (pid: string) => request<EstudioBitacoraEntry[]>('GET', `/projects/${pid}/estudios-bitacora`),
  createEstudioBitacora: (pid: string, body: { disciplina: EstudioDisciplina; texto: string; fecha?: string; jerarquia?: JerarquiaInforme }) =>
    request<EstudioBitacoraEntry>('POST', `/projects/${pid}/estudios-bitacora`, body),

  // === Presentación: seguimiento de Estudios y Análisis por disciplina ===
  // (catálogo FIJO de 10 disciplinas, distinto del EstudioActividad libre de
  // arriba — ver frontend/src/utils/estudioDisciplinas.ts)
  listEstudioDisciplinaAvance: (pid: string, nodeId?: string | null) =>
    request<EstudioDisciplinaAvance[]>('GET', `/projects/${pid}/estudios-disciplina-avance${nodeId !== undefined && nodeId !== null ? `?node_id=${nodeId}` : ''}`),
  upsertEstudioDisciplinaAvance: (pid: string, body: {
    node_id?: string | null; disciplina: string; porcentaje: number; estatus: EstudioDisciplinaAvanceEstatus;
  }) => request<EstudioDisciplinaAvance>('PUT', `/projects/${pid}/estudios-disciplina-avance`, body),

  // === Presentación (Informe de Actividades semanal) ===
  listPresentaciones: (pid: string) => request<Presentacion[]>('GET', `/projects/${pid}/presentaciones`),
  createPresentacion: (pid: string, body: { fecha: string; titulo?: string; plantilla?: string; periodo_financiero?: PeriodoFinanciero }) =>
    request<Presentacion>('POST', `/projects/${pid}/presentaciones`, { project_id: pid, ...body }),
  // Resumen del periodo (avance, semáforo y mensajes clave de los informes)
  listResumenesPeriodo: (pid: string, jerarquia?: ResumenJerarquia) =>
    request<ResumenPeriodo[]>('GET', `/projects/${pid}/resumenes-periodo${jerarquia ? `?jerarquia=${jerarquia}` : ''}`),
  upsertResumenPeriodo: (pid: string, body: ResumenPeriodoInput) =>
    request<ResumenPeriodo>('PUT', `/projects/${pid}/resumenes-periodo`, body),
  deleteResumenPeriodo: (pid: string, rid: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/resumenes-periodo/${rid}`),
  // Plantillas de presentación ("semanal" va integrada; las demás las edita el Coordinador)
  listPresentacionPlantillas: () => request<PresentacionPlantilla[]>('GET', '/presentacion-plantillas'),
  createPresentacionPlantilla: (body: PresentacionPlantillaInput) =>
    request<PresentacionPlantilla>('POST', '/presentacion-plantillas', body),
  updatePresentacionPlantilla: (id: string, body: Partial<PresentacionPlantillaInput>) =>
    request<PresentacionPlantilla>('PUT', `/presentacion-plantillas/${id}`, body),
  deletePresentacionPlantilla: (id: string) => request<{ ok: boolean }>('DELETE', `/presentacion-plantillas/${id}`),
  getPresentacion: (pid: string, presId: string) => request<Presentacion>('GET', `/projects/${pid}/presentaciones/${presId}`),
  updatePresentacion: (pid: string, presId: string, body: Partial<{ fecha: string; titulo: string; periodo_financiero: PeriodoFinanciero; auto_fotos: boolean }>) =>
    request<Presentacion>('PATCH', `/projects/${pid}/presentaciones/${presId}`, body),
  deletePresentacion: (pid: string, presId: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/presentaciones/${presId}`),
  addPresentacionSeccion: (pid: string, presId: string, body: {
    tipo: PresentacionSeccionTipo; orden?: number; titulo?: string; node_id?: string; plano_id?: string;
    bloques?: InformacionParticularBloque[]; report_ids?: string[];
  }) => request<PresentacionSeccion>('POST', `/projects/${pid}/presentaciones/${presId}/secciones`, body),
  copiarSemanaAnteriorPresentacion: (pid: string, presId: string, conFotos: boolean) =>
    request<{ bloques: number; laminas: number; desde: string }>('POST', `/projects/${pid}/presentaciones/${presId}/secciones/copiar-anterior?con_fotos=${conFotos}`),
  revisionPresentacion: (pid: string, presId: string) =>
    request<{ items: { nivel: 'error' | 'aviso'; seccion: string; mensaje: string }[]; ok: boolean }>('GET', `/projects/${pid}/presentaciones/${presId}/revision`),
  getPortadaPresentacion: (pid: string, presId: string) =>
    request<PortadaPresentacion>('GET', `/projects/${pid}/presentaciones/${presId}/portada`),
  agregarEstacionesPresentacion: (pid: string, presId: string) =>
    request<{ agregadas: number }>('POST', `/projects/${pid}/presentaciones/${presId}/secciones/estaciones`),
  updatePresentacionSeccion: (pid: string, presId: string, secId: string, body: Partial<{
    orden: number; titulo: string; node_id: string; plano_id: string; report_ids: string[];
  }>) => request<PresentacionSeccion>('PATCH', `/projects/${pid}/presentaciones/${presId}/secciones/${secId}`, body),
  deletePresentacionSeccion: (pid: string, presId: string, secId: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/presentaciones/${presId}/secciones/${secId}`),
  updateInformacionParticular: (pid: string, presId: string, secId: string, bloques: InformacionParticularBloque[]) =>
    request<PresentacionSeccion>('PATCH', `/projects/${pid}/presentaciones/${presId}/secciones/${secId}/informacion-particular`, { bloques }),
  getLevantamientosEstaciones: (pid: string) => request<{ filas: LevantamientoEstacion[] }>('GET', `/projects/${pid}/levantamientos-estaciones`),
  setLevantamientosEstaciones: (pid: string, filas: LevantamientoEstacion[]) =>
    request<{ filas: LevantamientoEstacion[] }>('PUT', `/projects/${pid}/levantamientos-estaciones`, { filas }),
  listFotosSemanaPresentacion: (pid: string, presId: string, nodeId?: string | null) =>
    request<FotoSemanaItem[]>('GET', `/projects/${pid}/presentaciones/${presId}/fotos-semana${nodeId ? `?node_id=${encodeURIComponent(nodeId)}` : ''}`),
  listReportesSemanaPresentacion: (pid: string, presId: string) =>
    request<ReporteSemanaItem[]>('GET', `/projects/${pid}/presentaciones/${presId}/reportes-semana`),
  previewPresentacionModuloAuto: (pid: string, presId: string, tipo: PresentacionSeccionTipoAuto) =>
    request<ModuloAutoOutline[]>('GET', `/projects/${pid}/presentaciones/${presId}/modulo-auto/${tipo}`),
  presentacionExportUrl: (pid: string, presId: string) => `${BASE}/projects/${pid}/presentaciones/${presId}/export.pptx`,
  // Descarga autenticada (el token va en el header; abrir la URL directo daba 401).
  downloadPresentacionPptx: (pid: string, presId: string) =>
    _downloadFile(`${BASE}/projects/${pid}/presentaciones/${presId}/export.pptx`, 'presentacion.pptx', 'Error al descargar la presentación'),

  // === Módulo piloto: Impacto Ambiental ===
  listAmbientalAuditoria: (pid: string) => request<AmbientalAuditoriaItem[]>('GET', `/projects/${pid}/ambiental-auditoria`),
  createAmbientalAuditoria: (pid: string, body: {
    tipo: 'cumplimiento' | 'incumplimiento'; descripcion: string; fecha?: string; notas?: string | null; images?: string[];
    jerarquia?: JerarquiaInforme;
  }) => request<AmbientalAuditoriaItem>('POST', `/projects/${pid}/ambiental-auditoria`, body),

  listInvitations: (pid: string) => request<Invitation[]>('GET', `/projects/${pid}/invitations`),
  createInvitation: (pid: string, body: any) => request<Invitation>('POST', `/projects/${pid}/invitations`, body),
  revokeInvitation: (iid: string) => request<{ ok: boolean }>('DELETE', `/invitations/${iid}`),
  updateTeamMember: (pid: string, uid: string, body: { name?: string; email?: string; puesto?: string; no_control?: string; area_id?: string; es_coord_area?: boolean }) =>
    request<User>('PATCH', `/projects/${pid}/team/${uid}`, body),
  removeTeamMember: (pid: string, uid: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/team/${uid}`),
  resetTeamMemberPassword: (pid: string, uid: string) =>
    request<{ ok: boolean; temp_password: string }>('POST', `/projects/${pid}/team/${uid}/reset_password`),

  // ---- Carga masiva de invitaciones por Excel ------------------------------
  downloadInvitationsBulkPlantilla: async (pid: string): Promise<{ blob: Blob; filename: string }> => {
    const tok = await getToken();
    const res = await fetch(`${BASE}/projects/${pid}/invitations/bulk_import/plantilla.xlsx`, {
      method: 'GET',
      headers: tok ? { Authorization: `Bearer ${tok}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, await _downloadErrorMessage(res, 'Error al descargar la plantilla'));
    const cd = res.headers.get('Content-Disposition') || '';
    const m = cd.match(/filename="?([^"]+)"?/);
    return { blob: await res.blob(), filename: (m && m[1]) || 'plantilla_invitaciones_dirac.xlsx' };
  },
  invitationsBulkValidate: async (
    pid: string,
    file: { uri: string; name: string; mimeType?: string | null },
  ): Promise<InvitationBulkValidateResponse> => {
    if (!file || !file.uri) throw new ApiError(0, 'Archivo o URI no proporcionado');
    const isWeb = Platform.OS === 'web';
    const fileName = file.name || 'invitaciones.xlsx';
    const mime = file.mimeType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const url = `${BASE}/projects/${pid}/invitations/bulk_import/validate`;

    if (!isWeb) {
      return nativeMultipartUpload<InvitationBulkValidateResponse>(url, file.uri, fileName, mime, 'invitaciones_bulk');
    }
    const form = new FormData();
    const resBlob = await fetch(file.uri);
    const blob = await resBlob.blob();
    try {
      const f = new File([blob], fileName, { type: mime });
      form.append('file', f);
    } catch {
      form.append('file', blob, fileName);
    }
    const headers = await authHeader();
    const res = await fetch(url, { method: 'POST', headers, body: form as any });
    const text = await res.text();
    const data = text ? safeJson(text) : null;
    if (!res.ok) {
      const msg = (data && (data as any).detail) || `HTTP ${res.status}`;
      throw new ApiError(res.status, mensajeDeError(msg));
    }
    return data as InvitationBulkValidateResponse;
  },
  invitationsBulkCommit: (pid: string, rows: InvitationBulkRow[]) =>
    request<InvitationBulkCommitResult>('POST', `/projects/${pid}/invitations/bulk_import/commit`, { rows }),

  getReportTemplates: (tipoObra?: Exclude<TipoObra, 'legado'>) =>
    request<ReportTemplate[]>('GET', `/report-templates${tipoObra ? `?tipo_obra=${encodeURIComponent(tipoObra)}` : ''}`),
  listTiposObra: () => request<TipoObraInfo[]>('GET', '/tipos_obra'),
  listPlantillasEtapasPoste: () => request<PlantillaEtapasPoste[]>('GET', '/etapas_poste/plantillas'),
  aplicarPlantillaEtapasPoste: (pid: string, plantilla: string) =>
    request<Project>('POST', `/projects/${pid}/etapas_poste/aplicar-plantilla`, { plantilla }),
  createReportTemplate: (body: { code: string; name: string; category: string; fields: ReportTemplateField[] }) =>
    request<ReportTemplate>('POST', '/report-templates', body),
  updateReportTemplate: (tid: string, body: { name?: string; category?: string; fields?: ReportTemplateField[] }) =>
    request<ReportTemplate>('PUT', `/report-templates/${tid}`, body),
  deleteReportTemplate: (tid: string) => request<{ ok: boolean }>('DELETE', `/report-templates/${tid}`),

  createReport: async (body: any): Promise<Report> => {
    // [OFFLINE 2026-08-07] Los especialistas capturan en obra, donde a
    // menudo no hay senal. `client_id` es la clave de idempotencia: se manda
    // siempre (tanto en el envio inmediato como en el reintento desde la
    // cola) para que el backend pueda deduplicar si un reintento en realidad
    // ya habia llegado a insertarse.
    // `captured_at` se fija AQUI (antes de encolar), no al hacer flush: si no
    // hay senal, el reporte puede tardar horas en sincronizarse, y sin esto
    // el backend le pondria como fecha la de sincronizacion en vez de la de
    // captura real -- haciendo que "desaparezca" del informe Diario del dia
    // en que de verdad se capturo.
    const payload = {
      ...body,
      client_id: body.client_id || generateClientId(),
      captured_at: body.captured_at || new Date().toISOString(),
    };

    if (!(await isLikelyOnline())) {
      const q = await enqueueReport(payload);
      return { ...payload, id: `local-${q.client_id}`, created_at: q.created_at, _queued: true } as Report;
    }
    try {
      return await request<Report>('POST', '/reports', payload);
    } catch (e: any) {
      if (!(e instanceof ApiError)) {
        // Error de red crudo (no ApiError -> el servidor nunca respondio):
        // se encola en vez de perder el reporte y sus fotos.
        const q = await enqueueReport(payload);
        return { ...payload, id: `local-${q.client_id}`, created_at: q.created_at, _queued: true } as Report;
      }
      throw e; // ApiError real (400/403/404/422/500...): igual que antes.
    }
  },
  // Edición completa del reporte por su autor (hasta 8 h después de capturarlo).
  // Sin cola offline: editar exige conexión para no pisar la versión del servidor.
  updateReport: (rid: string, body: any) => request<Report>('PUT', `/reports/${rid}`, body),
  // Envíos de un reporte a los módulos (Seguridad, Calidad, Ambiental).
  getReportEnvios: (rid: string) => request<any[]>('GET', `/reports/${rid}/envios`),
  updateReportCaptions: (rid: string, photo_captions: string[]) =>
    request<Report>('PATCH', `/reports/${rid}/captions`, { photo_captions }),
  // `severidad` es una lista: el reporte puede pertenecer a varios informes
  // a la vez (p.ej. ["diario", "urgente"] = Diario + Mensual).
  updateReportSeverity: (rid: string, severidad: string[]) =>
    request<Report>('PATCH', `/reports/${rid}/severity`, { severidad }),
  updateReportGravedad: (rid: string, gravedad: 'verde' | 'amarillo' | 'rojo') =>
    request<Report>('PATCH', `/reports/${rid}/gravedad`, { gravedad }),
  // Un semáforo por actividad, en el orden en que se guardaron.
  updateActividadesGravedad: (rid: string, gravedades: ('verde' | 'amarillo' | 'rojo')[]) =>
    request<Report>('PATCH', `/reports/${rid}/actividades-gravedad`, { gravedades }),
  // Edita las actividades (lista completa con su semáforo) y/o las observaciones de un reporte.
  updateReportContenido: (rid: string, body: { actividades_items?: ActividadItem[]; observaciones?: string }) =>
    request<Report>('PATCH', `/reports/${rid}/contenido`, body),
  updateWorkforceEntry: (rid: string, field: 'personnel' | 'equipment', index: number, value: string | null) =>
    request<Report>('PATCH', `/reports/${rid}/workforce-entry`, { field, index, value }),
  nodeHistory: (pid: string, nid: string) =>
    request<{
      node_id: string;
      measurement_type: string | null;
      has_previous: boolean;
      last_report: null | any;
    }>('GET', `/projects/${pid}/nodes/${nid}/history`),
  listReports: (pid: string) => request<Report[]>('GET', `/projects/${pid}/reports`),
  feed: (
    pid: string,
    range: 'today' | 'week' | 'month' | 'all' = 'today',
    limit = 50,
    q?: string,
    opts?: FeedOptions,
  ) => {
    const params = new URLSearchParams({ range, limit: String(limit) });
    if (q && q.trim()) params.set('q', q.trim());
    if (opts?.skip) params.set('skip', String(opts.skip));
    if (opts?.node) params.set('node', opts.node);
    if (opts?.area) params.set('area', opts.area);
    if (opts?.date) params.set('date', opts.date);
    if (opts?.since) params.set('since', opts.since);
    return request<FeedResponse>('GET', `/projects/${pid}/reports/feed?${params.toString()}`);
  },
  getReport: (rid: string) => request<Report>('GET', `/reports/${rid}`),

  // Resumen ejecutivo generado por el backend (endpoint /ai_summary, via
  // emergentintegrations + EMERGENT_LLM_KEY del servidor). No requiere ni
  // expone ninguna API key en el cliente — evita el problema de variables
  // EXPO_PUBLIC_* que no se empaquetan en builds nativos de EAS, y de
  // llamar a un proveedor de IA directo desde el telefono con una key/modelo
  // que puede quedar invalido sin que el cliente se entere.
  aiSummary: (pid: string, periodo: 'diario' | 'semanal' | 'mensual' = 'diario') =>
    request<{ summary: string; reports_count: number; period_hours: number; generated_at: string }>(
      'POST', `/projects/${pid}/ai_summary?periodo=${periodo}`,
    ),

  // ---- Dirac APM (contrato, avances, estimaciones) ----------------------
  // Solo responde con datos si el proyecto es el del contrato de Dirac ({ aplica: false } si no).
  diracProyecto: (pid: string, refresh = false) =>
    request<{ aplica: boolean; datos?: any; analisis?: any }>('GET', `/projects/${pid}/dirac${refresh ? '?refresh=true' : ''}`),
  diracDatosContrato: (pid: string) =>
    request<{ aplica: boolean; supervision?: Record<string, string> }>('GET', `/projects/${pid}/dirac/datos-contrato`),
  diracConfig: (pid: string) => request<any>('GET', `/projects/${pid}/dirac/config`),
  diracConfigGuardar: (pid: string, body: { url?: string; avisos_numeros?: string[]; avisos_activo?: boolean }) =>
    request<any>('PUT', `/projects/${pid}/dirac/config`, body),
  diracSincronizar: (pid: string) =>
    request<{ ok: boolean; eventos: number; avisos: number; enviados: number; semaforo: string }>('POST', `/projects/${pid}/dirac/sincronizar`),


  // Informe diario por ingeniero (corte 18:30 + resumen IA).
  informeDiarioMio: (pid: string, fecha?: string) =>
    request<InformeDiario | null>('GET', `/projects/${pid}/informe_diario/mio${fecha ? `?fecha=${fecha}` : ''}`),
  informeDiarioPendientes: (pid: string) =>
    request<{ id: string; fecha: string; reportes_count: number }[]>('GET', `/projects/${pid}/informe_diario/pendientes`),
  informeDiarioDetalle: (pid: string, iid: string) =>
    request<InformeDiario>('GET', `/projects/${pid}/informe_diario/${iid}`),
  /** Corrige el texto del informe (resumen y, por reporte de campo, actividades, fuerza de trabajo, etc.). */
  informeDiarioEditar: (pid: string, iid: string, body: {
    resumen_general?: string;
    bloques?: {
      report_id: string; resumen_ia?: string; actividades?: string[]; fuerza_trabajo?: string; equipo?: string; observaciones?: string;
      /** Descripción de cada foto (por `idx`); no agrega ni quita fotos. */
      fotos?: { idx: number; caption: string }[];
    }[];
  }) => request<InformeDiario>('PATCH', `/projects/${pid}/informe_diario/${iid}`, body),
  informeDiarioConfirmar: (pid: string, iid: string, comentario?: string) =>
    request<InformeDiario>('POST', `/projects/${pid}/informe_diario/${iid}/confirmar`, { comentario: comentario ?? null }),
  informesDiariosCumplimiento: (pid: string, fecha?: string) =>
    request<{ fecha: string; informes: Omit<InformeDiario, 'bloques'>[]; clave: string; clave_sugerida: string }>('GET', `/projects/${pid}/informes_diarios${fecha ? `?fecha=${fecha}` : ''}`),
  informeDiarioGuardarClave: (pid: string, clave: string) =>
    request<{ clave: string }>('PUT', `/projects/${pid}/informe_diario/clave`, { clave }),

  listAnnouncements: (pid: string) => request<Announcement[]>('GET', `/projects/${pid}/announcements`),
  createAnnouncement: (pid: string, payload: any) => request<Announcement>('POST', `/projects/${pid}/announcements`, payload),
  updateAnnouncement: (aid: string, payload: any) => request<Announcement>('PATCH', `/announcements/${aid}`, payload),
  deleteAnnouncement: (aid: string) => request<{ ok: boolean }>('DELETE', `/announcements/${aid}`),

  listMessages: (pid: string, params: any = {}) => {
    const qs = new URLSearchParams();
    if (params.since) qs.set('since', params.since);
    if (params.before) qs.set('before', params.before);
    qs.set('limit', String(params.limit ?? 100));
    return request<Message[]>('GET', `/projects/${pid}/messages?${qs.toString()}`);
  },
  sendMessage: (pid: string, text: string) => request<Message>('POST', `/projects/${pid}/messages`, { text }),
  deleteMessage: (mid: string) => request<{ ok: boolean }>('DELETE', `/messages/${mid}`),

  listChannels: (pid: string) => request<Channel[]>('GET', `/projects/${pid}/channels`),
  getChannel: (cid: string) => request<Channel>('GET', `/channels/${cid}`),
  listChannelMessages: (cid: string, params: any = {}) => {
    const qs = new URLSearchParams();
    if (params.since) qs.set('since', params.since);
    if (params.before) qs.set('before', params.before);
    qs.set('limit', String(params.limit ?? 100));
    return request<Message[]>('GET', `/channels/${cid}/messages?${qs.toString()}`);
  },
  sendChannelMessage: (cid: string, text: string) => request<Message>('POST', `/channels/${cid}/messages`, { text }),
  createDirectChannel: (pid: string, target_user_id: string) => request<Channel>('POST', `/projects/${pid}/channels/direct`, { target_user_id }),
  /** `soloMiembros`: solo quien pertenece al proyecto (selector de responsables de minutas). */
  listProjectMembers: (pid: string, opts?: { soloMiembros?: boolean }) =>
    request<User[]>('GET', `/projects/${pid}/members${opts?.soloMiembros ? '?solo_miembros=1' : ''}`),

  /** Cuántos reportes exportaría un PDF/Word/PPTX con estos filtros (R-03). */
  countExportReports: (pid: string, period: string, opts?: { area_id?: string; scope?: string; period_type?: string }) => {
    const qs = new URLSearchParams({ period });
    if (opts?.area_id) qs.set('area_id', opts.area_id);
    if (opts?.scope) qs.set('scope', opts.scope);
    if (opts?.period_type) qs.set('period_type', opts.period_type);
    return request<{ reportes: number; reportes_fuerza_trabajo: number; periodo: string; inicio: string; fin: string }>(
      'GET', `/projects/${pid}/export/reports/count?${qs.toString()}`,
    );
  },
  exportReportsXlsxUrl: (pid: string) => `${BASE}/projects/${pid}/export/reports.xlsx`,
  downloadReportsXlsx: async (pid: string): Promise<{ blob: Blob; filename: string }> => {
    const tok = await getToken();
    const res = await fetch(`${BASE}/projects/${pid}/export/reports.xlsx`, {
      method: 'GET',
      headers: tok ? { Authorization: `Bearer ${tok}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, await _downloadErrorMessage(res, 'Error al descargar XLSX'));
    const cd = res.headers.get('Content-Disposition') || '';
    const m = cd.match(/filename="?([^"]+)"?/);
    return { blob: await res.blob(), filename: (m && m[1]) || 'reportes.xlsx' };
  },

  downloadReportsPdf: async (pid: string, period: string, opts?: any): Promise<{ blob: Blob; filename: string }> => {
    const tok = await getToken();
    const qs = new URLSearchParams({ period });
    if (opts?.area_id) qs.set('area_id', opts.area_id);
    if (opts?.scope) qs.set('scope', opts.scope);
    if (opts?.period_type) qs.set('period_type', opts.period_type);
    const res = await fetch(`${BASE}/projects/${pid}/export/reports.pdf?${qs.toString()}`, {
      method: 'GET',
      headers: tok ? { Authorization: `Bearer ${tok}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, await _downloadErrorMessage(res, 'Error al descargar PDF'));
    const cd = res.headers.get('Content-Disposition') || '';
    const m = cd.match(/filename="?([^"]+)"?/);
    return { blob: await res.blob(), filename: (m && m[1]) || `reporte_${period}.pdf` };
  },

  downloadReportsDocx: async (pid: string, period: string, opts?: any): Promise<{ blob: Blob; filename: string }> => {
    const tok = await getToken();
    const qs = new URLSearchParams({ period });
    if (opts?.area_id) qs.set('area_id', opts.area_id);
    if (opts?.scope) qs.set('scope', opts.scope);
    if (opts?.period_type) qs.set('period_type', opts.period_type);
    const res = await fetch(`${BASE}/projects/${pid}/export/reports.docx?${qs.toString()}`, {
      method: 'GET',
      headers: tok ? { Authorization: `Bearer ${tok}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, await _downloadErrorMessage(res, 'Error al descargar DOCX'));
    const cd = res.headers.get('Content-Disposition') || '';
    const m = cd.match(/filename="?([^"]+)"?/);
    return { blob: await res.blob(), filename: (m && m[1]) || `reporte_${period}.docx` };
  },

  /** Word de UNA foto de un reporte (logo DIRAC, foto grande e info completa). */
  downloadReportPhotoDocx: async (rid: string, idx: number): Promise<{ blob: Blob; filename: string }> => {
    const tok = await getToken();
    const res = await fetch(`${BASE}/reports/${rid}/photo/${idx}/export.docx`, {
      method: 'GET',
      headers: tok ? { Authorization: `Bearer ${tok}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, await _downloadErrorMessage(res, 'Error al descargar el Word de la foto'));
    const cd = res.headers.get('Content-Disposition') || '';
    const m = cd.match(/filename="?([^"]+)"?/);
    return { blob: await res.blob(), filename: (m && m[1]) || `foto_${idx + 1}.docx` };
  },

  downloadReportsFotosDocx: async (pid: string, period: string, opts?: any): Promise<{ blob: Blob; filename: string }> => {
    const tok = await getToken();
    const qs = new URLSearchParams({ period });
    if (opts?.area_id) qs.set('area_id', opts.area_id);
    if (opts?.scope) qs.set('scope', opts.scope);
    if (opts?.period_type) qs.set('period_type', opts.period_type);
    const res = await fetch(`${BASE}/projects/${pid}/export/reports_fotos.docx?${qs.toString()}`, {
      method: 'GET',
      headers: tok ? { Authorization: `Bearer ${tok}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, await _downloadErrorMessage(res, 'Error al descargar Word con fotos'));
    const cd = res.headers.get('Content-Disposition') || '';
    const m = cd.match(/filename="?([^"]+)"?/);
    return { blob: await res.blob(), filename: (m && m[1]) || `fotos_${period}.docx` };
  },

  downloadReportsPptx: async (pid: string, period: string, opts?: any): Promise<{ blob: Blob; filename: string }> => {
    const tok = await getToken();
    const qs = new URLSearchParams({ period });
    if (opts?.area_id) qs.set('area_id', opts.area_id);
    if (opts?.scope) qs.set('scope', opts.scope);
    if (opts?.period_type) qs.set('period_type', opts.period_type);
    const res = await fetch(`${BASE}/projects/${pid}/export/reports.pptx?${qs.toString()}`, {
      method: 'GET',
      headers: tok ? { Authorization: `Bearer ${tok}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, await _downloadErrorMessage(res, 'Error al descargar PPTX'));
    const cd = res.headers.get('Content-Disposition') || '';
    const m = cd.match(/filename="?([^"]+)"?/);
    return { blob: await res.blob(), filename: (m && m[1]) || `reporte_${period}.pptx` };
  },

  informeSupervisionEstado: (pid: string, mes?: string) =>
    request<InformeSupervisionEstado>('GET', `/projects/${pid}/informe-supervision/estado${mes ? `?mes=${mes}` : ''}`),
  downloadInformeSupervision: async (pid: string, mes: string, numero?: string): Promise<{ blob: Blob; filename: string }> => {
    const tok = await getToken();
    const qs = new URLSearchParams({ mes });
    if (numero?.trim()) qs.set('numero', numero.trim());
    const res = await fetch(`${BASE}/projects/${pid}/export/informe-supervision.pptx?${qs.toString()}`, {
      method: 'GET',
      headers: tok ? { Authorization: `Bearer ${tok}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, await _downloadErrorMessage(res, 'Error al descargar el informe'));
    const cd = res.headers.get('Content-Disposition') || '';
    const m = cd.match(/filename="?([^"]+)"?/);
    return { blob: await res.blob(), filename: (m && m[1]) || `informe_supervision_${mes}.pptx` };
  },

  listEvents: (pid: string, range: string = 'upcoming', limit = 500, mine = false, desde?: string, hasta?: string) =>
    request<ProjectEvent[]>('GET', `/projects/${pid}/events?range=${range}&limit=${limit}${mine ? '&mine=1' : ''}${desde ? `&desde=${desde}` : ''}${hasta ? `&hasta=${hasta}` : ''}`),
  createEvent: (pid: string, payload: any) => request<ProjectEvent>('POST', `/projects/${pid}/events`, payload),
  updateEvent: (eid: string, payload: any) => request<ProjectEvent>('PATCH', `/events/${eid}`, payload),
  deleteEvent: (eid: string) => request<{ ok: boolean }>('DELETE', `/events/${eid}`),
  deleteReport: (rid: string) => request<{ ok: boolean }>('DELETE', `/reports/${rid}`),

  listProjectUsers: (pid: string) => request<User[]>('GET', `/projects/${pid}/users`),

  listDailyGoals: (pid: string) => request<DailyGoal[]>('GET', `/projects/${pid}/daily_goals`),
  createDailyGoal: (pid: string, text: string) => request<DailyGoal>('POST', `/projects/${pid}/daily_goals`, { text }),
  updateDailyGoal: (pid: string, gid: string, payload: any) => request<DailyGoal>('PATCH', `/projects/${pid}/daily_goals/${gid}`, payload),
  deleteDailyGoal: (pid: string, gid: string) => request<{ ok: boolean }>('DELETE', `/projects/${pid}/daily_goals/${gid}`),

  listMinutas: (pid: string, opts: any = {}) => {
    const qs = new URLSearchParams();
    if (opts.status) qs.set('status', opts.status);
    if (opts.mine) qs.set('mine', '1');
    if (opts.q && opts.q.trim()) qs.set('q', opts.q.trim());
    if (opts.area_ids && opts.area_ids.length) qs.set('area_ids', opts.area_ids.join(','));
    if (opts.ubicacion_ids && opts.ubicacion_ids.length) qs.set('ubicacion_ids', opts.ubicacion_ids.join(','));
    if (opts.tipo && opts.tipo !== 'all') qs.set('tipo', opts.tipo);
    const suffix = qs.toString();
    return request<Minuta[]>('GET', `/projects/${pid}/minutas${suffix ? `?${suffix}` : ''}`);
  },
  createMinuta: (pid: string, payload: any) => request<Minuta>('POST', `/projects/${pid}/minutas`, payload),
  getMinuta: (mid: string) => request<Minuta>('GET', `/minutas/${mid}`),
  toggleAcuerdo: (mid: string, aid: string, estado: boolean) =>
    request<Minuta>('PATCH', `/minutas/${mid}/acuerdos/${aid}`, { estado }),
  deleteMinuta: (mid: string) => request<{ ok: boolean }>('DELETE', `/minutas/${mid}`),
  minutasBadge: (pid: string) => request<MinutaBadge>('GET', `/projects/${pid}/minutas/badge`),

  uploadMinutaPdf: async (
    mid: string,
    file: { uri: string; name: string; mimeType?: string | null },
  ): Promise<Minuta> => {
    if (!file || !file.uri) {
      throw new ApiError(0, 'Archivo o URI no proporcionado');
    }
    const isWeb = Platform.OS === 'web';
    const fileName = file.name || 'minuta.pdf';
    const mime = file.mimeType || 'application/pdf';
    const url = `${BASE}/minutas/${mid}/pdf`;

    if (!isWeb) {
      return nativeMultipartUpload<Minuta>(url, file.uri, fileName, mime, 'minuta_pdf');
    }

    const form = new FormData();
    const resBlob = await fetch(file.uri);
    const blob = await resBlob.blob();
    try {
      const f = new File([blob], fileName, { type: mime });
      form.append('file', f);
    } catch {
      form.append('file', blob, fileName);
    }
    const headers = await authHeader();
    const res = await fetch(url, { method: 'POST', headers, body: form as any });
    const text = await res.text();
    const data = text ? safeJson(text) : null;
    if (!res.ok) {
      const msg = (data && (data as any).detail) || `HTTP ${res.status}`;
      throw new ApiError(res.status, mensajeDeError(msg));
    }
    return data as Minuta;
  },

  downloadMinutaPdf: async (mid: string, fallbackFilename?: string): Promise<{ blob: Blob; filename: string; mime?: string }> => {
    const headers = await authHeader();
    const url = `${BASE}/minutas/${mid}/pdf`;
    const res = await fetch(url, { method: 'GET', headers });
    if (!res.ok) {
      throw new ApiError(res.status, `HTTP ${res.status} al descargar el PDF`);
    }
    let filename = fallbackFilename || 'minuta.pdf';
    const cd = res.headers.get('content-disposition') || res.headers.get('Content-Disposition') || '';
    const m = /filename\*?=(?:UTF-8'')?"?([^";\n]+)"?/i.exec(cd);
    if (m && m[1]) {
      try { filename = decodeURIComponent(m[1]); } catch { filename = m[1]; }
    }
    const mime = res.headers.get('content-type') || undefined;
    const blob = await res.blob();
    return { blob, filename, mime: mime || undefined };
  },

  deleteMinutaPdf: (mid: string) => request<Minuta>('DELETE', `/minutas/${mid}/pdf`),

  // ---- Catálogo de Conceptos ------------------------------------------------
  listPartidas: (pid: string, incluirInactivas = false) =>
    request<Partida[]>('GET', `/projects/${pid}/partidas${incluirInactivas ? '?incluir_inactivas=true' : ''}`),
  createPartida: (payload: { project_id: string; clave: string; nombre: string; orden?: number; partida_padre_id?: string | null; contrato?: ContratoFin }) =>
    request<Partida>('POST', '/partidas', payload),
  updatePartida: (id: string, payload: { clave?: string; nombre?: string; orden?: number; activo?: boolean; partida_padre_id?: string; quitar_padre?: boolean; contrato?: ContratoFin }) =>
    request<Partida>('PATCH', `/partidas/${id}`, payload),
  deletePartida: (id: string) =>
    request<{ ok: boolean; partidas_borradas: number; conceptos_borrados: number }>('DELETE', `/partidas/${id}`),

  listConceptos: (partidaId: string, incluirInactivos = false) =>
    request<Concepto[]>('GET', `/partidas/${partidaId}/conceptos${incluirInactivos ? '?incluir_inactivos=true' : ''}`),
  createConcepto: (payload: {
    partida_id: string; clave: string; descripcion: string; unidad: string;
    cantidad: string; precio_unitario: string; meta?: string; periodicidad_meta?: 'DIARIA' | 'SEMANAL' | 'MENSUAL';
    fecha_inicio?: string | null; fecha_fin?: string | null;
    extraordinario?: boolean;
  }) => request<Concepto>('POST', '/conceptos', payload),
  updateConcepto: (id: string, payload: Partial<{
    clave: string; descripcion: string; unidad: string; cantidad: string;
    precio_unitario: string; meta: string; periodicidad_meta: 'DIARIA' | 'SEMANAL' | 'MENSUAL'; activo: boolean;
  }>) => request<Concepto>('PATCH', `/conceptos/${id}`, payload),
  deleteConcepto: (id: string) => request<{ ok: boolean }>('DELETE', `/conceptos/${id}`),
  conceptoBitacora: (conceptoId: string) => request<BitacoraCambio[]>('GET', `/conceptos/${conceptoId}/bitacora`),

  searchConceptos: (pid: string, opts: { q?: string; unidad?: string; limit?: number } = {}) => {
    const qs = new URLSearchParams();
    if (opts.q && opts.q.trim()) qs.set('q', opts.q.trim());
    if (opts.unidad) qs.set('unidad', opts.unidad);
    if (opts.limit) qs.set('limit', String(opts.limit));
    const suffix = qs.toString();
    return request<ConceptoSearchResult[]>('GET', `/projects/${pid}/conceptos/search${suffix ? `?${suffix}` : ''}`);
  },

  // ---- Actividades Generales ----------------------------------------------
  listActividadesGenerales: (
    pid: string,
    opts: { area_id?: string; desde?: string; hasta?: string; incluir_ocultas?: boolean } = {},
  ) => {
    const qs = new URLSearchParams();
    if (opts.area_id) qs.set('area_id', opts.area_id);
    if (opts.desde) qs.set('desde', opts.desde);
    if (opts.hasta) qs.set('hasta', opts.hasta);
    if (opts.incluir_ocultas) qs.set('incluir_ocultas', 'true');
    const suffix = qs.toString();
    return request<ActividadCurada[]>('GET', `/projects/${pid}/actividades_generales${suffix ? `?${suffix}` : ''}`);
  },
  // Genera con IA un resumen de ~2 líneas por ubicación para el periodo/área
  // dados y lo guarda como actividades de nivel General (reemplaza los
  // resúmenes IA previos del mismo periodo que no se hayan editado/ocultado).
  resumenIaActividadesUbicacion: (
    pid: string,
    opts: { area_id?: string; desde?: string; hasta?: string } = {},
  ) => {
    const qs = new URLSearchParams();
    if (opts.area_id) qs.set('area_id', opts.area_id);
    if (opts.desde) qs.set('desde', opts.desde);
    if (opts.hasta) qs.set('hasta', opts.hasta);
    const suffix = qs.toString();
    return request<{ creadas: number; conservadas: number; generated_at: string }>(
      'POST', `/projects/${pid}/actividades_generales/resumen_ia${suffix ? `?${suffix}` : ''}`,
    );
  },
  createActividadGeneral: (pid: string, payload: {
    area_id: string; nivel: NivelActividad; node_id?: string | null; texto: string;
  }) => request<ActividadCurada>('POST', `/projects/${pid}/actividades_generales`, payload),
  updateActividadGeneral: (pid: string, aid: string, payload: Partial<{
    texto_editado: string | null; oculta: boolean; orden: number;
  }>) => request<ActividadCurada>('PATCH', `/projects/${pid}/actividades_generales/${encodeURIComponent(aid)}`, payload),
  revertActividadGeneral: (pid: string, aid: string) =>
    request<ActividadCurada>('POST', `/projects/${pid}/actividades_generales/${encodeURIComponent(aid)}/revertir`),
  moveActividadGeneral: (pid: string, aid: string, payload: { nivel: NivelActividad; node_id?: string | null }) =>
    request<ActividadCurada>('POST', `/projects/${pid}/actividades_generales/${encodeURIComponent(aid)}/mover`, payload),

  // Sesión de importación sin terminar (si existe) de este usuario en este
  // proyecto — el modal la consulta al abrirse para ofrecer "Continuar" o
  // "Empezar de nuevo". null si no hay ninguna pendiente.
  importCatalogoSesionPendiente: (pid: string) =>
    request<SesionPendiente | null>('GET', `/projects/${pid}/conceptos/import/pendiente`),
  // "Empezar de nuevo": borra explícitamente la sesión anterior.
  importCatalogoDescartarSesion: (pid: string, importId: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/conceptos/import/${importId}`),

  // Paso 1 del wizard de importación: sube el archivo (multipart, mismo
  // patrón que uploadProjectTemplate — nativeMultipartUpload en nativo,
  // FormData+fetch en web).
  importCatalogoUploadSheets: async (
    pid: string,
    file: { uri: string; name: string; mimeType?: string | null },
  ): Promise<ImportSheetsResponse> => {
    if (!file || !file.uri) throw new ApiError(0, 'Archivo o URI no proporcionado');
    const isWeb = Platform.OS === 'web';
    const fileName = file.name || 'catalogo.xlsx';
    const mime = file.mimeType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const url = `${BASE}/projects/${pid}/conceptos/import/sheets`;

    if (!isWeb) {
      return nativeMultipartUpload<ImportSheetsResponse>(url, file.uri, fileName, mime, 'import_catalogo');
    }
    const form = new FormData();
    const resBlob = await fetch(file.uri);
    const blob = await resBlob.blob();
    try {
      const f = new File([blob], fileName, { type: mime });
      form.append('file', f);
    } catch {
      form.append('file', blob, fileName);
    }
    const headers = await authHeader();
    const res = await fetch(url, { method: 'POST', headers, body: form as any });
    const text = await res.text();
    const data = text ? safeJson(text) : null;
    if (!res.ok) {
      const msg = (data && (data as any).detail) || `HTTP ${res.status}`;
      throw new ApiError(res.status, mensajeDeError(msg));
    }
    return data as ImportSheetsResponse;
  },
  // Paso 2 (lectura ligera, sin validar): encabezados + mapeo propuesto + muestra de filas de la hoja elegida.
  // header_row_index es opcional: si no se manda, el backend propone una fila
  // automáticamente (y de todos modos regresa preview_rows para corregirla).
  importCatalogoHeaders: (importId: string, sheet?: string, headerRowIndex?: number) => {
    const qs = new URLSearchParams();
    if (sheet) qs.set('sheet', sheet);
    if (headerRowIndex !== undefined) qs.set('header_row_index', String(headerRowIndex));
    const suffix = qs.toString();
    return request<ImportHeadersResponse>('GET', `/conceptos/import/${importId}/headers${suffix ? `?${suffix}` : ''}`);
  },
  // Paso 3: valida TODAS las filas una sola vez. Volver a llamar (ej. al
  // cambiar la convención, o "aplicar esta interpretación a todas las
  // filas ambiguas") re-valida el archivo completo desde cero.
  importCatalogoValidate: (pid: string, importId: string, payload: {
    sheet: string; header_row_index?: number; mapping: ImportMapping; partida_id?: string; convencion?: ConvencionDecimal;
  }) => request<ImportValidateResult>('POST', `/projects/${pid}/conceptos/import/${importId}/validate`, payload),
  // Vista previa paginada del resultado ya validado — no procesa nada.
  importCatalogoPreview: (importId: string, opts: { page?: number; page_size?: number } = {}) => {
    const qs = new URLSearchParams();
    if (opts.page) qs.set('page', String(opts.page));
    if (opts.page_size) qs.set('page_size', String(opts.page_size));
    const suffix = qs.toString();
    return request<ImportPreviewResponse>('GET', `/conceptos/import/${importId}/preview${suffix ? `?${suffix}` : ''}`);
  },
  // 3.b — corrección en línea de una fila (o descartarla). Para número
  // ambiguo, el usuario elige una de las dos lecturas ya calculadas
  // (fila.problemas_activos[].lectura_miles / lectura_decimal), nunca
  // teclea el número de nuevo.
  importCatalogoCorrectRow: (importId: string, fila: number, payload: {
    cantidad?: string; precio_unitario?: string; unidad?: string; descartar?: boolean;
  }) => request<{ fila: ImportFila; resumen: ImportResumen }>('PUT', `/conceptos/import/${importId}/rows/${fila}`, payload),
  // Revierte una fila a su valor original de validated_rows (deshace la corrección).
  importCatalogoRevertRow: (importId: string, fila: number) =>
    request<{ fila: ImportFila; resumen: ImportResumen }>('DELETE', `/conceptos/import/${importId}/rows/${fila}`),
  // Opción por archivo: qué hacer con claves que ya existen en el proyecto.
  importCatalogoSetDuplicadosAccion: (importId: string, accion: 'omitir' | 'actualizar') =>
    request<{ duplicados_accion: string }>('PUT', `/conceptos/import/${importId}/duplicados-accion`, { accion }),
  // Paso 4: aplica el resultado ya validado + las correcciones. Sin body:
  // todo lo necesario ya quedó confirmado en la sesión de staging.
  importCatalogoCommit: (pid: string, importId: string) =>
    request<ImportCommitResult>('POST', `/projects/${pid}/conceptos/import/${importId}/commit`),

  // ---- Importador Maestro de Control de Obra (Etapa EVM) --------------------
  // Mismo patrón que importCatalogo* de arriba, colección/endpoints propios
  // (no interfiere con el wizard legado mientras coexistan).
  importEvmUploadSheets: async (
    pid: string,
    file: { uri: string; name: string; mimeType?: string | null },
  ): Promise<ImportSheetsResponse> => {
    if (!file || !file.uri) throw new ApiError(0, 'Archivo o URI no proporcionado');
    const isWeb = Platform.OS === 'web';
    const fileName = file.name || 'control_obra.xlsx';
    const mime = file.mimeType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const url = `${BASE}/projects/${pid}/conceptos/import_evm/sheets`;

    if (!isWeb) {
      return nativeMultipartUpload<ImportSheetsResponse>(url, file.uri, fileName, mime, 'import_evm');
    }
    const form = new FormData();
    const resBlob = await fetch(file.uri);
    const blob = await resBlob.blob();
    try {
      const f = new File([blob], fileName, { type: mime });
      form.append('file', f);
    } catch {
      form.append('file', blob, fileName);
    }
    const headers = await authHeader();
    const res = await fetch(url, { method: 'POST', headers, body: form as any });
    const text = await res.text();
    const data = text ? safeJson(text) : null;
    if (!res.ok) {
      const msg = (data && (data as any).detail) || `HTTP ${res.status}`;
      throw new ApiError(res.status, mensajeDeError(msg));
    }
    return data as ImportSheetsResponse;
  },
  importEvmHeaders: (importId: string, sheet?: string, headerRowIndex?: number) => {
    const qs = new URLSearchParams();
    if (sheet) qs.set('sheet', sheet);
    if (headerRowIndex !== undefined) qs.set('header_row_index', String(headerRowIndex));
    const suffix = qs.toString();
    return request<ImportHeadersResponse>('GET', `/conceptos/import_evm/${importId}/headers${suffix ? `?${suffix}` : ''}`);
  },
  importEvmValidate: (pid: string, importId: string, payload: {
    sheet: string; header_row_index?: number; mapping: ImportMappingEvm; partida_id?: string; convencion?: ConvencionDecimal;
  }) => request<ImportValidateEvmResult>('POST', `/projects/${pid}/conceptos/import_evm/${importId}/validate`, payload),
  importEvmPreview: (importId: string, opts: { page?: number; page_size?: number } = {}) => {
    const qs = new URLSearchParams();
    if (opts.page) qs.set('page', String(opts.page));
    if (opts.page_size) qs.set('page_size', String(opts.page_size));
    const suffix = qs.toString();
    return request<ImportPreviewEvmResponse>('GET', `/conceptos/import_evm/${importId}/preview${suffix ? `?${suffix}` : ''}`);
  },
  importEvmCorrectRow: (importId: string, fila: number, payload: {
    meta_cantidad?: string; importe_total_editable?: string; fecha_inicio?: string; fecha_fin?: string; descartar?: boolean;
  }) => request<{ fila: ImportFilaEvm; resumen: ImportResumen }>('PUT', `/conceptos/import_evm/${importId}/rows/${fila}`, payload),
  importEvmSetDuplicadosAccion: (importId: string, accion: 'omitir' | 'actualizar') =>
    request<{ duplicados_accion: string }>('PUT', `/conceptos/import_evm/${importId}/duplicados-accion`, { accion }),
  importEvmDescartarSesion: (pid: string, importId: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/conceptos/import_evm/${importId}`),
  importEvmCommit: (pid: string, importId: string) =>
    request<ImportCommitEvmResult>('POST', `/projects/${pid}/conceptos/import_evm/${importId}/commit`),
  downloadImportEvmPlantilla: async (): Promise<{ blob: Blob; filename: string }> => {
    const tok = await getToken();
    const res = await fetch(`${BASE}/conceptos/import_evm/plantilla.xlsx`, {
      method: 'GET',
      headers: tok ? { Authorization: `Bearer ${tok}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, await _downloadErrorMessage(res, 'Error al descargar la plantilla'));
    const cd = res.headers.get('Content-Disposition') || '';
    const m = cd.match(/filename="?([^"]+)"?/);
    return { blob: await res.blob(), filename: (m && m[1]) || 'plantilla_catalogo_conceptos.xlsx' };
  },

  // ---- Programa desglosado — mismo wizard, segundo destino -----------------
  programaImportSesionPendiente: (pid: string) =>
    request<ProgramaSesionPendiente | null>('GET', `/projects/${pid}/programa/import/pendiente`),
  programaImportDescartarSesion: (pid: string, importId: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${pid}/programa/import/${importId}`),
  programaImportUploadSheets: async (
    pid: string,
    file: { uri: string; name: string; mimeType?: string | null },
  ): Promise<ImportSheetsResponse> => {
    if (!file || !file.uri) throw new ApiError(0, 'Archivo o URI no proporcionado');
    const isWeb = Platform.OS === 'web';
    const fileName = file.name || 'programa.xlsx';
    const mime = file.mimeType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const url = `${BASE}/projects/${pid}/programa/import/sheets`;

    if (!isWeb) {
      return nativeMultipartUpload<ImportSheetsResponse>(url, file.uri, fileName, mime, 'import_programa');
    }
    const form = new FormData();
    const resBlob = await fetch(file.uri);
    const blob = await resBlob.blob();
    try {
      const f = new File([blob], fileName, { type: mime });
      form.append('file', f);
    } catch {
      form.append('file', blob, fileName);
    }
    const headers = await authHeader();
    const res = await fetch(url, { method: 'POST', headers, body: form as any });
    const text = await res.text();
    const data = text ? safeJson(text) : null;
    if (!res.ok) {
      const msg = (data && (data as any).detail) || `HTTP ${res.status}`;
      throw new ApiError(res.status, mensajeDeError(msg));
    }
    return data as ImportSheetsResponse;
  },
  programaImportHeaders: (importId: string, sheet?: string, headerRowIndex?: number) => {
    const qs = new URLSearchParams();
    if (sheet) qs.set('sheet', sheet);
    if (headerRowIndex !== undefined) qs.set('header_row_index', String(headerRowIndex));
    const suffix = qs.toString();
    return request<ProgramaImportHeadersResponse>('GET', `/programa/import/${importId}/headers${suffix ? `?${suffix}` : ''}`);
  },
  programaImportValidate: (pid: string, importId: string, payload: {
    sheet: string; header_row_index?: number; mapping: ProgramaImportMapping; convencion?: ConvencionDecimal; etiqueta?: string;
  }) => request<ProgramaImportValidateResult>('POST', `/projects/${pid}/programa/import/${importId}/validate`, payload),
  programaImportPreview: (importId: string, opts: { page?: number; page_size?: number } = {}) => {
    const qs = new URLSearchParams();
    if (opts.page) qs.set('page', String(opts.page));
    if (opts.page_size) qs.set('page_size', String(opts.page_size));
    const suffix = qs.toString();
    return request<ProgramaImportPreviewResponse>('GET', `/programa/import/${importId}/preview${suffix ? `?${suffix}` : ''}`);
  },
  // Única corrección posible en este wizard: descartar una fila (no crea ni
  // edita conceptos, solo adjunta una distribución a uno existente).
  programaImportCorrectRow: (importId: string, fila: number, descartar: boolean) =>
    request<{ fila: ProgramaImportFila; resumen: ProgramaImportResumen }>('PUT', `/programa/import/${importId}/rows/${fila}`, { descartar }),
  programaImportCommit: (pid: string, importId: string) =>
    request<ProgramaImportCommitResult>('POST', `/projects/${pid}/programa/import/${importId}/commit`),
  programaListVersiones: (pid: string) =>
    request<ProgramaVersion[]>('GET', `/projects/${pid}/programa/versiones`),

  // "Registrar avance" es de uso diario en campo — mismo criterio offline-first
  // que createReport: si no hay señal (o el POST falla por error de red crudo),
  // se encola en avanceQueue.ts en vez de perder la captura.
  createAvance: async (payload: {
    concepto_id: string; fecha: string; cantidad_ejecutada: string;
    nodo_id?: string; reporte_id?: string; fotos?: string[]; photo_captions?: string[]; client_id?: string;
    tipo?: 'normal' | 'ajuste'; motivo?: string;
  }): Promise<RegistroAvance> => {
    const finalPayload = { ...payload, client_id: payload.client_id || generateAvanceClientId() };
    const localEcho = (createdAt: string): RegistroAvance => ({
      id: `local-${finalPayload.client_id}`,
      concepto_id: finalPayload.concepto_id,
      project_id: '',
      fecha: finalPayload.fecha,
      cantidad_ejecutada: finalPayload.cantidad_ejecutada,
      nodo_id: finalPayload.nodo_id ?? null,
      reporte_id: finalPayload.reporte_id ?? null,
      fotos: finalPayload.fotos || [],
      photo_captions: finalPayload.photo_captions || [],
      capturado_por: '',
      creado_en: createdAt,
      sincronizado: false,
      tipo: finalPayload.tipo ?? 'normal',
      motivo: finalPayload.motivo ?? null,
    });

    if (!(await isAvanceLikelyOnline())) {
      const q = await enqueueAvance(finalPayload);
      return localEcho(q.created_at);
    }
    try {
      return await request<RegistroAvance>('POST', '/avances', finalPayload);
    } catch (e: any) {
      if (!(e instanceof ApiError)) {
        const q = await enqueueAvance(finalPayload);
        return localEcho(q.created_at);
      }
      throw e;
    }
  },
  updateAvance: (id: string, payload: Partial<{ cantidad_ejecutada: string; fotos: string[]; photo_captions: string[] }>) =>
    request<RegistroAvance>('PATCH', `/avances/${id}`, payload),
  deleteAvance: (id: string) => request<{ ok: boolean }>('DELETE', `/avances/${id}`),
  listAvances: (pid: string, opts: { desde?: string; hasta?: string; partida_id?: string; concepto_id?: string } = {}) => {
    const qs = new URLSearchParams();
    if (opts.desde) qs.set('desde', opts.desde);
    if (opts.hasta) qs.set('hasta', opts.hasta);
    if (opts.partida_id) qs.set('partida_id', opts.partida_id);
    if (opts.concepto_id) qs.set('concepto_id', opts.concepto_id);
    const suffix = qs.toString();
    return request<RegistroAvance[]>('GET', `/projects/${pid}/avances${suffix ? `?${suffix}` : ''}`);
  },
  avancesResumen: (pid: string, opts: { desde?: string; hasta?: string; partida_id?: string; concepto_id?: string } = {}) => {
    const qs = new URLSearchParams();
    if (opts.desde) qs.set('desde', opts.desde);
    if (opts.hasta) qs.set('hasta', opts.hasta);
    if (opts.partida_id) qs.set('partida_id', opts.partida_id);
    if (opts.concepto_id) qs.set('concepto_id', opts.concepto_id);
    const suffix = qs.toString();
    return request<AvancesResumen>('GET', `/projects/${pid}/avances/resumen${suffix ? `?${suffix}` : ''}`);
  },

  // ---- Análisis de Periodos EVM (Valor Ganado) / Dashboard -----------------
  // `contrato` (obra | supervision): el backend asume obra si no se manda.
  analisisPeriodo: (pid: string, start: string, end: string, contrato: ContratoFin = 'obra') =>
    request<AnalisisPeriodo>('GET', `/projects/${pid}/analisis_periodo?start=${start}&end=${end}&contrato=${contrato}`),
  /** Mismo análisis, con la ventana que resuelve el servidor (la misma función que usa la Presentación).
   * `fecha` es la fecha de corte (defecto: hoy en la zona del proyecto). */
  analisisPeriodoPorPeriodo: (pid: string, periodo: PeriodoFinanciero, fecha?: string, contrato: ContratoFin = 'obra') =>
    request<AnalisisPeriodo>(
      'GET',
      `/projects/${pid}/analisis_periodo?periodo=${periodo}${fecha ? `&fecha=${fecha}` : ''}&contrato=${contrato}`,
    ),
  analisisPeriodoCurvaS: (pid: string, contrato: ContratoFin = 'obra') =>
    request<CurvaS>('GET', `/projects/${pid}/analisis_periodo/curva_s?contrato=${contrato}`),
  analisisPeriodoPresupuestoTotal: (pid: string, contrato: ContratoFin = 'obra') =>
    request<{ project_id: string; presupuesto_total: string }>('GET', `/projects/${pid}/analisis_periodo/presupuesto_total?contrato=${contrato}`),
  migracionCatalogoLista: () => request<MigracionCatalogoItem[]>('GET', '/admin/migraciones/catalogo-jerarquia'),
  migracionCatalogoVistaPrevia: (pid: string) =>
    request<MigracionCatalogoVistaPrevia>('GET', `/admin/migraciones/catalogo-jerarquia/${pid}/vista-previa`),
  migracionCatalogoAplicar: (pid: string) =>
    request<{ ok: boolean; migracion_id: string | null; sin_cambios: boolean; partidas_creadas: number; conceptos_reubicados: number }>(
      'POST', `/admin/migraciones/catalogo-jerarquia/${pid}/aplicar`, { confirm: true },
    ),
  migracionCatalogoRevertir: (pid: string) =>
    request<{ ok: boolean; migracion_id: string; conceptos_restaurados: number; partidas_dadas_de_baja: number }>(
      'POST', `/admin/migraciones/catalogo-jerarquia/${pid}/revertir`, { confirm: true },
    ),
  listExcedentes: (pid: string) => request<Excedente[]>('GET', `/projects/${pid}/excedentes`),
  setExcedenteEstatus: (pid: string, conceptoId: string, body: { estatus: EstatusAutorizacion; referencia?: string; comentario?: string }) =>
    request<Excedente>('PATCH', `/projects/${pid}/excedentes/${conceptoId}`, body),
  setPuExtraordinario: (conceptoId: string, body: { pu_estatus: EstatusAutorizacion; referencia?: string; precio_unitario?: string }) =>
    request<Concepto>('PATCH', `/conceptos/${conceptoId}/pu_estatus`, body),
  analisisPeriodoExcepciones: (pid: string, contrato: ContratoFin = 'obra') =>
    request<ExcepcionEvm[]>('GET', `/projects/${pid}/analisis_periodo/excepciones?contrato=${contrato}`),
  analisisPeriodoActividades: (pid: string, contrato: ContratoFin = 'obra') =>
    request<ActividadesEvm>('GET', `/projects/${pid}/analisis_periodo/actividades?contrato=${contrato}`),

  createGastoReal: (pid: string, payload: { fecha: string; monto: string; concepto_texto: string; concepto_clave?: string }) =>
    request<GastoReal>('POST', `/projects/${pid}/gastos_reales`, payload),
  listGastosReales: (pid: string, opts: { desde?: string; hasta?: string } = {}) => {
    const qs = new URLSearchParams();
    if (opts.desde) qs.set('desde', opts.desde);
    if (opts.hasta) qs.set('hasta', opts.hasta);
    const suffix = qs.toString();
    return request<GastoReal[]>('GET', `/projects/${pid}/gastos_reales${suffix ? `?${suffix}` : ''}`);
  },
  deleteGastoReal: (gastoId: string) => request<{ ok: boolean }>('DELETE', `/gastos_reales/${gastoId}`),

  // Importador masivo de Gasto Real (AC) — plantilla fija Clave/Fecha/Monto/
  // Descripción, un solo request (sin wizard de mapeo/staging, ver
  // server.py import_gastos_reales) pensado para cargar de golpe miles de
  // filas de gasto histórico.
  importGastosReales: async (
    pid: string,
    file: { uri: string; name: string; mimeType?: string | null },
  ): Promise<GastoRealImportResult> => {
    if (!file || !file.uri) throw new ApiError(0, 'Archivo o URI no proporcionado');
    const isWeb = Platform.OS === 'web';
    const fileName = file.name || 'gasto_real.xlsx';
    const mime = file.mimeType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const url = `${BASE}/projects/${pid}/gastos_reales/import`;

    if (!isWeb) {
      return nativeMultipartUpload<GastoRealImportResult>(url, file.uri, fileName, mime, 'gasto_real_import');
    }
    const form = new FormData();
    const resBlob = await fetch(file.uri);
    const blob = await resBlob.blob();
    try {
      const f = new File([blob], fileName, { type: mime });
      form.append('file', f);
    } catch {
      form.append('file', blob, fileName);
    }
    const headers = await authHeader();
    const res = await fetch(url, { method: 'POST', headers, body: form as any });
    const text = await res.text();
    const data = text ? safeJson(text) : null;
    if (!res.ok) {
      const msg = (data && (data as any).detail) || `HTTP ${res.status}`;
      throw new ApiError(res.status, mensajeDeError(msg));
    }
    return data as GastoRealImportResult;
  },
  downloadGastosRealesPlantilla: async (): Promise<{ blob: Blob; filename: string }> => {
    const tok = await getToken();
    const res = await fetch(`${BASE}/gastos_reales/import/plantilla.xlsx`, {
      method: 'GET',
      headers: tok ? { Authorization: `Bearer ${tok}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, await _downloadErrorMessage(res, 'Error al descargar la plantilla'));
    const cd = res.headers.get('Content-Disposition') || '';
    const m = cd.match(/filename="?([^"]+)"?/);
    return { blob: await res.blob(), filename: (m && m[1]) || 'plantilla_gasto_real.xlsx' };
  },

  // Importador masivo de Registro de Avance (EV) — mismo patrón que el de
  // Gasto Real, pero la plantilla SÍ es por proyecto porque el significado
  // de "Cantidad ejecutada" depende de project.modo_avance (ver server.py:
  // import_avances / avances_import_plantilla).
  importAvances: async (
    pid: string,
    file: { uri: string; name: string; mimeType?: string | null },
  ): Promise<RegistroAvanceImportResult> => {
    if (!file || !file.uri) throw new ApiError(0, 'Archivo o URI no proporcionado');
    const isWeb = Platform.OS === 'web';
    const fileName = file.name || 'registro_avance.xlsx';
    const mime = file.mimeType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const url = `${BASE}/projects/${pid}/avances/import`;

    if (!isWeb) {
      return nativeMultipartUpload<RegistroAvanceImportResult>(url, file.uri, fileName, mime, 'avance_import');
    }
    const form = new FormData();
    const resBlob = await fetch(file.uri);
    const blob = await resBlob.blob();
    try {
      const f = new File([blob], fileName, { type: mime });
      form.append('file', f);
    } catch {
      form.append('file', blob, fileName);
    }
    const headers = await authHeader();
    const res = await fetch(url, { method: 'POST', headers, body: form as any });
    const text = await res.text();
    const data = text ? safeJson(text) : null;
    if (!res.ok) {
      const msg = (data && (data as any).detail) || `HTTP ${res.status}`;
      throw new ApiError(res.status, mensajeDeError(msg));
    }
    return data as RegistroAvanceImportResult;
  },
  downloadAvanceImportPlantilla: async (pid: string): Promise<{ blob: Blob; filename: string }> => {
    const tok = await getToken();
    const res = await fetch(`${BASE}/projects/${pid}/avances/import/plantilla.xlsx`, {
      method: 'GET',
      headers: tok ? { Authorization: `Bearer ${tok}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, await _downloadErrorMessage(res, 'Error al descargar la plantilla'));
    const cd = res.headers.get('Content-Disposition') || '';
    const m = cd.match(/filename="?([^"]+)"?/);
    return { blob: await res.blob(), filename: (m && m[1]) || 'plantilla_registro_avance.xlsx' };
  },

  // Informe diario: PDF imprimible de un informe, y compilado de la semana (domingo a sábado) con hoja de firmas.
  downloadInformeDiarioPdf: async (pid: string, iid: string): Promise<{ blob: Blob; filename: string }> => {
    const tok = await getToken();
    const res = await fetch(`${BASE}/projects/${pid}/informe_diario/${iid}/pdf`, {
      method: 'GET',
      headers: tok ? { Authorization: `Bearer ${tok}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, await _downloadErrorMessage(res, 'Error al descargar el PDF'));
    const cd = res.headers.get('Content-Disposition') || '';
    const m = cd.match(/filename="?([^"]+)"?/);
    return { blob: await res.blob(), filename: (m && m[1]) || 'informe_diario.pdf' };
  },

  /** Impresión por día/rango, por área y/o por persona (con portada). Sin `hasta` = un solo día. */
  downloadInformesCompiladoPdf: async (
    pid: string, opts: { desde: string; hasta?: string; areaId?: string; ingenieroId?: string; fotos?: boolean },
  ): Promise<{ blob: Blob; filename: string }> => {
    const tok = await getToken();
    const qs = new URLSearchParams({ desde: opts.desde });
    if (opts.hasta) qs.set('hasta', opts.hasta);
    if (opts.areaId) qs.set('area_id', opts.areaId);
    if (opts.ingenieroId) qs.set('ingeniero_id', opts.ingenieroId);
    if (opts.fotos !== undefined) qs.set('fotos', String(opts.fotos));
    const res = await fetch(`${BASE}/projects/${pid}/informes_diarios/compilado.pdf?${qs.toString()}`, {
      method: 'GET',
      headers: tok ? { Authorization: `Bearer ${tok}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, await _downloadErrorMessage(res, 'Error al descargar los informes'));
    const cd = res.headers.get('Content-Disposition') || '';
    const m = cd.match(/filename="?([^"]+)"?/);
    return { blob: await res.blob(), filename: (m && m[1]) || 'informes_diarios.pdf' };
  },

  downloadInformesSemanaPdf: async (
    pid: string, opts?: { fecha?: string; ingenieroId?: string; areaId?: string; fotos?: boolean },
  ): Promise<{ blob: Blob; filename: string }> => {
    const tok = await getToken();
    const qs = new URLSearchParams();
    if (opts?.fecha) qs.set('fecha', opts.fecha);
    if (opts?.ingenieroId) qs.set('ingeniero_id', opts.ingenieroId);
    if (opts?.areaId) qs.set('area_id', opts.areaId);
    if (opts?.fotos) qs.set('fotos', 'true');
    const res = await fetch(`${BASE}/projects/${pid}/informes_diarios/semana.pdf?${qs.toString()}`, {
      method: 'GET',
      headers: tok ? { Authorization: `Bearer ${tok}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, await _downloadErrorMessage(res, 'Error al descargar el compilado'));
    const cd = res.headers.get('Content-Disposition') || '';
    const m = cd.match(/filename="?([^"]+)"?/);
    return { blob: await res.blob(), filename: (m && m[1]) || 'informes_semana.pdf' };
  },

  downloadCatalogoPdf: async (pid: string): Promise<{ blob: Blob; filename: string }> => {
    const tok = await getToken();
    const res = await fetch(`${BASE}/projects/${pid}/export/catalogo.pdf`, {
      method: 'GET',
      headers: tok ? { Authorization: `Bearer ${tok}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, await _downloadErrorMessage(res, 'Error al descargar PDF'));
    const cd = res.headers.get('Content-Disposition') || '';
    const m = cd.match(/filename="?([^"]+)"?/);
    return { blob: await res.blob(), filename: (m && m[1]) || 'catalogo_conceptos.pdf' };
  },

  downloadAvancePeriodoPdf: async (
    pid: string,
    opts: { desde?: string; hasta?: string; partida_id?: string } = {},
  ): Promise<{ blob: Blob; filename: string }> => {
    const tok = await getToken();
    const qs = new URLSearchParams();
    if (opts.desde) qs.set('desde', opts.desde);
    if (opts.hasta) qs.set('hasta', opts.hasta);
    if (opts.partida_id) qs.set('partida_id', opts.partida_id);
    const suffix = qs.toString();
    const res = await fetch(`${BASE}/projects/${pid}/export/avance_periodo.pdf${suffix ? `?${suffix}` : ''}`, {
      method: 'GET',
      headers: tok ? { Authorization: `Bearer ${tok}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, await _downloadErrorMessage(res, 'Error al descargar PDF'));
    const cd = res.headers.get('Content-Disposition') || '';
    const m = cd.match(/filename="?([^"]+)"?/);
    return { blob: await res.blob(), filename: (m && m[1]) || 'avance_periodo.pdf' };
  },

  downloadAvancePeriodoXlsx: async (
    pid: string,
    opts: { desde?: string; hasta?: string; partida_id?: string } = {},
  ): Promise<{ blob: Blob; filename: string }> => {
    const tok = await getToken();
    const qs = new URLSearchParams();
    if (opts.desde) qs.set('desde', opts.desde);
    if (opts.hasta) qs.set('hasta', opts.hasta);
    if (opts.partida_id) qs.set('partida_id', opts.partida_id);
    const suffix = qs.toString();
    const res = await fetch(`${BASE}/projects/${pid}/export/avance_periodo.xlsx${suffix ? `?${suffix}` : ''}`, {
      method: 'GET',
      headers: tok ? { Authorization: `Bearer ${tok}` } : {},
    });
    if (!res.ok) throw new ApiError(res.status, await _downloadErrorMessage(res, 'Error al descargar Excel'));
    const cd = res.headers.get('Content-Disposition') || '';
    const m = cd.match(/filename="?([^"]+)"?/);
    return { blob: await res.blob(), filename: (m && m[1]) || 'avance_periodo.xlsx' };
  },
};
