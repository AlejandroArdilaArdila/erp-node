import * as schema from '@erp/database';
import type { LegacyDb } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { FacturaPos, FacturasPosService, FiltroFacturasPos } from '@erp/domain/facturacion';
import { drizzle } from 'drizzle-orm/mysql2';
import { type AperturaAbierta, AperturasRepositorio } from './aperturas.repositorio.js';
import { CierreCajaService } from './cierre-caja.service.js';
import { MovimientosCajaRepositorio } from './movimientos-caja.repositorio.js';
import type { UbicacionesCaja } from './ubicaciones-caja.js';

const CAJERO: UsuarioAutenticado = { id: 5, login: 'cajero', nombre: 'C', admin: false, entity: 1 };

const APERTURA: AperturaAbierta = {
  id: 10,
  refLocal: 'CAJA-LOCAL-001',
  fechaApertura: '2026-11-29 08:00:00',
  base: 100000,
  idAlmacen: 7,
  turno: 'Mañana',
  dispositivoApertura: 'DEVICE-01',
  observacion: '[{"obs": "Faltan 5000"}]',
};

const factura = (f: Partial<FacturaPos>): FacturaPos => ({
  id: 1,
  medioEditado: false,
  ref: 'F-1',
  fechaValidacion: '2026-11-29',
  tipo: 0,
  total: '0',
  metodoPago: null,
  regreso: null,
  tipoFac: '2',
  ...f,
});

interface Opciones {
  aperturas?: Array<AperturaAbierta | null>;
  sesion?: FacturaPos[];
  totales?: Array<{ tipo: number; total: string }>;
}

function crear({ aperturas = [APERTURA], sesion = [], totales = [] }: Opciones = {}) {
  const repo = { abiertaDeUsuario: vi.fn() };
  for (const a of aperturas) repo.abiertaDeUsuario.mockResolvedValueOnce(a);
  repo.abiertaDeUsuario.mockResolvedValue(null);
  const movimientos = { totalesPorTipo: vi.fn().mockResolvedValue(totales) };
  const ubicaciones = {
    describir: vi.fn(async () => () => ({ almacen: 'BODEGA-NORTE', sucursal: 'SUCURSAL-NORTE' })),
  };
  const facturas = {
    metodosPago: vi.fn(
      async () =>
        new Map([
          [1, 'Efectivo'],
          [2, 'Transferencia Bancolombia'],
        ]),
    ),
    deApertura: vi.fn(async (_f: FiltroFacturasPos) => sesion),
  };
  const servicio = new CierreCajaService(
    repo as unknown as AperturasRepositorio,
    movimientos as unknown as MovimientosCajaRepositorio,
    ubicaciones as unknown as UbicacionesCaja,
    facturas as unknown as FacturasPosService,
  );
  return { servicio, repo, movimientos, facturas };
}

describe('CierreCajaService.cierre (réplica corregida de getCierreCaja)', () => {
  it('sin apertura abierta → 403 { error }', async () => {
    const { servicio } = crear({ aperturas: [null] });
    await expect(servicio.cierre({ idTerminal: 5 }, CAJERO)).rejects.toMatchObject({
      status: 403,
      response: { error: 'NO SE ENCONTRÓ APERTURA DE CAJA ACTIVA' },
    });
  });

  it('idTerminal de otro usuario → 403 de permisos (corrige S7)', async () => {
    const { servicio, repo } = crear();
    await expect(servicio.cierre({ idTerminal: 6 }, CAJERO)).rejects.toMatchObject({
      status: 403,
      response: { message: 'No tiene permiso para consultar los datos de otro usuario.' },
    });
    expect(repo.abiertaDeUsuario).not.toHaveBeenCalled();
  });

  it('con device busca primero la del equipo y, si no hay, la última abierta', async () => {
    const { servicio, repo } = crear({ aperturas: [null, APERTURA] });
    await servicio.cierre({ idTerminal: '5', device: ' DEVICE-02 ' }, CAJERO);
    expect(repo.abiertaDeUsuario.mock.calls).toEqual([
      [5, 'DEVICE-02'],
      [5, null],
    ]);
  });

  it('facturas y movimientos de ESTA apertura (fk_apertura, corrige B8)', async () => {
    const { servicio, facturas, movimientos } = crear();
    await servicio.cierre({ idTerminal: 5 }, CAJERO);
    expect(facturas.deApertura).toHaveBeenCalledTimes(1);
    expect(facturas.deApertura).toHaveBeenCalledWith({
      idApertura: 10,
      tipos: [0, 2],
      estados: [1, 2],
    });
    expect(movimientos.totalesPorTipo).toHaveBeenCalledWith(10);
  });

  it('sumas exactas por medio de pago (corrige R4) y el contrato completo', async () => {
    const { servicio } = crear({
      sesion: [
        factura({
          id: 1,
          total: '0.1',
          metodoPago: '[{"idMetodo": 1, "valor": 0.1}]',
          regreso: 0,
        }),
        factura({
          id: 2,
          total: '120000.2',
          metodoPago:
            '[{"idMetodo": "1", "valor": "70000.2"}, {"idMetodo": 2, "valor": 50000}, "basura"]',
          regreso: 200,
        }),
        // Sin JSON de pagos: suma al total pero no a los medios.
        factura({ id: 3, total: '5000', metodoPago: 'no es json' }),
        factura({ id: 4, tipoFac: '1', total: '0', metodoPago: '[]' }),
        factura({ id: 5, tipoFac: '9', total: '0' }),
        factura({ id: 6, tipo: 2, total: '0' }),
      ],
      totales: [
        { tipo: 1, total: '30000' },
        { tipo: 2, total: '15000' },
      ],
    });

    await expect(servicio.cierre({ idTerminal: 5 }, CAJERO)).resolves.toEqual({
      totalVentas: 125000.3,
      totalAperturaCaja: 100000,
      fechaApertura: '2026-11-29 08:00:00',
      ref_local: 'CAJA-LOCAL-001',
      fk_apertura: 10,
      almacen: 'BODEGA-NORTE',
      turno: 'Mañana',
      sucursal: 'SUCURSAL-NORTE',
      device_ape: 'DEVICE-01',
      observacion: '[{"obs": "Faltan 5000"}]',
      mEfectivo: 70000.3,
      mTransferencia: 50000,
      totalEntradas: 30000,
      totalSalidas: 15000,
      ventasTotales: [
        // B8b: efectivo 0.1 + 70000.2; los 200 de cambio no se descuentan
        { idMetodo: 1, tipo: 'Efectivo', valor: 70000.3 },
        { idMetodo: 2, tipo: 'Transferencia Bancolombia', valor: 50000 },
      ],
      // Las mismas facturas de la apertura, por tipo de documento.
      cantidadFacturas: {
        POS: { cantidad: 3, valor: 125000.3 },
        ELECTRONICAS: { cantidad: 1, valor: 0 },
        BORRADOR: { cantidad: 0, valor: 0 },
        NOTAS_CREDITO: { cantidad: 1, valor: 0 },
      },
    });
  });

  it('método de pago desconocido → "Sin método"; sin movimientos → 0', async () => {
    const { servicio } = crear({
      sesion: [factura({ total: '10', metodoPago: '{"a": {"idMetodo": 99, "valor": 10}}' })],
    });
    const res = await servicio.cierre({ idTerminal: 5 }, CAJERO);
    expect(res.ventasTotales).toEqual([{ idMetodo: 99, tipo: 'Sin método', valor: 10 }]);
    expect(res).toMatchObject({ mTransferencia: 10, totalEntradas: 0, totalSalidas: 0 });
  });
});

describe('repositorios del cierre (SQL)', () => {
  function dbFalsa(respuesta: unknown[][] = []) {
    const consultas: Array<{ sql: string; params: unknown }> = [];
    const responder = async (q: { sql: string }, params: unknown) => {
      consultas.push({ sql: q.sql, params });
      return [respuesta, []];
    };
    const db = drizzle({
      client: { query: responder, execute: responder } as never,
      schema,
      mode: 'default',
    }) as unknown as LegacyDb;
    return { db, consultas };
  }

  it('abiertaDeUsuario: estado 1, device_ape opcional, la más reciente', async () => {
    const { db, consultas } = dbFalsa();
    const repo = new AperturasRepositorio(db);
    await repo.abiertaDeUsuario(5, 'PC-1');
    await repo.abiertaDeUsuario(5, null);
    expect(consultas[0].sql).toContain(
      'where (`llx_integrospos_terminal_aperturacierre`.`fk_user` = ? and `llx_integrospos_terminal_aperturacierre`.`estado` = ? and `llx_integrospos_terminal_aperturacierre`.`device_ape` = ?)',
    );
    expect(consultas[0].sql).toContain(
      'cast(`llx_integrospos_terminal_aperturacierre`.`observacion` as char)',
    );
    expect(consultas[0].sql).toContain(
      'order by `llx_integrospos_terminal_aperturacierre`.`rowid` desc limit ?',
    );
    expect(consultas[0].params).toEqual([5, 1, 'PC-1', 1]);
    expect(consultas[1].params).toEqual([5, 1, 1]);
  });

  it('totalesPorTipo: SUM por tipo de la apertura', async () => {
    const { db, consultas } = dbFalsa([
      [1, '30000'],
      [2, null],
    ]);
    await expect(new MovimientosCajaRepositorio(db).totalesPorTipo(10)).resolves.toEqual([
      { tipo: 1, total: '30000' },
      { tipo: 2, total: '0' },
    ]);
    expect(consultas[0].sql).toContain(
      'select `tipo`, sum(`monto`) from `llx_pos_entrada_salidas`',
    );
    expect(consultas[0].sql).toContain('where `llx_pos_entrada_salidas`.`fk_apertura` = ?');
    expect(consultas[0].sql).toContain('group by `llx_pos_entrada_salidas`.`tipo`');
  });
});
