import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { FamiliaService } from '@erp/domain/nomina';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const NOMINA = 'n'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  6: ['nomina.liquidador.read'],
  7: ['nomina.liquidador.read', 'nomina.liquidador.write'],
};
const TOKENS: Record<string, number> = { [LECTOR]: 6, [NOMINA]: 7 };
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    TOKENS[t] ? { usuario: usuario(TOKENS[t]), idToken: 1 } : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const familia = { EMERGENCIA: [], CARGO: [], REFERENCIA: [] };
const servicio = {
  empleado: vi.fn(async () => ({ familia })),
  guardar: vi.fn(async () => ({ status: 1, rowid: 4, familia })),
  eliminar: vi.fn(async () => ({ status: 1, familia })),
  listado: vi.fn(async () => ({ filas: [], sin_emergencia: 2 })),
  excel: vi.fn(async () => ({
    nombre: 'Contactos_empleados_2026-12-09.xlsx',
    tipo: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    contenido: Buffer.from('PK'),
  })),
};

describe('Familia del empleado web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [FamiliaService, servicio],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());

  it('sin sesión 401; sin nomina.liquidador.write 403', async () => {
    await http().get('/api/web/nomina/familia/empleado/3').expect(401);
    await con(http().get('/api/web/nomina/familia/empleado/3'), LECTOR).expect(403);
    await con(http().post('/api/web/nomina/familia/guardar'), LECTOR).send({}).expect(403);
    expect(servicio.empleado).not.toHaveBeenCalled();
    expect(servicio.guardar).not.toHaveBeenCalled();
  });

  it('empleado, guardar y eliminar', async () => {
    await con(http().get('/api/web/nomina/familia/empleado/3'), NOMINA).expect(200, { familia });
    expect(servicio.empleado).toHaveBeenCalledWith(expect.objectContaining({ id: 7 }), 3);
    await con(http().get('/api/web/nomina/familia/empleado/abc'), NOMINA).expect(400);
    await con(http().post('/api/web/nomina/familia/guardar'), NOMINA)
      .send({ fk_user: 3, tipo: 'EMERGENCIA' })
      .expect(200, { status: 1, rowid: 4, familia });
    expect(servicio.guardar).toHaveBeenCalledWith(expect.objectContaining({ id: 7 }), {
      fk_user: 3,
      tipo: 'EMERGENCIA',
    });
    await con(http().post('/api/web/nomina/familia/eliminar'), NOMINA)
      .send({ rowid: 4 })
      .expect(200);
  });

  it('listado y Excel', async () => {
    await con(http().get('/api/web/nomina/familia/listado?tipo=CARGO&retirados=1'), NOMINA).expect(
      200,
      { filas: [], sin_emergencia: 2 },
    );
    expect(servicio.listado).toHaveBeenCalledWith(expect.objectContaining({ id: 7 }), {
      tipo: 'CARGO',
      retirados: '1',
    });
    const r = await con(http().post('/api/web/nomina/familia/listado/excel'), NOMINA)
      .send({ ids: [1], columnas: [{ dataField: 'empleado' }] })
      .expect(200);
    expect(r.headers['content-disposition']).toContain('Contactos_empleados_2026-12-09.xlsx');
  });
});
