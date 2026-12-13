import { Injectable } from '@nestjs/common';
import { type LegacyEjecutor } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { entero, texto } from '../comun/valores.js';
import type {
  ConceptoLiquidacion,
  HoraExtraDia,
  PagoVacacion,
} from './liquidacion-detalle.reglas.js';
import { Fila, Valor, t } from './liquidacion.sql.js';

/**
 * Detalle de cada fila de empleado al guardar la nómina: retenciones, libranzas, deducciones,
 * devengos, horas extra, conceptos, horas por día, pagos de vacaciones y base de cotización.
 */
@Injectable()
export class LiquidacionDetalleRepositorio {
  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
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
}
