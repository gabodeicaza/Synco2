import { destinosPermitidos, enviosParaPayload, errorDeEnvios, nuevoEnvio, repartirEnvios } from '@/src/utils/envioModulos';

const project = {
  modulos: { reportes_diarios: { seguridad_higiene: true, control_calidad: true } },
  modulos_areas: { seguridad_higiene: 'a-seg', control_calidad: 'a-cal' },
};

describe('envioModulos', () => {
  it('cada área ve solo sus destinos; la coordinación ve los encendidos', () => {
    const keys = (user: any) => destinosPermitidos(project, user).map((d) => d.key);
    expect(keys({ role: 'especialista', area_id: 'a-seg' })).toEqual(['seguridad']);
    expect(keys({ role: 'especialista', area_id: 'otra' })).toEqual([]);
    expect(keys({ role: 'especialista' })).toEqual([]);
    expect(keys({ role: 'coordinador_general' })).toEqual(['seguridad', 'control_calidad']);
  });

  it('exige el tipo de accidente y arma el cuerpo con el texto de la actividad', () => {
    const envio = nuevoEnvio('seguridad');
    expect(errorDeEnvios([{ texto: 'Caída', envios: [envio] }])).toMatch(/tipo de accidente/);
    envio.datos.tipo_registro = 'incidente';
    expect(errorDeEnvios([{ texto: 'Caída', envios: [envio] }])).toBeNull();
    expect(enviosParaPayload([{ texto: ' Caída ', envios: [envio] }], 'semanal')).toEqual([
      { uid: envio.uid, destino: 'seguridad', texto: 'Caída', datos: { tipo_registro: 'incidente' }, jerarquia: 'semanal' },
    ]);
  });

  it('al editar regresa cada envío a su actividad', () => {
    const items = repartirEnvios<{ texto: string; envios?: any[] }>(
      [{ texto: 'a' }, { texto: 'b' }],
      [{ uid: '1', destino: 'seguridad', texto: 'b', estado: 'creado' }],
    );
    expect(items[0].envios).toEqual([]);
    expect(items[1].envios?.[0]).toMatchObject({ uid: '1', enviado: true });
  });
});
