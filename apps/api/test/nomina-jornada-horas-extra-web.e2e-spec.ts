import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { HorasExtraService, JornadaService } from '@erp/domain/nomina';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const NOMINA = 'n'.repeat(64);
const LECTOR = 'l'.repeat(64);
const APRUEBA = 'a'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['nomina.liquidador.write'],
  6: ['nomina.horas_extra.read'],
  7: ['nomina.horas_extra.read', 'nomina.horas_extra.write'],
};
const TOKENS: Record<string, number> = { [NOMINA]: 5, [LECTOR]: 6, [APRUEBA]: 7 };
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    TOKENS[t] ? { usuario: usuario(TOKENS[t]), idToken: 1 } : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const completa = { jornada: null, segments: [], profiles: [], fcEvents: [], allowedDays: [1] };
const jornada = {
  ver: vi.fn(async () => completa),
  agregarFranja: vi.fn(async () => completa),
  modificarFranja: vi.fn(async () => completa),
  eliminarFranja: vi.fn(async () => completa),
  asignarPerfil: vi.fn(async () => completa),
  cambiarActiva: vi.fn(async () => completa),
  reiniciar: vi.fn(async () => completa),
};
const horas = {
  pendientes: vi.fn(async () => []),
  historial: vi.fn(async () => []),
  empleados: vi.fn(async () => ({ results: [] })),
  aprobar: vi.fn(async () => ({ status: 'ok' })),
  rechazar: vi.fn(async () => ({ status: 'ok' })),
};

describe('Jornada y horas extra de nómina web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [JornadaService, jornada],
        [HorasExtraService, horas],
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

  it('sin sesión 401', async () => {
    await http().get('/api/web/nomina/jornada/3').expect(401);
    await http().get('/api/web/nomina/horas-extra/pendientes').expect(401);
  });

  it('la jornada exige nomina.liquidador.write', async () => {
    await con(http().get('/api/web/nomina/jornada/3'), LECTOR).expect(403);
    await con(http().post('/api/web/nomina/jornada/3/franjas'), LECTOR).send({}).expect(403);
    expect(jornada.ver).not.toHaveBeenCalled();
    expect(jornada.agregarFranja).not.toHaveBeenCalled();
  });

  it('rutas de la jornada', async () => {
    await con(http().get('/api/web/nomina/jornada/3'), NOMINA).expect(200, completa);
    expect(jornada.ver).toHaveBeenCalledWith(quien, 3);
    const franja = { day_of_week: 1, time_start: '08:00', time_end: '12:00' };
    await con(http().post('/api/web/nomina/jornada/3/franjas'), NOMINA).send(franja).expect(201);
    expect(jornada.agregarFranja).toHaveBeenCalledWith(quien, 3, franja);
    await con(http().put('/api/web/nomina/jornada/3/franjas/4'), NOMINA).send(franja).expect(200);
    expect(jornada.modificarFranja).toHaveBeenCalledWith(quien, 3, 4, franja);
    await con(http().delete('/api/web/nomina/jornada/3/franjas/4'), NOMINA).expect(200);
    expect(jornada.eliminarFranja).toHaveBeenCalledWith(quien, 3, 4);
    await con(http().put('/api/web/nomina/jornada/3/perfil-horario'), NOMINA)
      .send({ profile_id: 2 })
      .expect(200);
    expect(jornada.asignarPerfil).toHaveBeenCalledWith(quien, 3, { profile_id: 2 });
    await con(http().put('/api/web/nomina/jornada/3/activa'), NOMINA)
      .send({ active: false })
      .expect(200);
    expect(jornada.cambiarActiva).toHaveBeenCalledWith(quien, 3, { active: false });
    await con(http().post('/api/web/nomina/jornada/3/reiniciar'), NOMINA).expect(200);
    expect(jornada.reiniciar).toHaveBeenCalledWith(quien, 3);
    await con(http().get('/api/web/nomina/jornada/abc'), NOMINA).expect(400);
  });

  it('horas extra: ver con read, decidir con write', async () => {
    await con(http().get('/api/web/nomina/horas-extra/pendientes'), NOMINA).expect(403);
    await con(
      http().get('/api/web/nomina/horas-extra/pendientes?inicio=2026-12-01&fin=2026-12-31'),
      LECTOR,
    ).expect(200, []);
    expect(horas.pendientes).toHaveBeenCalledWith('2026-12-01', '2026-12-31');
    await con(http().get('/api/web/nomina/horas-extra/historial'), LECTOR).expect(200);
    await con(http().get('/api/web/nomina/horas-extra/empleados?q=an'), LECTOR).expect(200, {
      results: [],
    });
    await con(http().put('/api/web/nomina/horas-extra/8/aprobar'), LECTOR)
      .send({ horas_aprobadas: 2 })
      .expect(403);
    expect(horas.aprobar).not.toHaveBeenCalled();
    await con(http().put('/api/web/nomina/horas-extra/8/aprobar'), APRUEBA)
      .send({ horas_aprobadas: 2 })
      .expect(200, { status: 'ok' });
    expect(horas.aprobar).toHaveBeenCalledWith(expect.objectContaining({ id: 7 }), 8, {
      horas_aprobadas: 2,
    });
    await con(http().put('/api/web/nomina/horas-extra/8/rechazar'), APRUEBA)
      .send({ comentario: 'no' })
      .expect(200);
    expect(horas.rechazar).toHaveBeenCalledWith(expect.objectContaining({ id: 7 }), 8, {
      comentario: 'no',
    });
  });
});
