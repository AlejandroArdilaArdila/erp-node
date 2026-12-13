import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { Decimal } from '@erp/shared';
import { type SQL, sql } from 'drizzle-orm';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { listaIds } from '../comun/sql.js';
import { entero, enteroONulo, texto } from '../comun/valores.js';
import { en, ESTADOS_ENTREGA, FORMAS, TIPOS_MEDIDA } from './dotacion.js';
import { type DetalleEntrega, type Entrega, type Periodo } from './dotacion-actas.reglas.js';
import { type CambiosEntrega } from './dotacion-entregas.reglas.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const dec = (v: unknown): Decimal => Decimal.desdeValorPhp(v ?? 0);
const dia = (v: unknown): string | null => texto(v)?.slice(0, 10) ?? null;

/** Valores de la foto de una entrega al armar la lista del periodo. */
export interface FotoEntrega {
  cargo: string;
  fkGrupo: number | null;
  grupo: string | null;
  forma: string;
  fkEmisor: number | null;
  valor: string;
}

export interface Devolucion {
  rowid: number;
  fecha: string | null;
  label: string;
  medida: string;
  cantidad: number;
  motivo: string;
  motivo_label: string;
  reingresa: number;
  medida_nueva: string;
  producto: string;
  producto_nuevo: string;
  bodega: string;
  observaciones: string;
  estado: string;
  registro: string;
}

export interface DatosDevolucion {
  fkEntrega: number;
  fkDet: number;
  fkUser: number;
  fecha: string;
  cantidad: number;
  motivo: string;
  reingresa: boolean;
  fkEntrepot: number | null;
  fkProduct: number | null;
  medidaNueva: string | null;
  fkProductNuevo: number | null;
  observaciones: string | null;
}

const MOTIVOS: Record<string, string> = {
  TALLA: 'Cambio de talla',
  RETIRO: 'Retiro del empleado',
  DEFECTO: 'Defecto o daño',
  OTRO: 'Otro motivo',
};

/**
 * Periodos, entregas y devoluciones de dotación (NominaDotacionEntregas de custom/nomina). Solo SQL.
 */
@Injectable()
export class DotacionEntregasRepositorio {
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
    return (r as unknown as { insertId: number }).insertId;
  }

  /* ───────────── Periodos ───────────── */

  /** Periodos con sus conteos, del más reciente al más antiguo (o uno con `id`). */
  async periodos(
    ej: LegacyEjecutor,
    entidad: number,
    id: number | null = null,
  ): Promise<Periodo[]> {
    const r = await this.filas(
      ej,
      sql`SELECT p.rowid, DATE_FORMAT(p.fecha_limite, '%Y-%m-%d') AS fecha_limite, p.label, p.estado,
                 CAST(p.valor_defecto AS CHAR) AS valor_defecto, p.note,
                 SUM(en.rowid IS NOT NULL) AS total,
                 SUM(en.estado = 'ENTREGADO') AS entregadas,
                 SUM(en.estado = 'PENDIENTE') AS pendientes,
                 SUM(en.estado = 'NO_ENTREGADO') AS no_entregadas
          FROM ${t('nomina_dotacion_periodo')} p
          LEFT JOIN ${t('nomina_dotacion_entrega')} en ON en.fk_periodo = p.rowid
          WHERE p.entity = ${entidad} ${id ? sql`AND p.rowid = ${id}` : sql``}
          GROUP BY p.rowid ORDER BY p.fecha_limite DESC`,
    );
    return r.map((o) => ({
      rowid: entero(o.rowid),
      fecha_limite: texto(o.fecha_limite) ?? '',
      label: texto(o.label) ?? '',
      estado: texto(o.estado) ?? '',
      valor_defecto: dec(o.valor_defecto).toString(),
      note: texto(o.note),
      total: entero(o.total),
      entregadas: entero(o.entregadas),
      pendientes: entero(o.pendientes),
      no_entregadas: entero(o.no_entregadas),
    }));
  }

  /** Periodo de la entidad bloqueado (estado, fecha límite, valor por defecto), o null. */
  async bloquearPeriodo(
    tx: LegacyEjecutor,
    id: number,
    entidad: number,
  ): Promise<{
    rowid: number;
    fecha_limite: string;
    label: string;
    estado: string;
    valor_defecto: string;
  } | null> {
    const [o] = await this.filas(
      tx,
      sql`SELECT rowid, DATE_FORMAT(fecha_limite, '%Y-%m-%d') AS fecha_limite, label, estado,
                 CAST(valor_defecto AS CHAR) AS valor_defecto
          FROM ${t('nomina_dotacion_periodo')} WHERE rowid = ${id} AND entity = ${entidad} FOR UPDATE`,
    );
    return o
      ? {
          rowid: entero(o.rowid),
          fecha_limite: texto(o.fecha_limite) ?? '',
          label: texto(o.label) ?? '',
          estado: texto(o.estado) ?? '',
          valor_defecto: dec(o.valor_defecto).toString(),
        }
      : null;
  }

  async periodoConFecha(ej: LegacyEjecutor, entidad: number, fecha: string): Promise<boolean> {
    const r = await this.filas(
      ej,
      sql`SELECT rowid FROM ${t('nomina_dotacion_periodo')}
          WHERE entity = ${entidad} AND fecha_limite = ${fecha} FOR UPDATE`,
    );
    return r.length > 0;
  }

  async crearPeriodo(
    tx: LegacyEjecutor,
    entidad: number,
    d: { fecha: string; label: string; valor: string },
    idAutor: number,
    ahora: string,
  ): Promise<number> {
    return this.insertar(
      tx,
      sql`INSERT INTO ${t('nomina_dotacion_periodo')} (entity, fecha_limite, label, estado,
            valor_defecto, date_creation, fk_user_creat)
          VALUES (${entidad}, ${d.fecha}, ${d.label}, 'ABIERTO', ${d.valor}, ${ahora}, ${idAutor})`,
    );
  }

  async actualizarPeriodo(
    tx: LegacyEjecutor,
    id: number,
    d: { label: string; valor: string; note: string | null },
    idAutor: number,
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('nomina_dotacion_periodo')}
         SET label = ${d.label}, valor_defecto = ${d.valor}, note = ${d.note},
             fk_user_modif = ${idAutor}
       WHERE rowid = ${id}`);
  }

  async estadoPeriodo(
    tx: LegacyEjecutor,
    id: number,
    estado: 'ABIERTO' | 'CERRADO',
    idAutor: number,
    ahora: string,
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('nomina_dotacion_periodo')}
         SET estado = ${estado},
             date_cierre = ${estado === 'CERRADO' ? ahora : null},
             fk_user_cierre = ${estado === 'CERRADO' ? idAutor : null},
             fk_user_modif = ${idAutor}
       WHERE rowid = ${id}`);
  }

  /** Cuántas entregas del periodo ya no están pendientes. */
  async registradasDePeriodo(tx: LegacyEjecutor, id: number): Promise<number> {
    const [o] = await this.filas(
      tx,
      sql`SELECT COUNT(*) AS n FROM ${t('nomina_dotacion_entrega')}
          WHERE fk_periodo = ${id} AND estado <> 'PENDIENTE'`,
    );
    return entero(o?.n);
  }

  async borrarPeriodo(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(sql`
      DELETE d FROM ${t('nomina_dotacion_entrega_det')} d
      INNER JOIN ${t('nomina_dotacion_entrega')} en ON en.rowid = d.fk_entrega
      WHERE en.fk_periodo = ${id}`);
    await tx.execute(sql`DELETE FROM ${t('nomina_dotacion_entrega')} WHERE fk_periodo = ${id}`);
    await tx.execute(sql`DELETE FROM ${t('nomina_dotacion_periodo')} WHERE rowid = ${id}`);
  }

  /* ───────────── Lista del periodo ───────────── */

  /** Entregas del periodo (bloqueadas): empleado → id y estado. */
  async entregasDePeriodo(
    tx: LegacyEjecutor,
    id: number,
  ): Promise<Map<number, { rowid: number; estado: string }>> {
    const r = await this.filas(
      tx,
      sql`SELECT rowid, fk_user, estado FROM ${t('nomina_dotacion_entrega')}
          WHERE fk_periodo = ${id} ORDER BY rowid FOR UPDATE`,
    );
    return new Map(
      r.map((o) => [entero(o.fk_user), { rowid: entero(o.rowid), estado: texto(o.estado) ?? '' }]),
    );
  }

  async crearEntrega(
    tx: LegacyEjecutor,
    entidad: number,
    periodo: number,
    fkUser: number,
    f: FotoEntrega,
    idAutor: number,
    ahora: string,
  ): Promise<number> {
    return this.insertar(
      tx,
      sql`INSERT INTO ${t('nomina_dotacion_entrega')} (entity, fk_periodo, fk_user, cargo, fk_grupo,
            grupo, forma_entrega, fk_emisor, valor, estado, date_creation, fk_user_modif)
          VALUES (${entidad}, ${periodo}, ${fkUser}, ${f.cargo}, ${f.fkGrupo}, ${f.grupo}, ${f.forma},
            ${f.fkEmisor}, ${f.valor}, 'PENDIENTE', ${ahora}, ${idAutor})`,
    );
  }

  /** Rehace la foto de una entrega pendiente (y borra sus elementos para volver a armarlos). */
  async rehacerEntrega(tx: LegacyEjecutor, id: number, f: FotoEntrega, idAutor: number) {
    await tx.execute(sql`
      UPDATE ${t('nomina_dotacion_entrega')}
         SET cargo = ${f.cargo}, fk_grupo = ${f.fkGrupo}, grupo = ${f.grupo},
             forma_entrega = ${f.forma}, fk_emisor = ${f.fkEmisor}, valor = ${f.valor},
             fk_user_modif = ${idAutor}
       WHERE rowid = ${id}`);
    await tx.execute(sql`DELETE FROM ${t('nomina_dotacion_entrega_det')} WHERE fk_entrega = ${id}`);
  }

  async crearDetalle(
    tx: LegacyEjecutor,
    entrega: number,
    d: {
      fkElemento: number;
      label: string;
      tipoMedida: string;
      medida: string | null;
      cantidad: number;
    },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('nomina_dotacion_entrega_det')} (fk_entrega, fk_elemento, label, tipo_medida,
        medida, cantidad, entregado)
      VALUES (${entrega}, ${d.fkElemento}, ${d.label}, ${d.tipoMedida}, ${d.medida}, ${d.cantidad}, 1)`);
  }

  async borrarEntrega(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(sql`DELETE FROM ${t('nomina_dotacion_entrega_det')} WHERE fk_entrega = ${id}`);
    await tx.execute(sql`DELETE FROM ${t('nomina_dotacion_entrega')} WHERE rowid = ${id}`);
  }

  /* ───────────── Entregas ───────────── */

  private sqlEntregas(): SQL {
    return sql`SELECT en.rowid, en.fk_periodo, en.fk_user, en.cargo, en.fk_grupo, en.grupo,
        en.forma_entrega, en.estado, DATE_FORMAT(en.fecha_entrega, '%Y-%m-%d') AS fecha_entrega,
        en.fk_emisor, en.referencia, CAST(en.valor AS CHAR) AS valor, en.motivo, en.observaciones,
        en.fk_documento, en.acta_firmada, en.fk_entrepot,
        u.firstname, u.lastname, ue.cedula, em.label AS emisor,
        ur.firstname AS r_nombre, ur.lastname AS r_apellido,
        (SELECT GROUP_CONCAT(CONCAT(d.cantidad, ' ', d.label,
                  IF(d.medida IS NULL, '', CONCAT(' (', d.medida, ')'))) ORDER BY d.label SEPARATOR ', ')
           FROM ${t('nomina_dotacion_entrega_det')} d WHERE d.fk_entrega = en.rowid AND d.entregado = 1) AS elementos,
        (SELECT COUNT(*) FROM ${t('nomina_dotacion_entrega_det')} d
          WHERE d.fk_entrega = en.rowid AND d.tipo_medida <> 'NINGUNA' AND d.medida IS NULL) AS sin_medida,
        (SELECT GROUP_CONCAT(CONCAT(dv.cantidad, ' ', d.label, IF(dv.medida_nueva IS NULL, '',
                  CONCAT(' (', IFNULL(d.medida, ''), ' → ', dv.medida_nueva, ')'))) ORDER BY dv.rowid SEPARATOR ', ')
           FROM ${t('nomina_dotacion_devolucion')} dv
           INNER JOIN ${t('nomina_dotacion_entrega_det')} d ON d.rowid = dv.fk_det
          WHERE dv.fk_entrega = en.rowid AND dv.estado = 'ACTIVA') AS devoluciones,
        eb.ref AS bodega
      FROM ${t('nomina_dotacion_entrega')} en
      INNER JOIN ${t('user')} u ON u.rowid = en.fk_user
      LEFT JOIN ${t('user_extrafields')} ue ON ue.fk_object = u.rowid
      LEFT JOIN ${t('nomina_dotacion_emisor')} em ON em.rowid = en.fk_emisor
      LEFT JOIN ${t('user')} ur ON ur.rowid = en.fk_user_entrega
      LEFT JOIN ${t('entrepot')} eb ON eb.rowid = en.fk_entrepot`;
  }

  private entrega(o: Fila): Entrega {
    const forma = texto(o.forma_entrega) ?? '';
    const estado = texto(o.estado) ?? '';
    return {
      rowid: entero(o.rowid),
      fk_periodo: entero(o.fk_periodo),
      fk_user: entero(o.fk_user),
      nombre: `${texto(o.firstname) ?? ''} ${texto(o.lastname) ?? ''}`.trim(),
      cedula: texto(o.cedula) ?? '',
      cargo: texto(o.cargo),
      fk_grupo: enteroONulo(o.fk_grupo) || null,
      grupo: texto(o.grupo),
      forma_entrega: forma,
      forma_label: en(FORMAS, forma) ? FORMAS[forma] : forma,
      estado,
      estado_label: en(ESTADOS_ENTREGA, estado) ? ESTADOS_ENTREGA[estado] : estado,
      fecha_entrega: dia(o.fecha_entrega),
      entregado_por: `${texto(o.r_nombre) ?? ''} ${texto(o.r_apellido) ?? ''}`.trim(),
      fk_emisor: enteroONulo(o.fk_emisor) || null,
      emisor: texto(o.emisor),
      referencia: texto(o.referencia),
      valor: dec(o.valor).toString(),
      motivo: texto(o.motivo),
      observaciones: texto(o.observaciones),
      elementos: texto(o.elementos) ?? '',
      sin_medida: entero(o.sin_medida),
      tiene_acta: enteroONulo(o.fk_documento) ? 1 : 0,
      acta_firmada: texto(o.acta_firmada) ? 1 : 0,
      devoluciones: texto(o.devoluciones) ?? '',
      fk_entrepot: enteroONulo(o.fk_entrepot) || null,
      bodega: texto(o.bodega) ?? '',
    };
  }

  async entregasPeriodo(ej: LegacyEjecutor, periodo: number, entidad: number): Promise<Entrega[]> {
    const r = await this.filas(
      ej,
      sql`${this.sqlEntregas()} WHERE en.fk_periodo = ${periodo} AND en.entity = ${entidad}
          ORDER BY u.lastname, u.firstname, en.rowid`,
    );
    return r.map((o) => this.entrega(o));
  }

  async entregaPorId(ej: LegacyEjecutor, id: number, entidad: number): Promise<Entrega | null> {
    const [o] = await this.filas(
      ej,
      sql`${this.sqlEntregas()} WHERE en.rowid = ${id} AND en.entity = ${entidad}`,
    );
    return o ? this.entrega(o) : null;
  }

  /** Entregas de un empleado con su periodo (para el paz y salvo), por fecha límite. */
  async entregasEmpleado(
    ej: LegacyEjecutor,
    fkUser: number,
    entidad: number,
    hasta: string | null,
  ): Promise<Array<{ periodo: string; entrega: Entrega }>> {
    const r = await this.filas(
      ej,
      sql`${this.sqlEntregas()}
          INNER JOIN ${t('nomina_dotacion_periodo')} p ON p.rowid = en.fk_periodo
          WHERE en.fk_user = ${fkUser} AND en.entity = ${entidad}
            ${hasta ? sql`AND p.fecha_limite <= ${hasta}` : sql``}
          ORDER BY p.fecha_limite, en.rowid`,
    );
    const periodos = await this.filas(
      ej,
      sql`SELECT rowid, label FROM ${t('nomina_dotacion_periodo')} WHERE entity = ${entidad}`,
    );
    const nombres = new Map(periodos.map((p) => [entero(p.rowid), texto(p.label) ?? '']));
    return r.map((o) => {
      const e = this.entrega(o);
      return { periodo: nombres.get(e.fk_periodo) ?? '', entrega: e };
    });
  }

  /** Bloquea la entrega (serializa registrar, devolver y anular sobre ella). */
  async bloquearEntrega(tx: LegacyEjecutor, id: number, entidad: number): Promise<boolean> {
    const r = await this.filas(
      tx,
      sql`SELECT rowid FROM ${t('nomina_dotacion_entrega')}
          WHERE rowid = ${id} AND entity = ${entidad} FOR UPDATE`,
    );
    return r.length > 0;
  }

  async detalle(ej: LegacyEjecutor, entrega: number): Promise<DetalleEntrega[]> {
    const r = await this.filas(
      ej,
      sql`SELECT d.rowid, d.label, el.tipo, d.tipo_medida, d.medida, d.cantidad, d.entregado,
                 d.fk_elemento, d.fk_product, p.ref AS producto_ref,
                 (SELECT COALESCE(SUM(dv.cantidad), 0) FROM ${t('nomina_dotacion_devolucion')} dv
                   WHERE dv.fk_det = d.rowid AND dv.estado = 'ACTIVA') AS devuelto
          FROM ${t('nomina_dotacion_entrega_det')} d
          LEFT JOIN ${t('nomina_dotacion_elemento')} el ON el.rowid = d.fk_elemento
          LEFT JOIN ${t('product')} p ON p.rowid = d.fk_product
          WHERE d.fk_entrega = ${entrega} ORDER BY d.label, d.rowid`,
    );
    return r.map((d) => {
      const tm = texto(d.tipo_medida);
      return {
        rowid: entero(d.rowid),
        label: texto(d.label) ?? '',
        tipo: texto(d.tipo),
        tipo_medida: tm,
        tipo_medida_label: en(TIPOS_MEDIDA, tm) ? TIPOS_MEDIDA[tm] : '',
        medida: texto(d.medida) ?? '',
        cantidad: entero(d.cantidad),
        entregado: entero(d.entregado),
        fk_elemento: enteroONulo(d.fk_elemento) || null,
        fk_product: enteroONulo(d.fk_product) || null,
        producto_ref: texto(d.producto_ref) ?? '',
        devuelto: entero(d.devuelto),
      };
    });
  }

  async actualizarEntrega(tx: LegacyEjecutor, id: number, c: CambiosEntrega, idAutor: number) {
    const partes: SQL[] = [
      sql`estado = ${c.estado}`,
      sql`fk_user_modif = ${idAutor}`,
      // Cualquier cambio deja el acta anterior desactualizada.
      sql`fk_documento = NULL`,
    ];
    if (c.fechaEntrega !== undefined) partes.push(sql`fecha_entrega = ${c.fechaEntrega}`);
    if (c.fkUserEntrega !== undefined) partes.push(sql`fk_user_entrega = ${c.fkUserEntrega}`);
    if (c.motivo !== undefined) partes.push(sql`motivo = ${c.motivo}`);
    if (c.forma !== undefined) partes.push(sql`forma_entrega = ${c.forma}`);
    if (c.fkEmisor !== undefined) partes.push(sql`fk_emisor = ${c.fkEmisor}`);
    if (c.referencia !== undefined) partes.push(sql`referencia = ${c.referencia}`);
    if (c.valor !== undefined) partes.push(sql`valor = ${c.valor}`);
    if (c.fkEntrepot !== undefined) partes.push(sql`fk_entrepot = ${c.fkEntrepot}`);
    if (c.observaciones !== undefined) partes.push(sql`observaciones = ${c.observaciones}`);
    await tx.execute(sql`
      UPDATE ${t('nomina_dotacion_entrega')} SET ${sql.join(partes, sql`, `)} WHERE rowid = ${id}`);
  }

  async actualizarDetalle(
    tx: LegacyEjecutor,
    entrega: number,
    det: number,
    d: { entregado: boolean; cantidad: number; medida: string; producto?: number | null },
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('nomina_dotacion_entrega_det')}
         SET entregado = ${d.entregado ? 1 : 0}, cantidad = ${d.cantidad},
             medida = ${d.medida === '' ? null : d.medida}
             ${d.producto !== undefined ? sql`, fk_product = ${d.producto}` : sql``}
       WHERE rowid = ${det} AND fk_entrega = ${entrega}`);
  }

  async quitarProductosDetalle(tx: LegacyEjecutor, entrega: number): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('nomina_dotacion_entrega_det')} SET fk_product = NULL WHERE fk_entrega = ${entrega}`);
  }

  async guardarActaFirmada(tx: LegacyEjecutor, id: number, archivo: string, idAutor: number) {
    await tx.execute(sql`
      UPDATE ${t('nomina_dotacion_entrega')} SET acta_firmada = ${archivo}, fk_user_modif = ${idAutor}
       WHERE rowid = ${id}`);
  }

  /** Empleado, acta firmada y archivo del acta generada (si hay módulo de documentos). */
  /** ¿Existe la tabla de documentos generados del módulo (actas en PDF)? */
  documentosGenerados(): Promise<boolean> {
    return this.base.tablaExiste('nomina_documento_generado');
  }

  async archivosActa(
    ej: LegacyEjecutor,
    id: number,
    entidad: number,
    conDocumentos: boolean,
  ): Promise<{ fkUser: number; firmada: string | null; acta: string | null } | null> {
    const [o] = await this.filas(
      ej,
      conDocumentos
        ? sql`SELECT en.fk_user, en.acta_firmada, g.archivo FROM ${t('nomina_dotacion_entrega')} en
              LEFT JOIN ${t('nomina_documento_generado')} g ON g.rowid = en.fk_documento
              WHERE en.rowid = ${id} AND en.entity = ${entidad}`
        : sql`SELECT en.fk_user, en.acta_firmada, NULL AS archivo FROM ${t('nomina_dotacion_entrega')} en
              WHERE en.rowid = ${id} AND en.entity = ${entidad}`,
    );
    return o
      ? { fkUser: entero(o.fk_user), firmada: texto(o.acta_firmada), acta: texto(o.archivo) }
      : null;
  }

  /* ───────────── Devoluciones ───────────── */

  async devoluciones(ej: LegacyEjecutor, entrega: number, entidad: number): Promise<Devolucion[]> {
    const r = await this.filas(
      ej,
      sql`SELECT dv.rowid, DATE_FORMAT(dv.fecha, '%Y-%m-%d') AS fecha, dv.cantidad, dv.motivo,
                 dv.reingresa, dv.medida_nueva, dv.observaciones, dv.estado, d.label, d.medida,
                 p.ref AS producto, pn.ref AS producto_nuevo, e.ref AS bodega, u.firstname, u.lastname
          FROM ${t('nomina_dotacion_devolucion')} dv
          INNER JOIN ${t('nomina_dotacion_entrega_det')} d ON d.rowid = dv.fk_det
          LEFT JOIN ${t('product')} p ON p.rowid = dv.fk_product
          LEFT JOIN ${t('product')} pn ON pn.rowid = dv.fk_product_nuevo
          LEFT JOIN ${t('entrepot')} e ON e.rowid = dv.fk_entrepot
          LEFT JOIN ${t('user')} u ON u.rowid = dv.fk_user_creat
          WHERE dv.fk_entrega = ${entrega} AND dv.entity = ${entidad} ORDER BY dv.rowid DESC`,
    );
    return r.map((o) => {
      const motivo = texto(o.motivo) ?? '';
      return {
        rowid: entero(o.rowid),
        fecha: texto(o.fecha),
        label: texto(o.label) ?? '',
        medida: texto(o.medida) ?? '',
        cantidad: entero(o.cantidad),
        motivo,
        motivo_label: MOTIVOS[motivo] ?? motivo,
        reingresa: entero(o.reingresa),
        medida_nueva: texto(o.medida_nueva) ?? '',
        producto: texto(o.producto) ?? '',
        producto_nuevo: texto(o.producto_nuevo) ?? '',
        bodega: texto(o.bodega) ?? '',
        observaciones: texto(o.observaciones) ?? '',
        estado: texto(o.estado) ?? '',
        registro: `${texto(o.firstname) ?? ''} ${texto(o.lastname) ?? ''}`.trim(),
      };
    });
  }

  async crearDevolucion(
    tx: LegacyEjecutor,
    entidad: number,
    d: DatosDevolucion,
    idAutor: number,
    ahora: string,
  ): Promise<number> {
    return this.insertar(
      tx,
      sql`INSERT INTO ${t('nomina_dotacion_devolucion')} (entity, fk_entrega, fk_det, fk_user, fecha,
            cantidad, motivo, reingresa, fk_entrepot, fk_product, medida_nueva, fk_product_nuevo,
            observaciones, estado, date_creation, fk_user_creat)
          VALUES (${entidad}, ${d.fkEntrega}, ${d.fkDet}, ${d.fkUser}, ${d.fecha}, ${d.cantidad},
            ${d.motivo}, ${d.reingresa ? 1 : 0}, ${d.fkEntrepot}, ${d.fkProduct}, ${d.medidaNueva},
            ${d.fkProductNuevo}, ${d.observaciones}, 'ACTIVA', ${ahora}, ${idAutor})`,
    );
  }

  /** Devolución de la entidad (entrega, empleado y estado), sin bloquear. */
  async devolucion(
    ej: LegacyEjecutor,
    id: number,
    entidad: number,
  ): Promise<{ fkEntrega: number; fkUser: number; estado: string; nombre: string } | null> {
    const [o] = await this.filas(
      ej,
      sql`SELECT dv.fk_entrega, dv.fk_user, dv.estado, u.firstname, u.lastname
          FROM ${t('nomina_dotacion_devolucion')} dv
          LEFT JOIN ${t('user')} u ON u.rowid = dv.fk_user
          WHERE dv.rowid = ${id} AND dv.entity = ${entidad}`,
    );
    return o
      ? {
          fkEntrega: entero(o.fk_entrega),
          fkUser: entero(o.fk_user),
          estado: texto(o.estado) ?? '',
          nombre: `${texto(o.firstname) ?? ''} ${texto(o.lastname) ?? ''}`.trim(),
        }
      : null;
  }

  async estadoDevolucionBloqueada(tx: LegacyEjecutor, id: number): Promise<string | null> {
    const [o] = await this.filas(
      tx,
      sql`SELECT estado FROM ${t('nomina_dotacion_devolucion')} WHERE rowid = ${id} FOR UPDATE`,
    );
    return o ? (texto(o.estado) ?? '') : null;
  }

  async anularDevolucion(tx: LegacyEjecutor, id: number, idAutor: number, ahora: string) {
    await tx.execute(sql`
      UPDATE ${t('nomina_dotacion_devolucion')}
         SET estado = 'ANULADA', date_anulacion = ${ahora}, fk_user_anula = ${idAutor}
       WHERE rowid = ${id}`);
  }

  /** Datos que usa la entrega en bloque de varias pendientes. */
  async pendientesDe(
    ej: LegacyEjecutor,
    ids: readonly number[],
    entidad: number,
  ): Promise<number[]> {
    if (ids.length === 0) return [];
    const r = await this.filas(
      ej,
      sql`SELECT rowid FROM ${t('nomina_dotacion_entrega')}
          WHERE rowid IN (${listaIds(ids)}) AND entity = ${entidad} AND estado = 'PENDIENTE'
          ORDER BY rowid`,
    );
    return r.map((o) => entero(o.rowid));
  }
}
