import type { NestExpressApplication } from '@nestjs/platform-express';
import { TransaccionesLegado } from '@erp/database';
import { cifrarApiKeyDolibarr } from '@erp/dolibarr';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import request from 'supertest';
// Solo en tests se importan archivos internos, para reemplazar el acceso a la base.
import { UsuariosRepositorio } from '../../../libs/domain/src/auth/usuarios.repositorio.js';
import { CotizacionesRepositorio } from '../../../libs/domain/src/facturacion/cotizaciones.repositorio.js';
import { ProductosRepositorio } from '../../../libs/domain/src/productos/productos.repositorio.js';
import { TercerosRepositorio } from '../../../libs/domain/src/terceros/terceros.repositorio.js';
import { crearAppPrueba } from './crear-app.js';

const BASE = '/api/api.php/integrospos';
const API_KEY = 'ApiKeyCajero';
const USUARIO: UsuarioAutenticado = {
  id: 5,
  login: 'cajero',
  nombre: 'C',
  admin: false,
  entity: 1,
};

const usuariosFalso = {
  buscarActivoPorApiKey: vi.fn(async ({ apiKeys }: { apiKeys: string[] }) =>
    apiKeys.includes(cifrarApiKeyDolibarr(API_KEY, 'clave-de-prueba')) ? USUARIO : null,
  ),
  nombresPorIds: vi.fn(async () => [{ id: 7, login: 'otro', nombre: 'Julián', apellido: 'Ruiz' }]),
};
const cotizacionesFalso = {
  provisionales: vi.fn(async () => [
    {
      id: 3644,
      ref: '(PROV3644)',
      fecha: '2026-11-28 09:00:00',
      total: 66700.9,
      notaPrivada: null,
      ultimaModificacion: '2026-11-28 10:00:00',
      idCliente: 2,
      idUsuarioModifico: 7,
      idUsuarioAutor: 7,
      refLocal: '7-COT-1',
      enPedido: null,
      bloqueoUsuario: 0,
    },
  ]),
  ref: vi.fn(async (id: number) => (id === 3644 ? '(PROV3644)' : null)),
  extras: vi.fn(async () => ({ bloqueoUsuario: 7, enPedido: null, refLocal: '7-COT-1' })),
  guardarBloqueo: vi.fn(async () => undefined),
  llamarConCandadoDeVenta: vi.fn(async () => ({
    fk_facture: 3644,
    status: 1,
    message: 'Línea eliminada correctamente',
  })),
};
const tercerosFalso = {
  basicosPorIds: vi.fn(async () => [{ id: 2, nombre: 'CONSUMIDOR FINAL', documento: '2222' }]),
};
const productosFalso = {
  basicosPorIds: vi.fn(async () => []),
  preciosLista1: vi.fn(async () => []),
};
const transaccionesFalso = {
  ejecutar: vi.fn(async (fn: (tx: unknown) => unknown) => fn('TX')),
};

describe('contrato apipos: cotizaciones del POS', () => {
  let app: NestExpressApplication;
  const post = (ruta: string, cuerpo: object) =>
    request(app.getHttpServer()).post(`${BASE}/${ruta}`).set('DOLAPIKEY', API_KEY).send(cuerpo);

  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [UsuariosRepositorio, usuariosFalso],
        [CotizacionesRepositorio, cotizacionesFalso],
        [TercerosRepositorio, tercerosFalso],
        [ProductosRepositorio, productosFalso],
        [TransaccionesLegado, transaccionesFalso],
      ],
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('sin DOLAPIKEY → 401', async () => {
    await request(app.getHttpServer()).post(`${BASE}/facturepos/cotizacion/list`).expect(401);
  });

  it('facturepos/cotizacion/list', async () => {
    const res = await post('facturepos/cotizacion/list', {}).expect(200);
    expect(res.body).toEqual({
      rows: 1,
      cotizaciones: [
        expect.objectContaining({
          rowid: 3644,
          total: 66700,
          nombreCliente: 'CONSUMIDOR FINAL',
          usuarioModifico: 'Julián Ruiz',
        }),
      ],
    });
  });

  it('facturepos/cotizacion/validarEstado: bloqueada por otro', async () => {
    await post('facturepos/cotizacion/validarEstado', { idFactura: 3644, idUsuario: 5 })
      .expect(200)
      .expect({
        bloqueada: true,
        bloqueoUsuario: 7,
        bloqueoUsuarioLogin: 'otro',
        enPedido: false,
        esProvisional: true,
        ref: '(PROV3644)',
      });
  });

  it('facturepos/bloqueoCotizacion: la tiene otro → 400 { error }', async () => {
    const res = await post('facturepos/bloqueoCotizacion', {
      idFactura: 3644,
      idUsuario: 5,
    }).expect(400);
    expect(res.body.error).toBe(
      'La cotización ya está siendo editada. Bloqueada por: Julián Ruiz.',
    );
  });

  it('pos/factures/auditoria: existe → { auditoria: [] }; no existe → 404', async () => {
    await post('pos/factures/auditoria', { facid: 3644 }).expect(200).expect({ auditoria: [] });
    const res = await post('pos/factures/auditoria', { facid: 1 }).expect(404);
    expect(res.body.auditoria).toEqual([]);
  });

  it('DELETE pos/factures/item: bloqueada por otro usuario → 409 (corrige B16)', async () => {
    await request(app.getHttpServer())
      .delete(`${BASE}/pos/factures/item/3644/15`)
      .set('DOLAPIKEY', API_KEY)
      .expect(409)
      .expect((r) => {
        expect(r.body.error).toBe(
          'La cotización está siendo editada por otro usuario; solo quien la bloqueó o un administrador puede eliminarla.',
        );
      });
    expect(cotizacionesFalso.llamarConCandadoDeVenta).not.toHaveBeenCalled();
  });

  it('DELETE pos/factures/item/{factura}/{item}: toma los ids de la URL', async () => {
    cotizacionesFalso.extras.mockResolvedValueOnce({
      bloqueoUsuario: 5,
      enPedido: null,
      refLocal: '7-COT-1',
    });
    await request(app.getHttpServer())
      .delete(`${BASE}/pos/factures/item/3644/15`)
      .set('DOLAPIKEY', API_KEY)
      .expect(200)
      .expect({ fk_facture: 3644, status: 1, message: 'Línea eliminada correctamente' });
    expect(cotizacionesFalso.llamarConCandadoDeVenta).toHaveBeenCalledWith(
      'sp_pos_cotizacion_eliminar_item',
      [3644, null, 15, 5],
      '7-COT-1',
      false,
    );
  });
});
