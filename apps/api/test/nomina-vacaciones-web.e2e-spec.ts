import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { VacacionesService } from '@erp/domain/nomina';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const NOMINA = 'n'.repeat(64);
const OTRO = 'o'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['nomina.empleados.read'],
  6: ['nomina.empleados.read', 'nomina.empleados.write'],
  7: ['nomina.liquidador.read'],
};
const TOKENS: Record<string, number> = { [LECTOR]: 5, [NOMINA]: 6, [OTRO]: 7 };
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    TOKENS[t] ? { usuario: usuario(TOKENS[t]), idToken: 1 } : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const pagina = { rowData: [], count: 0 };
const ok = { status: 200, message: 'ok' };
const vacaciones = {
  empleados: vi.fn(async () => pagina),
  guardar: vi.fn(async () => ok),
  eliminar: vi.fn(async () => ok),
  deEmpleado: vi.fn(async () => pagina),
  historial: vi.fn(async () => pagina),
  pendientesPago: vi.fn(async () => pagina),
  liquidarAnticipo: vi.fn(async () => ({ status: 1, neto: '644000' })),
  festivos: vi.fn(async () => ({ '2026': {} })),
  estadisticas: vi.fn(async () => ({ empleados: 1 })),
};

describe('Vacaciones de nómina web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [VacacionesService, vacaciones],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());
  const lector = expect.objectContaining({ id: 5 });
  const nomina = expect.objectContaining({ id: 6 });

  it('sin sesión 401; sin permiso de empleados 403', async () => {
    await http().get('/api/web/nomina/vacaciones/estadisticas').expect(401);
    await con(http().get('/api/web/nomina/vacaciones/estadisticas'), OTRO).expect(403);
    expect(vacaciones.estadisticas).not.toHaveBeenCalled();
  });

  it('lecturas con nomina.empleados.read', async () => {
    const grilla = { desde: 0, cantidad: 50 };
    await con(http().post('/api/web/nomina/vacaciones/empleados'), LECTOR)
      .send(grilla)
      .expect(200, pagina);
    expect(vacaciones.empleados).toHaveBeenCalledWith(lector, grilla);
    await con(http().post('/api/web/nomina/vacaciones/historial'), LECTOR).send(grilla).expect(200);
    expect(vacaciones.historial).toHaveBeenCalledWith(lector, grilla);
    await con(http().post('/api/web/nomina/vacaciones/pendientes-pago'), LECTOR)
      .send(grilla)
      .expect(200);
    await con(http().get('/api/web/nomina/vacaciones/empleado/3'), LECTOR).expect(200);
    expect(vacaciones.deEmpleado).toHaveBeenCalledWith(lector, 3);
    await con(http().post('/api/web/nomina/vacaciones/8/anticipo/liquidacion'), LECTOR)
      .send({ retencion: 0 })
      .expect(200, { status: 1, neto: '644000' });
    expect(vacaciones.liquidarAnticipo).toHaveBeenCalledWith(lector, 8, { retencion: 0 });
    await con(http().get('/api/web/nomina/vacaciones/festivos'), LECTOR).expect(200);
    await con(http().get('/api/web/nomina/vacaciones/estadisticas'), LECTOR).expect(200);
    await con(http().get('/api/web/nomina/vacaciones/empleado/abc'), LECTOR).expect(400);
  });

  it('registrar y eliminar con nomina.empleados.write', async () => {
    const lote = { rows: [{ fk_user: 3, inicioVacaciones: '2026-12-14', dias: 10 }] };
    await con(http().post('/api/web/nomina/vacaciones'), LECTOR).send(lote).expect(403);
    await con(http().delete('/api/web/nomina/vacaciones/8'), LECTOR).expect(403);
    expect(vacaciones.guardar).not.toHaveBeenCalled();
    expect(vacaciones.eliminar).not.toHaveBeenCalled();
    await con(http().post('/api/web/nomina/vacaciones'), NOMINA).send(lote).expect(200, ok);
    expect(vacaciones.guardar).toHaveBeenCalledWith(nomina, lote);
    await con(http().delete('/api/web/nomina/vacaciones/8'), NOMINA).expect(200, ok);
    expect(vacaciones.eliminar).toHaveBeenCalledWith(nomina, 8);
  });
});
