import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { LiquidacionDatosService } from '@erp/domain/nomina';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const NOMINA = 'n'.repeat(64);
const OTRO = 'o'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['nomina.liquidador.read'],
  6: ['nomina.empleados.read'],
};
const TOKENS: Record<string, number> = { [NOMINA]: 5, [OTRO]: 6 };
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    TOKENS[t] ? { usuario: usuario(TOKENS[t]), idToken: 1 } : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const datos = {
  pantalla: vi.fn(async () => ({ aData: [] })),
  empleado: vi.fn(async () => ({ rowid: 3 })),
  empleadosLiquidacion: vi.fn(async () => []),
  borrador: vi.fn(async () => ({})),
  recurrentesPeriodo: vi.fn(async () => ({})),
  desglose: vi.fn(async () => ({})),
  vacaciones: vi.fn(async () => ({})),
  primas: vi.fn(async () => ({})),
  interesesCesantias: vi.fn(async () => ({})),
  retencion: vi.fn(async () => ({ biannual: false })),
  festivos: vi.fn(async () => ({ '2026-07-20': 'Independencia' })),
};

describe('Lecturas del liquidador de nómina web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [LiquidacionDatosService, datos],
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
  const base = '/api/web/nomina/liquidacion';

  it('sin sesión 401; sin nomina.liquidador.read 403', async () => {
    await http().get(`${base}/pantalla`).expect(401);
    await con(http().get(`${base}/pantalla`), OTRO).expect(403);
    await con(http().post(`${base}/recurrentes`), OTRO)
      .send({})
      .expect(403);
    expect(datos.pantalla).not.toHaveBeenCalled();
    expect(datos.recurrentesPeriodo).not.toHaveBeenCalled();
  });

  it('pantalla, empleado y empleados de la liquidación', async () => {
    await con(http().get(`${base}/pantalla`), NOMINA).expect(200, { aData: [] });
    expect(datos.pantalla).toHaveBeenLastCalledWith(quien, 0, undefined, undefined);
    await con(http().get(`${base}/pantalla?id=12&inicioPeriodo=01/07/2026`), NOMINA).expect(200);
    expect(datos.pantalla).toHaveBeenLastCalledWith(quien, 12, '01/07/2026', undefined);
    await con(
      http().get(`${base}/empleados/3?inicioPeriodo=01/07/2026&finPeriodo=15/07/2026`),
      NOMINA,
    ).expect(200, { rowid: 3 });
    expect(datos.empleado).toHaveBeenCalledWith(quien, 3, '01/07/2026', '15/07/2026');
    await con(http().get(`${base}/12/empleados?inicioPeriodo=16/07/2026`), NOMINA).expect(200);
    expect(datos.empleadosLiquidacion).toHaveBeenCalledWith(12, '16/07/2026', undefined);
    await con(http().get(`${base}/empleados/abc`), NOMINA).expect(400);
  });

  it('borrador y recurrentes', async () => {
    await con(http().get(`${base}/12/borrador`), NOMINA).expect(200, {});
    expect(datos.borrador).toHaveBeenLastCalledWith(12, null);
    await con(http().get(`${base}/12/borrador?fk_user=3`), NOMINA).expect(200);
    expect(datos.borrador).toHaveBeenLastCalledWith(12, 3);
    const cuerpo = { fk_users: [3], inicioPeriodo: '01/07/2026', finPeriodo: '15/07/2026' };
    await con(http().post(`${base}/recurrentes`), NOMINA)
      .send(cuerpo)
      .expect(200, {});
    expect(datos.recurrentesPeriodo).toHaveBeenCalledWith(cuerpo);
  });

  it('novedades, primas, cesantías, retención y festivos', async () => {
    const q = 'inicioPeriodo=01/07/2026&finPeriodo=15/07/2026';
    await con(http().get(`${base}/desglose-dias?idUsers=3,8&${q}`), NOMINA).expect(200);
    expect(datos.desglose).toHaveBeenCalledWith({
      idUsers: '3,8',
      inicioPeriodo: '01/07/2026',
      finPeriodo: '15/07/2026',
    });
    await con(http().get(`${base}/vacaciones?${q}`), NOMINA).expect(200);
    expect(datos.vacaciones).toHaveBeenCalledWith({
      inicioPeriodo: '01/07/2026',
      finPeriodo: '15/07/2026',
    });
    await con(http().get(`${base}/primas?inicioPeriodo=16/06/2026`), NOMINA).expect(200);
    expect(datos.primas).toHaveBeenCalledWith({ inicioPeriodo: '16/06/2026' });
    await con(http().get(`${base}/intereses-cesantias`), NOMINA).expect(200);
    expect(datos.interesesCesantias).toHaveBeenCalledWith({});
    await con(http().get(`${base}/retencion/3?${q}&periodSalary=1000`), NOMINA).expect(200, {
      biannual: false,
    });
    expect(datos.retencion).toHaveBeenCalledWith(3, {
      inicioPeriodo: '01/07/2026',
      finPeriodo: '15/07/2026',
      periodSalary: '1000',
    });
    await con(http().get(`${base}/festivos/2026`), NOMINA).expect(200, {
      '2026-07-20': 'Independencia',
    });
    expect(datos.festivos).toHaveBeenCalledWith(2026);
  });
});
