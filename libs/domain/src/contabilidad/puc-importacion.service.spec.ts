import { crearXlsx, leerPrimeraHojaXlsx } from '@erp/shared';
import { describe, expect, it, vi } from 'vitest';
import { ENCABEZADOS_COMPLETO } from './puc-importacion.reglas.js';
import { PucImportacionService } from './puc-importacion.service.js';

const actor = { id: 7, entity: 1 } as never;
const cuenta = (codigo: string) => ({
  id: Number(codigo),
  codigo,
  nombre: `C ${codigo}`,
  idTipo: 1,
  idGrupo: 5,
  idClasificacion: 2,
  tipo: null,
  grupo: null,
  manejaTercero: 0,
  inflacion: 0,
  monedaExtranjera: 0,
  impuesto: null,
  idTercero: null,
  base: 0,
  porcentaje: 0,
  oculto: 0,
  estado: 1,
  conceptoAutorretencion: null,
});

function servicio(enUso = new Map<string, string[]>()) {
  const plan = new Map([
    ['1', cuenta('1')],
    ['11', cuenta('11')],
    ['1105', cuenta('1105')],
  ]);
  const repo = {
    cuentas: vi.fn((codigos: string[] | null) =>
      Promise.resolve(new Map([...plan].filter(([c]) => codigos === null || codigos.includes(c)))),
    ),
    idsCatalogos: vi.fn(() =>
      Promise.resolve({ tipos: new Set([1]), grupos: new Set([5]), clasificaciones: new Set([2]) }),
    ),
    tercerosExistentes: vi.fn(() => Promise.resolve(new Set<number>())),
    codigosEnUso: vi.fn(() => Promise.resolve(enUso)),
    resumenPlan: vi.fn(() => Promise.resolve({ total: 3, activas: 3, ocultas: 0, huella: '1' })),
    idsPorCodigo: vi.fn(() =>
      Promise.resolve([...plan.values()].map((c) => ({ id: c.id, codigo: c.codigo }))),
    ),
    reemplazar: vi.fn(),
    borrar: vi.fn(),
    insertar: vi.fn(() => Promise.resolve(99)),
    insertarVarias: vi.fn(),
    actualizar: vi.fn(),
    auditoria: vi.fn(),
  };
  const puc = { ficha: vi.fn(() => Promise.resolve(null)), porCodigo: vi.fn() };
  const tx = { ejecutar: (f: (t: unknown) => unknown) => f({}) };
  const s = new PucImportacionService(repo as never, puc as never, tx as never, {
    ahora: () => new Date('2026-12-07T10:00:00'),
  });
  return { s, repo };
}

const archivoCompleto = (codigos: string[]) => {
  const buffer = crearXlsx([
    {
      nombre: 'PUC',
      filas: [
        { celdas: ENCABEZADOS_COMPLETO.map((v) => ({ v })) },
        ...codigos.map((c) => ({
          celdas: [
            'Integros365',
            c,
            `C ${c}`,
            '',
            '5',
            '1',
            '2',
            '0',
            '0',
            '0',
            '0',
            '',
            '',
            '0',
            '0',
          ].map((v) => ({ v })),
        })),
      ],
    },
  ]);
  return { originalname: 'puc.xlsx', buffer, size: buffer.length };
};

describe('PucImportacionService', () => {
  it('plantilla completa con los 15 encabezados de integros', () => {
    const filas = leerPrimeraHojaXlsx(servicio().s.plantilla('completo'));
    expect(filas[0]).toEqual(ENCABEZADOS_COMPLETO);
  });

  it('el reemplazo pide confirmación', async () => {
    await expect(
      servicio().s.reemplazar(actor, archivoCompleto(['1']), undefined),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('Corrige integros: no deja sin cuenta lo que usa el sistema', async () => {
    const { s, repo } = servicio(new Map([['1105', ['movimientos contables']]]));
    await expect(s.reemplazar(actor, archivoCompleto(['1', '11']), '1')).rejects.toMatchObject({
      status: 409,
    });
    expect(repo.borrar).not.toHaveBeenCalled();
  });

  it('Corrige integros: conserva el rowid de las que siguen y borra las que no vienen', async () => {
    const { s, repo } = servicio();
    const r = await s.reemplazar(actor, archivoCompleto(['1', '11', '12']), 'true');
    expect(r.cargados).toBe(3);
    expect(repo.reemplazar).toHaveBeenCalledTimes(2);
    expect(repo.borrar).toHaveBeenCalledWith({}, [1105]);
    expect(repo.insertarVarias).toHaveBeenCalledWith({}, [
      expect.objectContaining({ codigo: '12' }),
    ]);
  });

  it('auxiliares: un padre a crear que no cuelga del inmediato es 400', async () => {
    await expect(
      servicio().s.importar(actor, {
        modo: 'auxiliares',
        filas: [{ fila: 2, codigo: '11059901', nombre: 'X' }],
        padresCrear: [
          { codigo: '110599', nombre: 'SIN 1105 99' },
          { codigo: '11059901', nombre: 'Y' },
        ],
      }),
    ).resolves.toBeDefined();
    await expect(
      servicio().s.importar(actor, {
        modo: 'auxiliares',
        filas: [{ fila: 2, codigo: '11209901', nombre: 'X' }],
        padresCrear: [{ codigo: '112099', nombre: 'SALTA 1120' }],
      }),
    ).rejects.toMatchObject({ status: 400 });
  });
});
