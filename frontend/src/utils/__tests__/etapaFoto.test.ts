import { conEtapa, esAreaSeguridad, etapaDe, sinEtapa } from '../etapaFoto';
import { buildReportShareText } from '../reportText';

describe('esAreaSeguridad', () => {
  const proyecto = { modulos_areas: { seguridad_higiene: 'a1' } };

  it('reconoce al área dueña del módulo o con Seguridad en el nombre', () => {
    expect(esAreaSeguridad(proyecto, 'a1', 'HSE')).toBe(true);
    expect(esAreaSeguridad(null, 'a2', 'Seguridad e Higiene')).toBe(true);
  });

  it('no la muestra a otras áreas ni a quien no tiene área', () => {
    expect(esAreaSeguridad(proyecto, 'a2', 'Calidad')).toBe(false);
    expect(esAreaSeguridad(proyecto, null, null)).toBe(false);
  });
});

describe('control correctivo', () => {
  it('guarda y quita la etapa sin perder lo escrito', () => {
    expect(conEtapa('', 'ANTES')).toBe('ANTES');
    expect(conEtapa('cable expuesto ', 'DESPUÉS')).toBe('DESPUÉS: cable expuesto ');
    expect(etapaDe('DESPUÉS: x')).toBe('DESPUÉS');
    expect(sinEtapa('ANTES: x ')).toBe('x ');
    expect(sinEtapa('ANTES')).toBe('');
  });

  it('no confunde una descripción normal con una etapa', () => {
    expect(etapaDe('Antes del colado')).toBeNull();
    expect(etapaDe('ANTESALA')).toBeNull();
  });

  it('titula la actividad en el texto del reporte', () => {
    const txt = buildReportShareText({ actividades_items: [{ texto: 'se colocó barandal', gravedad: 'verde', correctivo: true }] } as any);
    expect(txt).toContain('🟢 Control correctivo: se colocó barandal');
  });
});
