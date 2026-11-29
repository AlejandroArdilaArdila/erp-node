import type { NestExpressApplication } from '@nestjs/platform-express';
import { ConsultasPdoLegado } from '@erp/database';
import { cifrarApiKeyDolibarr } from '@erp/dolibarr';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Reloj } from '@erp/shared';
import request from 'supertest';
// Solo en tests se importan archivos internos, para reemplazar el acceso a la base.
import { PermisosRepositorio } from '../../../libs/domain/src/auth/permisos.repositorio.js';
import { UsuariosRepositorio } from '../../../libs/domain/src/auth/usuarios.repositorio.js';
import { ConstantesRepositorio } from '../../../libs/domain/src/configuracion/constantes.repositorio.js';
import { DetalleFacturaRepositorio } from '../../../libs/domain/src/facturacion/detalle-factura.repositorio.js';
import { FacturasPosRepositorio } from '../../../libs/domain/src/facturacion/facturas-pos.repositorio.js';
import { ListadoFacturasRepositorio } from '../../../libs/domain/src/facturacion/listado-facturas.repositorio.js';
import { AperturasRepositorio } from '../../../libs/domain/src/pos/aperturas.repositorio.js';
import { ProductosRepositorio } from '../../../libs/domain/src/productos/productos.repositorio.js';
import { PuntosRepositorio } from '../../../libs/domain/src/terceros/puntos.repositorio.js';
import { TercerosRepositorio } from '../../../libs/domain/src/terceros/terceros.repositorio.js';
import { crearAppPrueba } from './crear-app.js';

const BASE = '/api/api.php/integrospos';
const API_KEY = 'ApiKeyAdmin';
const API_KEY_CAJERO = 'ApiKeyCajero';
const usuario = (id: number, admin: boolean): UsuarioAutenticado => ({
  id,
  login: `u${id}`,
  nombre: 'U',
  admin,
  entity: 1,
});

const usuariosFalso = {
  buscarActivoPorApiKey: vi.fn(async ({ apiKeys }: { apiKeys: string[] }) => {
    if (apiKeys.includes(cifrarApiKeyDolibarr(API_KEY, 'clave-de-prueba'))) return usuario(1, true);
    if (apiKeys.includes(cifrarApiKeyDolibarr(API_KEY_CAJERO, 'clave-de-prueba'))) {
      return usuario(2, false);
    }
    return null;
  }),
};
const permisosFalso = {
  directos: vi.fn(async (id: number) => (id === 1 ? [{ perms: 'backend', subperms: 'read' }] : [])),
  porGrupos: vi.fn(async () => []),
};
const linea = {
  rowid: 50,
  idProducto: 7,
  cantidad: 2,
  totalIva: 1900.4,
  totalSinIva: 10000,
  total: 11900.4,
  totalImpuestoLocal: 0,
  precio: 5000,
  lote: 'L1',
  extras: {
    montoDescuento: 150.9,
    ibua: 120.7,
    icl: 0,
    adv: 0,
    icui: 0,
    impuestoConsumo: 0,
    otrosImpuestos: 0,
  },
};
const detalleFalso = {
  encabezado: vi.fn(async (id: number) =>
    id === 10
      ? {
          id: 10,
          ref: 'FA10',
          fecha: '2026-11-29 10:00:00',
          totalSinIva: 10000,
          totalIva: 1900.5,
          total: -11900.5,
          notaPrivada: null,
          idCliente: 3,
          tieneExtras: 1,
          tipoFac: '1',
          metodoPago: '[{"idMetodo":"3","valor":11900.5},{"idMetodo":99}]',
          efectivo: 20000,
          regreso: 500,
          refLocal: 'L-10',
        }
      : null,
  ),
  idPorRef: vi.fn(async (ref: string) => (ref === 'FA10' ? 10 : null)),
  idPorRefParecida: vi.fn(async () => null),
  domicilio: vi.fn(async () => null),
  resolucionActiva: vi.fn(async () => ({
    prefijo: 'FA',
    resolucion: 18764000001n,
    de: 1,
    a: 1000,
    fechaDesde: '2026-01-01',
    fechaHasta: '2027-01-01',
    infoQr: null,
  })),
  cufe: vi.fn(async () => 'abc123'),
  lineas: vi.fn(async () => [linea]),
  impuestosPorTarifa: vi.fn(async () => [
    { base: 10000, tarifaIva: 19, iva: 1900.5, tarifaLocal: 0, impuestoLocal: 0 },
  ]),
  cantidadesDevueltas: vi.fn(async () => new Map([[7, 1]])),
};
const facturasPosFalso = {
  todasLasCuentas: vi.fn(async () => [{ id: 3, nombre: 'Efectivo' }]),
};
const tercerosFalso = {
  basicosPorIds: vi.fn(async () => [{ id: 3, nombre: 'CLIENTE', documento: '900' }]),
};
const puntosFalso = {
  actualizarFueraDeTransaccion: vi.fn(async () => undefined),
  resumen: vi.fn(async () => ({
    acumulados: 30,
    proximosVencer: 5,
    fechaVencimiento: '2027-01-31 00:00:00',
  })),
  loteDeFactura: vi.fn(async () => null),
};
const productosFalso = {
  paraFactura: vi.fn(async () => [
    { id: 7, ref: 'P7', etiqueta: 'Cerveza', porLotes: 1, codigoBarras: null },
  ]),
  impuestosExtra: vi.fn(async () => [{ idProducto: 7, tipo: 1, estado: 1, tarifa: '2.50' }]),
  stock: vi.fn(async () => [{ idProducto: 7, idAlmacen: 2, cantidad: 49.9 }]),
  basicosPorIds: vi.fn(async () => [{ id: 7, ref: 'P7', etiqueta: 'Cerveza' }]),
  idsQueContienen: vi.fn(async () => [7]),
};
const constantesFalso = {
  porNombres: vi.fn(async () => [{ nombre: 'FOOTERLEGAL', valor: 'Legal' }]),
};
const consultasFalso = {
  llamarProcedimientoConBloqueo: vi.fn(async (): Promise<Record<string, unknown>> => ({
    idFactura: 10,
    status: 1,
  })),
};
const listadoFalso = {
  facturas: vi.fn(async () => [
    {
      id: 10,
      ref: 'FA10',
      type: 0,
      fecha: null,
      totalIva: 1900.9,
      totalSinIva: 10000,
      total: 11900.9,
      idCliente: 3,
      notaPrivada: null,
      idExtras: null,
      idApertura: null,
      tipoFac: null,
      metodoPago: null,
      refLocal: null,
    },
  ]),
  domicilios: vi.fn(async () => new Map()),
  conteoLineas: vi.fn(async () => new Map([[10, { lineas: 1, deDomicilio: 1 }]])),
  lineas: vi.fn(async () => []),
};
const aperturasFalso = {
  ids: vi.fn(async () => []),
  refLocalesPorIds: vi.fn(async () => new Map()),
};
const reloj = { ahora: () => new Date(2026, 10, 29, 15, 30, 0) };

describe('contrato apipos: detalle, notas crédito y listado de facturas', () => {
  let app: NestExpressApplication;
  const post = (ruta: string, cuerpo: object = {}, apiKey = API_KEY) =>
    request(app.getHttpServer()).post(`${BASE}/${ruta}`).set('DOLAPIKEY', apiKey).send(cuerpo);

  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [UsuariosRepositorio, usuariosFalso],
        [PermisosRepositorio, permisosFalso],
        [DetalleFacturaRepositorio, detalleFalso],
        [FacturasPosRepositorio, facturasPosFalso],
        [TercerosRepositorio, tercerosFalso],
        [PuntosRepositorio, puntosFalso],
        [ProductosRepositorio, productosFalso],
        [ConstantesRepositorio, constantesFalso],
        [ConsultasPdoLegado, consultasFalso],
        [ListadoFacturasRepositorio, listadoFalso],
        [AperturasRepositorio, aperturasFalso],
        [Reloj, reloj],
      ],
    });
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => vi.clearAllMocks());

  describe('facturepos/detalleFactura', () => {
    it('sin permiso backend → 401', async () => {
      const res = await post('facturepos/detalleFactura', { idFacture: 10 }, API_KEY_CAJERO).expect(
        401,
      );
      expect(res.body.message).toBe('Este usuario no tiene permisos para esta accion');
    });

    it('sin idFacture ni ref, o inexistente → 401 con los textos de apipos', async () => {
      let res = await post('facturepos/detalleFactura', {}).expect(401);
      expect(res.body.message).toBe(
        'El "idFacture" o la "referencia" es obligatoria para realizar la búsqueda.',
      );
      res = await post('facturepos/detalleFactura', { ref: 'NO' }).expect(401);
      expect(res.body.message).toBe(
        'No existe una factura con esa referencia ni con ese ID, porfavor contacte al administrador.',
      );
      res = await post('facturepos/detalleFactura', { idFacture: '99' }).expect(401);
      expect(res.body.message).toBe(
        'No existe una factura con ese ID, porfavor contacte al administrador.',
      );
    });

    it('arma el detalle como datosFactura (redondeo de PHP, impuestos extra, devoluciones)', async () => {
      const res = await post('facturepos/detalleFactura', { ref: 'FA10' }).expect(200);
      expect(puntosFalso.actualizarFueraDeTransaccion).toHaveBeenCalledWith(3);
      expect(res.body).toMatchObject({
        id: 10,
        numerFactura: 'FA10',
        tipoFac: 1,
        refLocal: 'L-10',
        nombreCliente: 'CLIENTE',
        documentoCliente: '900',
        cambio: 500,
        efectivo: 20000,
        // round() de PHP: -11900.5 → -11901 (Math.round daría -11900).
        totalPagado: -11901,
        subTotal: 10000,
        totalIva: 1901,
        metodoPago: [
          { metodo: 'Efectivo', valor: 11900.5 },
          { metodo: 'Método no encontrado', valor: 0 },
        ],
        otrosImpuestos: 121,
        totalDescuento: 150,
        QR: 'https://catalogo-vpfe.dian.gov.co/document/searchqr?documentkey=abc123',
        CUFE: 'CUFE: abc123',
        mensajeAlerta: '',
        resolucion:
          'Numeración 18764000001 habilitada desde FA1     hasta FA1000 - Fecha inicial 2026-01-01 - Fecha final 2027-01-01',
        puntosAcumulados: 30,
        puntosVenta: 0,
        puntosVencimiento: 5,
        fechaPuntosVencimiento: '2027-01-31',
        footerLegal: 'Legal',
        footerGratitud: '',
        domiTipoDescripcion: '',
        notaPrivada: '',
        items: [
          {
            qty: 2,
            descuento: 150,
            total_iva: 1900,
            total_base: 5000,
            total_impuestos: 0,
            total: 11900,
            total_mas_impuesto: 12020,
            label: 'Cerveza',
            ref: 'P7',
            lote: 'L1',
            stock: [{ idAlmacen: 2, cantidad: 49 }],
            codigo_barras: 'P7',
            id_producto: 7,
            devolucion: 1,
          },
        ],
        impuestos: [
          { tipo: 'iva', tarifa: 19, base: 10000, valor: 1901 },
          { tipo: 'IBUA', tarifa: 2.5, base: 10000, valor: 121 },
        ],
        facturaOriginal: '',
      });
    });
  });

  describe('facturepos/cancelarfactura', () => {
    it('arma los 21 parámetros, con candado por refLocal, y responde el detalle', async () => {
      const res = await post('facturepos/cancelarfactura', {
        idFacture: '10',
        refLocal: 'NC-1',
        fk_bank_terminal: 3,
        lines: [{ idProduct: '7', cant: '1.5', discount: 5 }],
        metodoPago: [{ idMetodo: 4, valor: 7950 }],
        numeracionLocal: 'true',
      }).expect(200);
      expect(res.body.id).toBe(10);
      const [sp, valores, candado] = consultasFalso.llamarProcedimientoConBloqueo.mock
        .calls[0] as unknown as [string, unknown[], string];
      expect(sp).toBe('sp_pos_nota_credito_crear');
      expect(candado).toBe('nota-credito:NC-1');
      expect(valores).toHaveLength(21);
      expect(valores.slice(0, 3)).toEqual([null, 10, null]);
      expect(JSON.parse(valores[3] as string)[0]).toMatchObject({
        idProduct: 7,
        cant: 1.5,
        descuentoPorcentaje: 5,
        lote: null,
      });
      expect(valores.slice(5, 13)).toEqual([
        'NC-1',
        null,
        '[{"idMetodo":4,"valor":7950}]',
        3,
        0,
        null,
        1,
        true,
      ]);
    });

    it('sin idFactura del procedimiento → 400 con su resultado', async () => {
      consultasFalso.llamarProcedimientoConBloqueo.mockResolvedValueOnce({
        idFactura: null,
        status: 2,
        message: 'ya fue devuelto',
      });
      await post('facturepos/cancelarfactura', { refLocal: 'NC-2' })
        .expect(400)
        .expect((r) => expect(r.body).toMatchObject({ idFactura: null, status: 2 }));
    });

    it('corrige apipos: un error del procedimiento → 500 solo con el mensaje de MySQL', async () => {
      consultasFalso.llamarProcedimientoConBloqueo.mockRejectedValueOnce(
        Object.assign(new Error('Failed query: CALL ... params: secreto'), {
          sqlMessage: 'Factura origen no encontrada',
        }),
      );
      const res = await post('facturepos/cancelarfactura', { refLocal: 'NC-3' }).expect(500);
      expect(res.body).toMatchObject({ status: 0, message: 'Factura origen no encontrada' });
      expect(JSON.stringify(res.body)).not.toContain('secreto');
    });
  });

  describe('listado (facturesPerUser, facturesPerProduct, pos/factures/list)', () => {
    it.each(['facturepos/facturesPerUser', 'facturepos/facturesPerProduct', 'pos/factures/list'])(
      '%s responde el listado',
      async (ruta) => {
        const res = await post(ruta, { producto: 'cerv' }).expect(200);
        expect(res.body).toEqual({
          rows: 1,
          pages: 1,
          factures: [
            expect.objectContaining({
              rowid: 10,
              date_valid: '2026-11-29',
              total_iva: 1900,
              type: '',
              metodoPago: [],
              domicilio: false,
              esFactura: true,
              // Corrige apipos: sin extrafields era un 500.
              fk_apertura: null,
              ref_local: null,
              nombreCliente: 'CLIENTE(900)',
              fk_caja_local: '',
              genera_domicilio: false,
              items: [],
            }),
          ],
        });
        expect(listadoFalso.facturas).toHaveBeenCalledWith(
          expect.objectContaining({ idsProductos: [7] }),
        );
      },
    );

    it('cliente → límite 50 salvo que venga limit; caja inexistente → lista vacía de aperturas', async () => {
      await post('pos/factures/list', { byIdClient: 3, fk_caja_local: 'X' }).expect(200);
      expect(listadoFalso.facturas).toHaveBeenLastCalledWith(
        expect.objectContaining({ idCliente: 3, limite: 50, idsAperturas: [] }),
      );
      await post('pos/factures/list', { socid: 3, limit: 5 }).expect(200);
      expect(listadoFalso.facturas).toHaveBeenLastCalledWith(
        expect.objectContaining({ idCliente: 3, limite: 5 }),
      );
    });

    it('sin resultados → { rows: 0, factures: [], mensaje }', async () => {
      listadoFalso.facturas.mockResolvedValueOnce([]);
      await post('pos/factures/list', {}).expect(200).expect({
        rows: 0,
        factures: [],
        mensaje: 'No se encontraron facturas con los filtros indicados',
      });
    });

    it('corrige apipos (S7): byUser de otro usuario sin ser administrador → 403', async () => {
      await post('pos/factures/list', { byUser: 9 }, API_KEY_CAJERO).expect(403);
      await post('pos/factures/list', { byUser: 2 }, API_KEY_CAJERO).expect(200);
    });
  });
});
