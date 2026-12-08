import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { PrimasService } from '@erp/domain/nomina';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const ESCRITOR = 'e'.repeat(64);
const BORRADOR = 'b'.repeat(64);
const OTRO = 'o'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['nomina.liquidador.read'],
  6: ['nomina.liquidador.read', 'nomina.liquidador.write'],
  7: ['nomina.liquidador.read', 'nomina.liquidador.delete'],
  8: ['nomina.empleados.read'],
};
const TOKENS: Record<string, number> = { [LECTOR]: 5, [ESCRITOR]: 6, [BORRADOR]: 7, [OTRO]: 8 };
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    TOKENS[t] ? { usuario: usuario(TOKENS[t]), idToken: 1 } : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const pagina = { rowData: [], count: 0 };
const primas = {
  pendientesDeRegistrar: vi.fn(async () => pagina),
  registrar: vi.fn(async () => ({ status: 200, message: 'ok', registradas: 1 })),
  eliminar: vi.fn(async () => ({ status: 1, msg: 'ok' })),
  pendientesDeEgreso: vi.fn(async () => pagina),
  historial: vi.fn(async () => pagina),
  anticipos: vi.fn(async () => ({ ...pagina, corte: '2026-06-30' })),
  liquidarAnticipo: vi.fn(async () => ({ status: 1, msg: '' })),
  metodosPago: vi.fn(async () => [{ id: 1, code: '1', label: 'Banco' }]),
  estadisticas: vi.fn(async () => ({ empleados: 1 })),
};

describe('Primas de servicios web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [PrimasService, primas],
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

  it('sin sesión 401; sin permiso del liquidador 403', async () => {
    await http().get('/api/web/nomina/primas/estadisticas').expect(401);
    await con(http().get('/api/web/nomina/primas/estadisticas'), OTRO).expect(403);
    await con(http().post('/api/web/nomina/primas/pendientes/consulta'), OTRO).send({}).expect(403);
  });

  it('lecturas con nomina.liquidador.read', async () => {
    await con(http().post('/api/web/nomina/primas/pendientes/consulta'), LECTOR)
      .send({ year: 2026, semestre: 1 })
      .expect(200, pagina);
    expect(primas.pendientesDeRegistrar).toHaveBeenCalledWith(quien(5), {
      year: 2026,
      semestre: 1,
    });
    await con(http().post('/api/web/nomina/primas/pendientes-egreso/consulta'), LECTOR)
      .send({})
      .expect(200);
    await con(http().post('/api/web/nomina/primas/historial/consulta'), LECTOR)
      .send({ year: 2026 })
      .expect(200);
    await con(http().post('/api/web/nomina/primas/anticipos/consulta'), LECTOR)
      .send({ year: 2026, semestre: 1 })
      .expect(200);
    await con(http().post('/api/web/nomina/primas/anticipos/liquidacion'), LECTOR)
      .send({ fkUser: 3, fecha: '2026-03-31' })
      .expect(200, { status: 1, msg: '' });
    await con(http().get('/api/web/nomina/primas/metodos-pago'), LECTOR).expect(200);
    await con(
      http().get('/api/web/nomina/primas/estadisticas?year=2026&semestre=2'),
      LECTOR,
    ).expect(200);
    expect(primas.estadisticas).toHaveBeenCalledWith(quien(5), { year: '2026', semestre: '2' });
  });

  it('registrar con write; borrar con delete', async () => {
    const lote = { year: 2026, semestre: 1, aData: [{ idUser: 3 }] };
    await con(http().post('/api/web/nomina/primas'), LECTOR).send(lote).expect(403);
    expect(primas.registrar).not.toHaveBeenCalled();
    await con(http().post('/api/web/nomina/primas'), ESCRITOR).send(lote).expect(200);
    expect(primas.registrar).toHaveBeenCalledWith(quien(6), lote);
    await con(http().post('/api/web/nomina/primas/eliminar'), ESCRITOR)
      .send({ year: 2026, semester: 1 })
      .expect(403);
    await con(http().post('/api/web/nomina/primas/eliminar'), BORRADOR)
      .send({ year: 2026, semester: 1 })
      .expect(200, { status: 1, msg: 'ok' });
    expect(primas.eliminar).toHaveBeenCalledWith(quien(7), { year: 2026, semester: 1 });
  });
});
