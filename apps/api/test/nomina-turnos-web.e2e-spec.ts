import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { CalculoTurnosService, TurnosService } from '@erp/domain/nomina';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const EDITOR = 'e'.repeat(64);
const LIQUIDA = 'q'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['nomina.turnos.read'],
  6: ['nomina.turnos.read', 'nomina.turnos.write'],
  7: ['nomina.liquidador.read'],
};
const TOKENS: Record<string, number> = { [LECTOR]: 5, [EDITOR]: 6, [LIQUIDA]: 7 };
const tiene = (id: number, p: string) => PERMISOS[id]?.includes(p) ?? false;
const sesiones = {
  usuarioDeToken: vi.fn(async (t: string) =>
    TOKENS[t] ? { usuario: usuario(TOKENS[t]), idToken: 1 } : null,
  ),
  tienePermiso: vi.fn(async (u: { id: number }, p: string) => tiene(u.id, p)),
  perfil: vi.fn(async (u: { id: number }) => ({ permisos: PERMISOS[u.id] ?? [] })),
};
const ok = { success: true };
const turnos = {
  roles: vi.fn(async () => []),
  conceptos: vi.fn(async () => []),
  crearConcepto: vi.fn(async () => ({ id: 1 })),
  actualizarConcepto: vi.fn(async () => ok),
  eliminarConcepto: vi.fn(async () => ok),
  tipoNomina: vi.fn(async () => ({ tipo_nomina: 3 })),
  semanasMes: vi.fn(() => []),
  abrirPeriodo: vi.fn(async () => ({ vinculado: false })),
  informeFichaje: vi.fn(async () => []),
  confirmarSinFichaje: vi.fn(async () => ({ status: 'ok' })),
  marcacionesDia: vi.fn(async () => []),
  excesoSemana: vi.fn(async () => ({ limite: 42, semanas: [] })),
  confirmarExcesoSemana: vi.fn(async () => ok),
  guardarAsignacion: vi.fn(async () => ({ id: 9 })),
  eliminarAsignacion: vi.fn(async () => ok),
  historialCelda: vi.fn(async () => []),
  cambiarVinculo: vi.fn(async () => ({ vinculado: true })),
  horasManual: vi.fn(async () => ({ success: true, cruces: [] })),
  limpiarPeriodo: vi.fn(async () => ok),
};
const calculo = { recargosRotativos: vi.fn(async () => ({})) };

describe('Turnos de nómina web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [TurnosService, turnos],
        [CalculoTurnosService, calculo],
      ],
    });
  });
  afterAll(async () => {
    await app.close();
  });
  const con = (r: request.Test, token: string) =>
    r.set('Cookie', `erp_sesion=${token}`).set('x-erp-web', '1');
  const http = () => request(app.getHttpServer());
  const base = '/api/web/nomina/turnos';

  it('sin sesión 401; sin permiso 403', async () => {
    await http().get(`${base}/roles`).expect(401);
    await con(http().get(`${base}/roles`), LIQUIDA).expect(403);
    await con(http().post(`${base}/guardar-asignacion`), LECTOR)
      .send({})
      .expect(403);
    expect(turnos.guardarAsignacion).not.toHaveBeenCalled();
  });

  it('lecturas con nomina.turnos.read', async () => {
    await con(http().get(`${base}/roles`), LECTOR).expect(200, []);
    await con(http().get(`${base}/tipo-nomina`), LECTOR).expect(200, { tipo_nomina: 3 });
    for (const ruta of [
      'list-conceptos',
      'semanas-mes',
      'informe-fichaje',
      'marcaciones-dia',
      'exceso-semana',
      'historial-celda',
    ]) {
      await con(http().post(`${base}/${ruta}`), LECTOR)
        .send({ a: 1 })
        .expect(200);
    }
    expect(turnos.conceptos).toHaveBeenCalledWith({ a: 1 });
    expect(turnos.historialCelda).toHaveBeenCalledWith({ a: 1 });
  });

  it('abrir período: genera solo con nomina.turnos.write', async () => {
    await con(http().post(`${base}/abrir-periodo`), LECTOR)
      .send({ anio: 2026, mes: 12 })
      .expect(200);
    expect(turnos.abrirPeriodo).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 5 }),
      { anio: 2026, mes: 12 },
      false,
    );
    await con(http().post(`${base}/abrir-periodo`), EDITOR)
      .send({})
      .expect(200);
    expect(turnos.abrirPeriodo).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 6 }),
      {},
      true,
    );
  });

  it('escrituras con nomina.turnos.write', async () => {
    const quien = expect.objectContaining({ id: 6 });
    const cuerpo = { fk_user: 3 };
    for (const [ruta, metodo, conActor] of [
      ['add-concepto', turnos.crearConcepto, false],
      ['update-concepto', turnos.actualizarConcepto, false],
      ['delete-concepto', turnos.eliminarConcepto, false],
      ['confirmar-sin-fichaje', turnos.confirmarSinFichaje, true],
      ['confirmar-exceso-semana', turnos.confirmarExcesoSemana, true],
      ['guardar-asignacion', turnos.guardarAsignacion, true],
      ['eliminar-asignacion', turnos.eliminarAsignacion, true],
      ['toggle-vinculo', turnos.cambiarVinculo, true],
      ['actualizar-horas-manual', turnos.horasManual, true],
      ['limpiar-periodo', turnos.limpiarPeriodo, true],
    ] as const) {
      await con(http().post(`${base}/${ruta}`), LECTOR)
        .send(cuerpo)
        .expect(403);
      await con(http().post(`${base}/${ruta}`), EDITOR)
        .send(cuerpo)
        .expect(200);
      if (conActor) expect(metodo).toHaveBeenLastCalledWith(quien, cuerpo);
      else expect(metodo).toHaveBeenLastCalledWith(cuerpo);
    }
  });

  it('recargos de rotativos con permiso de liquidación', async () => {
    const cuerpo = { fk_users: [3], inicio: '2026-12-01', fin: '2026-12-31' };
    await con(http().post(`${base}/recargos-rotativos`), LECTOR)
      .send(cuerpo)
      .expect(403);
    await con(http().post(`${base}/recargos-rotativos`), LIQUIDA)
      .send(cuerpo)
      .expect(200, {});
    expect(calculo.recargosRotativos).toHaveBeenCalledWith(cuerpo);
  });
});
