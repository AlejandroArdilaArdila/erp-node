import type { NestExpressApplication } from '@nestjs/platform-express';
import { cifrarApiKeyDolibarr } from '@erp/dolibarr';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import request from 'supertest';
// Solo en tests se importan archivos internos, para reemplazar el acceso a la base.
import { UsuariosRepositorio } from '../../../libs/domain/src/auth/usuarios.repositorio.js';
import { CotizacionesRepositorio } from '../../../libs/domain/src/facturacion/cotizaciones.repositorio.js';
import { DocumentosCajaRepositorio } from '../../../libs/domain/src/pos/documentos-caja.repositorio.js';
import { RegistrosPosRepositorio } from '../../../libs/domain/src/pos/registros-pos.repositorio.js';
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
};
const documentosFalso = {
  respaldarPedido: vi.fn(async () => undefined),
  respaldarNotaCredito: vi.fn(async () => undefined),
};
const registrosFalso = {
  vaciarEventosWss: vi.fn(async () => undefined),
  eliminarAuditoriaAntesDe: vi.fn(async () => 12),
};
const cotizacionesFalso = { refLocalesProvisionales: vi.fn(async () => ['7-COT-1']) };

describe('contrato apipos: respaldos y mantenimiento del POS', () => {
  let app: NestExpressApplication;
  const post = (ruta: string, cuerpo: object = {}) =>
    request(app.getHttpServer()).post(`${BASE}/${ruta}`).set('DOLAPIKEY', API_KEY).send(cuerpo);

  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [UsuariosRepositorio, usuariosFalso],
        [DocumentosCajaRepositorio, documentosFalso],
        [RegistrosPosRepositorio, registrosFalso],
        [CotizacionesRepositorio, cotizacionesFalso],
      ],
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('pos/backup/pedido: sin refLocal → 401; con refLocal → { ok: true }', async () => {
    const res = await post('pos/backup/pedido', {}).expect(401);
    expect(res.body.message).toBe("El campo 'refLocal' es obligatorio.");
    await post('pos/backup/pedido', {
      refLocal: 'P-1',
      cotizacion: true,
      fechaConfirmacion: '2026-11-29T15:00:00Z',
      datosPedido: { a: 1 },
    })
      .expect(200)
      .expect({ ok: true });
    expect(documentosFalso.respaldarPedido).toHaveBeenCalledWith(
      expect.objectContaining({
        refLocal: 'P-1',
        cotizacion: 1,
        sincronizadoErp: null,
        fechaConfirmacion: '2026-11-29 10:00:00',
        datosPedidoJson: '{"a":1}',
      }),
    );
  });

  it('pos/backup/notaCredito → { ok: true } con el total exacto', async () => {
    await post('pos/backup/notaCredito', { refLocal: 'NC-1', totalConIva: 1190.5 })
      .expect(200)
      .expect({ ok: true });
    expect(documentosFalso.respaldarNotaCredito).toHaveBeenCalledWith(
      expect.objectContaining({ refLocal: 'NC-1', totalConIva: '1190.5', fecha: null }),
    );
  });

  it('pos/configuracion/limpiarEventosWss y limpiarAuditoriaAntigua', async () => {
    await post('pos/configuracion/limpiarEventosWss').expect(200).expect({ ok: true });
    await post('pos/configuracion/limpiarAuditoriaAntigua')
      .expect(200)
      .expect({ ok: true, eliminados: 12 });
    expect(registrosFalso.eliminarAuditoriaAntesDe).toHaveBeenCalledWith(expect.any(String), [
      '7-COT-1',
    ]);
  });

  it('terminales/integrosTokenClose sin DOLAPIKEY → 401 Unauthenticated.', async () => {
    const res = await request(app.getHttpServer())
      .post(`${BASE}/terminales/integrosTokenClose`)
      .expect(401);
    expect(res.body.message).toBe('Unauthenticated.');
  });
});
