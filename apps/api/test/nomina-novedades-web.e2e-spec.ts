import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { NovedadesService } from '@erp/domain/nomina';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const REGISTRA = 'r'.repeat(64);
const OTRO = 'o'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['nomina.empleados.read'],
  6: ['nomina.empleados.read', 'nomina.empleados.write'],
  7: ['nomina.liquidador.write'],
};
const TOKENS: Record<string, number> = { [LECTOR]: 5, [REGISTRA]: 6, [OTRO]: 7 };
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    TOKENS[t] ? { usuario: usuario(TOKENS[t]), idToken: 1 } : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const ok = { status: 200, message: 'ok' };
const novedades = {
  fechaRegreso: vi.fn(async () => ({ status: 1, fecha_regreso: '2026-12-09' })),
  usuarios: vi.fn(async () => ({ rowData: [], count: 0 })),
  listado: vi.fn(async () => ({ rowData: [], count: 0 })),
  licencias: vi.fn(async () => ({ licencias: [], existencias: [] })),
  incapacidades: vi.fn(async () => ({ incapacidades: [] })),
  inasistencias: vi.fn(async () => ({ existencias: [] })),
  ausenciasPeriodo: vi.fn(async () => ({})),
  licenciasPeriodo: vi.fn(async () => ({})),
  guardar: vi.fn(async () => ({ ...ok, id: 40 })),
  actualizar: vi.fn(async () => ok),
  eliminar: vi.fn(async () => ok),
};

describe('Novedades de nómina web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [NovedadesService, novedades],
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
  const registra = expect.objectContaining({ id: 6 });

  it('sin sesión 401; sin permiso 403', async () => {
    await http().get('/api/web/nomina/novedades/periodo/ausencias').expect(401);
    await con(http().post('/api/web/nomina/novedades/listado'), OTRO).send({}).expect(403);
    expect(novedades.listado).not.toHaveBeenCalled();
  });

  it('consultas con nomina.empleados.read', async () => {
    await con(
      http().get(
        '/api/web/nomina/novedades/fecha-regreso?usuario_id=3&fecha_inicio=2026-12-04&dias=3&excluir=1',
      ),
      LECTOR,
    ).expect(200, { status: 1, fecha_regreso: '2026-12-09' });
    expect(novedades.fechaRegreso).toHaveBeenCalledWith(lector, {
      usuario_id: '3',
      fecha_inicio: '2026-12-04',
      dias: '3',
      excluir: '1',
    });
    await con(http().post('/api/web/nomina/novedades/usuarios'), LECTOR)
      .send({ desde: 0, cantidad: 10 })
      .expect(200, { rowData: [], count: 0 });
    expect(novedades.usuarios).toHaveBeenCalledWith(lector, { desde: 0, cantidad: 10 });
    await con(http().post('/api/web/nomina/novedades/listado'), LECTOR).send({}).expect(200);
    await con(http().get('/api/web/nomina/novedades/empleado/3/licencias?todas=1'), LECTOR).expect(
      200,
    );
    expect(novedades.licencias).toHaveBeenCalledWith(lector, 3, true);
    await con(http().get('/api/web/nomina/novedades/empleado/3/incapacidades'), LECTOR).expect(200);
    expect(novedades.incapacidades).toHaveBeenCalledWith(lector, 3);
    await con(http().get('/api/web/nomina/novedades/empleado/3/inasistencias'), LECTOR).expect(200);
    await con(http().get('/api/web/nomina/novedades/empleado/x/inasistencias'), LECTOR).expect(400);
    await con(
      http().get('/api/web/nomina/novedades/periodo/ausencias?inicio=2026-12-01&fin=2026-12-15'),
      LECTOR,
    ).expect(200, {});
    expect(novedades.ausenciasPeriodo).toHaveBeenCalledWith(lector, '2026-12-01', '2026-12-15');
    await con(
      http().get(
        '/api/web/nomina/novedades/periodo/licencias?inicio=2026-12-01&fin=2026-12-15&idUsuario=3',
      ),
      LECTOR,
    ).expect(200);
    expect(novedades.licenciasPeriodo).toHaveBeenCalledWith(
      lector,
      '2026-12-01',
      '2026-12-15',
      '3',
    );
  });

  it('registrar, editar y borrar exigen nomina.empleados.write', async () => {
    const cuerpo = {
      tipo: 'licencia',
      usuario_id: 3,
      fecha_inicio: '2026-12-04',
      cantidad_dias: 3,
    };
    await con(http().post('/api/web/nomina/novedades'), LECTOR).send(cuerpo).expect(403);
    await con(http().delete('/api/web/nomina/novedades/licencia/9'), LECTOR).expect(403);
    expect(novedades.guardar).not.toHaveBeenCalled();
    expect(novedades.eliminar).not.toHaveBeenCalled();

    await con(http().post('/api/web/nomina/novedades'), REGISTRA)
      .send(cuerpo)
      .expect(201, { ...ok, id: 40 });
    expect(novedades.guardar).toHaveBeenCalledWith(registra, cuerpo);
    await con(http().put('/api/web/nomina/novedades/licencia/9'), REGISTRA)
      .send(cuerpo)
      .expect(200, ok);
    expect(novedades.actualizar).toHaveBeenCalledWith(registra, 'licencia', 9, cuerpo);
    await con(http().delete('/api/web/nomina/novedades/incapacitar/9'), REGISTRA).expect(200, ok);
    expect(novedades.eliminar).toHaveBeenCalledWith(registra, 'incapacitar', 9);
  });
});
