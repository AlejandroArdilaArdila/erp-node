import { describe, expect, it, vi } from 'vitest';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { leerPrimeraHojaXlsx } from '@erp/shared';
import { RetencionesCargueService } from './retenciones-cargue.service.js';

const actor = { id: 7, entity: 1 } as UsuarioAutenticado;
const csv = (texto: string) => ({
  originalname: 'certificados.csv',
  buffer: Buffer.from(texto, 'utf8'),
  size: texto.length,
});

function crear(registrados: string[] = []) {
  const insertados: unknown[] = [];
  const repositorio = {
    terceroPorNit: vi.fn(async (nit: string) =>
      nit === '900123456' ? { id: 5, nombre: 'Cliente' } : null,
    ),
    ciudadPorCodigo: vi.fn(async (c: string) => (c === '05001' ? 11 : null)),
    ciudadesPorPrefijo: vi.fn(async () => [
      { id: 11, ciudad: 'Medellín', depto: 'Antioquia' },
      { id: 20, ciudad: 'Barbosa', depto: 'Antioquia' },
      { id: 21, ciudad: 'Barbosa', depto: 'Santander' },
    ]),
    ciudades: vi.fn(async (ids: number[]) => new Map(ids.map((i) => [i, `Ciudad ${i}`]))),
    certificadoRepetido: vi.fn(async (_e: number, c: { numero: string }) =>
      registrados.includes(c.numero),
    ),
    insertarCertificado: vi.fn(
      async (_tx: unknown, _e: number, d: unknown, _u: number, _a: string, origen: string) => {
        insertados.push({ ...(d as object), origen });
        return insertados.length;
      },
    ),
  };
  const transacciones = {
    ejecutarConBloqueo: vi.fn(async (_c: string, fn: (tx: unknown) => unknown) => fn({ tx: 1 })),
  };
  const s = new RetencionesCargueService(repositorio as never, transacciones as never, {
    ahora: () => new Date(2026, 11, 7, 9, 0, 0),
  });
  return { s, repositorio, transacciones, insertados };
}

const ARCHIVO = [
  'NIT;Tipo;Municipio;Desde;Hasta;Base;Valor retenido;Número del certificado;Fecha de expedición',
  '900.123.456-7;Renta;;2026-01-01;2026-12-31;10.000.000;250.000,50;CR-1;2027-03-15',
  '900123456;ReteICA;Barbosa (Santander);01/01/2026;31/12/2026;;70000;CR-2;',
  '900123456;ReteICA;Barbosa;2026-01-01;2026-12-31;;70000;CR-3;',
  '111;IVA;;2026-01-01;2026-02-28;;10;;',
  '900123456;IVA;;2026-03-01;2026-02-28;-5;0;;32/13/2027',
  '900123456;Renta;;2026-01-01;2026-12-31;10.000.000;250.000,50;CR-1;2027-03-15',
  '900123456;IVA;;2026-01-01;2026-02-28;;10;VIEJO;',
].join('\n');

describe('RetencionesCargueService.cargar', () => {
  it('vista previa: estado por fila, sin guardar', async () => {
    const { s, insertados } = crear(['VIEJO']);
    const r = await s.cargar(actor, csv(ARCHIVO), false);
    expect(r.filas.map((f) => [f.fila, f.estado, f.mensaje])).toEqual([
      [2, 'ok', ''],
      [3, 'ok', ''],
      [4, 'error', expect.stringMatching(/varios municipios/)],
      [5, 'error', 'NIT sin tercero'],
      [
        6,
        'error',
        'periodo (desde / hasta) no válido; valor retenido debe ser mayor que cero; base no válida; fecha de expedición no válida',
      ],
      [7, 'duplicado', 'repetido en el archivo'],
      [8, 'duplicado', 'ya está registrado'],
    ]);
    expect(r.filas[0]).toMatchObject({
      base: '10000000.00',
      valor: '250000.50',
      tercero: 'Cliente',
    });
    expect(r.filas[1]).toMatchObject({
      idCiudad: 21,
      municipio: 'Ciudad 21',
      fechaDesde: '2026-01-01',
    });
    expect(r).toMatchObject({ ok: 2, error: 3, duplicado: 2, guardados: 0 });
    expect(insertados).toHaveLength(0);
  });

  it('confirmar guarda las filas sin error bajo candado y vuelve a mirar repetidos', async () => {
    const { s, insertados, transacciones, repositorio } = crear();
    const r = await s.cargar(actor, csv(ARCHIVO), true);
    expect(transacciones.ejecutarConBloqueo).toHaveBeenCalledWith(
      'retenciones-certificados-cargue',
      expect.any(Function),
    );
    expect(repositorio.certificadoRepetido).toHaveBeenCalledWith(1, expect.anything(), { tx: 1 });
    expect(r.guardados).toBe(3);
    expect(insertados[0]).toEqual({
      idTercero: 5,
      tipo: 'renta',
      idCiudad: null,
      fechaDesde: '2026-01-01',
      fechaHasta: '2026-12-31',
      base: '10000000.00',
      valor: '250000.50',
      numero: 'CR-1',
      fechaExpedicion: '2027-03-15',
      fechaRecibido: null,
      nota: null,
      origen: 'excel',
    });
  });

  it('archivo sin encabezado o ilegible', async () => {
    const { s } = crear();
    await expect(s.cargar(actor, csv('a;b\n1;2'), false)).rejects.toMatchObject({
      response: { error: expect.stringMatching(/encabezado/) as unknown },
    });
    await expect(s.cargar(actor, undefined, false)).rejects.toMatchObject({
      response: { error: expect.stringMatching(/Elija el archivo/) as unknown },
    });
  });

  it('la plantilla trae los encabezados que reconoce el cargue', () => {
    const { s } = crear();
    const filas = leerPrimeraHojaXlsx(s.plantilla());
    expect(filas[0]).toEqual([
      'NIT',
      'Tipo',
      'Municipio',
      'Desde',
      'Hasta',
      'Base',
      'Valor retenido',
      'Número del certificado',
      'Fecha de expedición',
      'Fecha de recibido',
      'Nota',
    ]);
    expect(filas).toHaveLength(4);
  });
});
