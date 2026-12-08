import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { CesantiasService } from '@erp/domain/nomina';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const EDITOR = 'e'.repeat(64);
const LECTOR = 'l'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: [
    'nomina.empleados.read',
    'nomina.empleados.write',
    'nomina.empleados.delete',
    'nomina.liquidador.read',
  ],
  6: ['nomina.empleados.read'],
};
const TOKENS: Record<string, number> = { [EDITOR]: 5, [LECTOR]: 6 };
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    TOKENS[t] ? { usuario: usuario(TOKENS[t]), idToken: 1 } : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const vacio = { rowData: [], count: 0 };
const cesantias = {
  porLiquidar: vi.fn(async () => vacio),
  calcular: vi.fn(async () => ({ u_rowid: 3 })),
  guardar: vi.fn(async () => ({ status: 200, message: 'ok', rows: 1, omitidos: [] })),
  historial: vi.fn(async () => vacio),
  pendientesEgreso: vi.fn(async () => vacio),
  interesesRegistrados: vi.fn(async () => ({ 3: '264000' })),
  eliminar: vi.fn(async () => ({ status: 1, msg: 'Registro eliminado correctamente' })),
};

describe('Cesantías de nómina web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [CesantiasService, cesantias],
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
    await http().post('/api/web/nomina/cesantias/por-liquidar').set('x-erp-web', '1').expect(401);
  });

  it('lecturas con empleados.read', async () => {
    await con(http().post('/api/web/nomina/cesantias/por-liquidar'), LECTOR)
      .send({ year: 2025 })
      .expect(200, vacio);
    expect(cesantias.porLiquidar).toHaveBeenCalledWith(quien(6), { year: 2025 });
    await con(http().post('/api/web/nomina/cesantias/calcular'), LECTOR)
      .send({ year: 2025, idUser: 3, base: '1800000' })
      .expect(200);
    await con(http().post('/api/web/nomina/cesantias/historial'), LECTOR)
      .send({ year: 2025 })
      .expect(200);
    await con(http().post('/api/web/nomina/cesantias/pendientes-egreso'), LECTOR)
      .send({})
      .expect(200);
    // Los intereses para la nómina de enero piden liquidador.read
    await con(http().get('/api/web/nomina/cesantias/intereses/2025'), LECTOR).expect(403);
    await con(http().get('/api/web/nomina/cesantias/intereses/2025'), EDITOR).expect(200, {
      3: '264000',
    });
  });

  it('registrar con empleados.write, eliminar con empleados.delete', async () => {
    const lote = { year: 2025, aData: [{ idUser: 3 }] };
    await con(http().post('/api/web/nomina/cesantias'), LECTOR).send(lote).expect(403);
    expect(cesantias.guardar).not.toHaveBeenCalled();
    await con(http().post('/api/web/nomina/cesantias'), EDITOR).send(lote).expect(200);
    expect(cesantias.guardar).toHaveBeenCalledWith(quien(5), lote);
    await con(http().delete('/api/web/nomina/cesantias/3/2025'), LECTOR).expect(403);
    await con(http().delete('/api/web/nomina/cesantias/3/2025'), EDITOR).expect(200, {
      status: 1,
      msg: 'Registro eliminado correctamente',
    });
    expect(cesantias.eliminar).toHaveBeenCalledWith(quien(5), 3, 2025);
    await con(http().delete('/api/web/nomina/cesantias/x/2025'), EDITOR).expect(400);
  });
});
