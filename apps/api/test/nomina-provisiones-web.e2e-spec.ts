import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { PagosEntidadesService, ProvisionesService } from '@erp/domain/nomina';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const NOMINA = 'n'.repeat(64);
const AUDITOR = 'a'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['nomina.liquidador.read'],
  6: ['nomina.liquidador.read', 'nomina.liquidador.write'],
  7: ['nomina.provisiones.auditar'],
};
const TOKENS: Record<string, number> = { [LECTOR]: 5, [NOMINA]: 6, [AUDITOR]: 7 };
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    TOKENS[t] ? { usuario: usuario(TOKENS[t]), idToken: 1 } : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const provisiones = {
  listar: vi.fn(async () => ({ count: 0, rowData: [] })),
  estadisticas: vi.fn(async () => ({ status: 1 })),
  detalle: vi.fn(async () => ({ status: 1 })),
  auditoria: vi.fn(async () => ({ status: 1 })),
  recalcular: vi.fn(async () => ({ status: 1, msg: 'ok', resultados: [] })),
  recalcularPorNomina: vi.fn(async () => ({ message: 'ok', status: 200 })),
  vistaPrevia: vi.fn(async () => ({ ref: 'APR-2026-12', conceptos: [] })),
  recalcularPorId: vi.fn(async () => ({ msg: 'ok', message: 'ok', status: 200 })),
  pagoEntidades: vi.fn(async () => ({ status: 1 })),
  consolidado: vi.fn(async () => ({ status: 1 })),
};
const pagos = {
  pagar: vi.fn(async () => ({ status: 1, msg: 'Egreso CE-1 generado a SURA.', idEgreso: 1 })),
  anular: vi.fn(async () => ({ status: 1, msg: 'Egreso CE-1 anulado.' })),
  configAjustes: vi.fn(async () => ({ margen: '1000' })),
};

describe('Provisiones de nómina web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [ProvisionesService, provisiones],
        [PagosEntidadesService, pagos],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());
  const B = '/api/web/nomina/provisiones';

  it('sin sesión 401', async () => {
    await http().get(`${B}/estadisticas`).expect(401);
  });

  it('lectura con nomina.liquidador.read', async () => {
    await con(http().post(`${B}/consulta`), AUDITOR)
      .send({})
      .expect(403);
    await con(http().post(`${B}/consulta`), LECTOR)
      .send({ year: 2026, month: 0 })
      .expect(200, { count: 0, rowData: [] });
    expect(provisiones.listar).toHaveBeenCalledWith({ year: 2026, month: 0 });
    await con(http().get(`${B}/estadisticas?year=2026`), LECTOR).expect(200);
    expect(provisiones.estadisticas).toHaveBeenCalledWith('2026');
    await con(http().get(`${B}/detalle?year=2026&month=12&liquidacion=4`), LECTOR).expect(200);
    expect(provisiones.detalle).toHaveBeenCalledWith('2026', '12', '4');
    await con(http().get(`${B}/55/vista-previa`), LECTOR).expect(200);
    expect(provisiones.vistaPrevia).toHaveBeenCalledWith(55);
    await con(http().get(`${B}/pago-entidades?year=2026&month=12`), LECTOR).expect(200);
    expect(provisiones.pagoEntidades).toHaveBeenCalledWith(
      expect.objectContaining({ id: 5 }),
      '2026',
      '12',
      false,
    );
    await con(http().get(`${B}/pago-entidades/consolidado?anio=0`), NOMINA).expect(200);
    expect(provisiones.consolidado).toHaveBeenCalledWith('0', true);
  });

  it('recalcular tras guardar la nómina o por id: nomina.liquidador.write', async () => {
    await con(http().post(`${B}/recalcular-por-nomina`), LECTOR)
      .send({})
      .expect(403);
    await con(http().post(`${B}/recalcular-por-nomina`), NOMINA)
      .send({ starttimepayroll: '01/12/2026', status: 1 })
      .expect(200, { message: 'ok', status: 200 });
    await con(http().post(`${B}/55/recalcular`), NOMINA).expect(200);
    expect(provisiones.recalcularPorId).toHaveBeenCalledWith(
      expect.objectContaining({ id: 6 }),
      55,
    );
    await con(http().post(`${B}/abc/recalcular`), NOMINA).expect(400);
  });

  it('pagar y anular el pago a una entidad: nomina.liquidador.write', async () => {
    const cuerpo = {
      anio: 2026,
      mes: 1,
      idTercero: 142,
      valor: '',
      fecha: '2026-02-10',
      metodosPago: [{ idCuenta: 1, valor: '1000' }],
    };
    await con(http().post(`${B}/pago-entidades/pagar`), LECTOR)
      .send(cuerpo)
      .expect(403);
    await con(http().post(`${B}/pago-entidades/9/anular`), LECTOR).expect(403);
    expect(pagos.pagar).not.toHaveBeenCalled();
    await con(http().post(`${B}/pago-entidades/pagar`), NOMINA)
      .send(cuerpo)
      .expect(200, { status: 1, msg: 'Egreso CE-1 generado a SURA.', idEgreso: 1 });
    expect(pagos.pagar).toHaveBeenCalledWith(expect.objectContaining({ id: 6 }), cuerpo);
    await con(http().post(`${B}/pago-entidades/9/anular`), NOMINA).expect(200);
    expect(pagos.anular).toHaveBeenCalledWith(expect.objectContaining({ id: 6 }), 9);
    await con(http().post(`${B}/pago-entidades/abc/anular`), NOMINA).expect(400);
  });

  it('Modo Dev (auditoría y recalcular) con nomina.provisiones.auditar', async () => {
    await con(http().get(`${B}/auditoria`), NOMINA).expect(403);
    await con(http().post(`${B}/recalcular`), NOMINA)
      .send({ todos: 1 })
      .expect(403);
    expect(provisiones.recalcular).not.toHaveBeenCalled();
    await con(http().get(`${B}/auditoria?year=2026&month=12`), AUDITOR).expect(200);
    expect(provisiones.auditoria).toHaveBeenCalledWith('2026', '12');
    await con(http().post(`${B}/recalcular`), AUDITOR)
      .send({ year: 2026, month: 12 })
      .expect(200);
    expect(provisiones.recalcular).toHaveBeenCalledWith(expect.objectContaining({ id: 7 }), {
      year: 2026,
      month: 12,
    });
  });
});
