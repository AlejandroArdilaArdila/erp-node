import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { LiquidacionContratoService } from '@erp/domain/nomina';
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
const resultado = { resumen_liquidacion: { neto: '100' } };
const servicio = {
  liquidacion: vi.fn(async () => resultado),
  aprobar: vi.fn(async () => ({ status: 'ok', liquidacion: resultado })),
  reiniciar: vi.fn(async () => ({ message: 'Liquidación regenerada', status: 200 })),
};

describe('Liquidación de contrato web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [LiquidacionContratoService, servicio],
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
    await http().get('/api/web/nomina/liquidacion-contrato/3').expect(401);
  });

  it('ver con read, con los parámetros de la consulta', async () => {
    await con(
      http().get('/api/web/nomina/liquidacion-contrato/3?finContrato=2026-12-15&bono=10'),
      LECTOR,
    ).expect(200, resultado);
    expect(servicio.liquidacion).toHaveBeenCalledWith(
      expect.objectContaining({ id: 6 }),
      3,
      expect.objectContaining({ finContrato: '2026-12-15', bono: '10' }),
    );
    await con(http().get('/api/web/nomina/liquidacion-contrato/abc'), LECTOR).expect(400);
  });

  it('aprobar y reiniciar exigen write', async () => {
    await con(http().post('/api/web/nomina/liquidacion-contrato/3/aprobar'), LECTOR)
      .send({})
      .expect(403);
    await con(http().post('/api/web/nomina/liquidacion-contrato/3/reiniciar'), LECTOR).expect(403);
    expect(servicio.aprobar).not.toHaveBeenCalled();
    expect(servicio.reiniciar).not.toHaveBeenCalled();
  });

  it('aprobar y reiniciar', async () => {
    await con(http().post('/api/web/nomina/liquidacion-contrato/3/aprobar'), NOMINA)
      .send({ razon: 'Renuncia' })
      .expect(200);
    expect(servicio.aprobar).toHaveBeenCalledWith(expect.objectContaining({ id: 7 }), 3, {
      razon: 'Renuncia',
    });
    await con(http().post('/api/web/nomina/liquidacion-contrato/3/reiniciar'), NOMINA).expect(200, {
      message: 'Liquidación regenerada',
      status: 200,
    });
  });
});
