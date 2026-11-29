import type { NestExpressApplication } from '@nestjs/platform-express';
import { cifrarApiKeyDolibarr } from '@erp/dolibarr';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import request from 'supertest';
// Solo en tests se importan archivos internos, para reemplazar el acceso a la base.
import { PermisosRepositorio } from '../../../libs/domain/src/auth/permisos.repositorio.js';
import { UsuariosRepositorio } from '../../../libs/domain/src/auth/usuarios.repositorio.js';
import { ConstantesRepositorio } from '../../../libs/domain/src/configuracion/constantes.repositorio.js';
import { DiccionariosRepositorio } from '../../../libs/domain/src/configuracion/diccionarios.repositorio.js';
import { ClientesRepositorio } from '../../../libs/domain/src/terceros/clientes.repositorio.js';
import { crearAppPrueba } from './crear-app.js';

const RUTA = '/api/api.php/integrospos/customers/clients';
const CON_PERMISO = 'ApiKeyConPermiso';
const SIN_PERMISO = 'ApiKeySinPermiso';
const usuario = (id: number): UsuarioAutenticado => ({
  id,
  login: `u${id}`,
  nombre: 'U',
  admin: false,
  entity: 1,
});

const usuariosFalso = {
  buscarActivoPorApiKey: vi.fn(async ({ apiKeys }: { apiKeys: string[] }) => {
    if (apiKeys.includes(cifrarApiKeyDolibarr(CON_PERMISO, 'clave-de-prueba'))) return usuario(1);
    if (apiKeys.includes(cifrarApiKeyDolibarr(SIN_PERMISO, 'clave-de-prueba'))) return usuario(2);
    return null;
  }),
};
const permisosFalso = {
  directos: vi.fn(async (id: number) => (id === 1 ? [{ perms: 'backend', subperms: 'read' }] : [])),
  porGrupos: vi.fn(async () => []),
};
const clientesFalso = {
  buscar: vi.fn(async () => [
    {
      id: 2,
      nom: 'CONSUMIDOR FINAL',
      fkTypent: 8,
      address: 'SAN MATEO',
      phone: null,
      email: null,
      siren: '222222222222',
      zip: '11001',
      town: '169',
      fkDepartement: null,
      tvaAssuj: 0,
      siret: 'NIT',
      priceLevel: null,
      remiseClient: 0,
      modeReglement: null,
      condReglement: null,
      ape: null,
      aplicaPuntos: null,
      venderSinCupon: null,
      venderConFacturasVencidas: null,
      clasificacionTributaria: null,
      retefuente: null,
      reteica: null,
      reteiva: null,
      fkReteiva: null,
    },
  ]),
  puntosDe: vi.fn(async () => new Map()),
  actualizarPuntosVencidos: vi.fn(async () => undefined),
};
const constantesFalso = { porNombres: vi.fn(async () => []) };
const diccionariosFalso = {
  ciudadesPorCodigos: vi.fn(async () => [
    {
      id: 169,
      zip: '110111',
      depto: 'Bogotá, D.C.',
      code: '11001',
      codeDepto: '11',
      ciudad: 'Bogotá, D.C.',
    },
  ]),
  ciiuPorCodigos: vi.fn(async () => []),
  mediosPagoPorIds: vi.fn(async () => []),
  terminosPagoPorIds: vi.fn(async () => []),
  clasificacionesTributarias: vi.fn(async () => []),
  exclusionesVentaTercero: vi.fn(async () => []),
};

describe('contrato apipos: POST /api/api.php/integrospos/customers/clients', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [UsuariosRepositorio, usuariosFalso],
        [PermisosRepositorio, permisosFalso],
        [ClientesRepositorio, clientesFalso],
        [ConstantesRepositorio, constantesFalso],
        [DiccionariosRepositorio, diccionariosFalso],
      ],
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('sin DOLAPIKEY → 401 Unauthenticated.', async () => {
    const res = await request(app.getHttpServer()).post(RUTA).send({}).expect(401);
    expect(res.body.message).toBe('Unauthenticated.');
  });

  it('sin el permiso backend/read → 401 con el mensaje de apipos', async () => {
    const res = await request(app.getHttpServer())
      .post(RUTA)
      .set('DOLAPIKEY', SIN_PERMISO)
      .send({})
      .expect(401);
    expect(res.body).toEqual({
      message: 'Este usuario no tiene permisos para esta acción',
      requestId: expect.any(String),
    });
    expect(clientesFalso.buscar).not.toHaveBeenCalled();
  });

  it('200 con el cliente en el formato de apipos', async () => {
    const res = await request(app.getHttpServer())
      .post(RUTA)
      .set('DOLAPIKEY', CON_PERMISO)
      .send({ byNombre: 'final' })
      .expect(200);
    expect(res.body).toEqual([
      expect.objectContaining({
        rowid: 2,
        nom: 'CONSUMIDOR FINAL',
        typent: 8,
        phone: 0,
        email: '',
        zipcode: 11001,
        ciudad: 'Bogotá, D.C.',
        idCiudad: 169,
        tipoDocumento: 'NIT',
        aplicaPuntos: false,
        tieneResumenPuntos: false,
        medioPagoId: null,
      }),
    ]);
    // Los 38 campos de formatearCliente() de apipos.
    expect(Object.keys(res.body[0])).toHaveLength(38);
  });
});
