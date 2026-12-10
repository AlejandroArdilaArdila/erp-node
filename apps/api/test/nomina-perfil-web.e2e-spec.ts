import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { CuentasUsuarioService, PerfilNominaService } from '@erp/domain/nomina';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const NOMINA = 'n'.repeat(64);
const LECTOR = 'l'.repeat(64);
const PROPIO = 'p'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['nomina.liquidador.write'],
  6: ['user.user.lire'],
  3: ['user.self.creer'],
};
const TOKENS: Record<string, number> = { [NOMINA]: 5, [LECTOR]: 6, [PROPIO]: 3 };
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    TOKENS[t] ? { usuario: usuario(TOKENS[t]), idToken: 1 } : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const perfil = {
  perfil: vi.fn(async () => ({ id: 3, salary: '3000000' })),
  actualizarCampo: vi.fn(async () => ({ msg: 'Campo eps actualizado correctamente' })),
  agregarLibranza: vi.fn(async () => ({ msg: 'Libranza agregada', libranzas_list: [] })),
  eliminarLibranza: vi.fn(async () => ({ msg: 'Libranza eliminada', libranzas_list: [] })),
  guardarDeduccion: vi.fn(async () => ({ msg: 'Deducción actualizada correctamente' })),
  liquidaciones: vi.fn(async () => ({ filas: [], total: 0 })),
};
const cuentas = {
  listar: vi.fn(async () => ({ ribs: [], bancos: [], editable: false })),
  guardar: vi.fn(async () => ({ rowid: 11 })),
  eliminar: vi.fn(async () => ({ rowid: 4 })),
};

describe('Perfil de nómina web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [PerfilNominaService, perfil],
        [CuentasUsuarioService, cuentas],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());
  const quien = expect.objectContaining({ id: 5 });

  it('sin sesión 401; sin la cabecera x-erp-web en escrituras 403', async () => {
    await http().get('/api/web/nomina/perfil/3').expect(401);
    await http()
      .put('/api/web/nomina/perfil/3/campos/eps')
      .set('Cookie', `erp_sesion=${NOMINA}`)
      .send({ valor: '41' })
      .expect(403);
  });

  it('el perfil exige nomina.liquidador.write', async () => {
    await con(http().get('/api/web/nomina/perfil/3'), LECTOR).expect(403);
    await con(http().put('/api/web/nomina/perfil/3/campos/eps'), LECTOR)
      .send({ valor: '41' })
      .expect(403);
    await con(http().post('/api/web/nomina/perfil/3/libranzas'), LECTOR).send({}).expect(403);
    expect(perfil.perfil).not.toHaveBeenCalled();
    expect(perfil.actualizarCampo).not.toHaveBeenCalled();
  });

  it('perfil: ver, guardar campos, libranzas, deducciones y liquidaciones', async () => {
    await con(http().get('/api/web/nomina/perfil/3'), NOMINA).expect(200, {
      id: 3,
      salary: '3000000',
    });
    expect(perfil.perfil).toHaveBeenCalledWith(quien, 3);
    await con(http().get('/api/web/nomina/perfil/x'), NOMINA).expect(400);
    await con(http().put('/api/web/nomina/perfil/3/campos/eps'), NOMINA)
      .send({ valor: '41' })
      .expect(200, { msg: 'Campo eps actualizado correctamente' });
    expect(perfil.actualizarCampo).toHaveBeenCalledWith(quien, 3, 'eps', { valor: '41' });
    // Cuenta predeterminada (la de pago de la nómina): el mismo campo de api_perfil.
    await con(http().put('/api/web/nomina/perfil/3/campos/selectfk_bank'), NOMINA)
      .send({ valor: 11 })
      .expect(200);
    expect(perfil.actualizarCampo).toHaveBeenCalledWith(quien, 3, 'selectfk_bank', { valor: 11 });
    await con(http().post('/api/web/nomina/perfil/3/libranzas'), NOMINA)
      .send({ valor: '150000', cuotas: 10 })
      .expect(201, { msg: 'Libranza agregada', libranzas_list: [] });
    expect(perfil.agregarLibranza).toHaveBeenCalledWith(quien, 3, {
      valor: '150000',
      cuotas: 10,
    });
    await con(http().delete('/api/web/nomina/perfil/3/libranzas/7'), NOMINA).expect(200);
    expect(perfil.eliminarLibranza).toHaveBeenCalledWith(quien, 3, 7);
    await con(http().put('/api/web/nomina/perfil/3/deducciones/dependents'), NOMINA)
      .send({ valor: 2 })
      .expect(200, { msg: 'Deducción actualizada correctamente' });
    expect(perfil.guardarDeduccion).toHaveBeenCalledWith(quien, 3, 'dependents', { valor: 2 });
    await con(http().post('/api/web/nomina/perfil/3/liquidaciones/consulta'), NOMINA)
      .send({ cantidad: 50 })
      .expect(200, { filas: [], total: 0 });
    expect(perfil.liquidaciones).toHaveBeenCalledWith(quien, 3, { cantidad: 50 });
  });

  it('cuentas bancarias: el servicio recibe los permisos de quien consulta', async () => {
    await con(http().get('/api/web/nomina/perfil/3/bancos'), PROPIO).expect(200, {
      ribs: [],
      bancos: [],
      editable: false,
    });
    const [actor, id, tiene] = cuentas.listar.mock.calls[0] as unknown as [
      { id: number },
      number,
      (p: string) => boolean,
    ];
    expect([actor.id, id]).toEqual([3, 3]);
    expect(tiene('user.self.creer')).toBe(true);
    expect(tiene('user.user.creer')).toBe(false);
    await con(http().post('/api/web/nomina/perfil/3/bancos'), PROPIO)
      .send({ bank: 'B' })
      .expect(201, { rowid: 11 });
    expect(cuentas.guardar).toHaveBeenCalledWith(
      expect.objectContaining({ id: 3 }),
      3,
      null,
      { bank: 'B' },
      expect.any(Function),
    );
    await con(http().put('/api/web/nomina/perfil/3/bancos/4'), PROPIO)
      .send({ bank: 'C' })
      .expect(200, { rowid: 11 });
    expect(cuentas.guardar).toHaveBeenLastCalledWith(
      expect.anything(),
      3,
      4,
      { bank: 'C' },
      expect.any(Function),
    );
    await con(http().delete('/api/web/nomina/perfil/3/bancos/4'), PROPIO).expect(200, {
      rowid: 4,
    });
    expect(cuentas.eliminar).toHaveBeenCalledWith(expect.anything(), 3, 4, expect.any(Function));
  });
});
