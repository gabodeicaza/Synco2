import { conEtapa, etapaDe, sinEtapa } from '../etapaFoto';
import { buildReportShareText } from '../reportText';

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
