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
import { TransaccionesLegado } from '@erp/database';
import { CarteraRepositorio } from '../../../libs/domain/src/facturacion/cartera.repositorio.js';
import { ProductosRepositorio } from '../../../libs/domain/src/productos/productos.repositorio.js';
import { PuntosRepositorio } from '../../../libs/domain/src/terceros/puntos.repositorio.js';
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
  estado: vi.fn(async () => ({ nom: 'Juan', status: 1 })),
  existeDocumento: vi.fn(async (_tx: unknown, doc: string) => doc === '111'),
  consumidorFinal: vi.fn(async () => null),
  insertar: vi.fn(async () => 77),
  actualizar: vi.fn(async () => undefined),
  actualizarAplicaPuntos: vi.fn(async () => undefined),
  paraCartera: vi.fn(async () => []),
};
const transaccionesFalso = {
  ejecutar: vi.fn(async (fn: (tx: unknown) => unknown) => fn('TX')),
  ejecutarConBloqueo: vi.fn(async (_n: string, fn: (tx: unknown) => unknown) => fn('TX')),
};
const puntosFalso = {
  actualizar: vi.fn(async () => undefined),
  actualizarVencidosConProcedimiento: vi.fn(async () => undefined),
  redimibles: vi.fn(async () => 100),
  lotesParaRedimir: vi.fn(async () => [{ id: 1, restante: 100, redimidos: 0 }]),
  actualizarLote: vi.fn(async () => undefined),
  registrarRedencion: vi.fn(async () => undefined),
};
const productosFalso = {
  paraPuntos: vi.fn(async (t: string) =>
    t === 'REF-1'
      ? { id: 15, etiqueta: 'Producto', precio: 1500.9, cantidadPuntos: 40, caracteristicas: null }
      : null,
  ),
};
const carteraFalso = { noPagadasDe: vi.fn(async () => []) };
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
  ciudadPorCodigo: vi.fn(async () => null),
  departamentoPorCodigo: vi.fn(async () => null),
  diasTerminosPago: vi.fn(async () => []),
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
        [TransaccionesLegado, transaccionesFalso],
        [PuntosRepositorio, puntosFalso],
        [ProductosRepositorio, productosFalso],
        [CarteraRepositorio, carteraFalso],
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

  describe('crear, cartera y puntos', () => {
    const post = (ruta: string, cuerpo: object, apiKey = CON_PERMISO) =>
      request(app.getHttpServer())
        .post(`/api/api.php/integrospos/${ruta}`)
        .set('DOLAPIKEY', apiKey)
        .send(cuerpo);

    it('createClientPos y updateClientPos', async () => {
      await post('customers/createClientPos', { nombreCliente: 'Ana', documento: '222' })
        .expect(200)
        .expect({ status: 1, msg: 'Cliente creado correctamente', idClient: 77 });
      const repetido = await post('customers/createClientPos', { documento: '111' }).expect(401);
      expect(repetido.body.message).toBe('Ya existe un cliente con el número de documento 111');
      await post('customers/updateClientPos', { idCliente: 4, telefono: '310' })
        .expect(200)
        .expect({ status: 1, msg: 'Cliente editado correctamente' });
      await post('customers/createClientPos', { documento: '333' }, SIN_PERMISO).expect(401);
    });

    it('pos/client/pendingInvoices: documento sin cliente → 404', async () => {
      const res = await post('pos/client/pendingInvoices', { documentoId: '999' }).expect(404);
      expect(res.body.message).toBe('No se encontro un cliente con documento [999]');
    });

    it('puntosfidelizacion/redimirPuntos', async () => {
      const res = await post('puntosfidelizacion/redimirPuntos', {
        puntos: 30,
        idCliente: 3,
      }).expect(200);
      expect(res.body).toEqual({
        message: '30 puntos redimidos',
        status: 0,
        fecha: expect.any(String),
      });
    });

    it('puntosfidelizacion/productoPuntos: 200 si existe, 401 si no (como apipos)', async () => {
      await post('puntosfidelizacion/productoPuntos', { producto: 'REF-1' }).expect(200).expect({
        existe: true,
        label: 'Producto',
        rowid: 15,
        price_min_ttc: 1500,
        cantidad_puntos: 40,
      });
      await post('puntosfidelizacion/productoPuntos', { producto: 'NADA' })
        .expect(401)
        .expect({ existe: false, label: '', rowid: 0, price_min_ttc: 0, cantidad_puntos: 0 });
    });
  });
});
