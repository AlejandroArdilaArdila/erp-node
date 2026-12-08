import * as schema from '@erp/database';
import type { LegacyDb, LegacyTx } from '@erp/database';
import type { FacturaPos, FacturasPosService } from '@erp/domain/facturacion';
import { phpJsonEncode } from '@erp/shared';
import { drizzle } from 'drizzle-orm/mysql2';
import { type AperturaParaInforme, AperturasRepositorio } from './aperturas.repositorio.js';
import type { DirectorioUsuariosService } from '@erp/domain/auth';
import { InformeCierreService } from './informe-cierre.service.js';
import {
  type MovimientoDeApertura,
  MovimientosCajaRepositorio,
} from './movimientos-caja.repositorio.js';
import type { UbicacionesCaja } from './ubicaciones-caja.js';

const APERTURA: AperturaParaInforme = {
  id: 10,
  idUsuario: 5,
  estado: 1,
  fechaApertura: '2026-11-29 08:00:00',
  fechaCierre: null,
  base: 100000,
  totalVentas: null,
  ventasMedios: '[]',
  montoContadoCajero: null,
  datos: null,
  dispositivoApertura: 'PC-1',
  dispositivoCierre: null,
  observacion: null,
  idAlmacen: 7,
  idTurno: 2,
  turno: 'Mañana',
};

const factura = (f: Partial<FacturaPos>): FacturaPos => ({
  id: 1,
  medioEditado: false,
  ref: 'F-1',
  tipo: 0,
  total: '0',
  fechaValidacion: '2026-11-29',
  metodoPago: null,
  regreso: null,
  tipoFac: '2',
  ...f,
});

interface OpcionesPrueba {
  apertura?: AperturaParaInforme | null;
  facturas?: FacturaPos[];
  movimientos?: MovimientoDeApertura[];
}

function crear({ apertura = APERTURA, facturas = [], movimientos = [] }: OpcionesPrueba = {}) {
  const repo = { paraInforme: vi.fn().mockResolvedValue(apertura) };
  const movs = { deApertura: vi.fn().mockResolvedValue(movimientos) };
  const ubicaciones = {
    describir: vi.fn(async () => () => ({ almacen: 'BODEGA', sucursal: 'NORTE' })),
  };
  const fact = {
    todasLasCuentas: vi.fn(async () => [
      { id: 1, nombre: 'Efectivo' },
      { id: 2, nombre: 'Nequi' },
    ]),
    deApertura: vi.fn().mockResolvedValue(facturas),
  };
  const servicio = new InformeCierreService(
    repo as unknown as AperturasRepositorio,
    movs as unknown as MovimientosCajaRepositorio,
    ubicaciones as unknown as UbicacionesCaja,
    fact as unknown as FacturasPosService,
    {
      nombresPorIds: async (ids: number[]) =>
        new Map(ids.map((id) => [id, { id, nombre: 'Cajero', apellido: 'Uno ' }])),
    } as unknown as DirectorioUsuariosService,
  );
  return { servicio, fact, movs };
}

describe('InformeCierreService.informe (obtenerDatosCierreApertura corregido)', () => {
  it('« (editado)» tras el medio solo para integros (el PDF); apipos no lo lleva', async () => {
    const facturas = [
      factura({ ref: 'POS-E', metodoPago: '[{"idMetodo":1,"valor":5}]', medioEditado: true }),
    ];
    const { servicio } = crear({ facturas });
    expect((await servicio.informe(10))!.facturasPos[0].metodo).toBe('Efectivo');
    expect((await servicio.informe(10, { marcarEditados: true }))!.facturasPos[0].metodo).toBe(
      'Efectivo (editado)',
    );
  });

  it('apertura inexistente → null', async () => {
    await expect(crear({ apertura: null }).servicio.informe(10)).resolves.toBeNull();
  });

  it('facturas por tipo, devoluciones, medios y movimientos de la apertura, con sumas exactas', async () => {
    const { servicio, fact, movs } = crear({
      facturas: [
        factura({
          id: 1,
          ref: 'FE-1',
          tipoFac: '1',
          total: '0.2',
          metodoPago: '[{"idMetodo":2,"valor":0.2}]',
        }),
        factura({
          id: 2,
          ref: 'POS-1',
          total: '0.1',
          metodoPago: '[{"idMetodo":1,"valor":0.1},{"idMetodo":9,"valor":"5"},"x"]',
        }),
        factura({
          id: 3,
          ref: 'NC-1',
          tipo: 2,
          total: '-3000.5',
          metodoPago: '[{"idMetodo":1,"valor":1}]',
        }),
        factura({ id: 4, ref: 'B-1', tipoFac: '3', total: '10', fechaValidacion: null }),
      ],
      movimientos: [
        {
          tipo: 1,
          monto: 30000,
          fecha: '2026-11-29 10:05:00',
          descripcion: 'Base extra',
          metodosPago: '{"idMetodo":1}',
        },
        {
          tipo: 2,
          monto: 5000,
          fecha: '2026-11-29 12:00:00',
          descripcion: 'Retiro',
          metodosPago: '[{"nombre":"Caja menor"}]',
        },
        {
          tipo: 2,
          monto: 1000,
          fecha: '2026-11-29 13:00:00',
          descripcion: 'Otro',
          metodosPago: null,
        },
      ],
    });

    const informe = await servicio.informe(10);

    expect(fact.deApertura).toHaveBeenCalledWith({ idApertura: 10, estados: [1, 2] });
    expect(movs.deApertura).toHaveBeenCalledWith(10);
    expect(informe).toMatchObject({
      rowid: 10,
      fk_user: 5,
      usuario: 'Cajero Uno',
      almacen: 'BODEGA',
      turno: 'Mañana',
      sucursal: 'NORTE',
      estado: 1,
      fmtFechaAp: '2026-11-29',
      fmtFechaCi: '(en curso)',
      base: 100000,
      // Abierta: total calculado = POS + electrónicas + borrador
      totalVentas: 10.3,
      totalVentasCalculado: 10.3,
      totalVentasBD: 0,
      mEfectivo: 0.1,
      mTransferencia: 5.2,
      mEntradas: 30000,
      mSalidas: 6000,
      totalPos: 0.1,
      totalElec: 0.2,
      totalBorrador: 10,
      totalDev: 3000.5,
      facturasPos: [
        {
          ref: 'POS-1',
          fecha_fmt: '29/11/2026',
          total_ttc: 0.1,
          metodo: 'Efectivo | Método no encontrado',
        },
      ],
      facturasElec: [{ ref: 'FE-1', fecha_fmt: '29/11/2026', total_ttc: 0.2, metodo: 'Nequi' }],
      facturasBorrador: [{ ref: 'B-1', fecha_fmt: null, total_ttc: 10, metodo: '' }],
      devoluciones: [
        { ref: 'NC-1', fecha_fmt: '29/11/2026', total_ttc: -3000.5, metodo: 'Efectivo' },
      ],
      entradasSalidas: [
        {
          tipo: 1,
          monto: 30000,
          fecha_fmt: '29/11/2026 10:05',
          descripcion: 'Base extra',
          metodo_nombre: 'Efectivo',
        },
        {
          tipo: 2,
          monto: 5000,
          fecha_fmt: '29/11/2026 12:00',
          descripcion: 'Retiro',
          metodo_nombre: 'Caja menor',
        },
        {
          tipo: 2,
          monto: 1000,
          fecha_fmt: '29/11/2026 13:00',
          descripcion: 'Otro',
          metodo_nombre: '',
        },
      ],
      device_ape: 'PC-1',
      device_cierre: '',
      observacion: '',
      datos: null,
      monto_contado_cajero: null,
    });
    // metodosPago: objeto nombre → valor, en orden de aparición (POS, electrónicas, borrador).
    expect(phpJsonEncode(informe?.metodosPago)).toBe('{"Efectivo":0.1,"ID 9":5,"Nequi":0.2}');
  });

  it('cerrada: totalVentas es lo que guardó el POS; datos y monto contado', async () => {
    const { servicio } = crear({
      apertura: {
        ...APERTURA,
        estado: 2,
        fechaCierre: '2026-11-29 20:00:00',
        totalVentas: 250000,
        montoContadoCajero: '249500.50',
        datos: '{"billetes": []}',
        dispositivoCierre: 'PC-2',
      },
    });
    const informe = await servicio.informe(10);
    expect(informe).toMatchObject({
      totalVentas: 250000,
      totalVentasCalculado: 0,
      totalVentasBD: 250000,
      fmtFechaCi: '2026-11-29',
      monto_contado_cajero: 249500.5,
      device_cierre: 'PC-2',
    });
    expect(phpJsonEncode(informe?.datos)).toBe('{"billetes":[]}');
    // Sin facturas, metodosPago es un array PHP vacío: []
    expect(phpJsonEncode(informe?.metodosPago)).toBe('[]');
  });
});

describe('repositorios del informe y del cierre (SQL)', () => {
  function dbFalsa(respuesta: unknown = [[], []]) {
    const consultas: Array<{ sql: string; params: unknown }> = [];
    const responder = async (q: { sql: string }, params: unknown) => {
      consultas.push({ sql: q.sql, params });
      return respuesta;
    };
    const db = drizzle({
      client: { query: responder, execute: responder } as never,
      schema,
      mode: 'default',
    }) as unknown as LegacyDb;
    return { db, consultas };
  }

  it('cerrar: estado 2 y los datos del cierre, por rowid', async () => {
    const { db, consultas } = dbFalsa([{ affectedRows: 1 }, []]);
    await new AperturasRepositorio(db).cerrar(db as unknown as LegacyTx, 10, {
      fechaCierre: '2026-11-29 20:00:00',
      datos: null,
      totalVentas: 250000,
      ventasMedios: '[]',
      dispositivo: 'PC-2',
      montoContadoCajero: '250000.5',
      efectivoEntregado: null,
    });
    const { sql, params } = consultas[0];
    expect(sql).toContain('update `llx_integrospos_terminal_aperturacierre` set');
    expect(sql).toContain('`estado` = ?');
    expect(sql).toMatch(/where `llx_integrospos_terminal_aperturacierre`.`rowid` = \?$/);
    expect(params).toContain(2);
    expect(params).toContain('250000.5');
  });

  it('paraInforme: JSON como texto y LEFT JOIN turnos', async () => {
    const { db, consultas } = dbFalsa();
    await new AperturasRepositorio(db).paraInforme(10);
    expect(consultas[0].sql).toContain(
      'cast(`llx_integrospos_terminal_aperturacierre`.`ventas_medios` as char)',
    );
    expect(consultas[0].sql).toContain('left join `llx_integrospos_turnos`');
  });

  it('movimientos deApertura: por fk_apertura, fecha e id', async () => {
    const { db, consultas } = dbFalsa();
    await new MovimientosCajaRepositorio(db).deApertura(10);
    expect(consultas[0].sql).toContain('where `llx_pos_entrada_salidas`.`fk_apertura` = ?');
    expect(consultas[0].sql).toContain(
      'order by `llx_pos_entrada_salidas`.`fecha` asc, `llx_pos_entrada_salidas`.`id` asc',
    );
  });
});
