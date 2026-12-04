import { AccesoTercerosService } from '@erp/domain/terceros';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { CuentasTerceroService, ProveedorTerceroService } from '@erp/domain/terceros';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const VE_TODOS = { comercial: () => null, puedeVer: async () => true };

const SOLO_TERCEROS = 'l'.repeat(64);
const COMPRAS = 'c'.repeat(64);
const TESORERIA = 't'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['societe.lire', 'societe.creer'],
  6: ['societe.lire', 'societe.creer', 'fournisseur.lire'],
  7: ['societe.lire', 'societe.thirdparty_paymentinformation.write'],
};
const tokens: Record<string, number> = { [SOLO_TERCEROS]: 5, [COMPRAS]: 6, [TESORERIA]: 7 };
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    tokens[t] ? { usuario: usuario(tokens[t]), idToken: tokens[t] } : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
};
const VISTA = { datos: { idTercero: 10 } };
const proveedores = {
  vista: vi.fn(async () => VISTA),
  actualizar: vi.fn(async () => VISTA),
  cambiarDescuento: vi.fn(async () => VISTA),
};
const cuentas = {
  bancosAch: vi.fn(async () => []),
  listar: vi.fn(async () => []),
  crear: vi.fn(async () => []),
  actualizar: vi.fn(async () => []),
  marcarPrincipal: vi.fn(async () => []),
  eliminar: vi.fn(async () => []),
};

describe('Pestañas Proveedor y Métodos de pago (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        // Ve todos los terceros (la restricción por comercial se prueba en acceso-comercial).
        [AccesoTercerosService, VE_TODOS],
        [SesionWebService, sesiones],
        [ProveedorTerceroService, proveedores],
        [CuentasTerceroService, cuentas],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());

  it('proveedor: exige fournisseur.lire (y societe.lire); cambiar, societe.creer', async () => {
    await con(http().get('/api/web/terceros/10/proveedor'), SOLO_TERCEROS).expect(403);
    await con(http().get('/api/web/terceros/10/proveedor'), COMPRAS).expect(200, VISTA);
    await con(http().put('/api/web/terceros/10/proveedor'), COMPRAS)
      .send({ idModoPago: 2 })
      .expect(200);
    expect(proveedores.actualizar).toHaveBeenCalledWith(expect.anything(), 10, { idModoPago: 2 });
    await con(http().post('/api/web/terceros/10/proveedor/descuento'), COMPRAS)
      .send({ porcentaje: '3', nota: 'x' })
      .expect(200);
  });

  it('cuentas: ver con societe.lire; cambiar solo con thirdparty_paymentinformation.write', async () => {
    await con(http().get('/api/web/terceros/10/cuentas'), SOLO_TERCEROS).expect(200);
    await con(http().post('/api/web/terceros/10/cuentas'), SOLO_TERCEROS).send({}).expect(403);
    await con(http().put('/api/web/terceros/10/cuentas/3/principal'), SOLO_TERCEROS).expect(403);
    await con(http().delete('/api/web/terceros/10/cuentas/3'), SOLO_TERCEROS).expect(403);
    expect(cuentas.eliminar).not.toHaveBeenCalled();

    await con(http().post('/api/web/terceros/10/cuentas'), TESORERIA)
      .send({ etiqueta: 'x' })
      .expect(201);
    await con(http().put('/api/web/terceros/10/cuentas/3'), TESORERIA).send({}).expect(200);
    await con(http().put('/api/web/terceros/10/cuentas/3/principal'), TESORERIA).expect(200);
    expect(cuentas.marcarPrincipal).toHaveBeenCalledWith(expect.anything(), 10, 3);
    await con(http().delete('/api/web/terceros/10/cuentas/3'), TESORERIA).expect(200);
    await con(http().get('/api/web/terceros-catalogos/bancos-ach'), SOLO_TERCEROS).expect(200);
  });
});
