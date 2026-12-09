import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { MySqlDialect } from 'drizzle-orm/mysql-core';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import {
  CAMPOS_FACTURA_PROVEEDOR,
  condicionAlcance,
  type FichaFacturaProveedor,
} from './facturas-proveedor.repositorio.js';
import { AlcanceComprasService } from './alcance-compras.service.js';
import { FacturasProveedorService } from './facturas-proveedor.service.js';

const dialecto = new MySqlDialect();

const USUARIO: UsuarioAutenticado = {
  id: 7,
  login: 'compras',
  nombre: 'Compras',
  admin: false,
  entity: 1,
};
const ADMIN: UsuarioAutenticado = { ...USUARIO, id: 1, admin: true };

const FICHA = {
  id: 123,
  ref: 'SI2610-0036',
  refProveedor: 'FE-998',
  tipo: 'factura',
  documento: '900123456',
  cufe: 'ABC',
  notaPrivada: 'interna',
} as unknown as FichaFacturaProveedor;

function crear(
  opciones: {
    constantes?: Record<string, string>;
    ficha?: FichaFacturaProveedor | null;
    permitidos?: number[];
  } = {},
) {
  const constantes: Record<string, string> = {
    MAIN_MODULE_PRECIOS: '1',
    PRECIOS_COMPRA_POR_ALMACEN: '1',
    ...opciones.constantes,
  };
  const repositorio = {
    extrafields: vi.fn().mockResolvedValue([]),
    consultar: vi.fn().mockResolvedValue({ filas: [], total: 0 }),
    resumen: vi.fn().mockResolvedValue({ documentos: 3 }),
    ficha: vi.fn().mockResolvedValue(opciones.ficha === undefined ? FICHA : opciones.ficha),
    lineas: vi.fn().mockResolvedValue([]),
    egresos: vi.fn().mockResolvedValue([]),
    creditosAplicados: vi.fn().mockResolvedValue([]),
    relacionadas: vi.fn().mockResolvedValue([]),
    ordenesOrigen: vi.fn().mockResolvedValue([]),
    documentoSoporte: vi.fn().mockResolvedValue({ estado: 'aceptado' }),
    movimientos: vi.fn().mockResolvedValue([]),
    eventos: vi.fn().mockResolvedValue({ total: 0, eventos: [] }),
  };
  const almacenes = {
    permitidosDeUsuario: vi.fn().mockResolvedValue(opciones.permitidos ?? [5, 8]),
  };
  const radian = { documentoDeCompra: vi.fn().mockResolvedValue({ id: 9 }) };
  const documentos = {
    listar: vi.fn().mockResolvedValue({ archivos: [] }),
    abrir: vi.fn(),
  };
  const constantesFalsas = {
    valores: vi.fn(
      async (nombres: string[]) =>
        new Map(
          nombres.flatMap<[string, string]>((k) =>
            constantes[k] !== undefined ? [[k, constantes[k]]] : [],
          ),
        ),
    ),
  };
  const servicio = new FacturasProveedorService(
    repositorio as never,
    constantesFalsas as never,
    new AlcanceComprasService(constantesFalsas as never, almacenes as never),
    radian as never,
    documentos as never,
    { ahora: () => new Date(2026, 11, 8, 23, 30) },
  );
  return { servicio, repositorio, almacenes, radian, documentos };
}

const permisos =
  (...lista: string[]) =>
  (p: string) =>
    lista.includes(p);

describe('condicionAlcance (quién ve qué factura de proveedor)', () => {
  it('regresión: siempre filtra la empresa (integros no filtraba entity)', () => {
    const q = dialecto.sqlToQuery(
      condicionAlcance({ entidad: 2, comercial: null, almacenes: null }),
    );
    expect(q.sql).toBe('f.entity IN (0, ?)');
    expect(q.params).toEqual([2]);
  });

  it('regresión: sin ver todos los terceros, solo los del comercial', () => {
    const q = dialecto.sqlToQuery(condicionAlcance({ entidad: 1, comercial: 7, almacenes: null }));
    expect(q.sql).toContain('EXISTS (SELECT 1 FROM llx_societe_commerciaux sc');
    expect(q.params).toEqual([1, 7]);
  });

  it('regresión: almacén asignado y sus hijos, más las facturas sin almacén', () => {
    const q = dialecto.sqlToQuery(
      condicionAlcance({ entidad: 1, comercial: null, almacenes: [5, 8] }),
    );
    expect(q.sql).toBe(
      'f.entity IN (0, ?) AND (COALESCE(ef.fk_almacen_compra, 0) = 0 OR ef.fk_almacen_compra IN (?, ?))',
    );
    expect(q.params).toEqual([1, 5, 8]);
  });

  it('sin almacén asignado: solo las facturas sin almacén', () => {
    const q = dialecto.sqlToQuery(condicionAlcance({ entidad: 1, comercial: null, almacenes: [] }));
    expect(q.sql).toBe('f.entity IN (0, ?) AND COALESCE(ef.fk_almacen_compra, 0) = 0');
  });
});

describe('CAMPOS_FACTURA_PROVEEDOR', () => {
  it('lo pagado sale de los egresos validados y los descuentos, no de los pagos de Dolibarr', () => {
    const pagado = CAMPOS_FACTURA_PROVEEDOR.pagado.sql;
    expect(pagado).toContain('integros_comprobantes_egresos_detail');
    expect(pagado).toContain('ce.estado = 10');
    expect(pagado).toContain('re.fk_invoice_supplier = f.rowid');
    expect(pagado).not.toContain('paiementfourn');
  });

  it('regresión: el estado distingue el pago parcial (integros no lo mostraba)', () => {
    expect(CAMPOS_FACTURA_PROVEEDOR.estado.valores).toContain('parcial');
  });
});

describe('FacturasProveedorService.alcance', () => {
  it('administrador: todo', async () => {
    const { servicio, almacenes } = crear();
    expect(await servicio.alcance(ADMIN, () => false)).toEqual({
      entidad: 1,
      comercial: null,
      almacenes: null,
    });
    expect(almacenes.permitidosDeUsuario).not.toHaveBeenCalled();
  });

  it('sin societe.client.voir ni integros.almacenes.cualquiera: comercial y almacenes', async () => {
    const { servicio } = crear();
    expect(await servicio.alcance(USUARIO, () => false)).toEqual({
      entidad: 1,
      comercial: 7,
      almacenes: [5, 8],
    });
  });

  it('con los dos permisos: sin restricción', async () => {
    const { servicio } = crear();
    expect(
      await servicio.alcance(
        USUARIO,
        permisos('societe.client.voir', 'integros.almacenes.cualquiera'),
      ),
    ).toEqual({ entidad: 1, comercial: null, almacenes: null });
  });

  it('compras por almacén apagadas: no filtra almacén', async () => {
    const { servicio } = crear({ constantes: { PRECIOS_COMPRA_POR_ALMACEN: '0' } });
    expect((await servicio.alcance(USUARIO, () => false)).almacenes).toBeNull();
    const sinModulo = crear({ constantes: { MAIN_MODULE_PRECIOS: '' } });
    expect((await sinModulo.servicio.alcance(USUARIO, () => false)).almacenes).toBeNull();
  });
});

describe('FacturasProveedorService', () => {
  it('consultar pasa el alcance y oculta la nota privada sin permiso de editar', async () => {
    const { servicio, repositorio } = crear();
    await servicio.consultar(USUARIO, { desde: 0, cantidad: 50 }, () => false);
    const [, alcance, definicion] = repositorio.consultar.mock.calls[0] as [
      unknown,
      unknown,
      { campos: Record<string, unknown> },
    ];
    expect(alcance).toEqual({ entidad: 1, comercial: 7, almacenes: [5, 8] });
    expect(definicion.campos).not.toHaveProperty('notaPrivada');
    expect(definicion.campos).toHaveProperty('almacen');
    await expect(
      servicio.consultar(
        USUARIO,
        {
          desde: 0,
          cantidad: 50,
          filtros: [{ campo: 'notaPrivada', operador: 'contiene', valores: ['x'] }],
        },
        () => false,
      ),
    ).rejects.toThrow();
  });

  it('resumen (KPI): mismos filtros validados y alcance que la grilla; vencido contra hoy local', async () => {
    const { servicio, repositorio } = crear();
    const filtros = [{ campo: 'estado', operador: 'igual', valores: ['pendiente', 'parcial'] }];
    await expect(
      servicio.resumen(USUARIO, { desde: 100, cantidad: 50, filtros }, () => false),
    ).resolves.toEqual({ documentos: 3 });
    const [consulta, alcance, , hoy] = repositorio.resumen.mock.calls[0] as [
      { filtros: unknown[] },
      unknown,
      unknown,
      string,
    ];
    expect(consulta.filtros).toHaveLength(1);
    expect(alcance).toEqual({ entidad: 1, comercial: 7, almacenes: [5, 8] });
    // 11:30 p. m. del 8 de diciembre en hora local: sigue siendo el 8 (no el 9 de UTC).
    expect(hoy).toBe('2026-12-08');
    await expect(
      servicio.resumen(
        USUARIO,
        {
          desde: 0,
          cantidad: 50,
          filtros: [{ campo: 'notaPrivada', operador: 'contiene', valores: ['x'] }],
        },
        () => false,
      ),
    ).rejects.toThrow();
  });

  it('ficha fuera del alcance o inexistente: 404', async () => {
    const { servicio } = crear({ ficha: null });
    await expect(servicio.ficha(USUARIO, 123, () => false)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('ficha: nota privada solo con fournisseur.facture.creer; busca el documento en RADIAN', async () => {
    const { servicio, radian, repositorio } = crear();
    const sin = await servicio.ficha(USUARIO, 123, () => false);
    expect(sin.notaPrivada).toBeNull();
    expect(sin.radian).toEqual({ id: 9 });
    expect(sin.soporte).toBeNull();
    expect(repositorio.documentoSoporte).not.toHaveBeenCalled();
    expect(radian.documentoDeCompra).toHaveBeenCalledWith({
      cufe: 'ABC',
      nit: '900123456',
      refProveedor: 'FE-998',
    });
    const con = await servicio.ficha(USUARIO, 123, permisos('fournisseur.facture.creer'));
    expect(con.notaPrivada).toBe('interna');
  });

  it('documento soporte: su transacción DIAN y sin cruce con RADIAN', async () => {
    const { servicio, radian } = crear({ ficha: { ...FICHA, tipo: 'soporte' } });
    const f = await servicio.ficha(USUARIO, 123, () => false);
    expect(f.soporte).toEqual({ estado: 'aceptado' });
    expect(radian.documentoDeCompra).not.toHaveBeenCalled();
  });

  it('documentos en la carpeta de Dolibarr (get_exdir de dos niveles)', async () => {
    const { servicio, documentos } = crear();
    await servicio.listarDocumentos(USUARIO, 123, () => false);
    expect(documentos.listar).toHaveBeenCalledWith(
      {
        modulo: 'fournisseur/facture/3/2',
        id: 123,
        subcarpeta: 'SI2610-0036',
        tipoObjeto: 'invoice_supplier',
      },
      1,
    );
  });

  it('eventos: exige permiso de agenda y, sin ver todo, solo los propios', async () => {
    const { servicio, repositorio } = crear();
    await expect(servicio.eventos(USUARIO, 123, {}, () => false)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await servicio.eventos(USUARIO, 123, { cantidad: '500' }, permisos('agenda.myactions.read'));
    expect(repositorio.eventos).toHaveBeenCalledWith(123, 7, 0, 100);
  });
});
