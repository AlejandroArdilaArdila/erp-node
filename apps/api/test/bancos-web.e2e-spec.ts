import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { BancosEdicionService, BancosWebService } from '@erp/domain/bancos';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const SIN = 's'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const ADMINISTRA = 'a'.repeat(64);
const PERMISOS: Record<number, string[]> = {
  5: ['banque.lire'],
  6: ['facture.lire'],
  7: ['banque.lire', 'banque.configurer'],
};
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    t === LECTOR
      ? { usuario: usuario(5), idToken: 1 }
      : t === SIN
        ? { usuario: usuario(6), idToken: 2 }
        : t === ADMINISTRA
          ? { usuario: usuario(7), idToken: 3 }
          : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const bancos = {
  consultar: vi.fn(async () => ({ filas: [], total: 0 })),
  ficha: vi.fn(async () => ({ id: 12, ref: 'CAJA' })),
  movimientos: vi.fn(async () => ({ total: 0, movimientos: [] })),
  listarDocumentos: vi.fn(async () => ({ documentos: [], editable: false })),
  abrirDocumento: vi.fn(),
};

const edicion = {
  opciones: vi.fn(async () => ({ paises: [] })),
  departamentos: vi.fn(async () => []),
  cuentasContables: vi.fn(async () => []),
  crear: vi.fn(async () => ({ id: 20 })),
  editar: vi.fn(async () => ({ id: 20, cambios: 1 })),
  estado: vi.fn(async () => undefined),
  eliminar: vi.fn(async () => undefined),
};

describe('Bancos web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [BancosWebService, bancos],
        [BancosEdicionService, edicion],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());

  it('sin banque.lire → 403; con él, listado, ficha, movimientos y documentos', async () => {
    await con(http().post('/api/web/bancos/consulta'), SIN).send({}).expect(403);
    await con(http().get('/api/web/bancos/12'), SIN).expect(403);
    await con(http().post('/api/web/bancos/consulta'), LECTOR).send({ cantidad: 5 }).expect(200);
    expect(bancos.consultar).toHaveBeenCalledWith(1, { cantidad: 5 });
    await con(http().get('/api/web/bancos/12'), LECTOR).expect(200, { id: 12, ref: 'CAJA' });
    await con(http().get('/api/web/bancos/x'), LECTOR).expect(400);
    await con(
      http().get('/api/web/bancos/12/movimientos?desde=50&fechaDesde=2026-11-01'),
      LECTOR,
    ).expect(200);
    expect(bancos.movimientos).toHaveBeenCalledWith(expect.anything(), 12, {
      desde: '50',
      fechaDesde: '2026-11-01',
    });
    await con(http().get('/api/web/bancos/12/documentos'), LECTOR).expect(200);
  });

  it('crear, editar, habilitar y eliminar exigen banque.configurer', async () => {
    await con(http().post('/api/web/bancos'), LECTOR).send({}).expect(403);
    await con(http().put('/api/web/bancos/20'), LECTOR).send({}).expect(403);
    await con(http().delete('/api/web/bancos/20'), LECTOR).expect(403);
    await con(http().get('/api/web/bancos/formulario/opciones'), LECTOR).expect(403);
    expect(edicion.crear).not.toHaveBeenCalled();
    const quien = expect.objectContaining({ id: 7 });
    await con(http().get('/api/web/bancos/formulario/opciones'), ADMINISTRA).expect(200);
    await con(http().get('/api/web/bancos/formulario/departamentos/70'), ADMINISTRA).expect(200);
    expect(edicion.departamentos).toHaveBeenCalledWith(70);
    await con(http().get('/api/web/bancos/formulario/cuentas-contables?q=1105'), ADMINISTRA).expect(
      200,
    );
    await con(http().post('/api/web/bancos'), ADMINISTRA)
      .send({ ref: 'A' })
      .expect(201, { id: 20 });
    expect(edicion.crear).toHaveBeenCalledWith(quien, { ref: 'A' });
    await con(http().put('/api/web/bancos/20'), ADMINISTRA).send({ ref: 'B' }).expect(200);
    expect(edicion.editar).toHaveBeenCalledWith(quien, 20, { ref: 'B' });
    await con(http().post('/api/web/bancos/20/deshabilitar'), ADMINISTRA).expect(200);
    expect(edicion.estado).toHaveBeenLastCalledWith(quien, 20, false);
    await con(http().post('/api/web/bancos/20/habilitar'), ADMINISTRA).expect(200);
    expect(edicion.estado).toHaveBeenLastCalledWith(quien, 20, true);
    await con(http().delete('/api/web/bancos/20'), ADMINISTRA).expect(200);
    expect(edicion.eliminar).toHaveBeenCalledWith(quien, 20);
  });
});
