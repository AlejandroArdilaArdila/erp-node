import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { BloqueosPeriodosService } from '@erp/domain/contabilidad';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const SIN = 's'.repeat(64);
const CONTADOR = 'c'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['integros.bloqueoperiodos.leer'],
  6: ['facture.lire'],
  7: ['integros.bloqueoperiodos.leer', 'integros.bloqueoperiodos.bloquear'],
};
const TOKENS: Record<string, number> = { [LECTOR]: 5, [SIN]: 6, [CONTADOR]: 7 };
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    TOKENS[t] ? { usuario: usuario(TOKENS[t]), idToken: TOKENS[t] } : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => PERMISOS[u.id]?.includes(p) ?? false),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const bloqueos = {
  pantalla: vi.fn(async () => ({ periodos: [] })),
  historial: vi.fn(async () => []),
  guardarCierreAutomatico: vi.fn(async () => ({ activo: true })),
  guardarReglas: vi.fn(async () => ({ sinContabilizar: 'mover' })),
  guardarExcepcion: vi.fn(async () => []),
  eliminarExcepcion: vi.fn(async () => []),
};

describe('Bloqueos de periodos web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [BloqueosPeriodosService, bloqueos],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());
  const B = '/api/web/contabilidad/bloqueos';

  it('ver exige integros.bloqueoperiodos.leer', async () => {
    await con(http().get(B), SIN).expect(403);
    await con(http().get(`${B}/3/historial`), SIN).expect(403);
    await con(http().get(B), LECTOR).expect(200, { periodos: [] });
    await con(http().get(`${B}/3/historial`), LECTOR).expect(200);
    expect(bloqueos.historial).toHaveBeenCalledWith(3);
    await con(http().get(`${B}/x/historial`), LECTOR).expect(400);
  });

  it('cambiar la configuración exige integros.bloqueoperiodos.bloquear', async () => {
    await con(http().put(`${B}/cierre-automatico`), LECTOR)
      .send({})
      .expect(403);
    await con(http().put(`${B}/reglas`), LECTOR)
      .send({})
      .expect(403);
    await con(http().post(`${B}/excepciones`), LECTOR)
      .send({})
      .expect(403);
    await con(http().put(`${B}/excepciones/4`), LECTOR)
      .send({})
      .expect(403);
    await con(http().delete(`${B}/excepciones/4`), LECTOR).expect(403);
    expect(bloqueos.guardarReglas).not.toHaveBeenCalled();

    const quien = expect.objectContaining({ id: 7 });
    await con(http().put(`${B}/cierre-automatico`), CONTADOR)
      .send({ dia: 8 })
      .expect(200);
    expect(bloqueos.guardarCierreAutomatico).toHaveBeenCalledWith(quien, { dia: 8 });
    await con(http().put(`${B}/reglas`), CONTADOR)
      .send({ volteadas: 'avisar' })
      .expect(200);
    expect(bloqueos.guardarReglas).toHaveBeenCalledWith(quien, { volteadas: 'avisar' });
    await con(http().post(`${B}/excepciones`), CONTADOR)
      .send({ prefijo: '15' })
      .expect(201);
    expect(bloqueos.guardarExcepcion).toHaveBeenCalledWith(quien, null, { prefijo: '15' });
    await con(http().put(`${B}/excepciones/4`), CONTADOR)
      .send({ prefijo: '16' })
      .expect(200);
    expect(bloqueos.guardarExcepcion).toHaveBeenLastCalledWith(quien, 4, { prefijo: '16' });
    await con(http().delete(`${B}/excepciones/4`), CONTADOR).expect(200);
    expect(bloqueos.eliminarExcepcion).toHaveBeenCalledWith(quien, 4);
  });

  it('sin la cabecera de la web, las escrituras se rechazan', async () => {
    await request(app.getHttpServer())
      .put(`${B}/reglas`)
      .set('Cookie', `erp_sesion=${CONTADOR}`)
      .send({})
      .expect(403);
  });
});
