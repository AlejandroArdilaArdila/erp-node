import type { NestExpressApplication } from '@nestjs/platform-express';
import { cifrarApiKeyDolibarr } from '@erp/dolibarr';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import request from 'supertest';
// Solo en tests se importan archivos internos, para reemplazar el acceso a la base.
import { UsuariosRepositorio } from '../../../libs/domain/src/auth/usuarios.repositorio.js';
import { VentaPosRepositorio } from '../../../libs/domain/src/facturacion/venta-pos.repositorio.js';
import { crearAppPrueba } from './crear-app.js';

const RUTA = '/api/api.php/integrospos/pos/ticket/payment';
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
};
const ventasFalso = { validar: vi.fn(), marcarCotizacion: vi.fn() };

const VENTA = {
  customerId: 7,
  employeeId: 5,
  cashId: 3,
  tipo_fac: 2,
  refLocal: 'VTA-1',
  lines: [{ idProduct: 15, cant: 1, lote: null, precioUnitario: 100, totalConIva: 119 }],
  metodoPago: [{ idMetodo: 1, valor: 119 }],
};

describe('contrato apipos: POST /api/api.php/integrospos/pos/ticket/payment', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [UsuariosRepositorio, usuariosFalso],
        [VentaPosRepositorio, ventasFalso],
      ],
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('sin DOLAPIKEY → 401 { message: "Unauthenticated." }', async () => {
    const res = await request(app.getHttpServer()).post(RUTA).send(VENTA).expect(401);
    expect(res.body).toEqual({ message: 'Unauthenticated.', requestId: expect.any(String) });
  });

  it('OK → 200 con el JSON del procedimiento tal cual', async () => {
    ventasFalso.validar.mockResolvedValueOnce({
      reason: 'OK',
      responseJson:
        '{"error": 1, "message": "OK", "idFactura": 55, "referencia": "MBOY-55", "statusAsientos": 1, "messageAsientos": "OK"}',
    });
    const res = await request(app.getHttpServer())
      .post(RUTA)
      .set('DOLAPIKEY', API_KEY)
      .send(VENTA)
      .expect(200);
    expect(res.text).toBe(
      '{"error":1,"message":"OK","idFactura":55,"referencia":"MBOY-55","statusAsientos":1,"messageAsientos":"OK"}',
    );
  });

  it('REQUIRED_FIELD → 401 con { error } del procedimiento', async () => {
    ventasFalso.validar.mockResolvedValueOnce({
      reason: 'REQUIRED_FIELD',
      responseJson: '{"error": "El campo \'customerId\' es obligatorio."}',
    });
    const res = await request(app.getHttpServer())
      .post(RUTA)
      .set('DOLAPIKEY', API_KEY)
      .send({ ...VENTA, customerId: 0 })
      .expect(401);
    expect(res.body).toEqual({ error: "El campo 'customerId' es obligatorio." });
  });

  it('CUPO_EXCEDIDO → 407', async () => {
    ventasFalso.validar.mockResolvedValueOnce({
      reason: 'CUPO_EXCEDIDO',
      responseJson: '{"error": "Cupo excedido"}',
    });
    await request(app.getHttpServer()).post(RUTA).set('DOLAPIKEY', API_KEY).send(VENTA).expect(407);
  });
});
