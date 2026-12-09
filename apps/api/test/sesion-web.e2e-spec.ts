import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const USUARIO = { id: 5, login: 'cajero1', nombre: 'Ana Pérez', admin: false, entity: 1 };
const TOKEN = 'a'.repeat(64);

/** Servicio falso: aquí se prueba la capa HTTP; la lógica tiene sus tests unitarios. */
const sesiones = {
  iniciar: vi.fn(async (usuario: unknown, clave: unknown) =>
    usuario === 'cajero1' && clave === 'buena'
      ? {
          ok: true,
          token: TOKEN,
          vence: new Date(),
          usuario: { id: 5, login: 'cajero1', nombre: 'Ana Pérez', admin: false },
        }
      : { ok: false, status: 401, error: 'Usuario o clave incorrectos.' },
  ),
  usuarioDeToken: vi.fn(async (t: string) =>
    t === TOKEN ? { usuario: USUARIO, idToken: 1 } : null,
  ),
  perfil: vi.fn(async () => ({
    usuario: { id: 5, login: 'cajero1', nombre: 'Ana Pérez', admin: false },
    permisos: ['facture.lire'],
  })),
  cerrar: vi.fn(async () => undefined),
};

describe('Sesión web (e2e, API nueva de apps/web)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await crearAppPrueba({ reemplazos: [[SesionWebService, sesiones]] });
  });
  afterAll(async () => {
    await app.close();
  });

  it('login: 200 con el usuario y la cookie httpOnly, SameSite=Strict, Path=/api; sin token en el cuerpo', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/web/sesion')
      .set('x-erp-web', '1')
      .send({ usuario: 'cajero1', clave: 'buena' })
      .expect(200);
    expect(res.body).toEqual({
      usuario: { id: 5, login: 'cajero1', nombre: 'Ana Pérez', admin: false },
    });
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toContain(`erp_sesion=${TOKEN}`);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
    expect(cookie).toMatch(/Path=\/api/);
    expect(cookie).toMatch(/Max-Age=43200/);
    expect(JSON.stringify(res.body)).not.toContain(TOKEN);
  });

  it('login con clave incorrecta: 401 { error } y sin cookie', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/web/sesion')
      .set('x-erp-web', '1')
      .send({ usuario: 'cajero1', clave: 'mala' })
      .expect(401);
    expect(res.body).toMatchObject({ error: 'Usuario o clave incorrectos.' });
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it('login sin la cabecera x-erp-web (p. ej. un formulario de otro sitio): 403', async () => {
    await request(app.getHttpServer())
      .post('/api/web/sesion')
      .send({ usuario: 'cajero1', clave: 'buena' })
      .expect(403);
  });

  it('quién soy: con la cookie, usuario y permisos; sin cookie o con una inválida, 401', async () => {
    const ok = await request(app.getHttpServer())
      .get('/api/web/sesion')
      .set('Cookie', `otra=1; erp_sesion=${TOKEN}`)
      .expect(200);
    // Las e2e encienden NOMINA_WEB (setup-env.ts): la web recibe la función para mostrar su menú.
    expect(ok.body).toMatchObject({
      usuario: { id: 5 },
      permisos: ['facture.lire'],
      funciones: ['nomina'],
    });
    await request(app.getHttpServer()).get('/api/web/sesion').expect(401);
    await request(app.getHttpServer())
      .get('/api/web/sesion')
      .set('Cookie', 'erp_sesion=otra')
      .expect(401);
  });

  it('la cookie de la web no sirve como DOLAPIKEY ni la DOLAPIKEY como sesión web', async () => {
    await request(app.getHttpServer()).get('/api/web/sesion').set('DOLAPIKEY', TOKEN).expect(401);
  });

  it('cerrar: 204, borra el token y la cookie; sin la cabecera, 403', async () => {
    await request(app.getHttpServer())
      .delete('/api/web/sesion')
      .set('Cookie', `erp_sesion=${TOKEN}`)
      .expect(403);
    const res = await request(app.getHttpServer())
      .delete('/api/web/sesion')
      .set('x-erp-web', '1')
      .set('Cookie', `erp_sesion=${TOKEN}`)
      .expect(204);
    expect(sesiones.cerrar).toHaveBeenCalledWith(TOKEN);
    expect(String(res.headers['set-cookie'])).toMatch(/erp_sesion=;.*Expires=Thu, 01 Jan 1970/);
  });
});
