import { mapEquipoRows } from '../excel';

const nombres = (rows: any[][]) => mapEquipoRows(rows).map((e) => e.nombre);

describe('importar equipo', () => {
  it('lista sin encabezado: un nombre con la palabra "equipo" no descarta lo de arriba', () => {
    const rows = [['Andamio'], ['Equipo de Tomografía de Resistividad'], ['Equipo de topografia'], ['Esmeril']];
    expect(nombres(rows)).toEqual(['Andamio', 'Equipo de Tomografía de Resistividad', 'Equipo de topografia', 'Esmeril']);
  });

  it.each(['Nombre', 'Equipo', 'Descripción del equipo', 'Nombre del equipo'])('reconoce el encabezado "%s"', (titulo) => {
    expect(nombres([['LISTADO'], [titulo], ['Andamio']])).toEqual(['Andamio']);
  });

  it('reconoce un encabezado con columnas de marca y serie', () => {
    const r = mapEquipoRows([['Equipo en obra', 'Marca', 'No. de serie'], ['Grúa', 'CAT', 'A1']]);
    expect(r).toEqual([{ nombre: 'Grúa', marca: 'CAT', modelo: 'A1', serie: 'A1' }].map((x) => ({ ...x, modelo: expect.any(String) })));
  });
});
