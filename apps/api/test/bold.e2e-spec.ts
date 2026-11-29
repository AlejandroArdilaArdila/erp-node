import { createHmac } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { TransaccionesLegado } from '@erp/database';
import { cifrarApiKeyDolibarr } from '@erp/dolibarr';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Reloj } from '@erp/shared';
import request from 'supertest';
// Solo en tests se importan archivos internos, para reemplazar el acceso a la base y a Bold.
import { UsuariosRepositorio } from '../../../libs/domain/src/auth/usuarios.repositorio.js';
import { BoldCliente } from '../../../libs/domain/src/pagos/bold.cliente.js';
import { BoldRepositorio } from '../../../libs/domain/src/pagos/bold.repositorio.js';
import { crearAppPrueba } from './crear-app.js';

const API_KEY = 'ApiKeyCajero';
const USUARIO: UsuarioAutenticado = { id: 5, login: 'caja', nombre: 'C', admin: false, entity: 1 };
const usuariosFalso = {
  buscarActivoPorApiKey: vi.fn(async ({ apiKeys }: { apiKeys: string[] }) =>
    apiKeys.includes(cifrarApiKeyDolibarr(API_KEY, 'clave-de-prueba')) ? USUARIO : null,
  ),
};
const config = {
  rowid: 1,
  fk_sucursal: 0,
  activo: 1,
  ambiente: 'produccion',
  llave_identidad_pagos: 'LLAVE-PAGOS',
  llave_identidad_boton: 'LLAVE-BOTON',
  llave_identidad_datafono: 'LLAVE-DATAFONO',
  llave_secreta_datafono: 'SECRETA',
  llave_secreta_boton: null,
  llave_secreta_pagos: null,
  terminal_model: 'N86',
  terminal_serial: 'SERIAL1',
  user_email: 'caja@empresa.co',
  metodo_pago: 'POS',
};
const transacciones = new Map<string, Record<string, unknown>>();
const boldRepoFalso = {
  conSucursales: vi.fn(async () => false),
  configuracion: vi.fn(async () => config),
  todasLasConfiguraciones: vi.fn(async () => [config]),
  transaccion: vi.fn(
    async (columna: string, valor: unknown) =>
      [...transacciones.values()].find((t) => t[columna] === valor) ?? null,
  ),
  crearTransaccion: vi.fn(async (d: Record<string, unknown>) => {
    transacciones.set(String(d.referencia), {
      rowid: transacciones.size + 1,
      webhook: null,
      payment_id: null,
      ...d,
    });
  }),
  actualizarTransaccion: vi.fn(async (rowid: unknown, cambios: Record<string, unknown>) => {
    const t = [...transacciones.values()].find((x) => x.rowid === rowid)!;
    Object.assign(t, cambios);
  }),
  claveReceptorWss: vi.fn(async () => null),
  apiKeyDeUsuario: vi.fn(async () => null),
};
const clienteFalso = {
  llamar: vi.fn(async (_m: string, url: string): Promise<[number, Record<string, unknown>]> => {
    if (url.endsWith('/v1/payment-intent')) return [201, { payload: { reference_id: 'x' } }];
    if (url.endsWith('/v1/payment')) {
      return [
        201,
        {
          payload: {
            transaction_id: 'TX1',
            next_actions: {
              qr_payload: 'data:image/png;base64,QUJD',
              expires_at: 1795000000000000000,
            },
          },
        },
      ];
    }
    if (url.endsWith('/payments/app-checkout'))
      return [201, { payload: { integration_id: 'INT-9' } }];
    return [500, {}];
  }),
  emitirWss: vi.fn(async () => undefined),
};
const reloj = { ahora: () => new Date(2026, 10, 29, 15, 30, 0) };
const firma = (cuerpo: string, llave: string) =>
  createHmac('sha256', llave).update(Buffer.from(cuerpo).toString('base64')).digest('hex');

describe('contrato apipos: cobros Bold', () => {
  let app: NestExpressApplication;
  const post = (ruta: string, cuerpo: object) =>
    request(app.getHttpServer())
      .post(`/api/api.php/integrospos/bold/${ruta}`)
      .set('DOLAPIKEY', API_KEY)
      .send(cuerpo);
  const webhook = (cuerpo: string, f: string) =>
    request(app.getHttpServer())
      .post('/api/bold/webhook')
      .set('Content-Type', 'application/json')
      .set('x-bold-signature', f)
      .send(cuerpo);

  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [UsuariosRepositorio, usuariosFalso],
        [BoldRepositorio, boldRepoFalso],
        [BoldCliente, clienteFalso],
        [TransaccionesLegado, { conBloqueo: vi.fn(async (_n: string, fn: () => unknown) => fn()) }],
        [Reloj, reloj],
      ],
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('validación de Laravel (422, mensajes en inglés como apipos)', async () => {
    await post('qr', { idSucursal: 'a', monto: 0.5 })
      .expect(422)
      .expect({
        ok: false,
        errores: {
          idSucursal: ['The id sucursal field must be an integer.'],
          monto: ['The monto field must be at least 1.'],
        },
      });
  });

  it('qr: QR Bre-B en base64 (sin el prefijo data:) con su vencimiento', async () => {
    const res = await post('qr', {
      idSucursal: 0,
      monto: 25000,
      referencia: 'VENTA-1',
      refLocal: 'L-1',
    }).expect(201);
    expect(res.body).toMatchObject({
      ok: true,
      tipo: 'QR',
      modoQr: 'BREB',
      referencia: 'VENTA-1',
      monto: 25000,
      estado: 'PENDIENTE',
      qr: null,
      qr_image: 'QUJD',
      url: null,
      transactionId: 'TX1',
    });
    expect(res.body.expira_en).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
    expect(transacciones.get('VENTA-1')).toMatchObject({
      tipo: 'QR',
      qr_modo: 'BREB',
      fk_user: 5,
      ref_local: 'L-1',
    });
  });

  it('referencia ya usada → se genera una nueva', async () => {
    const res = await post('datafono', {
      idSucursal: 0,
      monto: 1000,
      referencia: 'VENTA-1',
    }).expect(201);
    expect(res.body.referencia).toMatch(/^POS-261129153000-[A-Z0-9]{6}$/);
    expect(res.body).toMatchObject({
      ok: true,
      tipo: 'DATAFONO',
      integrationId: 'INT-9',
      estado: 'PENDIENTE',
    });
  });

  it('transaccion/{ref}: 404 si no existe', async () => {
    await request(app.getHttpServer())
      .get('/api/api.php/integrospos/bold/transaccion/NO')
      .set('DOLAPIKEY', API_KEY)
      .expect(404)
      .expect({ ok: false, message: 'No existe el cobro Bold NO' });
  });

  it('webhook: firma inválida → 401; válida aprueba el cobro una sola vez', async () => {
    const cuerpo = JSON.stringify({
      type: 'SALE_APPROVED',
      data: { payment_id: 'PAY-1', payment_method: 'CARD', metadata: { reference: 'VENTA-1' } },
    });
    await webhook(cuerpo, 'mala').expect(401).expect({ ok: false, message: 'Firma invalida' });
    await webhook(cuerpo, firma(cuerpo, 'SECRETA'))
      .expect(200)
      .expect({ ok: true, procesado: true });
    expect(transacciones.get('VENTA-1')).toMatchObject({
      estado: 'APROBADO',
      payment_id: 'PAY-1',
      webhook: cuerpo,
    });
  });

  it('corrige apipos (S14): la llave vacía de pruebas no aprueba un cobro de producción', async () => {
    config.ambiente = 'pruebas';
    transacciones.set('PROD-1', {
      rowid: 99,
      referencia: 'PROD-1',
      ambiente: 'produccion',
      estado: 'PENDIENTE',
      tipo: 'DATAFONO',
      webhook: null,
      payment_id: null,
    });
    const cuerpo = JSON.stringify({
      type: 'SALE_APPROVED',
      data: { payment_id: 'X', metadata: { reference: 'PROD-1' } },
    });
    await webhook(cuerpo, firma(cuerpo, '')).expect(200).expect({ ok: true, procesado: false });
    expect(transacciones.get('PROD-1')?.estado).toBe('PENDIENTE');
    config.ambiente = 'produccion';
  });
});
