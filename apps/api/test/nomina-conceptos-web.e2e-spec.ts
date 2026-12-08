import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { ConceptosService } from '@erp/domain/nomina';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const EDITOR = 'e'.repeat(64);
const LECTOR = 'l'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['nomina.liquidador.read', 'nomina.liquidador.write'],
  6: ['nomina.liquidador.read'],
};
const TOKENS: Record<string, number> = { [EDITOR]: 5, [LECTOR]: 6 };
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    TOKENS[t] ? { usuario: usuario(TOKENS[t]), idToken: 1 } : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const conceptos = {
  catalogo: vi.fn(async () => []),
  catalogoSemestral: vi.fn(async () => []),
  adicionales: vi.fn(async () => []),
  agregarAdicional: vi.fn(async () => []),
  recurrentesPeriodo: vi.fn(async () => ({})),
  bonosUsuario: vi.fn(async () => ({})),
  crearBono: vi.fn(async () => ({ status: 200 })),
  guardarBonos: vi.fn(async () => ({ status: true })),
  valorBono: vi.fn(async () => ({ status: 200 })),
  desactivarBono: vi.fn(async () => ({ status: true })),
  cuentaBono: vi.fn(async () => ({ status: true })),
  eliminarBono: vi.fn(async () => ({ status: 200 })),
  deducciones: vi.fn(async () => ({ aResult: {}, sum: '0' })),
  catalogoDeducciones: vi.fn(async () => ({})),
  crearDeduccion: vi.fn(async () => ({ aResult: {}, sum: '0' })),
  guardarDeducciones: vi.fn(async () => ({ message: 'ok' })),
  desactivarDeduccion: vi.fn(async () => ({ status: true })),
  cuentaDeduccion: vi.fn(async () => ({ status: true })),
  eliminarDeduccion: vi.fn(async () => ({ status: 200 })),
  libranzas: vi.fn(async () => ({ suma: '0' })),
};

describe('Conceptos del liquidador de nómina web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [ConceptosService, conceptos],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());
  const base = '/api/web/nomina/conceptos';
  const editor = expect.objectContaining({ id: 5 });

  it('sin sesión 401', async () => {
    await http().get(`${base}/catalogos/retenciones`).expect(401);
    await http().get(`${base}/bonos/usuario/3`).expect(401);
  });

  it('leer con liquidador.read; escribir exige liquidador.write', async () => {
    await con(http().get(`${base}/catalogos/retenciones`), LECTOR).expect(200, []);
    expect(conceptos.catalogo).toHaveBeenCalledWith('retenciones');
    await con(http().post(`${base}/bonos`), LECTOR)
      .send({ label: 'x' })
      .expect(403);
    await con(http().put(`${base}/deducciones/4/desactivar`), LECTOR).expect(403);
    await con(http().delete(`${base}/bonos/5`), LECTOR).expect(403);
    expect(conceptos.crearBono).not.toHaveBeenCalled();
    expect(conceptos.desactivarDeduccion).not.toHaveBeenCalled();
    expect(conceptos.eliminarBono).not.toHaveBeenCalled();
  });

  it('catálogos de retención', async () => {
    await con(http().get(`${base}/catalogos/rentas-exentas/semestrales`), LECTOR).expect(200);
    expect(conceptos.catalogoSemestral).toHaveBeenCalledWith('rentas-exentas');
    await con(http().get(`${base}/catalogos/no-constitutivos/adicionales`), LECTOR).expect(200);
    expect(conceptos.adicionales).toHaveBeenCalledWith('no-constitutivos');
    await con(http().post(`${base}/catalogos/retenciones/adicionales`), EDITOR)
      .send({ label: 'AFC' })
      .expect(201);
    expect(conceptos.agregarAdicional).toHaveBeenCalledWith('retenciones', { label: 'AFC' });
  });

  it('bonos', async () => {
    await con(http().get(`${base}/bonos/usuario/3`), LECTOR).expect(200);
    expect(conceptos.bonosUsuario).toHaveBeenCalledWith(3);
    await con(http().post(`${base}/bonos`), EDITOR)
      .send({ label: 'B' })
      .expect(201);
    expect(conceptos.crearBono).toHaveBeenCalledWith(editor, { label: 'B' });
    await con(http().put(`${base}/bonos/usuario/3`), EDITOR)
      .send({ aData: {} })
      .expect(200);
    expect(conceptos.guardarBonos).toHaveBeenCalledWith(editor, 3, { aData: {} });
    await con(http().put(`${base}/bonos/5/usuario/3`), EDITOR)
      .send({ value: 1 })
      .expect(200);
    expect(conceptos.valorBono).toHaveBeenCalledWith(editor, 5, 3, { value: 1 });
    await con(http().put(`${base}/bonos/5/desactivar`), EDITOR).expect(200);
    expect(conceptos.desactivarBono).toHaveBeenCalledWith(5);
    await con(http().put(`${base}/bonos/5/cuenta`), EDITOR)
      .send({ cuenta: '' })
      .expect(200);
    expect(conceptos.cuentaBono).toHaveBeenCalledWith(5, { cuenta: '' });
    await con(http().delete(`${base}/bonos/5`), EDITOR).expect(200, { status: 200 });
    expect(conceptos.eliminarBono).toHaveBeenCalledWith(5);
    await con(http().get(`${base}/bonos/usuario/abc`), LECTOR).expect(400);
  });

  it('deducciones, recurrentes y libranzas', async () => {
    await con(
      http().get(`${base}/deducciones/usuario/3?inicioPeriodo=01/12/2026&finPeriodo=31/12/2026`),
      LECTOR,
    ).expect(200, { aResult: {}, sum: '0' });
    expect(conceptos.deducciones).toHaveBeenCalledWith(3, {
      inicioPeriodo: '01/12/2026',
      finPeriodo: '31/12/2026',
    });
    await con(http().get(`${base}/deducciones/catalogo/3`), LECTOR).expect(200);
    expect(conceptos.catalogoDeducciones).toHaveBeenCalledWith(3);
    await con(http().post(`${base}/deducciones`), EDITOR)
      .send({ label: 'D' })
      .expect(201);
    expect(conceptos.crearDeduccion).toHaveBeenCalledWith(editor, { label: 'D' });
    await con(http().put(`${base}/deducciones/usuario/3`), EDITOR)
      .send({ aData: { '4': 1 } })
      .expect(200);
    expect(conceptos.guardarDeducciones).toHaveBeenCalledWith(editor, 3, { aData: { '4': 1 } });
    await con(http().put(`${base}/deducciones/4/desactivar`), EDITOR).expect(200);
    expect(conceptos.desactivarDeduccion).toHaveBeenCalledWith(4);
    await con(http().put(`${base}/deducciones/4/cuenta`), EDITOR)
      .send({ cuenta: '1' })
      .expect(200);
    expect(conceptos.cuentaDeduccion).toHaveBeenCalledWith(4, { cuenta: '1' });
    await con(http().delete(`${base}/deducciones/4/usuario/3`), EDITOR).expect(200);
    expect(conceptos.eliminarDeduccion).toHaveBeenCalledWith(editor, 4, 3);
    const periodo = { fk_users: [3], inicioPeriodo: '01/12/2026', finPeriodo: '31/12/2026' };
    await con(http().post(`${base}/recurrentes-periodo`), LECTOR)
      .send(periodo)
      .expect(200, {});
    expect(conceptos.recurrentesPeriodo).toHaveBeenCalledWith(periodo);
    await con(http().get(`${base}/libranzas/3`), LECTOR).expect(200, { suma: '0' });
    expect(conceptos.libranzas).toHaveBeenCalledWith(3);
  });
});
