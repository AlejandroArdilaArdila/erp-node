import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { ConsultasPdoLegado, LegacyDb } from '@erp/database';
import { phpJsonEncode } from '@erp/shared';
import { lineasParaSp, parametrosVentaPos } from './venta-pos.parametros.js';
import { VentaPosRepositorio } from './venta-pos.repositorio.js';
import { VentaPosService } from './venta-pos.service.js';

// Generados con el código real de apipos (vectores/generar-vectores-venta.php).
const VECTORES = JSON.parse(
  readFileSync(fileURLToPath(new URL('./vectores/venta-pos.json', import.meta.url)), 'utf8'),
) as Record<string, { entrada: Record<string, unknown>; parametros: unknown[] }>;

const AHORA = new Date('2026-11-29T15:00:00Z'); // 10 a. m. en Bogotá

describe('parametrosVentaPos (vectores del FacturacionService real de apipos)', () => {
  it.each(Object.keys(VECTORES))('%s: los 50 parámetros iguales a apipos', (caso) => {
    const { entrada, parametros } = VECTORES[caso];
    const nuestros = parametrosVentaPos(entrada, lineasParaSp(entrada.lines), AHORA);
    expect(nuestros).toHaveLength(50);
    // El JSON de las líneas y de los pagos, carácter por carácter.
    expect(nuestros).toEqual(parametros);
  });
});

describe('parametrosVentaPos: correcciones', () => {
  const base = VECTORES.provisional_sin_opcionales.entrada;

  it('sin fecha → hora local (apipos: UTC); con zona → convertida a hora local', () => {
    const { fecha: _f, ...sinFecha } = base;
    expect(parametrosVentaPos(sinFecha, [], AHORA)[1]).toBe('2026-11-29 10:00');
    expect(parametrosVentaPos({ ...base, fecha: '2026-11-29T15:30:00Z' }, [], AHORA)[1]).toBe(
      '2026-11-29 10:30:00',
    );
  });

  it('línea sin lote → lote null (apipos: 500 "Undefined array key")', () => {
    const [linea] = lineasParaSp([{ idProduct: 1, cant: 1 }]);
    expect(linea.lote).toBeNull();
  });

  it('líneas que no son objeto se ignoran; lines que no es lista → []', () => {
    expect(lineasParaSp([{ idProduct: 1 }, 'x', 3])).toHaveLength(1);
    expect(lineasParaSp('nada')).toEqual([]);
  });
});

describe('VentaPosService.validar', () => {
  function crear(respuestas: Array<{ reason: string | null; responseJson: string | null }>) {
    const repo = {
      validar: vi.fn(),
      marcarCotizacion: vi.fn(),
    };
    for (const r of respuestas) repo.validar.mockResolvedValueOnce(r);
    const servicio = new VentaPosService(
      repo as unknown as VentaPosRepositorio,
      { ahora: () => AHORA },
      {} as never,
      { ventaPosNativa: false } as never,
    );
    return { servicio, repo };
  }
  const entrada = VECTORES.venta_completa.entrada;
  const deadlock = {
    reason: 'AUTH_ERROR',
    responseJson:
      '{"idFactura": null, "ref": null, "status": 2, "message": "Error SQL [40001]: Deadlock found when trying to get lock; try restarting transaction"}',
  };

  it('OK → 200 con el JSON del procedimiento, en su orden', async () => {
    const { servicio, repo } = crear([
      {
        reason: 'OK',
        responseJson: '{"success": true, "idFactura": 55, "num_referencia": "MBOY-55"}',
      },
    ]);
    const res = await servicio.validar(entrada);
    expect(res.status).toBe(200);
    expect(phpJsonEncode(res.cuerpo)).toBe(
      '{"success":true,"idFactura":55,"num_referencia":"MBOY-55"}',
    );
    expect(repo.validar).toHaveBeenCalledWith(expect.any(Array), 'VTA-LOCAL-001');
  });

  it.each([
    ['REQUIRED_FIELD', 401],
    ['FACTURAS_VENCIDAS', 406],
    ['CUPO_EXCEDIDO', 407],
    ['DUPLICATE_NUMBERING', 409],
    ['REJECTED', 409],
    ['AUTH_ERROR', 400],
    ['OTRA', 400],
  ])('razón %s → %i, sin reintentar', async (razon, status) => {
    const { servicio, repo } = crear([{ reason: razon, responseJson: '{"error": "x"}' }]);
    const res = await servicio.validar(entrada);
    expect(res.status).toBe(status);
    expect(phpJsonEncode(res.cuerpo)).toBe('{"error":"x"}');
    expect(repo.validar).toHaveBeenCalledTimes(1);
  });

  it('deadlock → reintenta y responde el resultado del reintento (corrige H8)', async () => {
    const { servicio, repo } = crear([
      deadlock,
      { reason: 'OK', responseJson: '{"success": true}' },
    ]);
    await expect(servicio.validar(entrada)).resolves.toMatchObject({ status: 200 });
    expect(repo.validar).toHaveBeenCalledTimes(2);
  });

  it('deadlock en los 3 intentos → 400 con el último mensaje', async () => {
    const { servicio, repo } = crear([deadlock, deadlock, deadlock]);
    await expect(servicio.validar(entrada)).resolves.toMatchObject({ status: 400 });
    expect(repo.validar).toHaveBeenCalledTimes(3);
  });

  it('response_json inválido o nulo → [] (json_decode ?? [])', async () => {
    const { servicio } = crear([{ reason: 'OK', responseJson: 'no' }]);
    const res = await servicio.validar(entrada);
    expect(phpJsonEncode(res.cuerpo)).toBe('[]');
  });

  it('bloqueoUsuario / enPedido: marca la cotización por refLocal antes del CALL', async () => {
    const { servicio, repo } = crear([{ reason: 'OK', responseJson: '{}' }]);
    await servicio.validar({ ...entrada, bloqueoUsuario: '5', enPedido: 0 });
    expect(repo.marcarCotizacion).toHaveBeenCalledWith('VTA-LOCAL-001', {
      bloqueoUsuario: 5,
      enPedido: null,
    });
    const sinMarcas = crear([{ reason: 'OK', responseJson: '{}' }]);
    await sinMarcas.servicio.validar(entrada);
    expect(sinMarcas.repo.marcarCotizacion).not.toHaveBeenCalled();
  });
});

describe('VentaPosRepositorio', () => {
  it('candado por refLocal resumido (GET_LOCK admite 64 caracteres)', async () => {
    const consultas = {
      llamarProcedimientoConBloqueo: vi.fn(async (_p: string, _v: unknown[], _c: string) => ({
        reason: 'OK',
        response_json: '{"success": true}',
      })),
    };
    const repo = new VentaPosRepositorio(
      {} as LegacyDb,
      consultas as unknown as ConsultasPdoLegado,
    );
    await expect(repo.validar([1, 2], 'X'.repeat(50))).resolves.toEqual({
      reason: 'OK',
      responseJson: '{"success": true}',
    });
    const [procedimiento, valores, candado] = consultas.llamarProcedimientoConBloqueo.mock.calls[0];
    expect(procedimiento).toBe('sp_pos_validar_factura_pos');
    expect(valores).toEqual([1, 2]);
    expect(candado).toMatch(/^venta-pos:[0-9a-f]{24}$/);
  });
});

describe('VentaPosService con VENTA_POS_NATIVA', () => {
  const entrada = VECTORES.venta_completa.entrada;

  it('usa el orquestador en TypeScript y reintenta un deadlock lanzado como excepción', async () => {
    const repo = { validar: vi.fn(), marcarCotizacion: vi.fn() };
    const nativa = {
      validar: vi
        .fn()
        .mockRejectedValueOnce(
          Object.assign(new Error('Deadlock found'), { code: 'ER_LOCK_DEADLOCK' }),
        )
        .mockResolvedValueOnce({ reason: 'OK', responseJson: '{"error": 1, "idFactura": 7}' }),
    };
    const servicio = new VentaPosService(
      repo as unknown as VentaPosRepositorio,
      { ahora: () => AHORA },
      nativa as never,
      { ventaPosNativa: true } as never,
    );
    const r = await servicio.validar(entrada);
    expect(r.status).toBe(200);
    expect(nativa.validar).toHaveBeenCalledTimes(2);
    expect(repo.validar).not.toHaveBeenCalled();
  });
});
