import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import type { CuentaBasePuc, CuentaNuevaPuc } from './puc-importacion.reglas.js';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);
const nn = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));

/** Página de integros a la que va la auditoría de la importación. */
const CARD_IMPORTACION = '/custom/integros/src/configuracion/puc_conf.php#importar';

/** Fila del PUC para exportar a Excel (puc_conf.php?importar=3). */
export interface FilaExportacionPuc {
  codigo: string;
  nombre: string;
  nombrePadre: string | null;
  grupo: string | null;
  tipo: string | null;
  clasificacion: string | null;
  porcentaje: number;
  base: number;
  activa: boolean;
}

/** Resumen del plan para la auditoría (integrosPucPlanTabsFoto). */
export interface ResumenPlanPuc {
  total: number;
  activas: number;
  ocultas: number;
  /** SUM(CRC32(...)) tal como lo devuelve MySQL ('' sin cuentas). */
  huella: string;
}

/**
 * Lecturas y escrituras de la importación del PUC desde Excel (puc_conf.php?importar=1|2|3 y
 * cargarArchivo de integros).
 */
@Injectable()
export class PucImportacionRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, ej: LegacyEjecutor | LegacyDb = this.db): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  private base(o: Fila): CuentaBasePuc {
    return {
      id: n(o.rowid),
      codigo: texto(o.codigo),
      nombre: texto(o.nombre),
      idTipo: nn(o.fk_tipo_cuenta),
      idGrupo: nn(o.fk_grupo_cuenta),
      idClasificacion: nn(o.fk_clasificacion),
      tipo: o.tipo === null || o.tipo === undefined ? null : texto(o.tipo),
      grupo: o.grupo === null || o.grupo === undefined ? null : texto(o.grupo),
      manejaTercero: n(o.tercero),
      inflacion: n(o.inflacion),
      monedaExtranjera: n(o.moneda_extranjera),
      impuesto: nn(o.fk_impuesto),
      idTercero: nn(o.fk_tercero),
      base: n(o.base),
      porcentaje: n(o.porcentaje),
      oculto: n(o.oculto),
      estado: n(o.estado),
      conceptoAutorretencion: nn(o.concepto_autorretencion),
    };
  }

  /**
   * Cuentas por código (la primera si hubiera repetidas). Sin códigos: todo el plan.
   */
  async cuentas(
    codigos: string[] | null,
    ej: LegacyEjecutor | LegacyDb = this.db,
  ): Promise<Map<string, CuentaBasePuc>> {
    const m = new Map<string, CuentaBasePuc>();
    if (codigos !== null && codigos.length === 0) return m;
    const f = await this.filas(
      sql`SELECT cc.rowid, cc.codigo, cc.nombre, cc.fk_tipo_cuenta, cc.fk_grupo_cuenta,
            cc.fk_clasificacion, cc.tercero, cc.inflacion, cc.moneda_extranjera, cc.fk_impuesto,
            cc.fk_tercero, cc.base, cc.porcentaje, cc.oculto, cc.estado, cc.concepto_autorretencion,
            tc.label AS tipo, ac.label AS grupo
          FROM ${t('cuentas_contables')} cc
          LEFT JOIN ${t('c_tipos_cuentas')} tc ON tc.rowid = cc.fk_tipo_cuenta
          LEFT JOIN ${t('c_accounting_category')} ac ON ac.rowid = cc.fk_grupo_cuenta
          ${
            codigos === null
              ? sql``
              : sql`WHERE cc.codigo IN (${sql.join(
                  codigos.map((c) => sql`${c}`),
                  sql`, `,
                )})`
          }
          ORDER BY cc.rowid`,
      ej,
    );
    for (const o of f) {
      const c = this.base(o);
      if (!m.has(c.codigo)) m.set(c.codigo, c);
    }
    return m;
  }

  /** Ids de los catálogos de tipos, grupos y clasificaciones. */
  async idsCatalogos(): Promise<{
    tipos: Set<number>;
    grupos: Set<number>;
    clasificaciones: Set<number>;
  }> {
    const ids = async (tabla: string) =>
      new Set((await this.filas(sql`SELECT rowid FROM ${t(tabla)}`)).map((o) => n(o.rowid)));
    return {
      tipos: await ids('c_tipos_cuentas'),
      grupos: await ids('c_accounting_category'),
      clasificaciones: await ids('c_clasificaciones'),
    };
  }

  /** Los terceros que existen de entre estos ids. */
  async tercerosExistentes(ids: number[]): Promise<Set<number>> {
    if (ids.length === 0) return new Set();
    const f = await this.filas(
      sql`SELECT rowid FROM ${t('societe')} WHERE rowid IN (${sql.join(
        ids.map((i) => sql`${i}`),
        sql`, `,
      )})`,
    );
    return new Set(f.map((o) => n(o.rowid)));
  }

  /**
   * Códigos que usa el resto del sistema (movimientos, plantillas, bancos, ICA, ReteICA,
   * retenciones, cuentas por defecto, formatos de exógenas y constantes), con dónde: los lugares
   * que revisa eliminar una cuenta (salvo las cuentas hijas) y los formatos de exógenas, que
   * apuntan al rowid de la cuenta.
   */
  async codigosEnUso(ej: LegacyEjecutor | LegacyDb = this.db): Promise<Map<string, string[]>> {
    const f = await this.filas(
      sql`SELECT codigo, donde FROM (
          SELECT DISTINCT numero_compte AS codigo, 'movimientos contables' AS donde
            FROM ${t('integros_accounting_bookkeeping')}
          UNION SELECT DISTINCT cuenta, 'plantillas contables' FROM ${t('integros_plantillas_contables_cuentas')}
          UNION SELECT DISTINCT account_number, 'bancos o cajas' FROM ${t('bank_account')}
          UNION SELECT cuenta_contable, 'actividades ICA' FROM ${t('c_actividad_economica_ica')}
          UNION SELECT cuenta_contable_compra, 'actividades ICA' FROM ${t('c_actividad_economica_ica')}
          UNION SELECT cuenta_contable, 'ReteICA por ciudad' FROM ${t('c_reteica_ciudad')}
          UNION SELECT cuenta_contable_compra, 'ReteICA por ciudad' FROM ${t('c_reteica_ciudad')}
          UNION SELECT cuenta_contable_default, 'conceptos de retención' FROM ${t('retenciones_conf')}
          UNION SELECT cuenta_contable_compra, 'conceptos de retención' FROM ${t('retenciones_conf')}
          UNION SELECT fk_cuenta_venta, 'cuentas por defecto' FROM ${t('cuentas_contables_defecto')}
          UNION SELECT fk_cuenta_compra, 'cuentas por defecto' FROM ${t('cuentas_contables_defecto')}
          UNION SELECT cc.codigo, 'formatos de exógenas' FROM ${t('formatos_exogenas')} fe
            JOIN ${t('cuentas_contables')} cc ON cc.rowid = fe.fx_cuenta_contable
          UNION SELECT value, 'parámetros de la configuración' FROM ${t('const')}
            WHERE name LIKE 'INTEGROS\\_CUENTA\\_%' OR name LIKE 'CIERRE\\_FISCAL\\_CUENTA\\_%'
               OR name LIKE 'INTEGROS\\_RET\\_CUENTA\\_%'
        ) u WHERE codigo IS NOT NULL AND codigo <> ''`,
      ej,
    );
    const m = new Map<string, string[]>();
    for (const o of f) {
      const c = texto(o.codigo).trim();
      if (c === '') continue;
      const l = m.get(c) ?? [];
      if (!l.includes(texto(o.donde))) l.push(texto(o.donde));
      m.set(c, l);
    }
    return m;
  }

  /** integrosPucPlanTabsFoto: cantidad, activas, ocultas y huella del contenido. */
  async resumenPlan(ej: LegacyEjecutor | LegacyDb = this.db): Promise<ResumenPlanPuc> {
    const [o] = await this.filas(
      sql`SELECT COUNT(*) AS total, SUM(estado = 1) AS activas, SUM(oculto = 1) AS ocultas,
            SUM(CRC32(CONCAT_WS('|', codigo, nombre, IFNULL(fk_cuenta_padre, ''),
              IFNULL(fk_tipo_cuenta, ''), IFNULL(fk_grupo_cuenta, ''), IFNULL(fk_clasificacion, ''),
              tercero, inflacion, oculto, moneda_extranjera, base, porcentaje, estado))) AS huella
          FROM ${t('cuentas_contables')}`,
      ej,
    );
    return {
      total: n(o?.total),
      activas: n(o?.activas),
      ocultas: n(o?.ocultas),
      huella: texto(o?.huella),
    };
  }

  /** El PUC para exportar, ordenado por código. */
  async exportacion(): Promise<FilaExportacionPuc[]> {
    const f = await this.filas(
      sql`SELECT lcc.codigo, lcc.nombre, lcce.nombre AS nombre_padre, lcac.label AS label_grupo,
            lctc.label AS label_tipo, cc.label AS label_clasificacion, lcc.porcentaje, lcc.base,
            lcc.estado
          FROM ${t('cuentas_contables')} lcc
          LEFT JOIN ${t('cuentas_contables')} lcce ON lcce.codigo = lcc.fk_cuenta_padre
          LEFT JOIN ${t('c_tipos_cuentas')} lctc ON lctc.rowid = lcc.fk_tipo_cuenta
          LEFT JOIN ${t('c_accounting_category')} lcac ON lcac.rowid = lcc.fk_grupo_cuenta
          LEFT JOIN ${t('c_clasificaciones')} cc ON cc.rowid = lcc.fk_clasificacion
          ORDER BY lcc.codigo ASC, lcc.rowid ASC`,
    );
    const r: FilaExportacionPuc[] = [];
    for (const o of f) {
      r.push({
        codigo: texto(o.codigo),
        nombre: texto(o.nombre),
        nombrePadre: o.nombre_padre === null ? null : texto(o.nombre_padre),
        grupo: o.label_grupo === null ? null : texto(o.label_grupo),
        tipo: o.label_tipo === null ? null : texto(o.label_tipo),
        clasificacion: o.label_clasificacion === null ? null : texto(o.label_clasificacion),
        porcentaje: n(o.porcentaje),
        base: n(o.base),
        activa: n(o.estado) === 1,
      });
    }
    return r;
  }

  /** Inserta una cuenta y devuelve su rowid. */
  async insertar(tx: LegacyEjecutor, c: CuentaNuevaPuc): Promise<number> {
    const [r] = await tx.execute(sql`INSERT INTO ${t('cuentas_contables')} ${this.valores([c])}`);
    return n((r as unknown as { insertId: number }).insertId);
  }

  /** Inserta muchas cuentas (de a 500 por sentencia). */
  async insertarVarias(tx: LegacyEjecutor, cuentas: CuentaNuevaPuc[]): Promise<void> {
    for (let i = 0; i < cuentas.length; i += 500) {
      await tx.execute(
        sql`INSERT INTO ${t('cuentas_contables')} ${this.valores(cuentas.slice(i, i + 500))}`,
      );
    }
  }

  private valores(cuentas: CuentaNuevaPuc[]): SQL {
    return sql`(codigo, nombre, fk_cuenta_padre, fk_tipo_cuenta, fk_grupo_cuenta, fk_clasificacion,
        tercero, inflacion, oculto, moneda_extranjera, fk_impuesto, fk_tercero, base, porcentaje,
        estado, concepto_autorretencion)
      VALUES ${sql.join(
        cuentas.map(
          (c) => sql`(${c.codigo}, ${c.nombre}, ${c.fk_cuenta_padre}, ${c.fk_tipo_cuenta},
            ${c.fk_grupo_cuenta}, ${c.fk_clasificacion}, ${c.tercero}, ${c.inflacion}, ${c.oculto},
            ${c.moneda_extranjera}, ${c.fk_impuesto}, ${c.fk_tercero}, ${c.base}, ${c.porcentaje},
            ${c.estado}, ${c.concepto_autorretencion})`,
        ),
        sql`, `,
      )}`;
  }

  /** Cambia nombre, base o tarifa (fracción) de una cuenta existente. */
  async actualizar(
    tx: LegacyEjecutor,
    id: number,
    v: { nombre?: string; base?: number; porcentaje?: number; oculto?: number },
  ): Promise<void> {
    const sets: SQL[] = [];
    if (v.nombre !== undefined) sets.push(sql`nombre = ${v.nombre}`);
    if (v.base !== undefined) sets.push(sql`base = ${v.base}`);
    if (v.porcentaje !== undefined) sets.push(sql`porcentaje = ${v.porcentaje}`);
    if (v.oculto !== undefined) sets.push(sql`oculto = ${v.oculto}`);
    if (sets.length === 0) return;
    await tx.execute(
      sql`UPDATE ${t('cuentas_contables')} SET ${sql.join(sets, sql`, `)} WHERE rowid = ${id}`,
    );
  }

  /** rowid y código de todas las cuentas (también las de código repetido). */
  async idsPorCodigo(tx: LegacyEjecutor): Promise<Array<{ id: number; codigo: string }>> {
    const f = await this.filas(
      sql`SELECT rowid, codigo FROM ${t('cuentas_contables')} ORDER BY rowid`,
      tx,
    );
    return f.map((o) => ({ id: n(o.rowid), codigo: texto(o.codigo) }));
  }

  /** Reemplaza todas las columnas de una cuenta (el rowid se conserva). */
  async reemplazar(tx: LegacyEjecutor, id: number, c: CuentaNuevaPuc): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('cuentas_contables')} SET codigo = ${c.codigo}, nombre = ${c.nombre},
            fk_cuenta_padre = ${c.fk_cuenta_padre}, fk_tipo_cuenta = ${c.fk_tipo_cuenta},
            fk_grupo_cuenta = ${c.fk_grupo_cuenta}, fk_clasificacion = ${c.fk_clasificacion},
            tercero = ${c.tercero}, inflacion = ${c.inflacion}, oculto = ${c.oculto},
            moneda_extranjera = ${c.moneda_extranjera}, fk_impuesto = ${c.fk_impuesto},
            fk_tercero = ${c.fk_tercero}, base = ${c.base}, porcentaje = ${c.porcentaje},
            estado = ${c.estado}, concepto_autorretencion = ${c.concepto_autorretencion}
          WHERE rowid = ${id}`,
    );
  }

  /** Borra cuentas por rowid (de a 1.000). */
  async borrar(tx: LegacyEjecutor, ids: number[]): Promise<void> {
    for (let i = 0; i < ids.length; i += 1000) {
      await tx.execute(
        sql`DELETE FROM ${t('cuentas_contables')} WHERE rowid IN (${sql.join(
          ids.slice(i, i + 1000).map((x) => sql`${x}`),
          sql`, `,
        )})`,
      );
    }
  }

  /** integrosConfigContableIniciar(modulo, id, 'importacion'): registro de la auditoría. */
  async auditoria(
    tx: LegacyEjecutor,
    a: {
      modulo: 'puc' | 'puc_plan';
      id: number;
      idUsuario: number;
      ahora: string;
      cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }>;
    },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES (${a.modulo}, ${CARD_IMPORTACION},
        ${a.modulo === 'puc' ? 'cuentas_contables' : 'puc_plan'}, ${a.id}, NULL, ${a.idUsuario},
        ${a.ahora}, ${JSON.stringify(a.cambios)})`);
  }
}
