import { EdadesService, mesesHastaCorte, semanasProyeccion } from './edades.service.js';

function crear(ahora = new Date(2026, 11, 5, 10, 0, 0)) {
  const repositorio = {
    porDocumento: vi.fn(async () => ({ filas: [], total: 0, totales: {} })),
    porTercero: vi.fn(async () => ({ filas: [], total: 0, totales: {} })),
    proyeccion: vi.fn(async () => ({ filas: [], total: 0, totales: {} })),
    datosTercero: vi.fn(async () => ({
      id: 7,
      nombre: 'ACME',
      identificacion: '900',
      telefono: null,
      correo: null,
      direccion: null,
      ciudad: null,
      codigoCondicionPago: '30D',
      condicionPago: '30 days',
      codigoMedioPago: 'NEQ',
      medioPago: 'Nequi',
      cupo: null,
    })),
    resumenTercero: vi.fn(async () => null),
    pagosTercero: vi.fn(async () => [
      { codigoMedio: 'LIQ', medio: 'Cash', valor: '10.00' },
      { codigoMedio: 'DAV', medio: 'Daviplata', valor: '5.00' },
    ]),
    mensualTercero: vi.fn(
      async () => new Map([['2026-11', { facturado: '100.00', notas: '0.00', pagado: '40.00' }]]),
    ),
  };
  const servicio = new EdadesService(repositorio as never, { ahora: () => ahora });
  return { servicio, repositorio };
}

describe('EdadesService', () => {
  it('sin fecha de corte: hoy en hora local; Corrige Dolibarr: no en UTC (date() de PHP sin TZ)', async () => {
    // 5 de diciembre a las 21:30 en Bogotá = 6 de diciembre en UTC.
    const { servicio, repositorio } = crear(new Date(2026, 11, 5, 21, 30, 0));
    const r = await servicio.porDocumento('clientes', 2, {});
    expect(r.corte).toBe('2026-12-05');
    expect(repositorio.porDocumento).toHaveBeenCalledWith(
      'clientes',
      { corte: '2026-12-05', historico: false, entity: 2 },
      { desde: 0, cantidad: 50, orden: null, filtros: [] },
      undefined,
    );
  });

  it('corte en el pasado reconstruye (histórico); hoy, vacío o futuro no', async () => {
    const { servicio, repositorio } = crear();
    const corte = (fechaCorte: string) =>
      servicio.porDocumento('proveedores', 1, { parametros: { fechaCorte, tercero: 9 } });
    await corte('2026-12-04');
    expect(repositorio.porDocumento).toHaveBeenLastCalledWith(
      'proveedores',
      { corte: '2026-12-04', historico: true, entity: 1 },
      expect.anything(),
      9,
    );
    for (const [f, esperado] of [
      ['2026-12-05', '2026-12-05'],
      ['', '2026-12-05'],
      ['2027-01-31', '2027-01-31'],
    ]) {
      await corte(f);
      expect(repositorio.porDocumento).toHaveBeenLastCalledWith(
        'proveedores',
        { corte: esperado, historico: false, entity: 1 },
        expect.anything(),
        9,
      );
    }
  });

  it('Corrige Dolibarr: una fecha de corte inválida es 400 (antes se tomaba hoy en silencio)', async () => {
    const { servicio } = crear();
    for (const fechaCorte of ['2026-02-30', '05/12/2026', 'hoy']) {
      await expect(
        servicio.porTercero('clientes', 1, { parametros: { fechaCorte } }),
      ).rejects.toMatchObject({ status: 400 });
    }
    await expect(
      servicio.proyeccion('clientes', 1, { parametros: { tercero: 3 } }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      servicio.porDocumento('clientes', 1, { orden: { campo: 'inexistente' } }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('proyección: rangos de las 8 semanas desde el corte', async () => {
    const { servicio } = crear();
    const r = await servicio.proyeccion('clientes', 1, {
      parametros: { fechaCorte: '2026-12-28' },
    });
    expect(r.semanas.semana1).toEqual({ desde: '2026-12-28', hasta: '2027-01-03' });
    expect(r.semanas.semana8).toEqual({ desde: '2027-02-15', hasta: '2027-02-21' });
    expect(Object.keys(semanasProyeccion('2026-01-01'))).toHaveLength(8);
  });

  it('meses de la ficha: los 12 que terminan en el del corte', () => {
    expect(mesesHastaCorte('2026-12-05')).toEqual([
      '2026-01',
      '2026-02',
      '2026-03',
      '2026-04',
      '2026-05',
      '2026-06',
      '2026-07',
      '2026-08',
      '2026-09',
      '2026-10',
      '2026-11',
      '2026-12',
    ]);
    expect(mesesHastaCorte('2026-03-31')[0]).toBe('2025-04');
  });

  it('ficha: traduce condición y medio como Dolibarr (es_CO) y llena los 12 meses', async () => {
    const { servicio, repositorio } = crear();
    const r = await servicio.ficha('clientes', 1, 7, '2026-12-05');
    expect(r.tercero.condicionPago).toBe('30 dias');
    expect(r.tercero.medioPago).toBe('Nequi');
    expect(r.pagos.map((p) => p.medio)).toEqual(['Efectivo', 'Daviplata']);
    expect(r.mensual).toHaveLength(12);
    expect(r.mensual[10]).toEqual({
      mes: '2026-11',
      facturado: '100.00',
      notas: '0.00',
      pagado: '40.00',
    });
    expect(r.mensual[11]).toEqual({
      mes: '2026-12',
      facturado: '0.00',
      notas: '0.00',
      pagado: '0.00',
    });
    expect(repositorio.mensualTercero).toHaveBeenCalledWith(
      'clientes',
      { corte: '2026-12-05', historico: false, entity: 1 },
      7,
      '2026-01-01',
    );
  });

  it('ficha: tercero inexistente → 404; sin tercero → 400', async () => {
    const { servicio, repositorio } = crear();
    repositorio.datosTercero.mockResolvedValueOnce(null as never);
    await expect(servicio.ficha('proveedores', 1, 99)).rejects.toMatchObject({
      status: 404,
      response: { error: 'Tercero no encontrado.' },
    });
    await expect(servicio.ficha('proveedores', 1, 0)).rejects.toMatchObject({
      status: 400,
      response: { error: 'Falta el tercero.' },
    });
    await expect(servicio.ficha('proveedores', 1, 5, '2026-13-01')).rejects.toMatchObject({
      status: 400,
    });
  });
});
