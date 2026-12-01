import type { NestExpressApplication } from '@nestjs/platform-express';
import { AparienciaService, SesionWebService } from '@erp/domain/auth';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const ADMIN = 'a'.repeat(64);
const ANA = 'n'.repeat(64);
const usuario = (id: number, admin: boolean) => ({
  id,
  login: `u${id}`,
  nombre: 'U',
  admin,
  entity: 1,
});
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    t === ADMIN
      ? { usuario: usuario(1, true), idToken: 1 }
      : t === ANA
        ? { usuario: usuario(4, false), idToken: 2 }
        : null,
  ),
  tienePermiso: vi.fn(async () => false),
};
const apariencia = {
  leer: vi.fn(async () => ({ paleta: null, hayLogo: false })),
  logo: vi.fn(async () => null),
  logoCuadrado: vi.fn(async () => null),
  guardar: vi.fn(async () => ({ paleta: { primario: '#c8102e' }, hayLogo: false })),
  restablecer: vi.fn(async () => ({ paleta: null, hayLogo: false })),
};

describe('Apariencia web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [AparienciaService, apariencia],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const http = () => request(app.getHttpServer());
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');

  it('leer y el logo son públicos (la pantalla de ingreso también los usa)', async () => {
    await http().get('/api/web/apariencia').expect(200, { paleta: null, hayLogo: false });
    await http().get('/api/web/apariencia/logo').expect(404);
    await http().get('/api/web/apariencia/logo-cuadrado?tamano=mini').expect(404);
    expect(apariencia.logoCuadrado).toHaveBeenLastCalledWith(1, 'mini');
    await http().get('/api/web/apariencia/logo-cuadrado?tamano=../x').expect(404);
    expect(apariencia.logoCuadrado).toHaveBeenLastCalledWith(1, 'pequeno');
  });

  it('cambiarla exige sesión; el servicio decide quién administra', async () => {
    await http()
      .put('/api/web/apariencia')
      .set('x-erp-web', '1')
      .send({ primario: '#c8102e' })
      .expect(401);
    await http().delete('/api/web/apariencia').set('x-erp-web', '1').expect(401);
    expect(apariencia.guardar).not.toHaveBeenCalled();
    await con(http().put('/api/web/apariencia'), ADMIN).send({ primario: '#c8102e' }).expect(200);
    expect(apariencia.guardar).toHaveBeenCalledWith(
      expect.objectContaining({ id: 1, admin: true }),
      { primario: '#c8102e' },
    );
    await con(http().delete('/api/web/apariencia'), ANA).expect(200);
    expect(apariencia.restablecer).toHaveBeenCalledWith(expect.objectContaining({ id: 4 }));
  });
});
