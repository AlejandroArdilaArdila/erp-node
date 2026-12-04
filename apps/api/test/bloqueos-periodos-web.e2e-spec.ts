import type { NestExpressApplication } from '@nestjs/platform-express';
import { SesionWebService } from '@erp/domain/auth';
import { BadRequestException } from '@nestjs/common';
import {
  ActaCierreService,
  BloqueosPeriodosService,
  OperacionBloqueosService,
  RadianService,
  SimulacionCierreService,
  TardiosService,
} from '@erp/domain/contabilidad';
import request from 'supertest';
import { crearAppPrueba } from './crear-app.js';

const LECTOR = 'l'.repeat(64);
const SIN = 's'.repeat(64);
const CONTADOR = 'c'.repeat(64);
const REABRE = 'r'.repeat(64);
const usuario = (id: number) => ({ id, login: `u${id}`, nombre: 'U', admin: false, entity: 1 });
const PERMISOS: Record<number, string[]> = {
  5: ['integros.bloqueoperiodos.leer'],
  6: ['facture.lire'],
  7: ['integros.bloqueoperiodos.leer', 'integros.bloqueoperiodos.bloquear'],
  8: ['integros.bloqueoperiodos.leer', 'integros.bloqueoperiodos.reabrir'],
};
const TOKENS: Record<string, number> = { [LECTOR]: 5, [SIN]: 6, [CONTADOR]: 7, [REABRE]: 8 };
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
const revision = { puede_cerrar: false, bloqueantes: [{ codigo: 'borradores' }], alertas: [] };
const operacion = {
  previsualizar: vi.fn(async () => ({ desde: '2026-09-01' })),
  crear: vi.fn(async (_a: unknown, c: { motivo?: string }) => {
    if (!c.motivo) {
      throw new BadRequestException({ error: 'No se puede cerrar todavía.', revision });
    }
    return { mensaje: 'Periodo bloqueado.', ids: [10] };
  }),
  reabrir: vi.fn(async () => ({ mensaje: 'Periodo reabierto.' })),
  rebloquear: vi.fn(async () => ({ mensaje: 'Periodo bloqueado de nuevo.', diferencias: null })),
  cancelarProgramado: vi.fn(async () => ({ mensaje: 'Programación cancelada.' })),
  verificar: vi.fn(async () => ({ igual: true })),
  saldos: vi.fn(async () => []),
  documentos: vi.fn(async () => []),
};

const actas = {
  acta: vi.fn(async () => ({
    nombre: 'Acta_cierre_2026-10-01_2026-10-31.pdf',
    tipo: 'application/pdf',
    contenido: Buffer.from('%PDF-1.3 prueba'),
  })),
  anexo: vi.fn(async () => {
    throw new BadRequestException({ error: 'Este bloqueo todavía no tiene foto.' });
  }),
};
const tardios = {
  resumen: vi.fn(async () => ({ meses: [] })),
  detalle: vi.fn(async () => []),
  guardar: vi.fn(async () => ({ meses: [] })),
};
const radian = {
  resumenMes: vi.fn(async () => ({ total: 0 })),
  cargar: vi.fn(async (_a: unknown, f?: { originalname: string; size: number }) => ({
    mensaje: `${f?.originalname} ${f?.size}`,
  })),
  marcar: vi.fn(async () => ({ mensaje: 'Documento marcado como revisado.' })),
};
const simulacion = { simular: vi.fn(async () => ({ mes: '2026-11' })) };

describe('Bloqueos de periodos web (e2e)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await crearAppPrueba({
      reemplazos: [
        [SesionWebService, sesiones],
        [BloqueosPeriodosService, bloqueos],
        [OperacionBloqueosService, operacion],
        [ActaCierreService, actas],
        [TardiosService, tardios],
        [RadianService, radian],
        [SimulacionCierreService, simulacion],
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

  it('operar: bloquear, rebloquear, programar y verificar exigen bloquear; reabrir, reabrir', async () => {
    const quien = expect.objectContaining({ id: 7 });
    for (const ruta of ['vista-previa', '', '3/rebloquear', '3/cancelar', '3/verificar']) {
      await con(http().post(ruta ? `${B}/${ruta}` : B), LECTOR)
        .send({})
        .expect(403);
      await con(http().post(ruta ? `${B}/${ruta}` : B), REABRE)
        .send({})
        .expect(403);
    }
    await con(http().post(`${B}/3/reabrir`), CONTADOR)
      .send({})
      .expect(403);
    expect(operacion.reabrir).not.toHaveBeenCalled();

    await con(http().post(`${B}/vista-previa`), CONTADOR)
      .send({ modo: 'mes' })
      .expect(200, { desde: '2026-09-01' });
    await con(http().post(B), CONTADOR)
      .send({ motivo: 'Cierre' })
      .expect(201, { mensaje: 'Periodo bloqueado.', ids: [10] });
    expect(operacion.crear).toHaveBeenCalledWith(quien, { motivo: 'Cierre' });
    // Con pendientes: el error trae la revisión para mostrarla
    const r = await con(http().post(B), CONTADOR).send({}).expect(400);
    expect(r.body).toMatchObject({ error: 'No se puede cerrar todavía.', revision });
    await con(http().post(`${B}/3/rebloquear`), CONTADOR).expect(200);
    expect(operacion.rebloquear).toHaveBeenCalledWith(quien, 3);
    await con(http().post(`${B}/3/cancelar`), CONTADOR)
      .send({ motivo: 'Ya no' })
      .expect(200);
    expect(operacion.cancelarProgramado).toHaveBeenCalledWith(quien, 3, { motivo: 'Ya no' });
    await con(http().post(`${B}/3/verificar`), CONTADOR).expect(200, { igual: true });
    await con(http().post(`${B}/3/reabrir`), REABRE)
      .send({ motivo: 'x', horas: 1 })
      .expect(200);
    expect(operacion.reabrir).toHaveBeenCalledWith(expect.objectContaining({ id: 8 }), 3, {
      motivo: 'x',
      horas: 1,
    });
  });

  it('saldos y documentos de la foto: basta con ver', async () => {
    await con(http().get(`${B}/3/saldos`), SIN).expect(403);
    await con(http().get(`${B}/3/saldos`), LECTOR).expect(200, []);
    await con(http().get(`${B}/3/documentos`), LECTOR).expect(200, []);
    expect(operacion.documentos).toHaveBeenCalledWith(3);
  });

  it('acta, anexo, simulación, tardíos y listado de la DIAN: basta con ver', async () => {
    for (const ruta of [
      '3/acta',
      '3/anexo',
      'simulacion',
      'tardios',
      'tardios/detalle',
      'radian',
    ]) {
      await con(http().get(`${B}/${ruta}`), SIN).expect(403);
    }
    const acta = await con(http().get(`${B}/3/acta`), LECTOR).expect(200);
    expect(acta.headers['content-type']).toBe('application/pdf');
    expect(acta.headers['content-disposition']).toBe(
      'attachment; filename="Acta_cierre_2026-10-01_2026-10-31.pdf"',
    );
    expect(actas.acta).toHaveBeenCalledWith(3);
    const anexo = await con(http().get(`${B}/3/anexo`), LECTOR).expect(400);
    expect(anexo.body).toMatchObject({ error: 'Este bloqueo todavía no tiene foto.' });
    await con(http().get(`${B}/simulacion?mes=2026-11`), LECTOR).expect(200, { mes: '2026-11' });
    expect(simulacion.simular).toHaveBeenCalledWith('2026-11');
    await con(http().get(`${B}/tardios`), LECTOR).expect(200);
    expect(tardios.resumen).toHaveBeenCalledWith(null);
    await con(http().get(`${B}/tardios/detalle?mes=2026-10&area=ventas`), LECTOR).expect(200, []);
    expect(tardios.detalle).toHaveBeenCalledWith('2026-10', 'ventas');
    await con(http().get(`${B}/radian?mes=2026-10`), LECTOR).expect(200, { total: 0 });
    expect(radian.resumenMes).toHaveBeenCalledWith('2026-10');
  });

  it('configurar tardíos, cargar el listado y marcar documentos exigen bloquear', async () => {
    await con(http().put(`${B}/tardios`), LECTOR)
      .send({})
      .expect(403);
    await con(http().post(`${B}/radian`), LECTOR)
      .attach('archivo', Buffer.from('x'), 'l.zip')
      .expect(403);
    await con(http().post(`${B}/radian/4/revisado`), LECTOR)
      .send({})
      .expect(403);
    expect(radian.cargar).not.toHaveBeenCalled();

    const quien = expect.objectContaining({ id: 7 });
    await con(http().put(`${B}/tardios`), CONTADOR)
      .send({ umbrales: { ventas: 3 } })
      .expect(200);
    expect(tardios.guardar).toHaveBeenCalledWith(quien, { umbrales: { ventas: 3 } });
    await con(http().post(`${B}/radian`), CONTADOR)
      .attach('archivo', Buffer.from('contenido'), 'listado.zip')
      .expect(201, { mensaje: 'listado.zip 9' });
    expect(radian.cargar).toHaveBeenCalledWith(
      quien,
      expect.objectContaining({ originalname: 'listado.zip' }),
    );
    await con(http().post(`${B}/radian/4/revisado`), CONTADOR)
      .send({ revisado: true, motivo: 'Otra sede' })
      .expect(200, { mensaje: 'Documento marcado como revisado.' });
    expect(radian.marcar).toHaveBeenCalledWith(quien, 4, { revisado: true, motivo: 'Otra sede' });
  });

  it('sin la cabecera de la web, las escrituras se rechazan', async () => {
    await request(app.getHttpServer())
      .put(`${B}/reglas`)
      .set('Cookie', `erp_sesion=${CONTADOR}`)
      .send({})
      .expect(403);
  });
});
