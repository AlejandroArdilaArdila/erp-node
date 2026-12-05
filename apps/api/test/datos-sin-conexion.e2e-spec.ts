import type { NestExpressApplication } from '@nestjs/platform-express';
import { cifrarApiKeyDolibarr } from '@erp/dolibarr';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Reloj } from '@erp/shared';
import request from 'supertest';
// Solo en tests se importan archivos internos, para reemplazar el acceso a la base.
import { UsuariosPosRepositorio } from '../../../libs/domain/src/auth/usuarios-pos.repositorio.js';
import { UsuariosRepositorio } from '../../../libs/domain/src/auth/usuarios.repositorio.js';
import { ConfiguracionAppPosRepositorio } from '../../../libs/domain/src/configuracion/configuracion-app-pos.repositorio.js';
import { ConstantesRepositorio } from '../../../libs/domain/src/configuracion/constantes.repositorio.js';
import { TercerosRepositorio } from '../../../libs/domain/src/terceros/terceros.repositorio.js';
import { crearAppPrueba } from './crear-app.js';

const CAJERO: UsuarioAutenticado = { id: 3, login: 'c', nombre: 'C', admin: false, entity: 1 };
const usuariosFalso = {
  buscarActivoPorApiKey: vi.fn(async ({ apiKeys }: { apiKeys: string[] }) =>
    apiKeys.includes(cifrarApiKeyDolibarr('KEY', 'clave-de-prueba')) ? CAJERO : null,
  ),
};
const constantes: Record<string, string> = {
  CLIENTE_PREDETERMINADO: '2',
  CORREGIR_PRECIO_POS: '0',
  POS_PIN: 'pin-pos',
  POS_IDSOFTWARE: 'sw',
  FIDELIZACION: ' 1',
  SUCURSALES: '0',
  POS_PEDIDOS_ESPERA: '5x',
};
const constantesFalso = {
  porNombres: vi.fn(async (nombres: string[]) =>
    nombres.flatMap((n) =>
      n in constantes ? [{ nombre: n, entidad: 1, valor: constantes[n] }] : [],
    ),
  ),
};
const posFalso = {
  cliente: vi.fn(async () => ({ rowid: 2, nom: 'CONSUMIDOR', siren: '222222' })),
  usuariosActivos: vi.fn(async () => [
    {
      rowid: 3,
      login: 'c',
      pass_crypted: 'h',
      api_key: 'k',
      admin: 0,
      firstname: 'Ana',
      lastname: null,
      pin_admin: '',
    },
  ]),
  terminales: vi.fn(async () => [
    {
      rowid: 7,
      fk_soc: 3,
      fk_warehouse: 5,
      fk_resolucion_factura: null,
      fk_resolucion_pos: 4,
      fk_resolucion_borrador: null,
      datafono_codigo_terminal: null,
    },
  ]),
  permisos: vi.fn(async () => [
    { fk_user: 3, perms: 'frontend', subperms: null },
    { fk_user: 3, perms: 'corregirPrecio', subperms: 'write' },
  ]),
  almacenes: vi.fn(async () => [
    { rowid: 1, ref: 'SUCURSAL NORTE', fk_parent: null },
    { rowid: 5, ref: 'BODEGA', fk_parent: 1 },
  ]),
  sucursales: vi.fn(async () => []),
  catalogoPermisos: vi.fn(async () => []),
  almacenesDeSucursales: vi.fn(async () => []),
  resoluciones: vi.fn(async () => [
    {
      rowid: 4,
      prefijo: 'POS',
      resolucion: 187,
      tipo_factura: 1,
      de: 100,
      a: 500,
      fecha_desde: '2026-01-01',
      fecha_hasta: '2027-01-01',
      estado: 1,
    },
  ]),
  notasCreditoActivas: vi.fn(async () => [
    { resolucion: '0', prefijo: 'NCP', de: 1, tipo_factura: 1 },
  ]),
  ultimoConsecutivo: vi.fn(async () => 0),
  ultimaNotaCredito: vi.fn(async () => null),
  controlCaja: vi.fn(async () => [{ rowid: 1, date_c: '2026-11-29 08:00:00', type_control: 2 }]),
  cajasActivas: vi.fn(async () => [
    {
      rowid: 9,
      name: 'Caja A',
      fk_warehouse_sucursal: 1,
      datafono_codigo_comercio: '  ',
      fk_resolucion_pos: 4,
    },
  ]),
  almacenesDeCajas: vi.fn(async () => [{ rowid: 1, fk_caja: 9, fk_warehouse: 5 }]),
};
const appPosFalso = {
  existe: vi.fn(async () => false),
  ciudadPorId: vi.fn(async () => null),
  ciudadPorNombre: vi.fn(async () => null),
  almacenesActivos: vi.fn(async () => []),
  categoriasPos: vi.fn(async () => []),
  hijas: vi.fn(async () => []),
  raicesSucursal: vi.fn(async () => []),
  cuentasPos: vi.fn(async () => []),
  categoriasDeCuentas: vi.fn(async () => []),
  tiposDomicilio: vi.fn(async () => []),
  plantillasTirilla: vi.fn(async () => []),
  turnosActivos: vi.fn(async () => []),
  uvt: vi.fn(async (anio: number) => (anio === 2025 ? { valor: '49799.00', anio: 2025 } : null)),
  gruposExcluidosVenta: vi.fn(async () => [{ fk_grupo_cuenta: 10 }]),
  conceptosReteiva: vi.fn(async () => []),
  tarifasRetefuente: vi.fn(async () => []),
  actividadIca: vi.fn(async () => null),
  resolucionActivaErp: vi.fn(async () => null),
  ultimoConsecutivo: vi.fn(async () => 0),
  reglasRedondeo: vi.fn(async () => []),
  pasarela: vi.fn(async () => []),
};

describe('contrato apipos: getUsersPos, getUsersOne, pos/cajas y pos/configuracion', () => {
  let app: NestExpressApplication;
  const get = (ruta: string) =>
    request(app.getHttpServer()).get(`/api/api.php/${ruta}`).set('DOLAPIKEY', 'KEY');

  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [UsuariosRepositorio, usuariosFalso],
        [ConstantesRepositorio, constantesFalso],
        [UsuariosPosRepositorio, posFalso],
        [ConfiguracionAppPosRepositorio, appPosFalso],
        [TercerosRepositorio, { proveedoresAsignados: vi.fn(async () => []) }],
        [Reloj, { ahora: () => new Date(2026, 10, 29, 20, 0, 0) }],
      ],
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('getUsersPos: sucursal raíz del almacén, resolución con datos técnicos y estado de caja local; sin caché', async () => {
    const res = await get('integrospos/user/getUsersPos')
      .expect(200)
      .expect('Cache-Control', 'no-store');
    const [u] = res.body;
    expect(u).toMatchObject({
      rowid: 3,
      pin_admin: 0,
      fullname: 'Ana',
      idTerminal: 7,
      idCliente: 2,
      documentoCliente: 222222,
      // Apertura del mismo día local (en UTC ya sería el 30): pide cierre = false.
      aperturaCaja: false,
      cierreCaja: false,
      reAperturaCaja: false,
    });
    expect(u.sucursales).toEqual([
      {
        idSucursal: 1,
        nombreSucursal: 'SUCURSAL NORTE',
        almacenes: [{ rowid: 5, almacen: 'BODEGA' }],
        datafonoTerminal: { codigoDeTerminal: '', idCajero: '', numeroDeCaja: '' },
        resolucion: {
          factura: null,
          pos: expect.objectContaining({
            prefijo: 'POS',
            resolucion: '187',
            ultimoConsecutivo: 99,
            prefijoNc: 'NCP',
            ultimaNotaCredito: 'NCP1',
            claveTecnica: 'pin-pos',
            pin: 'pin-pos',
            softwareId: 'sw',
          }),
          borrador: null,
        },
      },
    ]);
    // B1: subperms NULL cuenta como ''; corregirPrecio exige CORREGIR_PRECIO_POS = 1.
    expect(u.permisos).toMatchObject({ frontend: true, corregirPrecio: false, pinCajon: false });
  });

  it('getUsersOne: permisosApk vacío como [] (como PHP)', async () => {
    const res = await get('integrosone/user/getUsersOne').expect(200);
    expect(res.body[0]).toMatchObject({ rowid: 3, permisosApk: [], proveedoresAsignados: [] });
  });

  it('pos/cajas: código de comercio global si el propio está vacío', async () => {
    const res = await get('integrospos/pos/cajas').expect(200).expect('Cache-Control', 'no-store');
    expect(res.body[0]).toMatchObject({
      rowid: 9,
      caja: 'Caja A',
      sucursales: [{ idSucursal: 1, nombreSucursal: 'SUCURSAL NORTE' }],
      almacenes: [{ rowid: 5, almacen: 'BODEGA' }],
      datafonoTerminal: { codigoDeComercio: '' },
    });
  });

  it('pos/configuracion: comparaciones sueltas de PHP y UVT del año local anterior', async () => {
    const res = await get('integrospos/pos/configuracion')
      .expect(200)
      .expect('Cache-Control', 'no-store');
    expect(res.body).toMatchObject({
      uvt: 49799,
      anioUvt: 2025,
      fidelizacion: true,
      fidelizacionConfigurada: true,
      pedidosEspera: 5,
      exclusionesRetencionVenta: { ica: false, iva: true, fuente: false },
      ciudad: 'Ciudad no registrada(Departamento no hallado)',
      separadorBusqueda: 'No configurado',
      wompiConfig: [],
      boldConfig: [],
      reglaRedondeo: { activo: false, cifras: 2, base: 100, reglas: [] },
    });
    expect(appPosFalso.uvt).toHaveBeenCalledWith(2026);
  });
});
