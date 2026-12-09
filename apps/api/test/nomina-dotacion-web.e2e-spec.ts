import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { DotacionEntregasService, DotacionService } from '@erp/domain/nomina';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const SIN = 's'.repeat(64);
const LECTOR = 'l'.repeat(64);
const ENTREGA = 'e'.repeat(64);
const PERFIL = 'p'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: [],
  6: ['nomina.dotacion.read'],
  7: ['nomina.dotacion.read', 'nomina.dotacion.write'],
  8: ['nomina.liquidador.write'],
};
const TOKENS: Record<string, number> = { [SIN]: 5, [LECTOR]: 6, [ENTREGA]: 7, [PERFIL]: 8 };
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    TOKENS[t] ? { usuario: usuario(TOKENS[t]), idToken: 1 } : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const config = {
  config: vi.fn(async () => ({ activa: 1 })),
  guardarConfig: vi.fn(async () => ({ status: 1 })),
  emisores: vi.fn(async () => []),
  guardarEmisor: vi.fn(async () => ({ status: 1, rowid: 2 })),
  eliminarEmisor: vi.fn(async () => ({ status: 1 })),
  terceros: vi.fn(async () => []),
  productos: vi.fn(async () => []),
  elementos: vi.fn(async () => []),
  guardarElemento: vi.fn(async () => ({ status: 1 })),
  eliminarElemento: vi.fn(async () => ({ status: 1 })),
  listaGrupos: vi.fn(async () => ({ grupos: [] })),
  guardarGrupo: vi.fn(async () => ({ status: 1 })),
  copiarGrupo: vi.fn(async () => ({ status: 1 })),
  eliminarGrupo: vi.fn(async () => ({ status: 1 })),
  empleado: vi.fn(async () => ({ fk_user: 3 })),
  guardarEmpleado: vi.fn(async () => ({ status: 1, fk_user: 3 })),
};
const entregas = {
  periodos: vi.fn(async () => ({ periodos: [] })),
  abrirPeriodo: vi.fn(async () => ({ rowid: 1, agregados: 2, actualizados: 0, quitados: 0 })),
  guardarPeriodo: vi.fn(async () => ({ status: 1 })),
  actualizarPeriodo: vi.fn(async () => ({ agregados: 0, actualizados: 2, quitados: 0 })),
  estadoPeriodo: vi.fn(async () => ({ status: 1 })),
  eliminarPeriodo: vi.fn(async () => ({ status: 1 })),
  entregas: vi.fn(async () => ({ periodo: { rowid: 1 }, entregas: [] })),
  entrega: vi.fn(async () => ({ rowid: 10, detalle: [] })),
  registrar: vi.fn(async () => ({ rowid: 10, estado: 'ENTREGADO' })),
  registrarVarias: vi.fn(async () => ({ hechas: 2, omitidas: [], alerta: '' })),
  inventarioEntrega: vi.fn(async () => ({})),
  devoluciones: vi.fn(async () => []),
  registrarDevolucion: vi.fn(async () => ({ entrega: {}, devoluciones: [], alerta: '' })),
  anularDevolucion: vi.fn(async () => ({ entrega: {}, devoluciones: [], alerta: '' })),
  datosActa: vi.fn(async () => ({ variables: {}, filas: [] })),
  actaFirmada: vi.fn(async () => ({ rowid: 10 })),
  archivo: vi.fn(async () => ({
    nombre: 'acta_dotacion_firmada_1_10.pdf',
    tipo: 'application/pdf',
    contenido: Buffer.from('%PDF-1.4'),
  })),
  pazYSalvo: vi.fn(async () => ({ variables: {}, filas: [] })),
};

describe('Dotación web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [DotacionService, config],
        [DotacionEntregasService, entregas],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());
  const BASE = '/api/web/nomina/dotacion';

  it('configuración: con sesión llega al servicio (que exige administrador); sin sesión 401', async () => {
    await http().get(`${BASE}/config`).expect(401);
    await con(http().get(`${BASE}/config`), SIN).expect(200, { activa: 1 });
    expect(config.config).toHaveBeenCalledWith(expect.objectContaining({ id: 5 }));
    await con(http().post(`${BASE}/grupos/guardar`), SIN)
      .send({ label: 'A' })
      .expect(200);
    expect(config.guardarGrupo).toHaveBeenCalledWith(expect.objectContaining({ id: 5 }), {
      label: 'A',
    });
    await con(http().get(`${BASE}/productos?q=cam&ids=1,2`), SIN).expect(200);
    expect(config.productos).toHaveBeenCalledWith(expect.anything(), 'cam', '1,2');
  });

  it('ficha del empleado: pide nomina.liquidador.write', async () => {
    await con(http().get(`${BASE}/empleado/3`), ENTREGA).expect(403);
    await con(http().get(`${BASE}/empleado/3`), PERFIL).expect(200, { fk_user: 3 });
    expect(config.empleado).toHaveBeenCalledWith(expect.objectContaining({ id: 8 }), 3);
    await con(http().post(`${BASE}/empleado/guardar`), PERFIL)
      .send({ fk_user: 3, medidas: { CAMISA: 'M' } })
      .expect(200);
  });

  it('entregas: leer pide nomina.dotacion.read y registrar nomina.dotacion.write', async () => {
    await con(http().get(`${BASE}/periodos`), SIN).expect(403);
    await con(http().get(`${BASE}/periodos`), LECTOR).expect(200);
    expect(entregas.periodos).toHaveBeenLastCalledWith(expect.objectContaining({ id: 6 }), false);
    await con(http().get(`${BASE}/periodos`), ENTREGA).expect(200);
    expect(entregas.periodos).toHaveBeenLastCalledWith(expect.objectContaining({ id: 7 }), true);
    await con(http().post(`${BASE}/entregas/registrar`), LECTOR)
      .send({ rowid: 10 })
      .expect(403);
    expect(entregas.registrar).not.toHaveBeenCalled();
    await con(http().post(`${BASE}/entregas/registrar`), ENTREGA)
      .send({ rowid: 10, estado: 'ENTREGADO' })
      .expect(200, { rowid: 10, estado: 'ENTREGADO' });
    await con(http().post(`${BASE}/periodos/abrir`), ENTREGA)
      .send({ fecha_limite: '2026-04-30' })
      .expect(200, { rowid: 1, agregados: 2, actualizados: 0, quitados: 0 });
    await con(http().get(`${BASE}/periodos/1/entregas`), LECTOR).expect(200);
    expect(entregas.entregas).toHaveBeenCalledWith(expect.objectContaining({ id: 6 }), 1);
    await con(http().get(`${BASE}/periodos/x/entregas`), LECTOR).expect(400);
  });

  it('devoluciones, acta, archivo y paz y salvo', async () => {
    await con(http().post(`${BASE}/entregas/devolucion`), ENTREGA)
      .send({ fk_entrega: 10, motivo: 'RETIRO', filas: [] })
      .expect(200);
    await con(http().post(`${BASE}/devoluciones/anular`), LECTOR)
      .send({ rowid: 5 })
      .expect(403);
    await con(http().get(`${BASE}/entregas/10/acta`), LECTOR).expect(200);
    const r = await con(http().get(`${BASE}/entregas/10/archivo?cual=firmada`), LECTOR).expect(200);
    expect(r.headers['content-type']).toContain('application/pdf');
    expect(r.headers['content-disposition']).toContain('acta_dotacion_firmada_1_10.pdf');
    expect(entregas.archivo).toHaveBeenCalledWith(expect.anything(), 10, 'firmada');
    await con(http().get(`${BASE}/empleado/3/paz-y-salvo?hasta=2026-11-30`), LECTOR).expect(200);
    expect(entregas.pazYSalvo).toHaveBeenCalledWith(expect.anything(), 3, '2026-11-30');
  });
});
