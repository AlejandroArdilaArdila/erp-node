import type { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { ConsultaStockService, MovimientosStockService } from '@erp/domain/inventario';
import type { ActasDotacionArchivos } from './actas-dotacion.archivos.js';
import type { AvisosDotacion } from './avisos-dotacion.js';
import { type DetalleEntrega, type Entrega } from './dotacion-actas.reglas.js';
import { leerConfig } from './dotacion-config.reglas.js';
import { DotacionEntregasService } from './dotacion-entregas.service.js';
import type { DotacionEntregasRepositorio } from './dotacion-entregas.repositorio.js';
import type { DotacionRepositorio } from './dotacion.repositorio.js';
import type { DotacionService } from './dotacion.service.js';
import { InventarioDotacion, MENSAJE_CONTABILIZAR_AUTO } from './inventario-dotacion.js';

const actor = { id: 9, login: 'e', admin: false, entity: 1 } as unknown as UsuarioAutenticado;

const entrega = (e: Partial<Entrega> = {}): Entrega => ({
  rowid: 10,
  fk_periodo: 1,
  fk_user: 3,
  nombre: 'Ana Gómez',
  cedula: '123',
  cargo: 'AUXILIAR',
  fk_grupo: 1,
  grupo: 'Operativos',
  forma_entrega: 'FISICA',
  forma_label: 'Física',
  estado: 'PENDIENTE',
  estado_label: 'Pendiente',
  fecha_entrega: null,
  entregado_por: '',
  fk_emisor: null,
  emisor: null,
  referencia: null,
  valor: '0',
  motivo: null,
  observaciones: null,
  elementos: 'Camisa x3 (M)',
  sin_medida: 0,
  tiene_acta: 0,
  acta_firmada: 0,
  devoluciones: '',
  fk_entrepot: null,
  bodega: '',
  ...e,
});

const det = (d: Partial<DetalleEntrega> = {}): DetalleEntrega => ({
  rowid: 31,
  label: 'Camisa',
  tipo: 'LEY',
  tipo_medida: 'CAMISA',
  tipo_medida_label: 'Camisa',
  medida: 'M',
  cantidad: 3,
  entregado: 0,
  fk_elemento: 4,
  fk_product: null,
  producto_ref: '',
  devuelto: 0,
  ...d,
});

const CONFIG = leerConfig(
  new Map([
    ['NOMINA_DOTACION_ACTIVA', '1'],
    ['NOMINA_DOTACION_STOCK', '1'],
    ['NOMINA_DOTACION_BODEGA', '1'],
    ['MAIN_MODULE_STOCK', '1'],
  ]),
);

function crear(
  o: {
    entrega?: Entrega;
    detalle?: DetalleEntrega[];
    config?: typeof CONFIG;
    neto?: Array<{ idProducto: number; idAlmacen: number; neto: string }>;
  } = {},
) {
  let actual = o.entrega ?? entrega();
  const orden: string[] = [];
  const repo = {
    ejecutorLectura: () => 'db',
    periodos: vi.fn(async () => [{ rowid: 1, label: 'Abril 2026', fecha_limite: '2026-04-30' }]),
    bloquearPeriodo: vi.fn(async () => {
      orden.push('periodo');
      return {
        rowid: 1,
        label: 'Abril 2026',
        estado: 'ABIERTO',
        fecha_limite: '2026-04-30',
        valor_defecto: '0',
      };
    }),
    bloquearEntrega: vi.fn(async () => {
      orden.push('entrega');
      return true;
    }),
    entregaPorId: vi.fn(async () => actual),
    detalle: vi.fn(async () => o.detalle ?? [det()]),
    actualizarEntrega: vi.fn(
      async (_tx: unknown, _id: number, c: { estado: string; fechaEntrega?: string }) => {
        actual = { ...actual, estado: c.estado, fecha_entrega: c.fechaEntrega ?? null };
      },
    ),
    actualizarDetalle: vi.fn(async () => undefined),
    quitarProductosDetalle: vi.fn(async () => undefined),
    devoluciones: vi.fn(async () => []),
    crearDevolucion: vi.fn(async () => 77),
  };
  const config = {
    ejecutorLectura: () => 'db',
    productosPorElemento: vi.fn(
      async () =>
        new Map([[4, [{ medida: 'M', fk_product: 50, ref: 'CAM-M', label: 'Camisa M' }]]]),
    ),
    guardarMedida: vi.fn(async () => undefined),
  };
  const dotacion = {
    exigirTablas: vi.fn(async () => undefined),
    leerConfig: vi.fn(async () => o.config ?? CONFIG),
    listaEmisores: vi.fn(async () => []),
    hoy: () => '2026-04-20',
    ahora: () => '2026-04-20 10:00:00',
  };
  const movimientos = {
    netoPorCodigo: vi.fn(async () => o.neto ?? []),
    hayConCodigo: vi.fn(async () => (o.neto ?? []).length > 0),
    bloquearProducto: vi.fn(async (_tx: unknown, id: number) => {
      orden.push(`producto ${id}`);
      return { pmp: '12000' };
    }),
    registrar: vi.fn(async () => 500),
  };
  const consulta = {
    bodegasAbiertas: vi.fn(async () => [{ id: 1, ref: 'PPAL', lugar: '' }]),
  };
  const inventario = new InventarioDotacion(
    consulta as unknown as ConsultaStockService,
    movimientos as unknown as MovimientosStockService,
  );
  const avisos = { entregaRegistrada: vi.fn(async () => undefined), periodoAbierto: vi.fn() };
  const archivos = { guardar: vi.fn(async () => undefined), leer: vi.fn(async () => null) };
  const transacciones = {
    ejecutar: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn('tx')),
  } as unknown as TransaccionesLegado;
  const servicio = new DotacionEntregasService(
    repo as unknown as DotacionEntregasRepositorio,
    config as unknown as DotacionRepositorio,
    dotacion as unknown as DotacionService,
    inventario,
    avisos as unknown as AvisosDotacion,
    archivos as unknown as ActasDotacionArchivos,
    transacciones,
  );
  return { servicio, repo, config, movimientos, avisos, archivos, orden };
}

const error = async (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { getStatus(): number; getResponse(): Record<string, unknown> }) => ({
      status: e.getStatus(),
      ...e.getResponse(),
    }),
  );

describe('DotacionEntregasService', () => {
  it('registrar física: bloquea periodo → entrega → producto, saca de la bodega y avisa', async () => {
    const { servicio, movimientos, orden, avisos, config } = crear();
    const r = await servicio.registrar(actor, {
      rowid: 10,
      estado: 'ENTREGADO',
      fecha_entrega: '2026-04-20',
      detalle: [{ rowid: 31, entregado: 1, cantidad: 3, medida: 'M' }],
    });
    expect(r.estado).toBe('ENTREGADO');
    expect(orden).toEqual(['periodo', 'entrega', 'periodo', 'producto 50']);
    expect(movimientos.registrar).toHaveBeenCalledWith('tx', {
      idUsuario: 9,
      idAlmacen: 1,
      idProducto: 50,
      cantidad: -3,
      precio: '12000',
      etiqueta: 'Dotación Abril 2026: Ana Gómez',
      codigo: 'DOTE-10',
      fecha: '2026-04-20 10:00:00',
      causa: null,
    });
    expect(config.guardarMedida).toHaveBeenCalledWith('tx', 1, 3, 'CAMISA', 'M', 9);
    expect(avisos.entregaRegistrada).toHaveBeenCalledTimes(1);
  });

  it('volver a guardar lo mismo no duplica el movimiento (concilia con lo ya movido)', async () => {
    const { servicio, movimientos, avisos } = crear({
      entrega: entrega({ estado: 'ENTREGADO', fecha_entrega: '2026-04-19' }),
      detalle: [det({ entregado: 1 })],
      neto: [{ idProducto: 50, idAlmacen: 1, neto: '-3' }],
    });
    await servicio.registrar(actor, {
      rowid: 10,
      estado: 'ENTREGADO',
      fecha_entrega: '2026-04-20',
      detalle: [{ rowid: 31, entregado: 1, cantidad: 3, medida: 'M' }],
    });
    expect(movimientos.registrar).not.toHaveBeenCalled();
    expect(avisos.entregaRegistrada).not.toHaveBeenCalled();
  });

  it('con contabilización automática del inventario responde 409 y no mueve nada', async () => {
    const { servicio, movimientos } = crear({ config: { ...CONFIG, contabilizarAuto: true } });
    expect(
      await error(
        servicio.registrar(actor, {
          rowid: 10,
          estado: 'ENTREGADO',
          fecha_entrega: '2026-04-20',
          detalle: [{ rowid: 31, entregado: 1, cantidad: 3, medida: 'M' }],
        }),
      ),
    ).toEqual({ status: 409, error: MENSAJE_CONTABILIZAR_AUTO });
    expect(movimientos.registrar).not.toHaveBeenCalled();
  });

  it('registrar-varias: exige la fecha y devuelve las que no se pudieron con el motivo', async () => {
    const { servicio } = crear();
    expect(await error(servicio.registrarVarias(actor, { ids: [10] }))).toEqual({
      status: 400,
      error: 'Escribe la fecha de entrega.',
    });
    const r = await servicio.registrarVarias(actor, { ids: [10], fecha_entrega: '2026-04-21' });
    expect(r).toEqual({
      hechas: 0,
      omitidas: [{ nombre: 'Ana Gómez', motivo: 'La fecha de entrega no puede ser futura.' }],
      alerta: '',
    });
  });

  it('devolución: no permite devolver más de lo entregado sumando filas del mismo elemento', async () => {
    const { servicio, repo } = crear({
      entrega: entrega({ estado: 'ENTREGADO', fecha_entrega: '2026-04-10' }),
      detalle: [det({ entregado: 1, devuelto: 1 })],
    });
    expect(
      await error(
        servicio.registrarDevolucion(actor, {
          fk_entrega: 10,
          fecha: '2026-04-15',
          motivo: 'DEFECTO',
          filas: [
            { fk_det: 31, cantidad: 1 },
            { fk_det: 31, cantidad: 2 },
          ],
        }),
      ),
    ).toEqual({ status: 400, error: 'De Camisa solo quedan 1 por devolver.' });
    expect(repo.crearDevolucion).not.toHaveBeenCalled();
  });

  it('devolución por talla con reingreso: entra la talla vieja, sale la nueva y queda en la ficha', async () => {
    const { servicio, movimientos, config } = crear({
      entrega: entrega({ estado: 'ENTREGADO', fecha_entrega: '2026-04-10', fk_entrepot: 1 }),
      detalle: [det({ entregado: 1, fk_product: 50 })],
    });
    config.productosPorElemento.mockResolvedValue(
      new Map([
        [
          4,
          [
            { medida: 'M', fk_product: 50, ref: 'CAM-M', label: '' },
            { medida: 'L', fk_product: 51, ref: 'CAM-L', label: '' },
          ],
        ],
      ]),
    );
    await servicio.registrarDevolucion(actor, {
      fk_entrega: 10,
      fecha: '2026-04-15',
      motivo: 'TALLA',
      reingresa: 1,
      filas: [{ fk_det: 31, cantidad: 1, medida_nueva: 'l' }],
    });
    const llamadas = movimientos.registrar.mock.calls.map((c) => {
      const m = (
        c as unknown as [unknown, { idProducto: number; cantidad: number; codigo: string }]
      )[1];
      return [m.idProducto, m.cantidad, m.codigo];
    });
    expect(llamadas).toEqual([
      [50, 1, 'DOTD-77'],
      [51, -1, 'DOTD-77'],
    ]);
    expect(config.guardarMedida).toHaveBeenCalledWith('tx', 1, 3, 'CAMISA', 'L', 9);
  });

  it('acta firmada: solo PDF, JPG o PNG de una entrega registrada', async () => {
    const pendiente = crear();
    expect(
      await error(pendiente.servicio.actaFirmada(actor, { rowid: 10, base64: 'JVBERi0x' })),
    ).toMatchObject({
      status: 400,
    });
    const { servicio, archivos } = crear({ entrega: entrega({ estado: 'ENTREGADO' }) });
    expect(
      await error(
        servicio.actaFirmada(actor, {
          rowid: 10,
          base64: Buffer.from('GIF89a').toString('base64'),
        }),
      ),
    ).toEqual({ status: 400, error: 'Sube el acta en PDF, JPG o PNG.' });
    expect(archivos.guardar).not.toHaveBeenCalled();
  });

  it('paz y salvo con la dotación apagada: variables vacías', async () => {
    const { servicio } = crear({ config: { ...CONFIG, activa: 0 } });
    const r = await servicio.pazYSalvo(actor, 3, '2026-11-30');
    expect(r.vars['[DOTACION_RESUMEN]']).toBe('');
  });
});
