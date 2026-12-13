import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import { condicionesGrilla } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { CAMPOS_ORDEN_COMPRA, type FichaOrdenCompra } from './ordenes-compra.repositorio.js';
import { OrdenesCompraService } from './ordenes-compra.service.js';

const USUARIO: UsuarioAutenticado = { id: 7, login: 'c', nombre: 'C', admin: false, entity: 1 };
const ALCANCE = { entidad: 1, comercial: 7, almacenes: [5] };

function crear(ficha: FichaOrdenCompra | null = { id: 1, ref: 'OC1', notaPrivada: 'x' } as never) {
  const repositorio = {
    consultar: vi.fn().mockResolvedValue({ filas: [], total: 0 }),
    resumen: vi.fn().mockResolvedValue({ ordenes: 0 }),
    ficha: vi.fn().mockResolvedValue(ficha),
    lineas: vi.fn().mockResolvedValue([]),
    recepciones: vi.fn().mockResolvedValue([]),
    despachos: vi.fn().mockResolvedValue([]),
    facturas: vi.fn().mockResolvedValue([]),
    ordenesVenta: vi.fn().mockResolvedValue([]),
    historial: vi.fn().mockResolvedValue([]),
    eventos: vi.fn().mockResolvedValue({ total: 0, eventos: [] }),
  };
  const alcances = { alcance: vi.fn().mockResolvedValue(ALCANCE) };
  const documentos = { listar: vi.fn().mockResolvedValue({ archivos: [] }), abrir: vi.fn() };
  const servicio = new OrdenesCompraService(
    repositorio as never,
    { valores: vi.fn(async () => new Map<string, string>()) } as never,
    alcances as never,
    documentos as never,
  );
  return { servicio, repositorio, documentos };
}

describe('CAMPOS_ORDEN_COMPRA', () => {
  it('regresión: el filtro "cancelada" trae los estados 6 y 7 (integros solo el 6)', () => {
    const q = new MySqlDialect().sqlToQuery(
      condicionesGrilla(CAMPOS_ORDEN_COMPRA, [
        { campo: 'estado', operador: 'igual', valores: ['cancelada'] },
      ]),
    );
    expect(q.sql).toContain("WHEN 6 THEN 'cancelada' WHEN 7 THEN 'cancelada'");
    expect(q.params).toEqual(['cancelada']);
  });

  it('regresión: las órdenes de venta van en una subconsulta (no repiten la orden de compra)', () => {
    expect(CAMPOS_ORDEN_COMPRA.ordenesVenta.sql).toMatch(/^\(SELECT GROUP_CONCAT/);
  });
});

describe('OrdenesCompraService', () => {
  it('consultar con el alcance; sin fournisseur.commande.creer no hay nota privada', async () => {
    const { servicio, repositorio } = crear();
    await servicio.consultar(USUARIO, {}, () => false);
    const [, alcance, definicion] = repositorio.consultar.mock.calls[0] as [
      unknown,
      unknown,
      { campos: Record<string, unknown> },
    ];
    expect(alcance).toEqual(ALCANCE);
    expect(definicion.campos).not.toHaveProperty('notaPrivada');
    expect(definicion.campos).toHaveProperty('ordenesVenta');
  });

  it('resumen con los mismos filtros validados y el mismo alcance que el listado', async () => {
    const { servicio, repositorio } = crear();
    const filtros = [{ campo: 'estado', operador: 'igual', valores: ['validada'] }];
    await servicio.resumen(USUARIO, { filtros }, () => false);
    const [consulta, alcance, definicion] = repositorio.resumen.mock.calls[0] as [
      { filtros: unknown[] },
      unknown,
      { campos: Record<string, unknown> },
    ];
    expect(consulta.filtros).toHaveLength(1);
    expect(alcance).toEqual(ALCANCE);
    expect(definicion.campos).not.toHaveProperty('notaPrivada');
    await expect(
      servicio.resumen(
        USUARIO,
        { filtros: [{ campo: 'x; DROP', operador: 'igual', valores: ['1'] }] },
        () => false,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('ficha fuera del alcance: 404; la ficha usa el mismo alcance que el listado', async () => {
    const { servicio, repositorio } = crear(null);
    await expect(servicio.ficha(USUARIO, 1, () => false)).rejects.toBeInstanceOf(NotFoundException);
    expect(repositorio.ficha).toHaveBeenCalledWith(1, ALCANCE);
    expect(repositorio.lineas).not.toHaveBeenCalled();
  });

  it('ficha: nota privada solo con fournisseur.commande.creer', async () => {
    const { servicio } = crear();
    expect((await servicio.ficha(USUARIO, 1, () => false)).notaPrivada).toBeNull();
    expect(
      (await servicio.ficha(USUARIO, 1, (p) => p === 'fournisseur.commande.creer')).notaPrivada,
    ).toBe('x');
  });

  it('documentos en documents/fournisseur/commande/<ref>', async () => {
    const { servicio, documentos } = crear();
    await servicio.listarDocumentos(USUARIO, 1, () => false);
    expect(documentos.listar).toHaveBeenCalledWith(
      { modulo: 'fournisseur/commande', id: 1, subcarpeta: 'OC1', tipoObjeto: 'order_supplier' },
      1,
    );
  });

  it('eventos: exigen permiso de agenda', async () => {
    const { servicio } = crear();
    await expect(servicio.eventos(USUARIO, 1, {}, () => false)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
