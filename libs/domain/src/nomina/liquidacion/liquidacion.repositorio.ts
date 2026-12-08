import { Inject, Injectable } from '@nestjs/common';
import {
  type CampoGrilla,
  condicionesGrilla,
  type ConsultaGrilla,
  LEGACY_DB,
  type LegacyDb,
  type LegacyEjecutor,
  ordenGrilla,
  PREFIJO_LEGADO,
} from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { entero, texto } from '../comun/valores.js';
import type {
  ConceptoLiquidacion,
  DatosSnapshot,
  HoraExtraDia,
  PagoVacacion,
} from './liquidacion.js';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
type Valor = string | number | null;

/** Columnas de la grilla del listado de liquidaciones (listNominas). */
export const CAMPOS_LIQUIDACIONES = {
  llt_rowid: { sql: 'llt.rowid', tipo: 'numero' },
  llt_ref: { sql: 'llt.ref', tipo: 'texto' },
  llt_status: { sql: 'llt.status', tipo: 'lista', valores: ['0', '1', '2'] },
  llt_fechainicio: { sql: 'llt.fechainicio', tipo: 'fecha' },
  llt_fechafin: { sql: 'llt.fechafin', tipo: 'fecha' },
  llt_fecha_pago: { sql: 'llt.fechaconsignacion', tipo: 'fecha' },
  llt_tms: { sql: 'llt.tms', tipo: 'fecha' },
  llt_salariosdevengados: { sql: 'llt.salariosdevengados', tipo: 'numero' },
  llt_pagosnetos: { sql: 'llt.pagosnetos', tipo: 'numero' },
  llt_centro_costo: { sql: 'cc.titulo', tipo: 'texto' },
} satisfies Record<string, CampoGrilla>;
export type CampoLiquidaciones = keyof typeof CAMPOS_LIQUIDACIONES;

/** Columnas de la grilla del detalle de una liquidación (detalleNomina). */
export const CAMPOS_DETALLE = {
  t_rowid: { sql: 't.rowid', tipo: 'numero' },
  t_ref: { sql: 't.ref', tipo: 'texto' },
  fullname: { sql: "CONCAT(u.lastname,' ',u.firstname)", tipo: 'texto' },
  ue_cedula: { sql: 'ue.cedula', tipo: 'texto' },
  t_fecha_liquidacion: { sql: 't.fecha_liquidacion', tipo: 'fecha' },
  t_total_devengado: { sql: 't.total_devengado', tipo: 'numero' },
  t_dias_trabajados: { sql: 't.dias_trabajados', tipo: 'numero' },
  t_fondo_solidaridad: { sql: 't.fondo_solidaridad', tipo: 'numero' },
  t_bono: { sql: 't.bono', tipo: 'numero' },
  t_salud: { sql: 't.salud', tipo: 'numero' },
  t_pension: { sql: 't.pension', tipo: 'numero' },
  t_total_neto: { sql: 't.total_neto', tipo: 'numero' },
} satisfies Record<string, CampoGrilla>;
export type CampoDetalle = keyof typeof CAMPOS_DETALLE;

/** Historial de liquidaciones (getLiquidacionHistorial). */
export const CAMPOS_HISTORIAL = {
  fullname: { sql: "CONCAT(u.firstname,' ',u.lastname)", tipo: 'texto' },
  tipo_accion: { sql: 'h.tipo_accion', tipo: 'texto' },
  referencia: { sql: 'h.referencia', tipo: 'texto' },
  descripcion: { sql: 'h.descripcion', tipo: 'texto' },
  tms: { sql: 'h.tms', tipo: 'fecha' },
} satisfies Record<string, CampoGrilla>;
export type CampoHistorial = keyof typeof CAMPOS_HISTORIAL;

/** Detalle campo a campo del historial (getLiquidacionHistorialCampos). */
export const CAMPOS_HISTORIAL_CAMPOS = {
  fullname: { sql: "CONCAT(ua.firstname,' ',ua.lastname)", tipo: 'texto' },
  empleado: { sql: "CONCAT(ue.firstname,' ',ue.lastname)", tipo: 'texto' },
  cambios: { sql: 'h.cambios', tipo: 'texto' },
  tms: { sql: 'h.tms', tipo: 'fecha' },
} satisfies Record<string, CampoGrilla>;
export type CampoHistorialCampos = keyof typeof CAMPOS_HISTORIAL_CAMPOS;

/** Log de acciones de usuarios (logingActions). */
export const CAMPOS_LOG = {
  fullname: { sql: "CONCAT(ua.firstname,' ',ua.lastname)", tipo: 'texto' },
  empleado: { sql: "CONCAT(us.firstname,' ',us.lastname)", tipo: 'texto' },
  descripcion: { sql: 'uh.descripcion', tipo: 'texto' },
  tms: { sql: 'uh.tms', tipo: 'fecha' },
} satisfies Record<string, CampoGrilla>;
export type CampoLog = keyof typeof CAMPOS_LOG;

/** Tablas con el detalle de una fila de empleado, por fk_nomina / fk_liquidacion. */
const DETALLES_POR_NOMINA = [
  'importsoluciones_facturas_nomina',
  'deducciones_nomina',
  'devengos_nomina',
  'nomina_liquidacion_conceptos',
  'nomina_liquidacion_horas_dia',
  'retenciones_renta_trabajo',
  'retenciones_no_constitutivos',
  'retenciones_rentas_exentas',
  'libranzas_pagos',
];
const DETALLES_POR_LIQUIDACION = [
  'bonificaciones',
  'deducciones',
  'retenciones',
  'retenciones_semestrales',
];

/** Tablas opcionales de la liquidación (se consulta cuáles existen antes de tocarlas). */
export const TABLAS_LIQUIDACION = [
  ...DETALLES_POR_NOMINA,
  ...DETALLES_POR_LIQUIDACION,
  'horas_extras',
  'nomina_vacaciones_pagos',
  'nomina_base_cotizacion',
];

/** Fila de la liquidación (llx_liquidaciones_totales) con los totales que se recalculan. */
export interface TotalesLiquidacion {
  auxtransporte: string;
  salariosdevengados: string;
  salud: string;
  pensiontotal: string;
  fondosdesolidaridad: string;
  retenciones: string;
  otrasdeducciones: string;
  pagosnetos: string;
  totalhorasextras: string;
  totalhorasNocturnas: string;
  totalhorasextrasFestivas: string;
  totalhorasextrasFestivasNocturnas: string;
  totalhorasextrasNocturnas: string;
  totalhorasFestivas: string;
  totalhorasFestivasNocturnas: string;
}

/** Fila de empleado existente en el período (bloqueada). */
export interface FilaPeriodo {
  id: number;
  idUsuario: number;
  idLiquidacion: number | null;
  estado: number;
}

/**
 * Liquidaciones de nómina en la base de Dolibarr: llx_liquidaciones_totales (la liquidación del
 * período) y llx_nomina_liquidador (una fila por empleado) con sus detalles.
 */
@Injectable()
export class LiquidacionRepositorio {
  constructor(
    @Inject(LEGACY_DB) private readonly db: LegacyDb,
    private readonly base: BaseNominaRepositorio,
  ) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  private async insertar(ej: LegacyEjecutor, consulta: SQL): Promise<number> {
    const [r] = await ej.execute(consulta);
    return Number((r as unknown as { insertId: number }).insertId);
  }

  /** INSERT de varias filas con columnas fijas del código (nunca del usuario). */
  private async insertarFilas(
    ej: LegacyEjecutor,
    tabla: string,
    columnas: string[],
    filas: Valor[][],
  ): Promise<void> {
    if (filas.length === 0) return;
    await ej.execute(
      sql`INSERT INTO ${t(tabla)} (${sql.raw(columnas.join(', '))}) VALUES ${sql.join(
        filas.map(
          (f) =>
            sql`(${sql.join(
              f.map((v) => sql`${v}`),
              sql`, `,
            )})`,
        ),
        sql`, `,
      )}`,
    );
  }

  /** Cuáles de esas tablas existen (hay instalaciones sin los módulos que se agregaron después). */
  tablasExistentes(nombres: string[]): Promise<Set<string>> {
    return this.base.tablasExistentes(nombres);
  }

  /** Si la columna existe (p. ej. fk_historial del detalle de cambios). */
  existeColumna(tabla: string, columna: string): Promise<boolean> {
    return this.base.columnaExiste(tabla, columna);
  }

  // ─── Guardar la nómina ───────────────────────────────────────────────────

  /** Filas activas (1) o validadas (2) de esos empleados en el período, bloqueadas. */
  async bloquearPeriodo(
    tx: LegacyEjecutor,
    inicio: string,
    fin: string,
    usuarios: number[],
  ): Promise<FilaPeriodo[]> {
    if (usuarios.length === 0) return [];
    const r = await this.filas(
      tx,
      sql`SELECT rowid, fk_user, fk_liquidaciones_totales, status FROM ${t('nomina_liquidador')}
          WHERE periodo_inicio = ${inicio} AND periodo_fin = ${fin} AND status IN (1, 2)
            AND fk_user IN (${sql.join(
              usuarios.map((u) => sql`${u}`),
              sql`, `,
            )})
          ORDER BY rowid FOR UPDATE`,
    );
    return r.map((o) => ({
      id: entero(o.rowid),
      idUsuario: entero(o.fk_user),
      idLiquidacion:
        o.fk_liquidaciones_totales === null ? null : entero(o.fk_liquidaciones_totales),
      estado: entero(o.status),
    }));
  }

  /** Liquidaciones validadas con filas validadas de esos empleados: "REF (n empleado(s))". */
  async validadasEnPeriodo(
    tx: LegacyEjecutor,
    inicio: string,
    fin: string,
    usuarios: number[],
  ): Promise<string[]> {
    if (usuarios.length === 0) return [];
    const r = await this.filas(
      tx,
      sql`SELECT lt.ref, COUNT(DISTINCT nl.fk_user) AS n
          FROM ${t('nomina_liquidador')} nl
          INNER JOIN ${t('liquidaciones_totales')} lt ON lt.rowid = nl.fk_liquidaciones_totales
          WHERE nl.status = 2 AND lt.status = 2
            AND nl.periodo_inicio = ${inicio} AND nl.periodo_fin = ${fin}
            AND nl.fk_user IN (${sql.join(
              usuarios.map((u) => sql`${u}`),
              sql`, `,
            )})
          GROUP BY lt.ref`,
    );
    return r.map((o) => `${texto(o.ref) ?? ''} (${entero(o.n)} empleado(s))`);
  }

  /** Porcentaje del riesgo ARL de cada empleado (user_extrafields.riesgo_arl). */
  async porcentajesArl(
    tx: LegacyEjecutor,
    usuarios: number[],
  ): Promise<Map<number, string | null>> {
    if (usuarios.length === 0) return new Map();
    const r = await this.filas(
      tx,
      sql`SELECT ue.fk_object, ncss.valor
          FROM ${t('user_extrafields')} ue
          JOIN ${t('c_nomina_configuracion_seguridad_social')} ncss ON ncss.rowid = ue.riesgo_arl
          WHERE ue.fk_object IN (${sql.join(
            usuarios.map((u) => sql`${u}`),
            sql`, `,
          )})`,
    );
    return new Map(r.map((o) => [entero(o.fk_object), texto(o.valor)]));
  }

  async insertarFilaEmpleado(tx: LegacyEjecutor, columnas: Record<string, Valor>): Promise<number> {
    const nombres = Object.keys(columnas);
    return this.insertar(
      tx,
      sql`INSERT INTO ${t('nomina_liquidador')} (${sql.raw(nombres.join(', '))})
          VALUES (${sql.join(
            nombres.map((c) => sql`${columnas[c] ?? null}`),
            sql`, `,
          )})`,
    );
  }

  /**
   * _eliminarFilaEmpleadoLiquidacion: la fila del empleado con TODOS sus detalles (muchas consultas
   * no filtran por estado y una fila suelta se "pegaba" a filas nuevas).
   */
  async eliminarFilaEmpleado(tx: LegacyEjecutor, id: number, tablas: Set<string>): Promise<void> {
    for (const tabla of DETALLES_POR_NOMINA.filter((x) => tablas.has(x)))
      await tx.execute(sql`DELETE FROM ${t(tabla)} WHERE fk_nomina = ${id}`);
    for (const tabla of DETALLES_POR_LIQUIDACION.filter((x) => tablas.has(x)))
      await tx.execute(sql`DELETE FROM ${t(tabla)} WHERE fk_liquidacion = ${id}`);
    if (tablas.has('horas_extras'))
      await tx.execute(sql`DELETE FROM ${t('horas_extras')} WHERE fk_nomina_liquidador = ${id}`);
    if (tablas.has('nomina_vacaciones_pagos'))
      await tx.execute(
        sql`DELETE FROM ${t('nomina_vacaciones_pagos')}
            WHERE origen = 'nomina' AND fk_nomina_liquidador = ${id}`,
      );
    await tx.execute(sql`DELETE FROM ${t('nomina_liquidador')} WHERE rowid = ${id}`);
  }

  /** Lo que se fotografía de una fila de empleado para el historial (_snapshotLiquidacionEmpleado). */
  async datosSnapshot(tx: LegacyEjecutor, id: number, tablas: Set<string>): Promise<DatosSnapshot> {
    const si = (tabla: string, consulta: SQL) =>
      tablas.has(tabla) ? this.filas(tx, consulta) : Promise.resolve([] as Fila[]);
    const [fila] = await this.filas(
      tx,
      sql`SELECT * FROM ${t('nomina_liquidador')} WHERE rowid = ${id}`,
    );
    const deducciones = await si(
      'deducciones',
      sql`SELECT CAST(d.valor AS CHAR) AS valor,
                 COALESCE(c.label, CONCAT('#', d.fk_c_deducciones_recurrentes)) AS label
          FROM ${t('deducciones')} d
          LEFT JOIN ${t('c_deducciones_recurrentes')} c ON c.rowid = d.fk_c_deducciones_recurrentes
          WHERE d.fk_liquidacion = ${id}`,
    );
    const conceptos = await si(
      'nomina_liquidacion_conceptos',
      sql`SELECT tipo, fk_concepto, concepto, CAST(valor AS CHAR) AS valor, cuenta_contable
          FROM ${t('nomina_liquidacion_conceptos')} WHERE fk_nomina = ${id}`,
    );
    const [devengos] = await si(
      'devengos_nomina',
      sql`SELECT * FROM ${t('devengos_nomina')} WHERE fk_nomina = ${id} ORDER BY rowid DESC LIMIT 1`,
    );
    const [deduccionesNomina] = await si(
      'deducciones_nomina',
      sql`SELECT * FROM ${t('deducciones_nomina')} WHERE fk_nomina = ${id} ORDER BY rowid DESC LIMIT 1`,
    );
    const horasDia = await si(
      'nomina_liquidacion_horas_dia',
      sql`SELECT fecha, tipo, CAST(horas AS CHAR) AS horas
          FROM ${t('nomina_liquidacion_horas_dia')} WHERE fk_nomina = ${id}`,
    );
    const comoTexto = (o: Fila | undefined) =>
      o ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, texto(v)])) : null;
    return {
      fila: comoTexto(fila),
      deducciones: deducciones.map((o) => ({ label: texto(o.label) ?? '', valor: texto(o.valor) })),
      conceptos: conceptos.map((o) => ({
        tipo: texto(o.tipo) ?? '',
        idConcepto: o.fk_concepto === null ? null : entero(o.fk_concepto),
        concepto: texto(o.concepto) ?? '',
        valor: texto(o.valor),
        cuenta: texto(o.cuenta_contable),
      })),
      devengos: comoTexto(devengos),
      deduccionesNomina: comoTexto(deduccionesNomina),
      horasDia: horasDia.map((o) => ({
        fecha: texto(o.fecha) ?? '',
        tipo: texto(o.tipo) ?? '',
        horas: texto(o.horas),
      })),
    };
  }

  async insertarRetencion(
    tx: LegacyEjecutor,
    d: { ahora: string; idAutor: number; idNomina: number; valorMaximo: string } & Record<
      string,
      Valor
    >,
  ): Promise<void> {
    const { ahora, idAutor, idNomina, valorMaximo, ...r } = d;
    await this.insertarFilas(
      tx,
      'retenciones',
      [
        'tms',
        'fk_user_creat',
        'fk_liquidacion',
        'salario_renta_trabajo',
        'salario_no_constitutivos',
        'salario_rentas_exentas',
        'renta_trabajo_exenta_25',
        'deducciones_40',
        'valor_minimo_deduccion',
        'valor_maximo_deduccion',
        'base_retencion',
        'uvt_base_retencion',
        'base_retencion_valor',
        'deduccion_interes_casa',
        'deduccion_prepagada',
        'deduccion_dependientes',
      ],
      [
        [
          ahora,
          idAutor,
          idNomina,
          r.salario_renta_trabajo ?? null,
          r.salario_no_constitutivos ?? null,
          r.salario_rentas_exentas ?? null,
          r.renta_trabajo_exenta_25 ?? null,
          r.deducciones_40 ?? null,
          r.valor_minimo_deduccion ?? null,
          valorMaximo,
          r.base_retencion ?? null,
          r.uvt_base_retencion ?? null,
          r.base_retencion_valor ?? null,
          r.deduccion_interes_casa ?? null,
          r.deduccion_prepagada ?? null,
          r.deduccion_dependientes ?? null,
        ],
      ],
    );
  }

  async insertarRetencionSemestral(
    tx: LegacyEjecutor,
    d: { ahora: string; idAutor: number; idNomina: number; valores: Record<string, number> },
  ): Promise<void> {
    const cols = Object.keys(d.valores);
    await this.insertarFilas(
      tx,
      'retenciones_semestrales',
      ['tms', 'fk_user_creat', 'fk_liquidacion', ...cols],
      [[d.ahora, d.idAutor, d.idNomina, ...cols.map((c) => d.valores[c] ?? 0)]],
    );
  }

  /** Porcentaje de retención (procedimiento 2) que queda en la ficha del empleado. */
  async actualizarPorcentajeRetencion(tx: LegacyEjecutor, idUsuario: number, porcentaje: number) {
    await tx.execute(
      sql`UPDATE ${t('user_extrafields')} SET withholdingpercent = ${porcentaje}
          WHERE fk_object = ${idUsuario}`,
    );
  }

  /** Renta de trabajo, no constitutivos o rentas exentas del empleado (idConcepto-valor). */
  async insertarListaRetencion(
    tx: LegacyEjecutor,
    tabla:
      'retenciones_renta_trabajo' | 'retenciones_no_constitutivos' | 'retenciones_rentas_exentas',
    d: { ahora: string; idAutor: number; idNomina: number; idUsuario: number },
    items: Array<{ idConcepto: string; valor: string }>,
  ): Promise<void> {
    await this.insertarFilas(
      tx,
      tabla,
      ['tms', 'fk_user_creat', 'fk_object', 'fk_nomina', 'fk_user', 'value'],
      items.map((i) => [
        d.ahora,
        d.idAutor,
        Number(i.idConcepto),
        d.idNomina,
        d.idUsuario,
        i.valor,
      ]),
    );
  }

  async insertarPagosLibranza(
    tx: LegacyEjecutor,
    idNomina: number,
    pagos: Array<{ idLibranza: number; valor: string }>,
  ): Promise<void> {
    await this.insertarFilas(
      tx,
      'libranzas_pagos',
      ['fk_nomina', 'fk_libranza', 'value'],
      pagos.map((p) => [idNomina, p.idLibranza, p.valor]),
    );
  }

  async insertarDeduccionesNomina(
    tx: LegacyEjecutor,
    idAutor: number,
    idNomina: number,
    v: Record<string, string>,
  ): Promise<void> {
    await this.insertarFilas(
      tx,
      'deducciones_nomina',
      [
        'fk_user_creat',
        'fk_nomina',
        'sancion_publica',
        'sancion_privada',
        'anticipos',
        'descuento_vacaciones',
      ],
      [
        [
          idAutor,
          idNomina,
          v.sancion_publica ?? '0',
          v.sancion_privada ?? '0',
          v.anticipos ?? '0',
          v.descuento_vacaciones ?? '0',
        ],
      ],
    );
  }

  async insertarDevengos(
    tx: LegacyEjecutor,
    idAutor: number,
    idNomina: number,
    v: Record<string, string>,
  ): Promise<void> {
    const cols = Object.keys(v);
    await this.insertarFilas(
      tx,
      'devengos_nomina',
      ['fk_user_creat', 'fk_nomina', ...cols],
      [[idAutor, idNomina, ...cols.map((c) => v[c] ?? '0')]],
    );
  }

  async insertarHorasExtras(tx: LegacyEjecutor, idNomina: number, horas: HoraExtraDia[]) {
    await this.insertarFilas(
      tx,
      'horas_extras',
      ['type', 'endDate', 'startDate', 'hours', 'percent', 'fk_nomina_liquidador', 'value'],
      horas.map((h) => [h.tipo, h.fin, h.inicio, h.horas, h.porcentaje, idNomina, h.valor]),
    );
  }

  async insertarDeduccionesRecurrentes(
    tx: LegacyEjecutor,
    d: { idAutor: number; idUsuario: number; idNomina: number },
    items: Array<{ idConcepto: number; valor: number }>,
  ): Promise<void> {
    await this.insertarFilas(
      tx,
      'deducciones',
      ['fk_user_creat', 'fk_user', 'fk_liquidacion', 'fk_c_deducciones_recurrentes', 'valor'],
      items.map((i) => [d.idAutor, d.idUsuario, d.idNomina, i.idConcepto, i.valor]),
    );
  }

  /** Nombre de los bonos recurrentes del catálogo (c_bonos_recurrentes). */
  async nombresBonos(tx: LegacyEjecutor, ids: number[]): Promise<Map<number, string>> {
    if (ids.length === 0) return new Map();
    const r = await this.filas(
      tx,
      sql`SELECT rowid, label FROM ${t('c_bonos_recurrentes')}
          WHERE rowid IN (${sql.join(
            ids.map((i) => sql`${i}`),
            sql`, `,
          )})`,
    );
    return new Map(r.map((o) => [entero(o.rowid), texto(o.label) ?? '']));
  }

  async insertarConceptos(
    tx: LegacyEjecutor,
    d: { idAutor: number; idNomina: number; idUsuario: number },
    conceptos: ConceptoLiquidacion[],
  ): Promise<void> {
    await this.insertarFilas(
      tx,
      'nomina_liquidacion_conceptos',
      [
        'fk_user_creat',
        'fk_nomina',
        'fk_user',
        'tipo',
        'fk_concepto',
        'concepto',
        'valor',
        'cuenta_contable',
      ],
      conceptos.map((c) => [
        d.idAutor,
        d.idNomina,
        d.idUsuario,
        c.tipo,
        c.idConcepto,
        c.concepto,
        c.valor,
        c.cuenta,
      ]),
    );
  }

  async insertarHorasDia(
    tx: LegacyEjecutor,
    d: { idAutor: number; idNomina: number; idUsuario: number },
    horas: Array<{ fecha: string; horas: string; tipo: string }>,
  ): Promise<void> {
    await this.insertarFilas(
      tx,
      'nomina_liquidacion_horas_dia',
      ['fk_user_creat', 'fk_nomina', 'fk_user', 'fecha', 'horas', 'tipo'],
      horas.map((h) => [d.idAutor, d.idNomina, d.idUsuario, h.fecha, h.horas, h.tipo]),
    );
  }

  async insertarPagosVacaciones(
    tx: LegacyEjecutor,
    d: { idAutor: number; idNomina: number; idUsuario: number; fechaPago: string },
    pagos: PagoVacacion[],
  ): Promise<void> {
    await this.insertarFilas(
      tx,
      'nomina_vacaciones_pagos',
      [
        'fk_user_creat',
        'fk_vacacion',
        'fk_user',
        'origen',
        'fk_nomina_liquidador',
        'fecha_pago',
        'desde',
        'hasta',
        'dias',
        'valor',
      ],
      pagos.map((p) => [
        d.idAutor,
        p.idVacacion,
        d.idUsuario,
        'nomina',
        d.idNomina,
        d.fechaPago,
        p.desde,
        p.hasta,
        p.dias,
        p.valor,
      ]),
    );
  }

  /** Total devengado del empleado en las filas vivas del mes (base de cotización automática). */
  async devengadoDelMes(
    tx: LegacyEjecutor,
    idUsuario: number,
    desde: string,
    hasta: string,
  ): Promise<string> {
    const [f] = await this.filas(
      tx,
      sql`SELECT CAST(COALESCE(SUM(total_devengado), 0) AS CHAR) AS total
          FROM ${t('nomina_liquidador')}
          WHERE fk_user = ${idUsuario} AND status IN (1, 2)
            AND (periodo_inicio BETWEEN ${desde} AND ${hasta} OR periodo_fin BETWEEN ${desde} AND ${hasta})`,
    );
    return texto(f?.total) ?? '0';
  }

  async insertarBaseCotizacion(
    tx: LegacyEjecutor,
    d: {
      ahora: string;
      idUsuario: number;
      idNomina: number;
      basico: string;
      total: string;
      inicio: string;
      fin: string;
      mes: number;
      anio: number;
    },
  ): Promise<void> {
    await this.insertarFilas(
      tx,
      'nomina_base_cotizacion',
      [
        'tms',
        'fk_user',
        'fk_nomina_liquidador',
        'basico',
        'comisiones',
        'total',
        'periodo_inicio',
        'periodo_fin',
        'mes',
        'anio',
        'tipo',
      ],
      [[d.ahora, d.idUsuario, d.idNomina, d.basico, 0, d.total, d.inicio, d.fin, d.mes, d.anio, 2]],
    );
  }

  /** Filas activas de la liquidación cuyos empleados ya no vienen en la nómina. */
  async filasRetiradas(
    tx: LegacyEjecutor,
    idLiquidacion: number,
    enNomina: number[],
  ): Promise<Array<{ id: number; idUsuario: number; nombre: string }>> {
    const r = await this.filas(
      tx,
      sql`SELECT nl.rowid, nl.fk_user, CONCAT(u.firstname, ' ', u.lastname) AS nombre
          FROM ${t('nomina_liquidador')} nl LEFT JOIN ${t('user')} u ON u.rowid = nl.fk_user
          WHERE nl.fk_liquidaciones_totales = ${idLiquidacion} AND nl.status = 1
            AND nl.fk_user NOT IN (${sql.join(
              enNomina.map((u) => sql`${u}`),
              sql`, `,
            )})
          ORDER BY nl.rowid FOR UPDATE`,
    );
    return r.map((o) => ({
      id: entero(o.rowid),
      idUsuario: entero(o.fk_user),
      nombre: texto(o.nombre) ?? '',
    }));
  }

  /** La liquidación del período y centro de costo (sin centro: NULL o 0), bloqueada. */
  async liquidacionDelPeriodo(
    tx: LegacyEjecutor,
    inicio: string,
    fin: string,
    centroCosto: number,
  ): Promise<number | null> {
    const [f] = await this.filas(
      tx,
      sql`SELECT rowid FROM ${t('liquidaciones_totales')}
          WHERE fechainicio = ${inicio} AND fechafin = ${fin}
            AND ${centroCosto > 0 ? sql`fk_centro_costo = ${centroCosto}` : sql`(fk_centro_costo IS NULL OR fk_centro_costo = 0)`}
          ORDER BY rowid LIMIT 1 FOR UPDATE`,
    );
    return f ? entero(f.rowid) : null;
  }

  async crearLiquidacion(
    tx: LegacyEjecutor,
    d: {
      ahora: string;
      idAutor: number;
      ref: string;
      estado: number;
      inicio: string;
      fin: string;
      fechaPago: string;
      centroCosto: number;
      totales: TotalesLiquidacion;
    },
  ): Promise<number> {
    const cols = Object.keys(d.totales) as Array<keyof TotalesLiquidacion>;
    return this.insertar(
      tx,
      sql`INSERT INTO ${t('liquidaciones_totales')}
            (tms, fk_user_creat, ref, status, fechainicio, fechafin, fechaconsignacion, fk_centro_costo,
             ${sql.raw(cols.join(', '))})
          VALUES (${d.ahora}, ${d.idAutor}, ${d.ref}, ${d.estado}, ${d.inicio}, ${d.fin}, ${d.fechaPago},
                  ${d.centroCosto > 0 ? d.centroCosto : null},
                  ${sql.join(
                    cols.map((c) => sql`${d.totales[c]}`),
                    sql`, `,
                  )})`,
    );
  }

  async actualizarLiquidacion(
    tx: LegacyEjecutor,
    id: number,
    d: { estado: number; fechaPago: string; totales: TotalesLiquidacion },
  ): Promise<void> {
    const cols = Object.keys(d.totales) as Array<keyof TotalesLiquidacion>;
    await tx.execute(
      sql`UPDATE ${t('liquidaciones_totales')}
          SET status = ${d.estado}, fechaconsignacion = ${d.fechaPago},
              ${sql.join(
                cols.map((c) => sql`${sql.raw(c)} = ${d.totales[c]}`),
                sql`, `,
              )}
          WHERE rowid = ${id}`,
    );
  }

  async asignarLiquidacion(tx: LegacyEjecutor, ids: number[], idLiquidacion: number) {
    if (ids.length === 0) return;
    await tx.execute(
      sql`UPDATE ${t('nomina_liquidador')} SET fk_liquidaciones_totales = ${idLiquidacion}
          WHERE rowid IN (${sql.join(
            ids.map((i) => sql`${i}`),
            sql`, `,
          )})`,
    );
  }

  /** _recalcularTotalesLiquidacion: los totales desde las filas activas y validadas. */
  async recalcularTotales(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(sql`UPDATE ${t('liquidaciones_totales')} AS lt
      INNER JOIN (
        SELECT fk_liquidaciones_totales AS fk,
          COALESCE(SUM(auxilio_transporte), 0) AS aux, COALESCE(SUM(total_devengado), 0) AS dev,
          COALESCE(SUM(salud), 0) AS salud, COALESCE(SUM(pension), 0) AS pen,
          COALESCE(SUM(fondo_solidaridad), 0) AS fsp, COALESCE(SUM(retencion), 0) AS ret,
          COALESCE(SUM(otras_deducciones), 0) AS otras, COALESCE(SUM(total_neto), 0) AS neto,
          COALESCE(SUM(horas_extras_diurnas), 0) AS hed, COALESCE(SUM(horas_nocturnas), 0) AS hn,
          COALESCE(SUM(horas_extras_festivas), 0) AS hef, COALESCE(SUM(horas_extras_festivas_nocturnas), 0) AS hefn,
          COALESCE(SUM(horas_extras_nocturnas), 0) AS hen, COALESCE(SUM(horas_festivas), 0) AS hf,
          COALESCE(SUM(horas_festivas_nocturnas), 0) AS hfn
        FROM ${t('nomina_liquidador')} WHERE fk_liquidaciones_totales = ${id} AND status IN (1, 2)
        GROUP BY fk_liquidaciones_totales
      ) AS x ON x.fk = lt.rowid
      SET lt.auxtransporte = x.aux, lt.salariosdevengados = x.dev, lt.salud = x.salud, lt.pensiontotal = x.pen,
          lt.fondosdesolidaridad = x.fsp, lt.retenciones = x.ret, lt.otrasdeducciones = x.otras, lt.pagosnetos = x.neto,
          lt.totalhorasextras = x.hed, lt.totalhorasNocturnas = x.hn, lt.totalhorasextrasFestivas = x.hef,
          lt.totalhorasextrasFestivasNocturnas = x.hefn, lt.totalhorasextrasNocturnas = x.hen,
          lt.totalhorasFestivas = x.hf, lt.totalhorasFestivasNocturnas = x.hfn
      WHERE lt.rowid = ${id}`);
  }

  /** _registrarHistorialLiquidacion: la acción y su espejo en llx_user_historial. */
  async registrarHistorial(
    tx: LegacyEjecutor,
    d: {
      ahora: string;
      idAutor: number;
      accion: string;
      idLiquidacion: number | null;
      ref: string | null;
      inicio: string | null;
      fin: string | null;
      descripcion: string | null;
      textoLog: string;
    },
  ): Promise<number> {
    const id = await this.insertar(
      tx,
      sql`INSERT INTO ${t('nomina_liquidacion_historial')}
            (tms, fk_user, tipo_accion, fk_liquidacion, referencia, periodo_inicio, periodo_fin, descripcion)
          VALUES (${d.ahora}, ${d.idAutor}, ${d.accion}, ${d.idLiquidacion}, ${d.ref}, ${d.inicio}, ${d.fin}, ${d.descripcion})`,
    );
    await tx.execute(
      sql`INSERT INTO ${t('user_historial')} (tms, fk_user_creat, descripcion, fecha)
          VALUES (${d.ahora}, ${d.idAutor}, ${d.textoLog}, ${d.ahora})`,
    );
    return id;
  }

  /** _registrarCambiosCamposLiquidador: el detalle "campo: antes → después" de un empleado. */
  async registrarCambiosCampos(
    tx: LegacyEjecutor,
    d: {
      ahora: string;
      idAutor: number;
      conFkHistorial: boolean;
      idHistorial: number | null;
      idLiquidacion: number | null;
      idEmpleado: number;
      ref: string | null;
      inicio: string | null;
      fin: string | null;
      cambios: string;
      textoLog: string;
    },
  ): Promise<void> {
    await tx.execute(
      d.conFkHistorial
        ? sql`INSERT INTO ${t('nomina_liquidador_historial_campos')}
                (tms, fk_user, fk_historial, fk_liquidaciones_totales, fk_user_empleado, referencia, periodo_inicio, periodo_fin, cambios)
              VALUES (${d.ahora}, ${d.idAutor}, ${d.idHistorial || null}, ${d.idLiquidacion || null}, ${d.idEmpleado},
                      ${d.ref || null}, ${d.inicio || null}, ${d.fin || null}, ${d.cambios})`
        : sql`INSERT INTO ${t('nomina_liquidador_historial_campos')}
                (tms, fk_user, fk_liquidaciones_totales, fk_user_empleado, referencia, periodo_inicio, periodo_fin, cambios)
              VALUES (${d.ahora}, ${d.idAutor}, ${d.idLiquidacion || null}, ${d.idEmpleado},
                      ${d.ref || null}, ${d.inicio || null}, ${d.fin || null}, ${d.cambios})`,
    );
    await tx.execute(
      sql`INSERT INTO ${t('user_historial')} (tms, fk_user_creat, descripcion, fk_user, fecha)
          VALUES (${d.ahora}, ${d.idAutor}, ${d.textoLog}, ${d.idEmpleado}, ${d.ahora})`,
    );
  }

  /** setDraftData: la liquidación en borrador (status 0) con el JSON de la pantalla. */
  async crearBorrador(
    tx: LegacyEjecutor,
    d: { ahora: string; idAutor: number; ref: string; inicio: string; fin: string; json: string },
  ): Promise<number> {
    return this.insertar(
      tx,
      sql`INSERT INTO ${t('liquidaciones_totales')}
            (tms, fk_user_creat, status, ref, fechainicio, fechafin, draft, draftJson)
          VALUES (${d.ahora}, ${d.idAutor}, 0, ${d.ref}, ${d.inicio}, ${d.fin}, 1, ${d.json})`,
    );
  }

  // ─── Eliminar ────────────────────────────────────────────────────────────

  /** Fila de empleado bloqueada, con lo que pide el historial al eliminarla. */
  async filaEmpleado(
    tx: LegacyEjecutor,
    id: number,
  ): Promise<{
    id: number;
    idUsuario: number;
    idLiquidacion: number | null;
    estado: number;
    inicio: string | null;
    fin: string | null;
    inicioLiquidacion: string | null;
    estadoLiquidacion: number | null;
  } | null> {
    const [f] = await this.filas(
      tx,
      sql`SELECT nl.rowid, nl.fk_user, nl.fk_liquidaciones_totales, nl.status, nl.periodo_inicio,
                 nl.periodo_fin, lt.fechainicio, lt.status AS lt_status
          FROM ${t('nomina_liquidador')} nl
          LEFT JOIN ${t('liquidaciones_totales')} lt ON lt.rowid = nl.fk_liquidaciones_totales
          WHERE nl.rowid = ${id} FOR UPDATE`,
    );
    if (!f) return null;
    return {
      id: entero(f.rowid),
      idUsuario: entero(f.fk_user),
      idLiquidacion:
        f.fk_liquidaciones_totales === null ? null : entero(f.fk_liquidaciones_totales),
      estado: entero(f.status),
      inicio: texto(f.periodo_inicio),
      fin: texto(f.periodo_fin),
      inicioLiquidacion: texto(f.fechainicio),
      estadoLiquidacion: f.lt_status === null ? null : entero(f.lt_status),
    };
  }

  /** deletePayroll: la fila queda eliminada (status 3) sin borrar sus detalles. */
  async marcarEliminada(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(sql`UPDATE ${t('nomina_liquidador')} SET status = 3 WHERE rowid = ${id}`);
  }

  /** La liquidación bloqueada con sus filas. */
  async liquidacionConFilas(
    tx: LegacyEjecutor,
    id: number,
  ): Promise<{
    ref: string | null;
    inicio: string | null;
    fin: string | null;
    estado: number;
    filas: Array<{ id: number; estado: number; neto: string }>;
  } | null> {
    const [lt] = await this.filas(
      tx,
      sql`SELECT ref, fechainicio, fechafin, status FROM ${t('liquidaciones_totales')}
          WHERE rowid = ${id} FOR UPDATE`,
    );
    if (!lt) return null;
    const filas = await this.filas(
      tx,
      sql`SELECT rowid, status, CAST(total_neto AS CHAR) AS neto FROM ${t('nomina_liquidador')}
          WHERE fk_liquidaciones_totales = ${id} ORDER BY rowid FOR UPDATE`,
    );
    return {
      ref: texto(lt.ref),
      inicio: texto(lt.fechainicio),
      fin: texto(lt.fechafin),
      estado: entero(lt.status),
      filas: filas.map((o) => ({
        id: entero(o.rowid),
        estado: entero(o.status),
        neto: texto(o.neto) ?? '0',
      })),
    };
  }

  async eliminarLiquidacion(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(
      sql`DELETE FROM ${t('nomina_liquidador')} WHERE fk_liquidaciones_totales = ${id}`,
    );
    await tx.execute(sql`DELETE FROM ${t('liquidaciones_totales')} WHERE rowid = ${id}`);
  }

  // ─── Consultas ───────────────────────────────────────────────────────────

  private static readonly DESDE_LIQUIDACIONES = sql`FROM ${t('liquidaciones_totales')} llt
    LEFT JOIN ${t('integros_centros_costos')} cc ON cc.rowid = llt.fk_centro_costo`;

  /** listNominas: liquidaciones del año/mes con la fecha de consignación y si ya se egresaron. */
  async liquidaciones(
    anio: number,
    mes: number,
    c: ConsultaGrilla<CampoLiquidaciones>,
  ): Promise<{ filas: Fila[]; total: number }> {
    const where = sql`1 = 1
      ${mes > 0 ? sql`AND MONTH(llt.fechainicio) = ${mes}` : sql``}
      ${anio > 0 ? sql`AND YEAR(llt.fechainicio) = ${anio}` : sql``}
      AND ${condicionesGrilla(CAMPOS_LIQUIDACIONES, c.filtros)}`;
    const desde = LiquidacionRepositorio.DESDE_LIQUIDACIONES;
    const [conteo, filas] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(*) AS n ${desde} WHERE ${where}`),
      this.filas(
        this.db,
        sql`SELECT llt.*, cc.titulo AS centro_costo_titulo,
              (SELECT MAX(ice.fecha_recibido) FROM ${t('nomina_liquidador')} nl
               JOIN ${t('integros_comprobantes_egresos')} ice ON ice.rowid = nl.fk_egreso
               WHERE nl.fk_liquidaciones_totales = llt.rowid AND ice.estado > 0 AND ice.estado <> 20
              ) AS fecha_consignacion,
              (SELECT IF(COUNT(*) = 0, 0, IF(MIN(CASE
                         WHEN COALESCE(nl.total_neto, 0) <= 0 THEN 1
                         WHEN nl.fk_egreso IS NULL THEN 0
                         WHEN ice.estado <= 0 OR ice.estado = 20 THEN 0
                         ELSE 1 END) = 1, 1, 0))
               FROM ${t('nomina_liquidador')} nl
               LEFT JOIN ${t('integros_comprobantes_egresos')} ice ON ice.rowid = nl.fk_egreso
               WHERE nl.fk_liquidaciones_totales = llt.rowid
              ) AS egresados
            ${desde} WHERE ${where}
            ORDER BY ${ordenGrilla(CAMPOS_LIQUIDACIONES, c.orden, sql`llt.rowid DESC`, 'llt.rowid DESC')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return { filas, total: entero(conteo[0]?.n) };
  }

  /** totalNomina: la fila de la liquidación. */
  async liquidacion(id: number): Promise<Fila | null> {
    const [f] = await this.filas(
      this.db,
      sql`SELECT * FROM ${t('liquidaciones_totales')} WHERE rowid = ${id}`,
    );
    return f ?? null;
  }

  /** detalleNomina: filas no eliminadas de la liquidación con los datos del empleado. */
  async detalle(
    id: number,
    soloSinEgreso: boolean,
    c: ConsultaGrilla<CampoDetalle> | null,
  ): Promise<{ filas: Fila[]; total: number }> {
    const sinEgreso = soloSinEgreso
      ? sql`AND t.total_neto > 0 AND (t.fk_egreso IS NULL OR t.fk_egreso = 0 OR NOT EXISTS (
            SELECT 1 FROM ${t('integros_comprobantes_egresos')} ice2
            WHERE ice2.rowid = t.fk_egreso AND ice2.estado IN (0, 10)))`
      : sql``;
    const desde = sql`FROM ${t('nomina_liquidador')} t
      LEFT JOIN ${t('user')} u ON u.rowid = t.fk_user
      LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
      LEFT JOIN ${t('c_country')} cou ON cou.rowid = u.fk_country`;
    const where = sql`t.fk_liquidaciones_totales = ${id} AND t.status <> 3
      AND ${condicionesGrilla(CAMPOS_DETALLE, c?.filtros ?? [])} ${sinEgreso}`;
    const [conteo, filas] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(t.rowid) AS n ${desde} WHERE ${where}`),
      this.filas(
        this.db,
        sql`SELECT ue.cedula, CONCAT(u.lastname, ' ', u.firstname) AS fullname,
              CAST(t.horas_extras_diurnas + t.horas_extras_nocturnas + t.horas_extras_festivas
                + t.horas_extras_festivas_nocturnas + t.horas_nocturnas + t.horas_festivas
                + t.horas_festivas_nocturnas AS CHAR) AS totalExtras,
              t.rowid, t.ref, t.periodo_inicio, t.periodo_fin, t.fecha_liquidacion, t.status,
              CAST(t.salario_devengado AS CHAR) AS salario_devengado,
              CAST(t.total_devengado AS CHAR) AS total_devengado,
              CAST(t.total_deducido AS CHAR) AS total_deducido, CAST(t.salud AS CHAR) AS salud,
              CAST(t.pension AS CHAR) AS pension, CAST(t.total_neto AS CHAR) AS total_neto,
              t.dias_trabajados, CAST(t.fondo_solidaridad AS CHAR) AS fondo_solidaridad,
              COALESCE(t.dias_vacaciones, 0) AS dias_vacaciones,
              COALESCE(t.dias_vacaciones_cal, 0) AS dias_vacaciones_cal,
              COALESCE(t.dias_descanso_vacaciones, 0) AS dias_descanso_vacaciones,
              CAST(t.bono AS CHAR) AS bono, CAST(t.bono_ocasional AS CHAR) AS bono_ocasional,
              CAST(t.auxilio_transporte AS CHAR) AS auxilio_transporte,
              CAST(COALESCE(t.valor_prima_periodo, 0) AS CHAR) AS valor_prima_periodo,
              CAST(COALESCE(t.valor_vacaciones_periodo, 0) AS CHAR) AS valor_vacaciones_periodo,
              CAST(COALESCE(t.valor_licencia_periodo, 0) AS CHAR) AS valor_licencia_periodo,
              CAST(COALESCE(t.intereses_cesantias, 0) AS CHAR) AS intereses_cesantias,
              CAST(IFNULL(t.otras_deducciones, 0) + IFNULL(t.deduccion_ocasional, 0) AS CHAR) AS otras_deducciones,
              CAST(t.retencion AS CHAR) AS retencion, t.fk_user,
              CAST(t.horas_extras_diurnas AS CHAR) AS horas_extras_diurnas,
              CASE WHEN ice.estado <= 0 OR ice.estado = 10 THEN t.fk_egreso ELSE 0 END AS fk_egreso
            ${desde}
            LEFT JOIN ${t('integros_comprobantes_egresos')} ice ON ice.rowid = t.fk_egreso
            WHERE ${where}
            ORDER BY ${ordenGrilla(CAMPOS_DETALLE, c?.orden ?? null, sql`t.rowid ASC`, 't.rowid')}
            ${c ? sql`LIMIT ${c.cantidad} OFFSET ${c.desde}` : sql``}`,
      ),
    ]);
    return { filas, total: entero(conteo[0]?.n) };
  }

  async historial(c: ConsultaGrilla<CampoHistorial>): Promise<{ filas: Fila[]; total: number }> {
    const desde = sql`FROM ${t('nomina_liquidacion_historial')} h LEFT JOIN ${t('user')} u ON u.rowid = h.fk_user`;
    const where = condicionesGrilla(CAMPOS_HISTORIAL, c.filtros);
    const [conteo, filas] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(*) AS n ${desde} WHERE ${where}`),
      this.filas(
        this.db,
        sql`SELECT h.rowid, h.tms, h.fk_user, h.tipo_accion, h.fk_liquidacion, h.referencia,
                   h.periodo_inicio, h.periodo_fin, h.descripcion,
                   CONCAT(u.firstname, ' ', u.lastname) AS fullname
            ${desde} WHERE ${where}
            ORDER BY ${ordenGrilla(CAMPOS_HISTORIAL, c.orden, sql`h.rowid DESC`, 'h.rowid DESC')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return { filas, total: entero(conteo[0]?.n) };
  }

  /** Fila del historial (para asociar el detalle viejo, sin fk_historial). */
  async filaHistorial(id: number): Promise<{ idLiquidacion: number | null; tms: string } | null> {
    const [f] = await this.filas(
      this.db,
      sql`SELECT fk_liquidacion, tms FROM ${t('nomina_liquidacion_historial')} WHERE rowid = ${id}`,
    );
    if (!f) return null;
    return {
      idLiquidacion: f.fk_liquidacion === null ? null : entero(f.fk_liquidacion),
      tms: texto(f.tms) ?? '',
    };
  }

  async historialCampos(
    d: {
      idLiquidacion: number;
      idHistorial: number;
      historial: { idLiquidacion: number | null; tms: string } | null;
      conFkHistorial: boolean;
    },
    c: ConsultaGrilla<CampoHistorialCampos>,
  ): Promise<{ filas: Fila[]; total: number }> {
    let filtro = sql`h.fk_liquidaciones_totales = ${d.idLiquidacion}`;
    if (d.idHistorial > 0) {
      // Los registros de antes de fk_historial: misma liquidación y ± 15 s
      const legado = d.historial?.idLiquidacion
        ? sql`(h.fk_liquidaciones_totales = ${d.historial.idLiquidacion}
                 AND ABS(TIMESTAMPDIFF(SECOND, h.tms, ${d.historial.tms})) <= 15)`
        : sql`0`;
      filtro = d.conFkHistorial
        ? sql`(h.fk_historial = ${d.idHistorial} OR (h.fk_historial IS NULL AND ${legado}))`
        : legado;
    }
    const desde = sql`FROM ${t('nomina_liquidador_historial_campos')} h
      LEFT JOIN ${t('user')} ua ON ua.rowid = h.fk_user
      LEFT JOIN ${t('user')} ue ON ue.rowid = h.fk_user_empleado`;
    const where = sql`${filtro} AND ${condicionesGrilla(CAMPOS_HISTORIAL_CAMPOS, c.filtros)}`;
    const [conteo, filas] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(*) AS n ${desde} WHERE ${where}`),
      this.filas(
        this.db,
        sql`SELECT h.rowid, h.tms, h.referencia, h.cambios,
                   CONCAT(ua.firstname, ' ', ua.lastname) AS fullname,
                   CONCAT(ue.firstname, ' ', ue.lastname) AS empleado
            ${desde} WHERE ${where}
            ORDER BY ${ordenGrilla(CAMPOS_HISTORIAL_CAMPOS, c.orden, sql`h.rowid DESC`, 'h.rowid DESC')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return { filas, total: entero(conteo[0]?.n) };
  }

  async logs(c: ConsultaGrilla<CampoLog>): Promise<{ filas: Fila[]; total: number }> {
    const desde = sql`FROM ${t('user_historial')} uh
      INNER JOIN ${t('user')} ua ON ua.rowid = uh.fk_user_creat
      LEFT JOIN ${t('user')} us ON us.rowid = uh.fk_user`;
    const where = condicionesGrilla(CAMPOS_LOG, c.filtros);
    const [conteo, filas] = await Promise.all([
      this.filas(this.db, sql`SELECT COUNT(*) AS n ${desde} WHERE ${where}`),
      this.filas(
        this.db,
        sql`SELECT uh.rowid, uh.tms, uh.descripcion,
                   CONCAT(ua.firstname, ' ', ua.lastname) AS fullname,
                   CONCAT(us.firstname, ' ', us.lastname) AS empleado
            ${desde} WHERE ${where}
            ORDER BY ${ordenGrilla(CAMPOS_LOG, c.orden, sql`uh.rowid DESC`, 'uh.rowid DESC')}
            LIMIT ${c.cantidad} OFFSET ${c.desde}`,
      ),
    ]);
    return { filas, total: entero(conteo[0]?.n) };
  }

  /** getNominaStats: liquidaciones del año por estado y neto liquidado. */
  async estadisticas(anio: number): Promise<Fila> {
    const [f] = await this.filas(
      this.db,
      sql`SELECT COUNT(*) AS total,
            SUM(CASE WHEN status = 0 THEN 1 ELSE 0 END) AS borradores,
            SUM(CASE WHEN status = 1 THEN 1 ELSE 0 END) AS activas,
            SUM(CASE WHEN status = 2 THEN 1 ELSE 0 END) AS liquidadas,
            CAST(COALESCE(SUM(CASE WHEN status = 2 THEN pagosnetos ELSE 0 END), 0) AS CHAR) AS neto
          FROM ${t('liquidaciones_totales')} WHERE YEAR(fechainicio) = ${anio}`,
    );
    return f ?? {};
  }
}
