import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { LineaPlantilla, ValoresLinea } from './plantillas-contables.repositorio.js';
import { PlantillasContablesService } from './plantillas-contables.service.js';

const actor = { id: 7, entity: 1 } as UsuarioAutenticado;

function crear(opciones: { productos?: number } = {}) {
  const plantillas = new Map<number, string>([[1, 'VENTAS 19%']]);
  const lineas = new Map<number, ValoresLinea & { fk_plantilla: number }>([
    [
      100,
      {
        fk_plantilla: 1,
        tipo_doc: 2,
        tipo_contribuyente: 2,
        cuenta: 41350501,
        naturaleza: 'C',
        fk_grupo_cuenta_override: null,
      },
    ],
  ]);
  let siguiente = 200;
  const aLinea = (id: number): LineaPlantilla => {
    const v = lineas.get(id)!;
    return {
      id,
      idTipoDocumento: v.tipo_doc,
      tipoDocumento: `Doc ${v.tipo_doc}`,
      idTipoContribuyente: v.tipo_contribuyente,
      tipoContribuyente: `Contrib ${v.tipo_contribuyente}`,
      cuenta: String(v.cuenta),
      nombreCuenta: 'CUENTA',
      naturaleza: v.naturaleza,
      idGrupoOverride: v.fk_grupo_cuenta_override,
      grupo: null,
      idFormaPago: null,
      formaPago: null,
    };
  };
  const igual = (a: ValoresLinea, b: ValoresLinea) =>
    a.tipo_doc === b.tipo_doc &&
    a.tipo_contribuyente === b.tipo_contribuyente &&
    a.cuenta === b.cuenta &&
    a.naturaleza === b.naturaleza &&
    a.fk_grupo_cuenta_override === b.fk_grupo_cuenta_override;
  const repo = {
    ficha: vi.fn(async (id: number) =>
      plantillas.has(id) ? { id, ref: plantillas.get(id), cuentas: 0, productos: 0 } : null,
    ),
    cabecera: vi.fn(async (id: number) =>
      plantillas.has(id) ? { ref: plantillas.get(id)!, fechaCreacionCompleta: null } : null,
    ),
    lineas: vi.fn(async (idPlantilla: number, _tx?: unknown, idLinea: number | null = null) =>
      [...lineas]
        .filter(([id, v]) => (idLinea === null ? v.fk_plantilla === idPlantilla : id === idLinea))
        .map(([id]) => aLinea(id)),
    ),
    plantillaDeLinea: vi.fn(async (id: number) => lineas.get(id)?.fk_plantilla ?? null),
    bloquear: vi.fn(async (_tx: unknown, id: number) => plantillas.has(id)),
    nombreCuenta: vi.fn(async (c: string) => (c === '99999999' ? null : 'CUENTA')),
    existeEnCatalogo: vi.fn().mockResolvedValue(true),
    refRepetida: vi.fn(async (ref: string, excepto: number | null) =>
      [...plantillas].some(([id, r]) => r === ref && id !== excepto),
    ),
    lineaRepetida: vi.fn(
      async (_tx: unknown, idPlantilla: number, v: ValoresLinea, excepto: number | null) =>
        [...lineas].some(
          ([id, l]) => l.fk_plantilla === idPlantilla && id !== excepto && igual(l, v),
        ),
    ),
    productosQueUsan: vi.fn().mockResolvedValue(opciones.productos ?? 0),
    insertarPlantilla: vi.fn(async (_tx: unknown, ref: string) => {
      const id = siguiente++;
      plantillas.set(id, ref);
      return id;
    }),
    tocarPlantilla: vi.fn(
      async (_tx: unknown, id: number, _u: number, _a: string, ref?: string) => {
        if (ref !== undefined) plantillas.set(id, ref);
      },
    ),
    insertarLinea: vi.fn(async (_tx: unknown, idPlantilla: number, v: ValoresLinea) => {
      const id = siguiente++;
      lineas.set(id, { ...v, fk_plantilla: idPlantilla });
      return id;
    }),
    actualizarLinea: vi.fn(async (_tx: unknown, id: number, v: ValoresLinea) => {
      lineas.set(id, { ...lineas.get(id)!, ...v });
    }),
    borrarLinea: vi.fn(async (_tx: unknown, id: number) => {
      lineas.delete(id);
    }),
    copiarLineas: vi.fn(async (_tx: unknown, origen: number, destino: number) => {
      let n = 0;
      for (const v of [...lineas.values()].filter((l) => l.fk_plantilla === origen)) {
        lineas.set(siguiente++, { ...v, fk_plantilla: destino });
        n++;
      }
      return n;
    }),
    borrarPlantilla: vi.fn(async (_tx: unknown, id: number) => {
      plantillas.delete(id);
    }),
    registrarHistorial: vi.fn(),
    registrarAuditoria: vi.fn(),
  };
  // La transacción falla completa si algo lanza (como la base): se deshacen las líneas.
  const transacciones = {
    ejecutar: async (fn: (tx: unknown) => unknown) => {
      const copia = new Map(lineas);
      try {
        return await fn({});
      } catch (e) {
        lineas.clear();
        for (const [k, v] of copia) lineas.set(k, v);
        throw e;
      }
    },
  };
  const s = new PlantillasContablesService(repo as never, transacciones as never, {
    ahora: () => new Date(2026, 11, 6, 10, 0, 0),
  });
  return { s, repo, lineas, plantillas };
}

const nueva = { tipoDocumento: 2, cuenta: '24080101', naturaleza: 'C', idGrupo: '' };

describe('PlantillasContablesService', () => {
  it('crea con historial y auditoría; no repite la referencia', async () => {
    const { s, repo } = crear();
    const p = await s.crear(actor, { ref: '  COMPRAS  ' });
    expect(p.ref).toBe('COMPRAS');
    expect(repo.registrarHistorial).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ accion: 'crear', referencia: 'COMPRAS' }),
    );
    expect(repo.registrarAuditoria).toHaveBeenCalledTimes(1);
    await expect(s.crear(actor, { ref: 'VENTAS 19%' })).rejects.toThrow(ConflictException);
    await expect(s.crear(actor, { ref: ' ' })).rejects.toThrow(BadRequestException);
  });

  it('agrega una línea por tipo de contribuyente', async () => {
    const { s, repo } = crear();
    const p = await s.agregarLineas(actor, 1, { ...nueva, tiposContribuyente: [2, 3, 3] });
    expect(p.lineas).toHaveLength(3);
    expect(repo.registrarHistorial).toHaveBeenCalledTimes(2);
    expect(repo.tocarPlantilla).toHaveBeenCalled();
  });

  it('agregar es todo o nada si alguna ya existe', async () => {
    const { s, lineas } = crear();
    await expect(
      s.agregarLineas(actor, 1, {
        tipoDocumento: 2,
        cuenta: '41350501',
        naturaleza: 'C',
        tiposContribuyente: [5, 2],
      }),
    ).rejects.toThrow(ConflictException);
    expect(lineas.size).toBe(1);
  });

  it('el rol contable distingue líneas con la misma cuenta', async () => {
    const { s } = crear();
    const p = await s.agregarLineas(actor, 1, {
      tipoDocumento: 2,
      cuenta: '41350501',
      naturaleza: 'C',
      idGrupo: 12,
      tiposContribuyente: [2],
    });
    expect(p.lineas).toHaveLength(2);
  });

  it('valida la cuenta contra el PUC y el tamaño de la columna', async () => {
    const { s } = crear();
    await expect(
      s.agregarLineas(actor, 1, { ...nueva, cuenta: '99999999', tiposContribuyente: [2] }),
    ).rejects.toThrow(BadRequestException);
    await expect(
      s.agregarLineas(actor, 1, { ...nueva, cuenta: '9999999999', tiposContribuyente: [2] }),
    ).rejects.toThrow(BadRequestException);
  });

  it('editar no deja la línea igual a otra (integros no lo revisaba)', async () => {
    const { s } = crear();
    const p = await s.agregarLineas(actor, 1, { ...nueva, tiposContribuyente: [2] });
    const otra = p.lineas.find((l) => l.cuenta === '24080101')!;
    await expect(
      s.editarLinea(actor, 1, otra.id, {
        tipoDocumento: 2,
        cuenta: '41350501',
        naturaleza: 'C',
        tipoContribuyente: 2,
      }),
    ).rejects.toThrow(ConflictException);
    const e = await s.editarLinea(actor, 1, otra.id, {
      ...nueva,
      naturaleza: 'D',
      tipoContribuyente: 2,
    });
    expect(e.lineas.find((l) => l.id === otra.id)?.naturaleza).toBe('D');
  });

  it('al editar conserva una cuenta que ya no está en el PUC', async () => {
    const { s, repo } = crear();
    repo.nombreCuenta.mockResolvedValue(null);
    const e = await s.editarLinea(actor, 1, 100, {
      tipoDocumento: 2,
      cuenta: '41350501',
      naturaleza: 'D',
      tipoContribuyente: 2,
    });
    expect(e.lineas[0]?.naturaleza).toBe('D');
    await expect(s.editarLinea(actor, 1, 100, { ...nueva, tipoContribuyente: 2 })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('una línea de otra plantilla no se edita ni se quita', async () => {
    const { s } = crear();
    const p = await s.crear(actor, { ref: 'OTRA' });
    await expect(s.quitarLinea(actor, p.id, 100)).rejects.toThrow(NotFoundException);
  });

  it('clona las líneas con una sola fila de historial', async () => {
    const { s, repo } = crear();
    repo.registrarHistorial.mockClear();
    const c = await s.clonar(actor, 1, { ref: 'VENTAS 19% COPIA' });
    expect(c.lineas).toHaveLength(1);
    expect(repo.registrarHistorial).toHaveBeenCalledTimes(1);
    expect(repo.registrarHistorial).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ accion: 'clonar', detalle: '1 cuenta(s) copiada(s)' }),
    );
  });

  it('no elimina una plantilla que usan productos', async () => {
    const { s, repo } = crear({ productos: 4 });
    await expect(s.eliminar(actor, 1)).rejects.toThrow(ConflictException);
    expect(repo.borrarPlantilla).not.toHaveBeenCalled();
  });

  it('elimina con el detalle de sus líneas en el historial', async () => {
    const { s, repo, plantillas } = crear();
    await s.eliminar(actor, 1);
    expect(plantillas.has(1)).toBe(false);
    expect(repo.registrarHistorial).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        accion: 'eliminar',
        descripcion: 'Eliminó la plantilla con 1 cuenta(s)',
      }),
    );
  });
});
