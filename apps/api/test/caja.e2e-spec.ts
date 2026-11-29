import type { NestExpressApplication } from '@nestjs/platform-express';
import { cifrarApiKeyDolibarr } from '@erp/dolibarr';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Reloj } from '@erp/shared';
import request from 'supertest';
// Solo en tests se importan archivos internos, para reemplazar el acceso a la base.
import { SesionesDispositivoRepositorio } from '../../../libs/domain/src/auth/sesiones-dispositivo.repositorio.js';
import { UsuariosRepositorio } from '../../../libs/domain/src/auth/usuarios.repositorio.js';
import { AlmacenesRepositorio } from '../../../libs/domain/src/inventario/almacenes.repositorio.js';
import { AperturasRepositorio } from '../../../libs/domain/src/pos/aperturas.repositorio.js';
import { crearAppPrueba } from './crear-app.js';

const RUTA = '/api/api.php/integrospos/cashcontrol/cajasHoy';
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
const aperturasFalso = {
  deUsuarioEntre: vi.fn(async () => [
    {
      id: 10,
      refLocal: 'CAJA-LOCAL-001',
      fechaApertura: '2026-11-29 08:00:00',
      fechaCierre: null,
      estado: 1,
      idAlmacen: 7,
      turno: 'Mañana',
    },
  ]),
  sucursalesDeAlmacen: vi.fn(async () => [3]),
};
const almacenesFalso = {
  refsPorIds: vi.fn(async (ids: number[]) =>
    ids.map((id) => ({ id, ref: id === 7 ? 'BODEGA-NORTE' : 'SUCURSAL-NORTE' })),
  ),
};
const sesionesFalso = { dispositivosDeUsuario: vi.fn(async () => ['DEVICE-01']) };

describe('contrato apipos: POST /api/api.php/integrospos/cashcontrol/cajasHoy', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [UsuariosRepositorio, usuariosFalso],
        [AperturasRepositorio, aperturasFalso],
        [AlmacenesRepositorio, almacenesFalso],
        [SesionesDispositivoRepositorio, sesionesFalso],
        [Reloj, { ahora: () => new Date('2026-11-29T15:00:00Z') }],
      ],
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('sin DOLAPIKEY → 401 { message: "Unauthenticated." }', async () => {
    const res = await request(app.getHttpServer()).post(RUTA).send({ fk_user: 5 }).expect(401);
    expect(res.body).toEqual({ message: 'Unauthenticated.', requestId: expect.any(String) });
  });

  it.each([[{}], [{ fk_user: '' }], [{ fk_user: 0 }]])(
    'sin fk_user (%j) → 400 { error }',
    async (cuerpo) => {
      const res = await request(app.getHttpServer())
        .post(RUTA)
        .set('DOLAPIKEY', API_KEY)
        .send(cuerpo)
        .expect(400);
      expect(res.body).toEqual({
        error: 'El campo fk_user es requerido',
        requestId: expect.any(String),
      });
    },
  );

  it('200 con las aperturas de hoy (fk_user en el cuerpo o en el query)', async () => {
    const esperado = [
      {
        ref_local: 'CAJA-LOCAL-001',
        fk_apertura: 10,
        fecha_apertura: '2026-11-29 08:00:00',
        fecha_cierre: null,
        estado: 1,
        deviceid: 'DEVICE-01',
        almacen: 'BODEGA-NORTE',
        turno: 'Mañana',
        sucursal: 'SUCURSAL-NORTE',
      },
    ];
    await request(app.getHttpServer())
      .post(RUTA)
      .set('DOLAPIKEY', API_KEY)
      .send({ fk_user: 5 })
      .expect(200)
      .expect(esperado);
    await request(app.getHttpServer())
      .post(`${RUTA}?fk_user=5`)
      .set('DOLAPIKEY', API_KEY)
      .expect(200)
      .expect(esperado);
    expect(aperturasFalso.deUsuarioEntre).toHaveBeenCalledWith(
      5,
      '2026-11-29 00:00:00',
      '2026-11-30 00:00:00',
    );
    expect(sesionesFalso.dispositivosDeUsuario).toHaveBeenCalledWith(5);
  });
});
