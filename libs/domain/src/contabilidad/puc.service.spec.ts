import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { CuentaPuc, ValoresCuenta } from './puc.repositorio.js';
import { PucService } from './puc.service.js';

const actor = { id: 7, entity: 1 } as UsuarioAutenticado;

function cuenta(id: number, v: Partial<ValoresCuenta>): CuentaPuc {
  return {
    id,
    codigo: v.codigo ?? '',
    nombre: v.nombre ?? '',
    codigoPadre: v.fk_cuenta_padre ?? null,
    padre: null,
    grupo: null,
    tipo: null,
    porcentaje: String((v.porcentaje ?? 0) * 100),
    base: v.base ?? 0,
    clasificacion: null,
    manejaTercero: v.tercero === 1,
    oculta: v.oculto === 1,
    activa: v.estado !== 0,
    idTipo: v.fk_tipo_cuenta ?? null,
    idGrupo: v.fk_grupo_cuenta ?? null,
    idClasificacion: v.fk_clasificacion ?? null,
    impuesto: v.fk_impuesto ?? null,
    idTercero: v.fk_tercero ?? null,
    nombreTercero: null,
    conceptoAutorretencion: v.concepto_autorretencion ?? null,
    inflacion: v.inflacion === 1,
    monedaExtranjera: v.moneda_extranjera === 1,
  };
}

function crear(opciones: { usos?: Array<{ donde: string; cantidad: number }> } = {}) {
  const valores = new Map<number, Partial<ValoresCuenta>>([
    [1, { codigo: '1', nombre: 'ACTIVO' }],
    [2, { codigo: '11', nombre: 'DISPONIBLE', fk_cuenta_padre: '1' }],
    [3, { codigo: '1105', nombre: 'CAJA', fk_cuenta_padre: '11', estado: 1 }],
  ]);
  let siguiente = 10;
  const repo = {
    ficha: vi.fn(async (id: number) => {
      const v = valores.get(id);
      return v ? cuenta(id, v) : null;
    }),
    porCodigo: vi.fn(async (codigo: string) => {
      for (const [id, v] of valores) if (v.codigo === codigo) return cuenta(id, v);
      return null;
    }),
    codigoRepetido: vi.fn(async (codigo: string, excepto: number | null) =>
      [...valores].some(([id, v]) => v.codigo === codigo && id !== excepto),
    ),
    existeEnCatalogo: vi.fn().mockResolvedValue(true),
    terceroExiste: vi.fn().mockResolvedValue(true),
    usos: vi.fn().mockResolvedValue(opciones.usos ?? []),
    insertar: vi.fn(async (_tx: unknown, v: ValoresCuenta) => {
      const id = siguiente++;
      valores.set(id, v);
      return id;
    }),
    actualizar: vi.fn(async (_tx: unknown, id: number, v: Partial<ValoresCuenta>) => {
      valores.set(id, { ...valores.get(id), ...v });
    }),
    borrar: vi.fn(async (_tx: unknown, id: number) => {
      valores.delete(id);
    }),
    registrarAuditoria: vi.fn(),
  };
  const s = new PucService(
    repo as never,
    { ejecutar: (fn: (tx: unknown) => unknown) => fn({}) } as never,
    { ahora: () => new Date(2026, 11, 6, 10, 0, 0) },
  );
  return { s, repo, valores };
}

const datos = {
  codigo: '110505',
  nombre: 'CAJA GENERAL',
  idTipo: 1,
  idGrupo: 1,
  idClasificacion: 1,
  porcentaje: '2.5',
  base: '',
};

describe('PucService', () => {
  it('crea la cuenta con su padre, el porcentaje como fracción y la auditoría', async () => {
    const { s, repo } = crear();
    const c = await s.crear(actor, datos);
    expect(c.codigo).toBe('110505');
    expect(repo.insertar).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ fk_cuenta_padre: '1105', porcentaje: 0.025, base: 0, estado: 1 }),
    );
    const a = repo.registrarAuditoria.mock.calls[0]?.[1] as {
      cambios: Array<{ campo: string; despues: string }>;
    };
    expect(a.cambios).toContainEqual(
      expect.objectContaining({ campo: 'fk_cuenta_padre', despues: '1105 - CAJA' }),
    );
  });

  it('exige que exista el padre y un nivel válido', async () => {
    const { s } = crear();
    await expect(s.crear(actor, { ...datos, codigo: '120505' })).rejects.toThrow(
      BadRequestException,
    );
    await expect(s.crear(actor, { ...datos, codigo: '11050' })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('no deja repetir el código', async () => {
    const { s } = crear();
    await expect(s.crear(actor, { ...datos, codigo: '1105' })).rejects.toThrow(ConflictException);
  });

  it('no deja cambiar el código de una cuenta en uso', async () => {
    const { s } = crear({ usos: [{ donde: 'movimientos', cantidad: 4 }] });
    await expect(
      s.editar(actor, 3, { ...datos, codigo: '1110', nombre: 'BANCOS' }),
    ).rejects.toThrow(ConflictException);
  });

  it('editar sin cambios no deja auditoría', async () => {
    const { s, repo } = crear();
    await s.crear(actor, datos);
    repo.registrarAuditoria.mockClear();
    await s.editar(actor, 10, datos);
    expect(repo.registrarAuditoria).not.toHaveBeenCalled();
  });

  it('inactivar audita el estado y exige un booleano', async () => {
    const { s, repo } = crear();
    const c = await s.cambiarEstado(actor, 3, false);
    expect(c.activa).toBe(false);
    const a = repo.registrarAuditoria.mock.calls[0]?.[1] as { cambios: unknown[] };
    expect(a.cambios).toEqual([
      { campo: 'estado', etiqueta: 'Estado', antes: 'Activa', despues: 'Inactiva' },
    ]);
    await expect(s.cambiarEstado(actor, 3, 'no')).rejects.toThrow(BadRequestException);
  });

  it('no elimina una cuenta en uso y sugiere inactivarla', async () => {
    const { s, repo } = crear({ usos: [{ donde: 'cuentas hijas', cantidad: 1 }] });
    await expect(s.eliminar(actor, 2)).rejects.toThrow(ConflictException);
    expect(repo.borrar).not.toHaveBeenCalled();
  });

  it('elimina una cuenta sin usos y audita los valores que tenía', async () => {
    const { s, repo, valores } = crear();
    await s.eliminar(actor, 3);
    expect(valores.has(3)).toBe(false);
    const a = repo.registrarAuditoria.mock.calls[0]?.[1] as {
      cambios: Array<{ campo: string; antes: string; despues: string }>;
    };
    expect(a.cambios).toContainEqual(
      expect.objectContaining({ campo: 'codigo', antes: '1105', despues: '' }),
    );
    await expect(s.eliminar(actor, 99)).rejects.toThrow(NotFoundException);
  });
});
