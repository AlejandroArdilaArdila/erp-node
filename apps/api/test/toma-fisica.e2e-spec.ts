import type { NestExpressApplication } from '@nestjs/platform-express';
import { TransaccionesLegado } from '@erp/database';
import { cifrarApiKeyDolibarr } from '@erp/dolibarr';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { MENSAJE_OTRO_USUARIO, Reloj } from '@erp/shared';
import request from 'supertest';
// Solo en tests se importan archivos internos, para reemplazar el acceso a la base.
import { PermisosRepositorio } from '../../../libs/domain/src/auth/permisos.repositorio.js';
import { UsuariosRepositorio } from '../../../libs/domain/src/auth/usuarios.repositorio.js';
import { MovimientosStockRepositorio } from '../../../libs/domain/src/inventario/movimientos-stock.repositorio.js';
import { TomaFisicaRepositorio } from '../../../libs/domain/src/inventario/toma-fisica.repositorio.js';
import { crearAppPrueba } from './crear-app.js';

const BASE = '/api/api.php/integros/tomafisica';
const API_KEY = 'ApiKeyContador';
const API_KEY_SIN_PERMISOS = 'ApiKeySinPermisos';
const usuario = (id: number): UsuarioAutenticado => ({
  id,
  login: `u${id}`,
  nombre: 'U',
  admin: false,
  entity: 1,
});

const usuariosFalso = {
  buscarActivoPorApiKey: vi.fn(async ({ apiKeys }: { apiKeys: string[] }) => {
    if (apiKeys.includes(cifrarApiKeyDolibarr(API_KEY, 'clave-de-prueba'))) return usuario(4);
    if (apiKeys.includes(cifrarApiKeyDolibarr(API_KEY_SIN_PERMISOS, 'clave-de-prueba'))) {
      return usuario(9);
    }
    return null;
  }),
};
const permisosFalso = {
  directos: vi.fn(async (id: number) =>
    id === 4
      ? ['generar', 'inicializar', 'cerrar', 'pdf_export'].map((s) => ({
          perms: 'tomafisica',
          subperms: s,
        }))
      : [],
  ),
  porGrupos: vi.fn(async () => []),
};
const tomaFalso = {
  almacenExiste: vi.fn(async (id: number) => id === 2),
  existenciaYPrecio: vi.fn(async () => ({ reel: 49, precio: 7155 })),
  borrarLinea: vi.fn(async () => undefined),
  guardarLinea: vi.fn(async () => undefined),
  tomaOtra: vi.fn(async (): Promise<unknown> => null),
  contadoPorOtro: vi.fn(async (): Promise<unknown> => null),
  otraTomaPendiente: vi.fn(async (): Promise<unknown> => null),
  tomasActivas: vi.fn(async () => [{ idalmacen: 2, numero_toma: 1, contados: 3 }]),
  nombresAlmacenes: vi.fn(async () => new Map([[2, 'Bodega Principal']])),
  catalogo: vi.fn(async () => [
    {
      idproducto: 7,
      product_ref: 'P7',
      product_label: 'Kiwi',
      existencia: 49,
      tomafisica: null,
      usuario: null,
    },
  ]),
  inicializar: vi.fn(async () => 3),
  borrarSinCantidad: vi.fn(async () => undefined),
  totales: vi.fn(async () => ({
    contados: 2,
    total_toma: 17.25,
    dif_qty: 34.75,
    costo_total: 70000,
    perdida: 109721.25,
    faltante_valor: 298721.25,
    sobrante_valor: 189000,
  })),
  etiquetasCategorias: vi.fn(async () => ['CERVEZAS', 'GASEOSAS']),
  siguienteNumero: vi.fn(async () => 2),
  crearEncabezado: vi.fn(async () => 31),
  asociarLineas: vi.fn(async () => 2),
  porAjustar: vi.fn(async () => [
    { idproducto: 8991, diferencia: 41.75, precio_compra: 7155, product_ref: '27858', tobatch: 0 },
    { idproducto: 6927, diferencia: -7, precio_compra: 27000, product_ref: '2420', tobatch: 0 },
    { idproducto: 9000, diferencia: 1, precio_compra: 1, product_ref: 'LOTE1', tobatch: 1 },
  ]),
  encabezadoParaPdf: vi.fn(async (id: number) =>
    id === 31
      ? {
          ref: 'TOMA-0000002',
          estado: 'cerrado',
          fecha: '2026-11-29 15:30:00',
          numero_toma: 1,
          categorias: 'CERVEZAS',
          almacen: 'Bodega Principal',
          nombre: 'Ana',
          login: 'ana',
        }
      : null,
  ),
  lineasParaPdf: vi.fn(async () => [
    {
      tomafisica: 7.25,
      existencia: 49,
      diferencia: 41.75,
      precio_compra: 7155,
      product_ref: '27858',
      product_label: 'Pulpa',
      categorias: 'Congelados',
    },
  ]),
};
const movimientosFalso = {
  productoBloqueado: vi.fn(async () => ({ rowid: 1, pmp: 0, cost_price: 0, tobatch: 0 })),
  existenciasBloqueadas: vi.fn(async () => [{ rowid: 5, fk_entrepot: 2, reel: 49 }]),
  insertarMovimiento: vi.fn(async () => 700),
  sumarExistencia: vi.fn(async () => undefined),
  crearExistencia: vi.fn(async () => undefined),
  cerrarMovimiento: vi.fn(async () => undefined),
};
const transaccionesFalso = {
  ejecutar: vi.fn(async (fn: (tx: unknown) => unknown) => fn('TX')),
  conBloqueo: vi.fn(async (_n: string, fn: (db: unknown) => unknown) => fn('DB')),
};
const reloj = { ahora: () => new Date(2026, 10, 29, 15, 30, 0) };

describe('contrato apipos: toma física', () => {
  let app: NestExpressApplication;
  const post = (ruta: string, cuerpo: object = {}, apiKey = API_KEY) =>
    request(app.getHttpServer()).post(`${BASE}/${ruta}`).set('DOLAPIKEY', apiKey).send(cuerpo);

  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [UsuariosRepositorio, usuariosFalso],
        [PermisosRepositorio, permisosFalso],
        [TomaFisicaRepositorio, tomaFalso],
        [MovimientosStockRepositorio, movimientosFalso],
        [TransaccionesLegado, transaccionesFalso],
        [Reloj, reloj],
      ],
    });
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => vi.clearAllMocks());

  it('guardarLinea: guarda el conteo con coma decimal, bajo el candado de la toma', async () => {
    await post('guardarLinea', { idproducto: 8991, idalmacen: 2, tomafisica: '7,25' })
      .expect(200)
      .expect({
        success: true,
        deleted: false,
        tomafisica: 7.25,
        existencia: 49,
        diferencia: 41.75,
        toma_otra: null,
        fecha: '2026-11-29 15:30:00',
        usuario: 'u4',
      });
    expect(transaccionesFalso.conBloqueo).toHaveBeenCalledWith(
      'tomafisica:2:1',
      expect.any(Function),
    );
    expect(tomaFalso.guardarLinea).toHaveBeenCalledWith(
      8991,
      { idUsuario: 4, idAlmacen: 2, numeroToma: 1 },
      { toma: 7.25, existencia: 49, diferencia: 41.75, precio: 7155, fecha: '2026-11-29 15:30:00' },
    );
  });

  it('guardarLinea: reglas de negocio responden 200 con success false', async () => {
    const casos: [object, string][] = [
      [{ idproducto: 1, idalmacen: 0 }, 'Producto o almacén inválido.'],
      [{ idproducto: 1, idalmacen: 3, tomafisica: 1 }, 'El almacén no es válido.'],
      [{ idproducto: 1, idalmacen: 2, tomafisica: -1 }, 'La toma física no puede ser negativa.'],
    ];
    for (const [cuerpo, mensaje] of casos) {
      await post('guardarLinea', cuerpo).expect(200).expect({ success: false, message: mensaje });
    }
    tomaFalso.contadoPorOtro.mockResolvedValueOnce('jperez');
    await post('guardarLinea', { idproducto: 1, idalmacen: 2, tomafisica: 1 }).expect(200).expect({
      success: false,
      message: 'Este producto ya fue contado en la Toma 1 por jperez. Usa el otro número de toma.',
    });
  });

  it('corrige apipos: sin el permiso de Dolibarr (generar, cerrar…) no se puede contar ni cerrar', async () => {
    await post('guardarLinea', { idproducto: 1, idalmacen: 2, tomafisica: 1 }, API_KEY_SIN_PERMISOS)
      .expect(200)
      .expect({ success: false, message: 'No tiene permiso para generar toma física.' });
    await post('cerrarToma', { idalmacen: 2 }, API_KEY_SIN_PERMISOS)
      .expect(200)
      .expect({ success: false, message: 'No tiene permiso para cerrar la toma física.' });
    expect(tomaFalso.guardarLinea).not.toHaveBeenCalled();
  });

  it('temporalTomaFisica: el propio usuario sí; otro usuario sin ver_otra → mensaje', async () => {
    await post('temporalTomaFisica', { idalmacen: 2, idusuario: 4 })
      .expect(200)
      .expect({
        success: true,
        total: 1,
        productos: [
          {
            idproducto: 7,
            ref: 'P7',
            descripcion: 'Kiwi',
            existencia: 49,
            cantidad: null,
            usuario: '',
          },
        ],
      });
    await post('temporalTomaFisica', { idalmacen: 2, idusuario: 1 })
      .expect(200)
      .expect({ success: false, message: MENSAJE_OTRO_USUARIO, total: 0, productos: [] });
  });

  it('tomaActivaUsuario e inicializarToma', async () => {
    await post('tomaActivaUsuario')
      .expect(200)
      .expect({
        success: true,
        total: 1,
        tomas: [{ idalmacen: 2, descripcion: 'Bodega Principal', numero_toma: 1, contados: 3 }],
      });
    await post('inicializarToma', { idalmacen: 2, numero_toma: 2 }).expect(200).expect({
      success: true,
      eliminados: 3,
      message: 'Toma #2 inicializada: 3 registro(s) de conteo eliminados.',
    });
  });

  it('cerrarToma: encabezado, salida por faltante, entrada por sobrante y omite lotes', async () => {
    const res = await post('cerrarToma', { idalmacen: 2, categorias_arr: [2, '4', 'x', 0] }).expect(
      200,
    );
    expect(tomaFalso.etiquetasCategorias).toHaveBeenCalledWith([2, 4]);
    expect(tomaFalso.crearEncabezado).toHaveBeenCalledWith(
      'TX',
      expect.objectContaining({
        ref: 'TOMA-0000002',
        categoriasIds: '2,4',
        categorias: 'CERVEZAS, GASEOSAS',
      }),
    );
    expect(movimientosFalso.insertarMovimiento.mock.calls.map((c) => (c as unknown[])[1])).toEqual([
      expect.objectContaining({
        idProducto: 8991,
        cantidad: -41.75,
        sentido: 1,
        codigo: 'TOMA-0000002',
      }),
      expect.objectContaining({ idProducto: 6927, cantidad: 7, sentido: 0 }),
    ]);
    expect(res.body).toMatchObject({
      success: true,
      idToma: 31,
      ref: 'TOMA-0000002',
      lineas: 2,
      movimientos: 2,
      omitidos_lote: ['LOTE1'],
      mov_errores: [],
      message:
        'Toma TOMA-0000002 cerrada con 2 producto(s). Movimientos de stock generados: 2. Omitidos por requerir lote: 1.',
    });
  });

  it('exportPdfToma: PDF de la toma; errores en JSON', async () => {
    const res = await post('exportPdfToma', { idtoma: 31 })
      .buffer(true)
      .parse((r, listo) => {
        const partes: Buffer[] = [];
        r.on('data', (p: Buffer) => partes.push(p));
        r.on('end', () => listo(null, Buffer.concat(partes)));
      })
      .expect(200)
      .expect('Content-Type', 'application/pdf')
      .expect('Content-Disposition', 'attachment; filename="TOMA-0000002.pdf"');
    expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    await post('exportPdfToma', { idtoma: 0 })
      .expect(200)
      .expect({ success: false, message: 'Toma inválida.' });
    await post('exportPdfToma', { idtoma: 5 })
      .expect(200)
      .expect({ success: false, message: 'Toma no encontrada.' });
  });
});
