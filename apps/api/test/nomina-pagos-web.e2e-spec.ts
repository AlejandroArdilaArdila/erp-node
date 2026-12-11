import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { PagosNominaService } from '@erp/domain/nomina';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const ESCRITOR = 'e'.repeat(64);
const OTRO = 'o'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['nomina.liquidador.read'],
  6: ['nomina.liquidador.read', 'nomina.liquidador.write'],
  8: ['nomina.empleados.write'],
};
const TOKENS: Record<string, number> = { [LECTOR]: 5, [ESCRITOR]: 6, [OTRO]: 8 };
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    TOKENS[t] ? { usuario: usuario(TOKENS[t]), idToken: 1 } : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const PAGADO = {
  idEgreso: 300,
  refEgreso: 'CE1226-0000001',
  idNota: 55,
  refNota: 'NC26-0001',
  neto: '1012000',
  mensaje: 'Nota de causación y egreso generados con éxito.',
};
const pagos = {
  pagar: vi.fn(async () => PAGADO),
  anular: vi.fn(async () => ({
    idEgreso: 300,
    refEgreso: 'CE1226-0000001',
    idNota: 55,
    mensaje: 'Pago anticipado anulado: la vacación vuelve a quedar pendiente de pago.',
  })),
};

describe('Pagos de nómina web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [PagosNominaService, pagos],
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
  const cuerpo = { fecha: '2026-12-09', medios: [{ idCuenta: 3, valor: '1012000' }] };

  it('sin sesión 401; sin la escritura del liquidador 403 (también solo lectura)', async () => {
    await http()
      .post('/api/web/nomina/pagos/anticipo-vacaciones/12')
      .set('x-erp-web', '1')
      .send(cuerpo)
      .expect(401);
    await con(http().post('/api/web/nomina/pagos/anticipo-vacaciones/12'), OTRO)
      .send(cuerpo)
      .expect(403);
    await con(http().post('/api/web/nomina/pagos/anticipo-vacaciones/12'), LECTOR)
      .send(cuerpo)
      .expect(403);
    await con(http().post('/api/web/nomina/pagos/cesantias-fondo/4/anular'), LECTOR).expect(403);
    expect(pagos.pagar).not.toHaveBeenCalled();
    expect(pagos.anular).not.toHaveBeenCalled();
  });

  it('pagar con nomina.liquidador.write: pasa origen, id y cuerpo tal cual al orquestador', async () => {
    await con(http().post('/api/web/nomina/pagos/anticipo-vacaciones/12'), ESCRITOR)
      .send(cuerpo)
      .expect(200, PAGADO);
    expect(pagos.pagar).toHaveBeenCalledWith(quien(6), 'anticipo-vacaciones', 12, cuerpo);
    await con(http().post('/api/web/nomina/pagos/cesantias-fondo/4'), ESCRITOR)
      .send(cuerpo)
      .expect(200);
    expect(pagos.pagar).toHaveBeenLastCalledWith(quien(6), 'cesantias-fondo', 4, cuerpo);
    // Prima creada en "Crear Primas" (registrarEgresoPrima): id de llx_prima
    await con(http().post('/api/web/nomina/pagos/prima/12'), ESCRITOR).send(cuerpo).expect(200);
    expect(pagos.pagar).toHaveBeenLastCalledWith(quien(6), 'prima', 12, cuerpo);
    await con(http().post('/api/web/nomina/pagos/prima/12'), LECTOR).send(cuerpo).expect(403);
  });

  it('anular con nomina.liquidador.write', async () => {
    await con(http().post('/api/web/nomina/pagos/cesantias-fondo/4/anular'), ESCRITOR).expect(200);
    expect(pagos.anular).toHaveBeenCalledWith(quien(6), 'cesantias-fondo', 4);
  });

  it('id no numérico → 400 sin llamar al servicio; errores del servicio llegan como { error }', async () => {
    pagos.pagar.mockClear();
    await con(http().post('/api/web/nomina/pagos/anticipo-vacaciones/abc'), ESCRITOR)
      .send(cuerpo)
      .expect(400);
    expect(pagos.pagar).not.toHaveBeenCalled();
    const { ConflictException } = await import('@nestjs/common');
    pagos.pagar.mockRejectedValueOnce(
      new ConflictException({ error: 'VAC-00012 ya tiene un egreso validado (CE1226-0000001).' }),
    );
    const r = await con(http().post('/api/web/nomina/pagos/anticipo-vacaciones/12'), ESCRITOR)
      .send(cuerpo)
      .expect(409);
    expect(r.body).toMatchObject({
      error: 'VAC-00012 ya tiene un egreso validado (CE1226-0000001).',
    });
  });
});
