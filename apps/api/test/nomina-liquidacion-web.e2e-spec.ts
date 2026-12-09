import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import {
  ContabilizarNominaService,
  EgresosNominaService,
  NominasConsultasService,
  NominasService,
  SepararCentroCostoService,
} from '@erp/domain/nomina';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const ESCRITOR = 'e'.repeat(64);
const BORRADOR = 'b'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['nomina.liquidador.read'],
  6: ['nomina.liquidador.read', 'nomina.liquidador.write'],
  7: ['nomina.liquidador.read', 'nomina.liquidador.delete', 'nomina.liquidador.deletePayroll'],
};
const TOKENS: Record<string, number> = { [LECTOR]: 5, [ESCRITOR]: 6, [BORRADOR]: 7 };
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    TOKENS[t] ? { usuario: usuario(TOKENS[t]), idToken: 1 } : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const nominas = {
  guardar: vi.fn(async () => ({ status: 200, message: 'Nóminas agregadas' })),
  borrador: vi.fn(async () => ({ status: true, message: 'Borrador creado', id: 1 })),
  auditoria: vi.fn(async () => ({ status: 1, fk_historial: 4 })),
  eliminarFilaEmpleado: vi.fn(async () => ({ status: 1, msg: 'Registro eliminado' })),
  eliminarNominaEmpleado: vi.fn(async () => ({ status: true, msg: 'ok' })),
  eliminarLiquidacion: vi.fn(async () => ({ status: true, msg: 'ok', updates: [] })),
};
const contabilizar = {
  validar: vi.fn(async () => ({ status: 1, msg: 'ok', advertencias: [] })),
  revertir: vi.fn(async () => ({ status: 1, msg: 'ok' })),
};
const separacion = {
  previa: vi.fn(async () => ({ status: 1, puede: true, errores: [], grupos: [], ref: 'X' })),
  separar: vi.fn(async () => ({ status: 1, puede: true, creadas: [] })),
};
const egresosNomina = {
  pagar: vi.fn(async () => ({ status: 0, msg: 'ok', idEgreso: 5 })),
  anular: vi.fn(async () => ({ status: 1, msg: 'ok' })),
};
const pagina = { rowData: [], count: 0 };
const consultas = {
  liquidaciones: vi.fn(async () => pagina),
  estadisticas: vi.fn(async () => ({ total: 0 })),
  historial: vi.fn(async () => pagina),
  historialCampos: vi.fn(async () => pagina),
  logs: vi.fn(async () => pagina),
  total: vi.fn(async () => ({ data: null })),
  detalle: vi.fn(async () => ({ ...pagina, totals: {} })),
};

describe('Liquidaciones de nómina web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [NominasService, nominas],
        [NominasConsultasService, consultas],
        [ContabilizarNominaService, contabilizar],
        [SepararCentroCostoService, separacion],
        [EgresosNominaService, egresosNomina],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());

  it('sin sesión 401', async () => {
    await http()
      .post('/api/web/nomina/nominas/consulta')
      .set('x-erp-web', '1')
      .send({})
      .expect(401);
    await http().get('/api/web/nomina/nominas/12').expect(401);
  });

  it('consultas con nomina.liquidador.read', async () => {
    await con(http().post('/api/web/nomina/nominas/consulta'), LECTOR)
      .send({ year: 2026 })
      .expect(200, pagina);
    expect(consultas.liquidaciones).toHaveBeenCalledWith({ year: 2026 });
    await con(http().get('/api/web/nomina/nominas/estadisticas?year=2025'), LECTOR).expect(200);
    expect(consultas.estadisticas).toHaveBeenCalledWith(2025);
    await con(http().get('/api/web/nomina/nominas/12'), LECTOR).expect(200, { data: null });
    expect(consultas.total).toHaveBeenCalledWith(12);
    await con(http().post('/api/web/nomina/nominas/12/empleados/consulta'), LECTOR)
      .send({ soloSinEgreso: true, idNomina: 99 })
      .expect(200);
    expect(consultas.detalle).toHaveBeenCalledWith({ soloSinEgreso: true, idNomina: 12 });
    await con(http().post('/api/web/nomina/nominas/historial/consulta'), LECTOR)
      .send({})
      .expect(200);
    await con(http().post('/api/web/nomina/nominas/historial/campos/consulta'), LECTOR)
      .send({ fk_liquidacion: 12 })
      .expect(200);
    expect(consultas.historialCampos).toHaveBeenCalledWith({ fk_liquidacion: 12 });
    await con(http().post('/api/web/nomina/nominas/log/consulta'), LECTOR).send({}).expect(200);
  });

  it('guardar, borrador y auditoría exigen nomina.liquidador.write', async () => {
    await con(http().post('/api/web/nomina/nominas'), LECTOR).send({}).expect(403);
    await con(http().post('/api/web/nomina/nominas/borradores'), LECTOR).send({}).expect(403);
    await con(http().post('/api/web/nomina/nominas/auditoria'), LECTOR).send({}).expect(403);
    expect(nominas.guardar).not.toHaveBeenCalled();
    const cuerpo = { starttimepayroll: '01/12/2026', aPayroll: [] };
    await con(http().post('/api/web/nomina/nominas'), ESCRITOR).send(cuerpo).expect(200);
    expect(nominas.guardar).toHaveBeenCalledWith(expect.objectContaining({ id: 6 }), cuerpo);
    await con(http().post('/api/web/nomina/nominas/borradores'), ESCRITOR).send({}).expect(201);
    await con(http().post('/api/web/nomina/nominas/auditoria'), ESCRITOR)
      .send({ accion: 'pantalla' })
      .expect(201);
    expect(nominas.auditoria).toHaveBeenCalledWith(expect.objectContaining({ id: 6 }), {
      accion: 'pantalla',
    });
  });

  it('eliminar exige delete / deletePayroll', async () => {
    await con(http().delete('/api/web/nomina/nominas/12'), ESCRITOR).expect(403);
    await con(http().delete('/api/web/nomina/nominas/empleados/50'), ESCRITOR).expect(403);
    await con(http().post('/api/web/nomina/nominas/empleados/50/eliminar'), ESCRITOR).expect(403);
    expect(nominas.eliminarLiquidacion).not.toHaveBeenCalled();
    const quien = expect.objectContaining({ id: 7 });
    await con(http().delete('/api/web/nomina/nominas/12'), BORRADOR).expect(200);
    expect(nominas.eliminarLiquidacion).toHaveBeenCalledWith(quien, 12);
    await con(http().delete('/api/web/nomina/nominas/empleados/50'), BORRADOR).expect(200);
    expect(nominas.eliminarFilaEmpleado).toHaveBeenCalledWith(quien, 50);
    await con(http().post('/api/web/nomina/nominas/empleados/50/eliminar'), BORRADOR).expect(200);
    expect(nominas.eliminarNominaEmpleado).toHaveBeenCalledWith(quien, 50);
    await con(http().delete('/api/web/nomina/nominas/abc'), BORRADOR).expect(400);
  });

  it('validar (y simular) y revertir exigen nomina.liquidador.write', async () => {
    await con(http().post('/api/web/nomina/nominas/12/validar'), LECTOR).send({}).expect(403);
    await con(http().post('/api/web/nomina/nominas/12/revertir'), LECTOR).expect(403);
    expect(contabilizar.validar).not.toHaveBeenCalled();
    const quien = expect.objectContaining({ id: 6 });
    await con(http().post('/api/web/nomina/nominas/12/validar'), ESCRITOR)
      .send({ simular: true })
      .expect(200, { status: 1, msg: 'ok', advertencias: [] });
    expect(contabilizar.validar).toHaveBeenLastCalledWith(quien, 12, true);
    // Solo el booleano true simula
    await con(http().post('/api/web/nomina/nominas/12/validar'), ESCRITOR)
      .send({ simular: 'si' })
      .expect(200);
    expect(contabilizar.validar).toHaveBeenLastCalledWith(quien, 12, false);
    await con(http().post('/api/web/nomina/nominas/12/revertir'), ESCRITOR).expect(200);
    expect(contabilizar.revertir).toHaveBeenCalledWith(quien, 12);
  });

  it('separar por centro de costo exige nomina.liquidador.write', async () => {
    await con(http().get('/api/web/nomina/nominas/12/separar-cc'), LECTOR).expect(403);
    await con(http().post('/api/web/nomina/nominas/12/separar-cc'), LECTOR).expect(403);
    await con(http().get('/api/web/nomina/nominas/12/separar-cc'), ESCRITOR).expect(200);
    expect(separacion.previa).toHaveBeenCalledWith(12);
    await con(http().post('/api/web/nomina/nominas/12/separar-cc'), ESCRITOR).expect(200);
    expect(separacion.separar).toHaveBeenCalledWith(expect.objectContaining({ id: 6 }), 12);
  });

  it('egreso de nómina y anular egresos exigen nomina.liquidador.write', async () => {
    await con(http().post('/api/web/nomina/nominas/egresos'), LECTOR).send({}).expect(403);
    await con(http().post('/api/web/nomina/nominas/12/egresos/anular'), LECTOR).expect(403);
    const cuerpo = { idFila: 5, fecha: '2026-02-28', metodosPago: [{ idCuenta: 2, valor: '10' }] };
    await con(http().post('/api/web/nomina/nominas/egresos'), ESCRITOR).send(cuerpo).expect(200);
    expect(egresosNomina.pagar).toHaveBeenCalledWith(expect.objectContaining({ id: 6 }), cuerpo);
    await con(http().post('/api/web/nomina/nominas/12/egresos/anular'), ESCRITOR).expect(200);
    expect(egresosNomina.anular).toHaveBeenCalledWith(expect.objectContaining({ id: 6 }), 12);
  });
});
