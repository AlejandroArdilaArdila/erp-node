import { BadRequestException, Injectable } from '@nestjs/common';
import { validarConsulta } from '@erp/database';
import { Decimal } from '@erp/shared';
import { entero, texto } from '../comun/valores.js';
import { enteroPhp, flotante } from './liquidacion.js';
import { miles } from './liquidacion-historial.reglas.js';
import { LiquidacionConsultasRepositorio } from './liquidacion-consultas.repositorio.js';
import { LiquidacionRepositorio } from './liquidacion.repositorio.js';
import {
  CAMPOS_DETALLE,
  CAMPOS_HISTORIAL,
  CAMPOS_HISTORIAL_CAMPOS,
  CAMPOS_LIQUIDACIONES,
  CAMPOS_LOG,
} from './liquidacion.sql.js';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {};

/** Saca del cuerpo los parámetros propios y deja la consulta de la grilla. */
function partir(cuerpo: unknown, propios: string[]): [Obj, Obj] {
  const c = obj(cuerpo);
  const p: Obj = {};
  const resto: Obj = {};
  for (const [k, v] of Object.entries(c)) (propios.includes(k) ? p : resto)[k] = v;
  return [p, resto];
}

/** Grilla: filas y total. */
export interface PaginaNomina<T> {
  rowData: T[];
  count: number;
}

/** Totales de la grilla del detalle de una liquidación (detalleNomina). */
const TOTALES_DETALLE = [
  ['t_total_devengado', 'total_devengado'],
  ['t_salud', 'salud'],
  ['t_pension', 'pension'],
  ['t_fondo_solidaridad', 'fondo_solidaridad'],
  ['t_bono', 'bono'],
  ['t_bono_ocasional', 'bono_ocasional'],
  ['t_total_neto', 'total_neto'],
  ['t_salario_devengado', 'salario_devengado'],
  ['totalExtras', 'totalExtras'],
  ['t_auxilio_transporte', 'auxilio_transporte'],
  ['t_retencion', 'retencion'],
  ['t_otras_deducciones', 'otras_deducciones'],
  ['t_total_deducido', 'total_deducido'],
] as const;

/** Una fila del detalle de una liquidación (detalleNomina) con los nombres de campo del PHP. */
export function filaDetalleNomina(o: Record<string, unknown>): Record<string, unknown> {
  const otros = flotante(o.total_devengado)
    .restar(flotante(o.salario_devengado))
    .restar(flotante(o.totalExtras))
    .restar(flotante(o.auxilio_transporte))
    .restar(flotante(o.bono))
    .restar(flotante(o.valor_prima_periodo))
    .restar(flotante(o.valor_vacaciones_periodo))
    .restar(flotante(o.valor_licencia_periodo))
    .redondear(2);
  return {
    t_rowid: entero(o.rowid),
    t_ref: texto(o.ref),
    fullname: texto(o.fullname),
    t_fecha_liquidacion: texto(o.fecha_liquidacion),
    t_total_devengado: texto(o.total_devengado),
    t_dias_trabajados: texto(o.dias_trabajados),
    t_dias_vacaciones: entero(o.dias_vacaciones),
    t_dias_vacaciones_cal: entero(o.dias_vacaciones_cal),
    t_dias_descanso_vacaciones: entero(o.dias_descanso_vacaciones),
    t_fondo_solidaridad: texto(o.fondo_solidaridad),
    t_bono: texto(o.bono),
    t_bono_ocasional: texto(o.bono_ocasional),
    t_salud: texto(o.salud),
    t_pension: texto(o.pension),
    t_total_neto: texto(o.total_neto),
    ue_cedula: texto(o.cedula),
    t_salario_devengado: texto(o.salario_devengado),
    totalExtras: texto(o.totalExtras),
    t_auxilio_transporte: texto(o.auxilio_transporte),
    t_retencion: texto(o.retencion),
    t_otras_deducciones: texto(o.otras_deducciones),
    t_total_deducido: texto(o.total_deducido),
    t_horas_extras_diurnas: texto(o.horas_extras_diurnas),
    t_fk_user: entero(o.fk_user),
    t_periodo_inicio: texto(o.periodo_inicio),
    t_periodo_fin: texto(o.periodo_fin),
    t_status: entero(o.status),
    t_fk_egreso: o.fk_egreso === null ? null : entero(o.fk_egreso),
    t_valor_prima_periodo: flotante(o.valor_prima_periodo).aNumero(),
    t_valor_vacaciones_periodo: flotante(o.valor_vacaciones_periodo).aNumero(),
    t_valor_licencia_periodo: flotante(o.valor_licencia_periodo).aNumero(),
    t_intereses_cesantias: flotante(o.intereses_cesantias).aNumero(),
    t_otros_devengos: otros.aNumero(),
  };
}

/**
 * Consultas del listado de nómina (listNominas, totalNomina, detalleNomina, historial, log de
 * acciones y estadísticas de api_nomina.class.php). Las grillas usan la consulta común de la
 * aplicación web ({desde, cantidad, orden, filtros}).
 *
 * Corrige Dolibarr: los filtros y el orden de las grillas se pegaban al SQL
 * (whereFiltersSyncfusion y str_replace del campo de orden) y las respuestas devolvían el SQL.
 */
@Injectable()
export class NominasConsultasService {
  constructor(
    private readonly repo: LiquidacionRepositorio,
    private readonly consultas: LiquidacionConsultasRepositorio,
  ) {}

  /** listNominas: liquidaciones del año y mes (0 = todos). */
  async liquidaciones(cuerpo: unknown): Promise<PaginaNomina<Record<string, unknown>>> {
    const [p, resto] = partir(cuerpo, ['year', 'month']);
    const c = validarConsulta(CAMPOS_LIQUIDACIONES, resto);
    const { filas, total } = await this.consultas.liquidaciones(
      enteroPhp(p.year),
      enteroPhp(p.month),
      c,
    );
    return {
      count: total,
      rowData: filas.map((o) => ({
        llt_rowid: entero(o.rowid),
        llt_tms: texto(o.tms),
        llt_fk_user_creat: o.fk_user_creat === null ? null : entero(o.fk_user_creat),
        llt_ref: texto(o.ref),
        llt_status: entero(o.status),
        llt_fk_egreso:
          o.fk_egreso === null || o.fk_egreso === undefined ? null : entero(o.fk_egreso),
        llt_egresados: entero(o.egresados),
        llt_fechainicio: texto(o.fechainicio),
        llt_fechafin: texto(o.fechafin),
        llt_fechaconsignacion: texto(o.fecha_consignacion),
        llt_fecha_pago: texto(o.fechaconsignacion),
        llt_auxtransporte: texto(o.auxtransporte),
        llt_salariosdevengados: texto(o.salariosdevengados),
        llt_salud: texto(o.salud),
        llt_pensiontotal: texto(o.pensiontotal),
        llt_fondosdesolidaridad: texto(o.fondosdesolidaridad),
        llt_retenciones: texto(o.retenciones),
        llt_otrasdeducciones: texto(o.otrasdeducciones),
        llt_pagosnetos: texto(o.pagosnetos),
        llt_totalhorasextras: texto(o.totalhorasextras),
        llt_totalhorasextrasNocturnas: texto(o.totalhorasextrasNocturnas),
        llt_totalhorasextrasFestivas: texto(o.totalhorasextrasFestivas),
        llt_totalhorasextrasFestivasNocturnas: texto(o.totalhorasextrasFestivasNocturnas),
        llt_totalhorasNocturnas: texto(o.totalhorasNocturnas),
        llt_totalhorasFestivas: texto(o.totalhorasFestivas),
        llt_totalhorasFestivasNocturnas: texto(o.totalhorasFestivasNocturnas),
        llt_draft: o.draft === null || o.draft === undefined ? null : entero(o.draft),
        llt_draftJson: texto(o.draftJson),
        llt_centro_costo: texto(o.centro_costo_titulo) || 'Sin centro de costo',
        llt_fk_centro_costo: entero(o.fk_centro_costo),
      })),
    };
  }

  /** totalNomina: la fila de la liquidación (null si no existe). */
  async total(id: number): Promise<{ data: Record<string, string | null> | null }> {
    const f = await this.repo.liquidacion(id);
    return {
      data: f ? Object.fromEntries(Object.entries(f).map(([k, v]) => [k, texto(v)])) : null,
    };
  }

  /** detalleNomina: empleados de la liquidación (sin los eliminados) y los totales de la página. */
  async detalle(
    cuerpo: unknown,
  ): Promise<PaginaNomina<Record<string, unknown>> & { totals: Record<string, number> }> {
    const [p, resto] = partir(cuerpo, ['idNomina', 'soloSinEgreso']);
    const id = enteroPhp(p.idNomina);
    if (id <= 0) throw new BadRequestException({ error: 'idNomina es obligatorio.' });
    const c = validarConsulta(CAMPOS_DETALLE, { cantidad: 100, ...resto });
    const sinEgreso = p.soloSinEgreso === true || p.soloSinEgreso === 1 || p.soloSinEgreso === '1';
    const { filas, total } = await this.consultas.detalle(id, sinEgreso, c);
    const totales = new Map<string, Decimal>(TOTALES_DETALLE.map(([k]) => [k, Decimal.CERO]));
    const rowData = filas.map((o) => {
      for (const [k, col] of TOTALES_DETALLE)
        totales.set(k, (totales.get(k) ?? Decimal.CERO).sumar(flotante(o[col])));
      return filaDetalleNomina(o);
    });
    return {
      rowData,
      count: total,
      totals: Object.fromEntries([...totales].map(([k, v]) => [k, v.aNumero()])),
    };
  }

  /**
   * detalleNomina(exportar = true): TODAS las filas de la liquidación (sin paginar ni filtrar),
   * para las exportaciones, con la fila de liquidaciones_totales. null si la liquidación no existe.
   */
  async detalleCompleto(id: number): Promise<{
    liquidacion: Record<string, string | null>;
    filas: Array<Record<string, unknown>>;
  } | null> {
    const l = await this.repo.liquidacion(id);
    if (!l) return null;
    const { filas } = await this.consultas.detalle(id, false, null);
    return {
      liquidacion: Object.fromEntries(Object.entries(l).map(([k, v]) => [k, texto(v)])),
      filas: filas.map(filaDetalleNomina),
    };
  }

  /** getLiquidacionHistorial: quién creó, editó o eliminó cada liquidación. */
  async historial(cuerpo: unknown): Promise<PaginaNomina<Record<string, unknown>>> {
    const c = validarConsulta(CAMPOS_HISTORIAL, cuerpo);
    const { filas, total } = await this.consultas.historial(c);
    return {
      count: total,
      rowData: filas.map((o) => ({
        rowid: entero(o.rowid),
        tms: texto(o.tms),
        tipo_accion: texto(o.tipo_accion),
        fk_liquidacion: o.fk_liquidacion === null ? null : entero(o.fk_liquidacion),
        referencia: texto(o.referencia),
        periodo_inicio: texto(o.periodo_inicio),
        periodo_fin: texto(o.periodo_fin),
        descripcion: texto(o.descripcion),
        fullname: (texto(o.fullname) ?? '').trim(),
      })),
    };
  }

  /** getLiquidacionHistorialCampos: detalle campo a campo de una liquidación o una fila del historial. */
  async historialCampos(cuerpo: unknown): Promise<PaginaNomina<Record<string, unknown>>> {
    const [p, resto] = partir(cuerpo, ['fk_liquidacion', 'fk_historial']);
    const c = validarConsulta(CAMPOS_HISTORIAL_CAMPOS, resto);
    const idHistorial = Math.max(0, enteroPhp(p.fk_historial));
    const [historial, conFkHistorial] = await Promise.all([
      idHistorial > 0 ? this.consultas.filaHistorial(idHistorial) : Promise.resolve(null),
      this.repo.existeColumna('nomina_liquidador_historial_campos', 'fk_historial'),
    ]);
    const { filas, total } = await this.consultas.historialCampos(
      { idLiquidacion: enteroPhp(p.fk_liquidacion), idHistorial, historial, conFkHistorial },
      c,
    );
    return {
      count: total,
      rowData: filas.map((o) => ({
        rowid: entero(o.rowid),
        tms: texto(o.tms),
        referencia: texto(o.referencia),
        cambios: texto(o.cambios),
        fullname: (texto(o.fullname) ?? '').trim(),
        empleado: (texto(o.empleado) ?? '').trim(),
      })),
    };
  }

  /** logingActions: el log de acciones de los usuarios (llx_user_historial). */
  async logs(cuerpo: unknown): Promise<PaginaNomina<Record<string, unknown>>> {
    const c = validarConsulta(CAMPOS_LOG, cuerpo);
    const { filas, total } = await this.consultas.logs(c);
    return {
      count: total,
      rowData: filas.map((o) => ({
        rowid: entero(o.rowid),
        tms: texto(o.tms),
        descripcion: texto(o.descripcion),
        fullname: (texto(o.fullname) ?? '').trim(),
        empleado: (texto(o.empleado) ?? '').trim(),
      })),
    };
  }

  /** getNominaStats: tarjetas del listado (el año en curso si no se indica). */
  async estadisticas(anio: number): Promise<{
    total: number;
    borradores: number;
    activas: number;
    liquidadas: number;
    neto_liquidado: string;
  }> {
    const o = await this.consultas.estadisticas(anio);
    return {
      total: entero(o.total),
      borradores: entero(o.borradores),
      activas: entero(o.activas),
      liquidadas: entero(o.liquidadas),
      neto_liquidado: miles(flotante(o.neto)),
    };
  }
}
