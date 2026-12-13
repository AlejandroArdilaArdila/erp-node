import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { LibroVacacionesService } from '@erp/domain/nomina';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const EMPLEADO = 'e'.repeat(64);
const APROBADOR = 'a'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = { 3: [], 9: ['nomina.vacaciones.aprobar'] };
const TOKENS: Record<string, number> = { [EMPLEADO]: 3, [APROBADOR]: 9 };
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    TOKENS[t] ? { usuario: usuario(TOKENS[t]), idToken: 1 } : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const OK = { status: 'ok' };
const libro = {
  contexto: vi.fn(async () => ({ empleado: null, saldo: null, solicitudes: [] })),
  calcular: vi.fn(async () => ({ fin: '2026-12-28', regreso: '2026-12-29', avisos: [] })),
  crear: vi.fn(async () => ({ id: 40, avisos: [] })),
  proponer: vi.fn(async () => ({ ...OK, avisos: [] })),
  aceptar: vi.fn(async () => OK),
  cancelar: vi.fn(async () => OK),
  historial: vi.fn(async () => []),
  bandeja: vi.fn(async () => ({ filas: [], conteo: {} })),
  aprobar: vi.fn(async () => OK),
  sugerir: vi.fn(async () => ({ ...OK, avisos: [] })),
  rechazar: vi.fn(async () => OK),
  calendario: vi.fn(async () => ({ empleados: [], eventos: [] })),
  empleados: vi.fn(async () => []),
};
const POSTS = [
  'contexto',
  'calcular',
  'crear',
  'proponer',
  'aceptar',
  'cancelar',
  'historial',
  'bandeja',
  'aprobar',
  'sugerir',
  'rechazar',
  'calendario',
] as const;

describe('Libro de vacaciones web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [LibroVacacionesService, libro],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());
  const quien = (id: number): unknown => expect.objectContaining({ id });

  it('sin sesión 401', async () => {
    await http()
      .post('/api/web/nomina/libro-vacaciones/contexto')
      .set('x-erp-web', '1')
      .send({})
      .expect(401);
    expect(libro.contexto).not.toHaveBeenCalled();
  });

  it('cualquier usuario con sesión llega al servicio; el permiso de aprobar va como bandera', async () => {
    const cuerpo = { id: 12, inicio: '2026-12-14', dias: 10 };
    for (const ruta of POSTS) {
      await con(http().post(`/api/web/nomina/libro-vacaciones/${ruta}`), EMPLEADO)
        .send(cuerpo)
        .expect(200);
      expect(libro[ruta]).toHaveBeenLastCalledWith(quien(3), false, cuerpo);
      await con(http().post(`/api/web/nomina/libro-vacaciones/${ruta}`), APROBADOR)
        .send(cuerpo)
        .expect(200);
      expect(libro[ruta]).toHaveBeenLastCalledWith(quien(9), true, cuerpo);
    }
    await con(http().get('/api/web/nomina/libro-vacaciones/empleados'), APROBADOR).expect(200, []);
    expect(libro.empleados).toHaveBeenLastCalledWith(quien(9), true);
  });

  it('los errores del servicio llegan como { error }', async () => {
    const { ForbiddenException } = await import('@nestjs/common');
    libro.aprobar.mockRejectedValueOnce(
      new ForbiddenException({ error: 'No tienes permiso para aprobar vacaciones.' }),
    );
    const r = await con(http().post('/api/web/nomina/libro-vacaciones/aprobar'), EMPLEADO)
      .send({ id: 12 })
      .expect(403);
    expect(r.body).toMatchObject({ error: 'No tienes permiso para aprobar vacaciones.' });
  });
});
