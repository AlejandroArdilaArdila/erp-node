import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import { entero, texto } from '../comun/valores.js';
import type { DatosSnapshot } from './liquidacion-historial.reglas.js';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import {
  Fila,
  Valor,
  t,
  DETALLES_POR_NOMINA,
  DETALLES_POR_LIQUIDACION,
} from './liquidacion.sql.js';
import { FilaPeriodo, TotalesLiquidacion } from './liquidacion.tipos.js';

/**
 * Liquidaciones de nómina en la base de Dolibarr: llx_liquidaciones_totales (la liquidación del
 * período) y llx_nomina_liquidador (una fila por empleado). El detalle de cada fila está en
 * LiquidacionDetalleRepositorio y las consultas de las pantallas en LiquidacionConsultasRepositorio.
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

  /** totalNomina: la fila de la liquidación. */
  async liquidacion(id: number): Promise<Fila | null> {
    const [f] = await this.filas(
      this.db,
      sql`SELECT * FROM ${t('liquidaciones_totales')} WHERE rowid = ${id}`,
    );
    return f ?? null;
  }
}
