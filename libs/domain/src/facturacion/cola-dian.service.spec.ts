import { describe, expect, it, vi } from 'vitest';
import type { ConsultasPdoLegado, SesionLegado } from '@erp/database';
import type { AppConfig } from '@erp/shared';
import { type CandidatoDian, ColaDianRepositorio } from './cola-dian.repositorio.js';
import { ColaDianService, MAX_INTENTOS_DIAN, siguienteIntento } from './cola-dian.service.js';
import type { CorridaDian, EnvioDianService, ResultadoDocumento } from './envio-dian.service.js';

const POS = 'llx_facturacione_config_factura_pos_transaccion_dian' as const;

describe('siguienteIntento', () => {
  it('definitivos terminan', () => {
    for (const r of ['Aceptado', 'Procesado anteriormente', 'Rechazado']) {
      expect(siguienteIntento(null, 0, r)).toEqual({ estado: 1, intentos: 1, esperaMinutos: 0 });
    }
  });

  it('temporales: espera creciente 1, 2, 4… hasta 6 h', () => {
    expect(siguienteIntento(null, 0, 'Error HTTP 500').esperaMinutos).toBe(1);
    expect(siguienteIntento(0, 1, 'Error HTTP 500').esperaMinutos).toBe(2);
    expect(siguienteIntento(0, 3, 'En proceso (se reintenta)').esperaMinutos).toBe(8);
    expect(siguienteIntento(0, 15, 'Error HTTP 500').esperaMinutos).toBe(360);
  });

  it('al llegar al tope queda fallido', () => {
    expect(siguienteIntento(0, MAX_INTENTOS_DIAN - 1, 'Error HTTP 500').estado).toBe(2);
  });

  it('un terminado que Dolibarr volvió a dejar pendiente empieza de cero', () => {
    expect(siguienteIntento(1, 7, 'Error HTTP 500')).toEqual({
      estado: 0,
      intentos: 1,
      esperaMinutos: 1,
    });
  });
});

const cand = (o: Partial<CandidatoDian> = {}): CandidatoDian => ({
  tabla: POS,
  rowid: 1,
  typeCode: 'ds',
  jsonDian: '',
  idDian: 'D1',
  fkFactura: 10,
  controlEstado: null,
  controlIntentos: 0,
  ...o,
});
const res = (o: Partial<ResultadoDocumento> = {}): ResultadoDocumento => ({
  rowid: 1,
  tabla: POS,
  idDian: 'D1',
  status: 1,
  resultado: 'Aceptado',
  mensaje: 'ok',
  ...o,
});

const CC = 'llx_facturacione_config_cuenta_cobro_transaccion_dian' as const;

function armar(opciones: {
  candidatos?: CandidatoDian[];
  corrida?: CorridaDian | { errorFatal: string } | { modoPrueba: true };
  resultados?: ResultadoDocumento[];
  candadosOcupados?: string[];
  vigentes?: boolean;
  desde?: string | null;
}) {
  const ocupados = new Set(opciones.candadosOcupados ?? []);
  const sesion = {
    bloquear: vi.fn((n: string) =>
      ocupados.has(n) ? Promise.reject(new Error('ocupado')) : Promise.resolve(),
    ),
    soltar: vi.fn(() => Promise.resolve()),
  } as unknown as SesionLegado;
  const consultas = {
    sesion: <T>(f: (s: SesionLegado) => Promise<T>) => f(sesion),
  } as unknown as ConsultasPdoLegado;
  const repo = {
    candidatos: vi.fn(() => Promise.resolve(opciones.candidatos ?? [cand()])),
    vigente: vi.fn((_s: unknown, tabla: string, rowid: number) =>
      Promise.resolve(
        opciones.vigentes === false
          ? null
          : { tabla, rowid, typeCode: 'ds', jsonDian: '{}', idDian: 'D', fkFactura: 10 },
      ),
    ),
    registrar: vi.fn(() => Promise.resolve()),
    pendienteSoporte: vi.fn(() =>
      Promise.resolve(
        opciones.candidatos?.length === 0
          ? null
          : (opciones.candidatos?.[0] ?? cand({ tabla: CC })),
      ),
    ),
    constanciaCorrida: vi.fn(() => Promise.resolve()),
  };
  const resultados = [...(opciones.resultados ?? [])];
  const envio = {
    abrirCorrida: vi.fn(() =>
      Promise.resolve(opciones.corrida ?? { cfg: {}, sesion: { token: 'T' } }),
    ),
    enviarUno: vi.fn(() => Promise.resolve(resultados.shift() ?? res())),
  };
  let ahora = new Date(2026, 10, 30, 9, 0, 0).getTime();
  const reloj = { ahora: () => new Date(ahora) };
  const servicio = new ColaDianService(
    consultas,
    repo as unknown as ColaDianRepositorio,
    envio as unknown as EnvioDianService,
    {
      dianEnvioCola: true,
      dianEnvioIntervaloSegundos: 60,
      dianEnvioDesde: opciones.desde ?? null,
    } as AppConfig,
    reloj,
  );
  return { servicio, repo, envio, sesion, avanzar: (ms: number) => (ahora += ms) };
}

describe('ColaDianService.procesarPendientes', () => {
  it('sin candidatos no abre corrida (no pide token)', async () => {
    const { servicio, envio } = armar({ candidatos: [] });
    expect(await servicio.procesarPendientes()).toEqual({
      procesados: 0,
      enviados: 0,
      conErrores: 0,
    });
    expect(envio.abrirCorrida).not.toHaveBeenCalled();
  });

  it('otra instancia con el candado de la cola: no hace nada', async () => {
    const { servicio, repo } = armar({ candadosOcupados: ['cola-dian'] });
    expect((await servicio.procesarPendientes()).motivo).toBe('otra instancia');
    expect(repo.candidatos).not.toHaveBeenCalled();
  });

  it('envía bajo el candado de la factura y registra el resultado', async () => {
    const { servicio, repo, sesion } = armar({
      candidatos: [cand(), cand({ rowid: 2, fkFactura: 11 })],
      resultados: [res(), res({ status: 0, resultado: 'Error HTTP 500', mensaje: 'HTTP 500' })],
    });
    const v = await servicio.procesarPendientes();
    expect(v).toMatchObject({ procesados: 2, enviados: 1, conErrores: 1 });
    expect(sesion.bloquear).toHaveBeenCalledWith('tarea-factura:10', 0);
    expect(sesion.soltar).toHaveBeenCalledWith('tarea-factura:10');
    expect(repo.registrar).toHaveBeenNthCalledWith(
      1,
      sesion,
      expect.objectContaining({ rowid: 1 }),
      { estado: 1, intentos: 1, esperaMinutos: 0, resultado: 'Aceptado', error: null },
    );
    expect(repo.registrar).toHaveBeenNthCalledWith(
      2,
      sesion,
      expect.objectContaining({ rowid: 2 }),
      { estado: 0, intentos: 1, esperaMinutos: 1, resultado: 'Error HTTP 500', error: 'HTTP 500' },
    );
  });

  it('regresión (envío doble): factura tomada por la venta o ya enviada → se salta', async () => {
    const tomada = armar({ candadosOcupados: ['tarea-factura:10'] });
    expect((await tomada.servicio.procesarPendientes()).procesados).toBe(0);
    expect(tomada.envio.enviarUno).not.toHaveBeenCalled();

    const enviada = armar({ vigentes: false });
    expect((await enviada.servicio.procesarPendientes()).procesados).toBe(0);
    expect(enviada.envio.enviarUno).not.toHaveBeenCalled();
    expect(enviada.sesion.soltar).toHaveBeenCalledWith('tarea-factura:10');
  });

  it('error de autenticación: no cuenta como intento, corta la vuelta y pausa la cola', async () => {
    const { servicio, repo, envio, avanzar } = armar({
      candidatos: [cand(), cand({ rowid: 2 })],
      resultados: [res({ status: 0, resultado: 'Error HTTP 401', errorFatal: 'auth' })],
    });
    expect((await servicio.procesarPendientes()).motivo).toBe('auth');
    expect(envio.enviarUno).toHaveBeenCalledTimes(1);
    expect(repo.registrar).not.toHaveBeenCalled();
    avanzar(4 * 60_000);
    expect((await servicio.procesarPendientes()).motivo).toBe('pausa');
    avanzar(2 * 60_000);
    expect((await servicio.procesarPendientes()).motivo).toBeUndefined();
  });

  it('sin token o en modo prueba: pausa sin tocar los documentos', async () => {
    const sinToken = armar({ corrida: { errorFatal: 'sin token' } });
    expect((await sinToken.servicio.procesarPendientes()).motivo).toBe('sin token');
    expect(sinToken.envio.enviarUno).not.toHaveBeenCalled();
    const prueba = armar({ corrida: { modoPrueba: true } });
    expect((await prueba.servicio.procesarPendientes()).motivo).toBe('modo prueba');
  });

  it('cuentas de cobro toman el candado del documento soporte, no el de facturas de venta', async () => {
    const { servicio, sesion } = armar({ candidatos: [cand({ tabla: CC })] });
    await servicio.procesarPendientes();
    expect(sesion.bloquear).toHaveBeenCalledWith('envio-soporte:10', 0);
    expect(sesion.bloquear).not.toHaveBeenCalledWith('tarea-factura:10', 0);
    // Con el envío manual en curso, la cola lo salta.
    const ocupado = armar({
      candidatos: [cand({ tabla: CC })],
      candadosOcupados: ['envio-soporte:10'],
    });
    expect((await ocupado.servicio.procesarPendientes()).procesados).toBe(0);
    expect(ocupado.envio.enviarUno).not.toHaveBeenCalled();
  });

  it('constancia de la corrida cuando procesó documentos', async () => {
    const { servicio, repo } = armar({});
    await servicio.procesarPendientes();
    expect(repo.constanciaCorrida).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ procesados: 1, enviados: 1, candidatos: 1 }),
      '2026-11-30 09:00:00',
    );
  });
});

describe('ColaDianService.enviarSoporte (botón de la ficha)', () => {
  it('envía ya su pendiente, con el candado del documento, y registra el intento', async () => {
    const { servicio, envio, repo, sesion } = armar({ candidatos: [cand({ tabla: CC })] });
    const r = await servicio.enviarSoporte(10);
    expect(r).toMatchObject({ status: 1, resultado: 'Aceptado' });
    expect(repo.pendienteSoporte).toHaveBeenCalledWith(sesion, 10);
    expect(sesion.bloquear).toHaveBeenCalledWith('envio-soporte:10', 0);
    expect(envio.enviarUno).toHaveBeenCalledTimes(1);
    expect(repo.registrar).toHaveBeenCalledTimes(1);
  });

  it('sin pendiente, con la cola enviándolo o sin corrida', async () => {
    expect(await armar({ candidatos: [] }).servicio.enviarSoporte(10)).toBeNull();
    const ocupado = armar({
      candidatos: [cand({ tabla: CC })],
      candadosOcupados: ['envio-soporte:10'],
    });
    expect(await ocupado.servicio.enviarSoporte(10)).toBeNull();
    const prueba = armar({ candidatos: [cand({ tabla: CC })], corrida: { modoPrueba: true } });
    expect(await prueba.servicio.enviarSoporte(10)).toEqual({ modoPrueba: true });
    expect(prueba.envio.enviarUno).not.toHaveBeenCalled();
  });
});

describe('DIAN_ENVIO_DESDE: solo documentos nuevos', () => {
  it('la cola pasa la fecha al repositorio (o null si no hay)', async () => {
    const con = armar({ candidatos: [], desde: '2026-12-01 08:00:00' });
    await con.servicio.procesarPendientes();
    expect(con.repo.candidatos).toHaveBeenCalledWith(
      expect.anything(),
      expect.any(Number),
      '2026-12-01 08:00:00',
    );
    const sin = armar({ candidatos: [] });
    await sin.servicio.procesarPendientes();
    expect(sin.repo.candidatos).toHaveBeenCalledWith(expect.anything(), expect.any(Number), null);
  });

  it('el repositorio filtra por date_creation solo con fecha, con la fecha como parámetro', async () => {
    const llamadas: Array<{ sql: string; valores: unknown[] }> = [];
    const s = {
      filas: vi.fn((sql: string, valores: unknown[] = []) => {
        llamadas.push({ sql, valores });
        return Promise.resolve([]);
      }),
    } as unknown as SesionLegado;
    const repo = new ColaDianRepositorio();
    await repo.candidatos(s, 20, '2026-12-01');
    expect(llamadas.length).toBeGreaterThan(0);
    for (const l of llamadas) {
      expect(l.sql).toContain('t.date_creation >= CAST(? AS DATETIME)');
      expect(l.valores.at(-1)).toBe('2026-12-01');
    }
    llamadas.length = 0;
    await repo.candidatos(s, 20);
    for (const l of llamadas) {
      expect(l.sql).not.toContain('CAST(? AS DATETIME)');
      expect(l.valores).toHaveLength(1);
    }
  });
});
