import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { ConstantesService } from '@erp/domain/configuracion';
import type { RegistrosContablesRepositorio } from './registros-contables.repositorio.js';
import { anioFiscal, RegistrosContablesService } from './registros-contables.service.js';

const fila = (tipoTercero: number, tercero: string | null) => ({
  id: 1,
  cuenta: '110505',
  nombreCuenta: 'CAJA',
  tipo: 'customer_invoice',
  tipoTercero,
  idTercero: null,
  tercero,
  documento: 'FV1',
  idDocumento: 1,
  tipoAmarre: null,
  documentoAmarre: null,
  idDocumentoAmarre: null,
  fecha: '2026-01-01',
  descripcion: null,
  centroCostos: null,
  debito: '10.00',
  credito: '0.00',
});

function crear(filas = [fila(0, null), fila(2, 'Proveedor')]) {
  const repo = {
    movimientos: vi.fn().mockResolvedValue({
      filas,
      total: filas.length,
      totales: { debito: '20.00', credito: '0.00' },
    }),
    porCuenta: vi
      .fn()
      .mockResolvedValue({ filas: [], total: 0, totales: { debito: '0', credito: '0' } }),
    anios: vi.fn().mockResolvedValue([2025]),
  };
  const constantes = {
    valores: vi.fn().mockResolvedValue(new Map([['MAIN_INFO_SOCIETE_NOM', 'Mi empresa']])),
  };
  const s = new RegistrosContablesService(
    repo as unknown as RegistrosContablesRepositorio,
    constantes as unknown as ConstantesService,
  );
  return { s, repo };
}

describe('anioFiscal', () => {
  it('por defecto el año actual en hora local', () => {
    expect(anioFiscal(undefined, new Date(2026, 11, 31, 23, 0))).toBe(2026);
  });
  it('rechaza valores que no son año', () => {
    expect(() => anioFiscal('20x6')).toThrow(BadRequestException);
    expect(anioFiscal('2025')).toBe(2025);
  });
});

describe('RegistrosContablesService', () => {
  it('pone el nombre de la empresa en los movimientos sin tercero', async () => {
    const { s } = crear();
    const r = await s.movimientos('2026', undefined, {});
    expect(r.filas.map((f) => f.tercero)).toEqual(['Mi empresa', 'Proveedor']);
  });

  it('filtra por cuenta y rechaza cuentas que no son números', async () => {
    const { s, repo } = crear();
    await s.movimientos('2026', ' 110505 ', {});
    expect(repo.movimientos).toHaveBeenCalledWith(expect.anything(), 2026, '110505');
    await expect(s.movimientos('2026', "1' OR 1", {})).rejects.toThrow(BadRequestException);
  });

  it('rechaza ordenar o filtrar por campos que no existen', async () => {
    const { s } = crear();
    await expect(s.movimientos('2026', undefined, { orden: { campo: 'x' } })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('incluye el año actual en los años', async () => {
    const { s } = crear();
    const a = await s.anios();
    expect(a[0]).toBe(new Date().getFullYear());
    expect(a).toContain(2025);
  });
});
