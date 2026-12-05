import type { NestExpressApplication } from '@nestjs/platform-express';
import { ConsultasPdoLegado, TransaccionesLegado } from '@erp/database';
import { cifrarApiKeyDolibarr } from '@erp/dolibarr';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Reloj } from '@erp/shared';
import request from 'supertest';
// Solo en tests se importan archivos internos, para reemplazar el acceso a la base.
import { PermisosRepositorio } from '../../../libs/domain/src/auth/permisos.repositorio.js';
import { UsuariosRepositorio } from '../../../libs/domain/src/auth/usuarios.repositorio.js';
import { ConstantesRepositorio } from '../../../libs/domain/src/configuracion/constantes.repositorio.js';
import { DocumentoDianRepositorio } from '../../../libs/domain/src/facturacion/documento-dian.repositorio.js';
import { TransaccionesDianRepositorio } from '../../../libs/domain/src/facturacion/transacciones-dian.repositorio.js';
import { crearAppPrueba } from './crear-app.js';

const API_KEY = 'ApiKeyErp';
const USUARIO: UsuarioAutenticado = { id: 5, login: 'erp', nombre: 'E', admin: false, entity: 1 };
const TOKEN = 'abcdefghijABCDEFGHIJ0123456789abcdefghij';

const usuariosFalso = {
  buscarActivoPorApiKey: vi.fn(async ({ apiKeys }: { apiKeys: string[] }) =>
    apiKeys.includes(cifrarApiKeyDolibarr(API_KEY, 'clave-de-prueba')) ? USUARIO : null,
  ),
};
const constantes = new Map<string, string>([['MAIN_INFO_SOCIETE_NOM', 'EMPRESA S.A.S.']]);
const constantesFalso = {
  porNombres: vi.fn(async (nombres: string[]) =>
    nombres.flatMap((n) =>
      constantes.has(n) ? [{ nombre: n, entidad: 1, valor: constantes.get(n)! }] : [],
    ),
  ),
};
const dianFalso = {
  armarJson: vi.fn(async (): Promise<Record<string, unknown>> => ({
    status: 1,
    message: 'ok',
    cufe: 'C1',
  })),
  tiposDeFacturas: vi.fn(async (ids: number[]) => new Map(ids.map((i) => [i, i === 20 ? 2 : 0]))),
  cerrarProcesadasAnteriormente: vi.fn(async () => undefined),
  pendientes: vi.fn(async (tabla: string) =>
    tabla.includes('_pos_') ? [{ rowid: 2, fk_factura: 20 }] : [{ rowid: 1, fk_factura: 10 }],
  ),
  conJson: vi.fn(async (tabla: string) =>
    tabla.includes('_pos_')
      ? [{ rowid: 9, fk_factura: 11, json_dian: '{"otra":1}' }]
      : [
          {
            rowid: 8,
            fk_factura: 10,
            json_dian:
              '{"dataFactura":{"invoice_lines":[{"ref":"P7","description":""},{"ref":"P8","description":"ok"}]}}',
          },
        ],
  ),
  marcarValidado: vi.fn(async () => undefined),
  etiquetaPorRef: vi.fn(async (ref: string) => (ref === 'P7' ? 'Cerveza' : null)),
};
const documentoFalso = {
  factura: vi.fn(async (id: number) =>
    id === 10
      ? {
          rowid: 10,
          ref: 'FE10',
          ref_client: null,
          type: 0,
          fk_statut: 1,
          datef: '2026-11-28',
          datec: '2026-11-28 10:00:00',
          date_lim_reglement: '2026-11-28',
          fk_soc: 2,
          fk_cond_reglement: 0,
          fk_mode_reglement: 0,
          fk_account: 0,
          multicurrency_code: 'COP',
          total_ht: 10000,
          total_tva: 1900,
          total_ttc: 11900,
          tipo_fac: '1',
          metodoPago: '[{"idMetodo":3,"valor":11900}]',
        }
      : null,
  ),
  transaccion: vi.fn(async () => ({
    cufe: 'CUFE10',
    cude: null,
    qr: 'https://dian/qr?k=CUFE10',
    date_creation: '2026-11-28 10:05:00',
    file_name: 'fv10',
  })),
  resolucion: vi.fn(async () => null),
  cliente: vi.fn(async () => ({
    nom: 'CLIENTE',
    siren: '900',
    address: null,
    zip: null,
    town: null,
    phone: null,
    email: null,
    clasificacion: null,
  })),
  lineas: vi.fn(async () => [
    {
      label: 'Cerveza',
      description: '<p>Lata</p>',
      producto: 'Cerveza',
      qty: 1,
      tva_tx: 19,
      total_tva: 1900,
      localtax1_tx: 0,
      total_localtax1: 0,
      total_ttc: 11900,
      special_code: 0,
      unidad_corta: null,
      unidad: null,
    },
  ]),
  retencionesDeLineas: vi.fn(async () => []),
  cuentas: vi.fn(async () => new Map([[3, { rowid: 3, ref: 'LIQ', label: 'Efectivo' }]])),
  terminoPago: vi.fn(async () => null),
  modoPago: vi.fn(async () => null),
  clasificacionTributaria: vi.fn(async () => null),
  idTerceroDeFactura: vi.fn(async (id: number) => (id === 10 ? 2 : null)),
  tokenDeFactura: vi.fn(async () => TOKEN),
  crearToken: vi.fn(async () => undefined),
  usarToken: vi.fn(async (t: string) => (t === TOKEN ? 10 : null)),
  registrarEnvio: vi.fn(async () => undefined),
};
const reloj = { ahora: () => new Date(2026, 10, 29, 15, 30, 0) };

describe('contrato apipos: JSON DIAN, PDF DIAN, link público y envío de facturas', () => {
  let app: NestExpressApplication;
  const conClave = (r: request.Test) => r.set('DOLAPIKEY', API_KEY);

  // S13: el usuario 5 tiene el permiso enviarFactura/write.
  const permisosFalso = {
    directos: vi.fn(async (id: number) =>
      id === 5 ? [{ perms: 'enviarFactura', subperms: 'write' }] : [],
    ),
    porGrupos: vi.fn(async () => []),
  };

  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [UsuariosRepositorio, usuariosFalso],
        [PermisosRepositorio, permisosFalso],
        [ConstantesRepositorio, constantesFalso],
        [TransaccionesDianRepositorio, dianFalso],
        [DocumentoDianRepositorio, documentoFalso],
        [
          ConsultasPdoLegado,
          { filas: vi.fn(async () => []), llamarProcedimientoConBloqueo: vi.fn() },
        ],
        [TransaccionesLegado, { conBloqueo: vi.fn(async (_n: string, fn: () => unknown) => fn()) }],
        [Reloj, reloj],
      ],
    });
  });

  afterAll(async () => {
    await app.close();
    vi.restoreAllMocks();
  });

  beforeEach(() => vi.clearAllMocks());

  it('corrige apipos (S12): actualizarTransaccion y validarDescripciones exigen DOLAPIKEY', async () => {
    await request(app.getHttpServer())
      .get('/api/api.php/integrospos/facturepos/dian/actualizarTransaccion/10')
      .expect(401);
    await request(app.getHttpServer())
      .get('/api/api.php/integrospos/facturepos/dian/validarDescripciones')
      .expect(401);
  });

  it('actualizarTransaccion: una factura (nota crédito con su SP) y el modo masivo', async () => {
    await conClave(
      request(app.getHttpServer()).get(
        '/api/api.php/integrospos/facturepos/dian/actualizarTransaccion/20?regenerarCufe=1',
      ),
    )
      .expect(200)
      .expect({ status: 1, message: 'ok', cufe: 'C1' });
    expect(dianFalso.armarJson).toHaveBeenCalledWith(20, true, true);
    const res = await conClave(
      request(app.getHttpServer()).get(
        '/api/api.php/integrospos/facturepos/dian/actualizarTransaccion/0?fecha=2026-11-01',
      ),
    ).expect(200);
    expect(res.body).toMatchObject({
      status: 1,
      total_pendientes: 2,
      total_exitosas: 2,
      total_fallidas: 0,
    });
    expect(dianFalso.pendientes).toHaveBeenCalledWith(expect.any(String), '2026-11-01');
  });

  it('validarDescripciones: completa la descripción vacía y marca las inválidas', async () => {
    const res = await conClave(
      request(app.getHttpServer()).get(
        '/api/api.php/integrospos/facturepos/dian/validarDescripciones',
      ),
    ).expect(200);
    expect(res.body).toEqual({
      facturacione_config_factura_transaccion_dian: {
        revisadas: 1,
        corregidas: [{ rowid: 8, fk_factura: 10, refs: ['P7'] }],
        corregidas_texto: 'fk_factura=10 ref=P7',
        invalidas: [],
      },
      facturacione_config_factura_pos_transaccion_dian: {
        revisadas: 1,
        corregidas: [],
        corregidas_texto: '',
        invalidas: [9],
      },
    });
    expect(dianFalso.marcarValidado).toHaveBeenCalledWith(
      'facturacione_config_factura_transaccion_dian',
      8,
      1,
      '{"dataFactura":{"invoice_lines":[{"ref":"P7","description":"Cerveza"},{"ref":"P8","description":"ok"}]}}',
    );
  });

  it('pdfDian: PDF en base64 y link público', async () => {
    const res = await conClave(
      request(app.getHttpServer()).post('/api/api.php/integrospos/facturepos/pdfDian'),
    )
      .send({ idFactura: 10 })
      .expect(200);
    expect(res.body.nombreArchivo).toBe('fv10.pdf');
    expect(
      Buffer.from(res.body.pdf as string, 'base64')
        .subarray(0, 5)
        .toString(),
    ).toBe('%PDF-');
    expect(res.body.url).toMatch(new RegExp(`/api/f/${TOKEN}$`));
    const r2 = await conClave(
      request(app.getHttpServer()).post('/api/api.php/integrospos/facturepos/pdfDian'),
    )
      .send({})
      .expect(401);
    expect(r2.body.message).toBe("El campo 'idFactura' es obligatorio.");
  });

  it('GET /api/f/{token}: PDF público; token inválido → 404 en texto', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/f/${TOKEN}`)
      .expect(200)
      .expect('Content-Type', 'application/pdf');
    expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
    await request(app.getHttpServer())
      .get('/api/f/no-valido')
      .expect(404)
      .expect('El enlace de la factura no es válido.');
  });

  it('enviarFactura: validaciones y envío por WhatsApp (Meta simulado)', async () => {
    const enviar = (cuerpo: object) =>
      conClave(
        request(app.getHttpServer()).post('/api/api.php/integrospos/facturepos/enviarFactura'),
      ).send(cuerpo);
    permisosFalso.directos.mockResolvedValueOnce([]);
    await enviar({ idFactura: 10, canal: 'correo', destino: 'a@b.co' })
      .expect(403)
      .expect({ success: false, error: 'No tiene permiso para enviar facturas.' });
    await enviar({ idFactura: 10, canal: 'fax' })
      .expect(422)
      .expect({ success: false, error: 'El canal de envío debe ser correo o WhatsApp.' });
    await enviar({ idFactura: 10, canal: 'whatsapp', destino: '+57 300 123 4567' })
      .expect(400)
      .expect({
        success: false,
        error: 'La empresa no tiene WhatsApp Business configurado.',
        codigo: 'whatsapp_no_configurado',
      });

    constantes.set('INTEGROS_WHATSAPP_TOKEN', 'tok');
    constantes.set('INTEGROS_WHATSAPP_PHONE_ID', '123');
    constantes.set('INTEGROS_WHATSAPP_PLANTILLA', 'factura');
    const fetchFalso = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('{"messages":[{}]}', { status: 200 }));
    const res = await enviar({
      idFactura: 10,
      canal: 'whatsapp',
      destino: '+57 300 123 4567',
      idUsuario: 99,
    }).expect(200);
    expect(res.body).toMatchObject({ success: true, canal: 'whatsapp', destino: '573001234567' });
    expect(fetchFalso.mock.calls[0][0]).toBe('https://graph.facebook.com/v21.0/123/messages');
    // Corrige apipos (S7): el envío queda a nombre del usuario de la DOLAPIKEY, no de idUsuario.
    expect(documentoFalso.registrarEnvio).toHaveBeenCalledWith(
      expect.objectContaining({ idUsuario: 5, exito: true }),
    );
  });
});
