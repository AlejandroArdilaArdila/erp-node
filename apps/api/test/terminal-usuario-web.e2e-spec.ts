import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { TerminalUsuarioService } from '@erp/domain/pos';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const CON = 'c'.repeat(64);
const SIN = 's'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    t === CON
      ? { usuario: usuario(5), idToken: 1 }
      : t === SIN
        ? { usuario: usuario(6), idToken: 2 }
        : null,
  ),
  tienePermiso: vi.fn(
    async (u: { id: number }, p: string) => u.id === 5 && p === 'integrospos.terminal.write',
  ),
};
const VISTA = { modo: 'simple', terminal: null };
const terminales = {
  consultar: vi.fn(async () => VISTA),
  guardar: vi.fn(async () => VISTA),
  cambiarUso: vi.fn(async () => VISTA),
  eliminar: vi.fn(async () => VISTA),
};

describe('Terminal POS de la ficha de usuario (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [TerminalUsuarioService, terminales],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());

  it('exige integrospos.terminal.write', async () => {
    await con(http().get('/api/web/usuarios/3/terminal'), SIN).expect(403);
    await con(http().get('/api/web/usuarios/3/terminal'), CON).expect(200);
    expect(terminales.consultar).toHaveBeenCalledWith(expect.objectContaining({ id: 5 }), 3);
  });

  it('guardar, uso y eliminar llegan a su acción; uso valida el cuerpo', async () => {
    await con(http().put('/api/web/usuarios/3/terminal'), CON).send({ nombre: 'Caja' }).expect(200);
    expect(terminales.guardar).toHaveBeenCalledWith(expect.anything(), 3, { nombre: 'Caja' });
    await con(http().put('/api/web/usuarios/3/terminal/uso'), CON)
      .send({ enUso: false })
      .expect(200);
    expect(terminales.cambiarUso).toHaveBeenCalledWith(expect.anything(), 3, false);
    const malo = await con(http().put('/api/web/usuarios/3/terminal/uso'), CON)
      .send({ enUso: 'no' })
      .expect(400);
    expect(malo.body.error).toBe('Dato inválido (enUso).');
    await con(http().delete('/api/web/usuarios/3/terminal'), CON).expect(200);
    expect(terminales.eliminar).toHaveBeenCalledWith(expect.anything(), 3);
  });
});
