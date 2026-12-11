import type { LiquidacionConsultasRepositorio } from './liquidacion-consultas.repositorio.js';
import type { LiquidacionRepositorio } from './liquidacion.repositorio.js';
import { NominasConsultasService } from './nominas-consultas.service.js';

function crear(sobre: Record<string, unknown> = {}) {
  const repo = {
    liquidaciones: vi.fn(async () => ({
      total: 1,
      filas: [
        {
          rowid: 12,
          ref: 'NOM-2026-12-I',
          status: 1,
          fechainicio: '2026-12-01',
          fechafin: '2026-12-15',
          fechaconsignacion: '2026-12-15',
          fecha_consignacion: null,
          pagosnetos: '805417.50',
          egresados: '0',
          fk_centro_costo: null,
          centro_costo_titulo: null,
          fk_egreso: null,
          draft: 0,
          draftJson: null,
        },
      ],
    })),
    liquidacion: vi.fn(async () => ({ rowid: 12, ref: 'NOM', pagosnetos: '10.00' })),
    detalle: vi.fn(async () => ({
      total: 1,
      filas: [
        {
          rowid: 101,
          ref: 'LIQ3',
          fullname: 'Pérez Ana',
          total_devengado: '1000000.00',
          salario_devengado: '800000.00',
          totalExtras: '50000.00',
          auxilio_transporte: '100000.00',
          bono: '20000.00',
          bono_ocasional: '0.00',
          valor_prima_periodo: '0',
          valor_vacaciones_periodo: '10000.25',
          valor_licencia_periodo: '0',
          intereses_cesantias: '0',
          total_neto: '900000.10',
          salud: '40000.00',
          pension: '40000.00',
          fondo_solidaridad: '0.00',
          retencion: null,
          otras_deducciones: '0.00',
          total_deducido: '80000.00',
          dias_trabajados: 15,
          dias_vacaciones: 0,
          dias_vacaciones_cal: 0,
          dias_descanso_vacaciones: 0,
          fk_user: 3,
          status: 1,
          fk_egreso: null,
          cedula: '123',
        },
      ],
    })),
    historial: vi.fn(async () => ({ total: 0, filas: [] })),
    filaHistorial: vi.fn(async () => ({ idLiquidacion: 12, tms: '2026-12-08 10:00:00' })),
    existeColumna: vi.fn(async () => false),
    historialCampos: vi.fn(async () => ({ total: 0, filas: [] })),
    logs: vi.fn(async () => ({ total: 0, filas: [] })),
    estadisticas: vi.fn(async () => ({
      total: 3,
      borradores: '1',
      activas: '1',
      liquidadas: '1',
      neto: '1234567.50',
    })),
    ...sobre,
  };
  const servicio = new NominasConsultasService(
    repo as unknown as LiquidacionRepositorio,
    repo as unknown as LiquidacionConsultasRepositorio,
  );
  return { repo, servicio };
}

describe('NominasConsultasService (listNominas, detalleNomina, historial, stats)', () => {
  it('listado con los nombres de columna del PHP y sin el SQL', async () => {
    const { servicio, repo } = crear();
    const r = await servicio.liquidaciones({ year: 2026, month: '12', desde: 0, cantidad: 25 });
    expect(repo.liquidaciones).toHaveBeenCalledWith(
      2026,
      12,
      expect.objectContaining({ cantidad: 25 }),
    );
    expect(r.count).toBe(1);
    expect(r.rowData[0]).toMatchObject({
      llt_rowid: 12,
      llt_status: 1,
      llt_egresados: 0,
      llt_pagosnetos: '805417.50',
      llt_fecha_pago: '2026-12-15',
      llt_centro_costo: 'Sin centro de costo',
      llt_fk_centro_costo: 0,
    });
    expect(r).not.toHaveProperty('sql');
    await expect(
      servicio.liquidaciones({ filtros: [{ campo: 'x', operador: 'igual', valores: [1] }] }),
    ).rejects.toThrow();
  });

  it('detalle: otros devengos y totales exactos', async () => {
    const { servicio, repo } = crear();
    const r = await servicio.detalle({ idNomina: 12, soloSinEgreso: true });
    expect(repo.detalle).toHaveBeenCalledWith(12, true, expect.objectContaining({ cantidad: 100 }));
    expect(r.rowData[0]).toMatchObject({
      t_rowid: 101,
      t_total_neto: '900000.10',
      // 1.000.000 − 800.000 − 50.000 − 100.000 − 20.000 − 10.000,25
      t_otros_devengos: 19999.75,
      t_valor_vacaciones_periodo: 10000.25,
      ue_cedula: '123',
    });
    expect(r.totals).toMatchObject({ t_total_neto: 900000.1, t_retencion: 0, totalExtras: 50000 });
    await expect(servicio.detalle({})).rejects.toThrow();
  });

  it('total de una liquidación', async () => {
    const { servicio } = crear();
    expect(await servicio.total(12)).toEqual({
      data: { rowid: '12', ref: 'NOM', pagosnetos: '10.00' },
    });
    const nada = crear({ liquidacion: vi.fn(async () => null) });
    expect(await nada.servicio.total(1)).toEqual({ data: null });
  });

  it('detalle del historial por fila (registros viejos por hora)', async () => {
    const { servicio, repo } = crear();
    await servicio.historialCampos({ fk_liquidacion: 12, fk_historial: 40 });
    expect(repo.historialCampos).toHaveBeenCalledWith(
      {
        idLiquidacion: 12,
        idHistorial: 40,
        historial: { idLiquidacion: 12, tms: '2026-12-08 10:00:00' },
        conFkHistorial: false,
      },
      expect.objectContaining({ desde: 0 }),
    );
  });

  it('estadísticas del año', async () => {
    const { servicio } = crear();
    expect(await servicio.estadisticas(2026)).toEqual({
      total: 3,
      borradores: 1,
      activas: 1,
      liquidadas: 1,
      neto_liquidado: '1.234.568',
    });
  });
});
