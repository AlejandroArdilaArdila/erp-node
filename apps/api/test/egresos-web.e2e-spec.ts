import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { EgresosLibresService } from '@erp/domain/compras';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const CON = 'c'.repeat(64);
const SIN = 's'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['integros.egresos.write'],
  // Paga facturas de proveedor pero no hace egresos contables.
  6: ['fournisseur.facture.lire', 'fournisseur.facture.creer'],
};
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    t === CON
      ? { usuario: usuario(5), idToken: 1 }
      : t === SIN
        ? { usuario: usuario(6), idToken: 2 }
        : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const libres = {
  recientes: vi.fn(async () => []),
  registrarAnticipo: vi.fn(async () => ({ idEgreso: 301, ref: 'CE1226-0000101', pagadas: [] })),
  anticiposConSaldo: vi.fn(async () => []),
  opciones: vi.fn(async () => ({
    cuentas: [],
    bancosPorCuenta: {},
    motivo: null,
    hoy: '2026-12-05',
  })),
  terceros: vi.fn(async () => [{ id: 139, nombre: 'Porvenir SA', codigo: null, documento: null }]),
  cuentas: vi.fn(async () => [
    { codigo: '51201001', nombre: 'Arriendos', grupo: 6, hoja: true, activa: true },
  ]),
  facturasPendientes: vi.fn(async () => []),
  registrar: vi.fn(async () => ({ idEgreso: 300, ref: 'CE1226-0000100', pagadas: [] })),
  anular: vi.fn(async () => ({
    idEgreso: 300,
    ref: 'CE1226-0000100',
    reabiertas: [],
    mensaje: 'Registro anulado correctamente.',
  })),
};

describe('Comprobantes de egreso web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [EgresosLibresService, libres],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());

  it('sin sesión → 401; sin integros.egresos.write → 403', async () => {
    await http().get('/api/web/egresos/libre/opciones').set('x-erp-web', '1').expect(401);
    await con(http().get('/api/web/egresos/libre/opciones'), SIN).expect(403);
    await con(http().post('/api/web/egresos/libre'), SIN).send({}).expect(403);
    expect(libres.registrar).not.toHaveBeenCalled();
  });

  it('opciones, búsquedas, registrar y anular', async () => {
    await con(http().get('/api/web/egresos/libre/opciones'), CON).expect(200);
    await con(http().get('/api/web/egresos?q=CE12'), CON).expect(200, []);
    expect(libres.recientes).toHaveBeenCalledWith(
      expect.objectContaining({ id: 5 }),
      'CE12',
      expect.any(Function),
    );
    await con(http().get('/api/web/egresos/terceros?tipo=proveedor&q=porv'), CON).expect(200);
    expect(libres.terceros).toHaveBeenCalledWith(
      expect.objectContaining({ id: 5 }),
      'proveedor',
      'porv',
      expect.any(Function),
    );
    await con(http().get('/api/web/egresos/cuentas?q=5120'), CON).expect(200);
    await con(http().get('/api/web/egresos/facturas-pendientes?proveedor=139'), CON).expect(200);
    await con(http().get('/api/web/egresos/facturas-pendientes?proveedor=x'), CON).expect(400);
    const cuerpo = { tipoTercero: 'proveedor', idTercero: 139, fecha: '2026-12-05', lineas: [] };
    await con(http().post('/api/web/egresos/libre'), CON)
      .send(cuerpo)
      .expect(200, { idEgreso: 300, ref: 'CE1226-0000100', pagadas: [] });
    expect(libres.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ id: 5 }),
      cuerpo,
      expect.any(Function),
    );
    await con(http().post('/api/web/egresos/300/anular'), CON).expect(200);
    expect(libres.anular).toHaveBeenCalledWith(
      expect.objectContaining({ id: 5 }),
      300,
      expect.any(Function),
    );
  });

  it('anticipo: registrar y consultar los que tienen saldo', async () => {
    const cuerpo = {
      idProveedor: 139,
      fecha: '2026-12-05',
      medios: [{ idCuenta: 5, valor: '500' }],
    };
    await con(http().post('/api/web/egresos/anticipo'), CON)
      .send(cuerpo)
      .expect(200, { idEgreso: 301, ref: 'CE1226-0000101', pagadas: [] });
    expect(libres.registrarAnticipo).toHaveBeenCalledWith(
      expect.objectContaining({ id: 5 }),
      cuerpo,
      expect.any(Function),
    );
    await con(http().get('/api/web/egresos/anticipos?proveedor=139'), CON).expect(200, []);
    await con(http().get('/api/web/egresos/anticipos?proveedor=x'), CON).expect(400);
    await con(http().post('/api/web/egresos/anticipo'), SIN).send(cuerpo).expect(403);
    expect(libres.registrarAnticipo).toHaveBeenCalledTimes(1);
  });
});
