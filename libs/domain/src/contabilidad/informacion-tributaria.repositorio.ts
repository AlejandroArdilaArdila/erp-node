import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const P = PREFIJO_LEGADO;
const t = (nombre: string) => sql.raw(`${P}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  v === null || v === undefined ? '' : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);
const nulo = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : texto(v);

/** Tablas de la información tributaria (sin prefijo), como las nombra la auditoría de integros. */
export type TablaTributaria =
  | 'c_uvt'
  | 'c_salario_minimo_legal_vigente'
  | 'c_codigos_ciiu'
  | 'c_actividad_economica_ica'
  | 'retenciones_conf'
  | 'c_reteica_ciudad';

export interface Uvt {
  id: number;
  anio: number;
  valor: number;
}
export interface Smmlv {
  id: number;
  anio: number;
  smmlv: number;
  auxilioTransporte: number;
  total: number;
}
export interface Ciiu {
  id: number;
  codigo: string;
  descripcion: string;
  agrupacion: number | null;
}
export interface ActividadIca {
  id: number;
  actividad: string;
  agrupacion: number;
  /** Tarifa por mil (texto decimal). */
  tarifa: string;
  /** Pesos (texto decimal). */
  baseImponible: string;
  cuentaVenta: string | null;
  nombreCuentaVenta: string | null;
  cuentaCompra: string | null;
  nombreCuentaCompra: string | null;
}
export interface ConceptoRetencion {
  id: number;
  concepto: string;
  baseUvt: number;
  basePesos: number;
  /** Porcentaje (texto decimal). */
  porcentaje: string;
  cuentaVenta: string | null;
  nombreCuentaVenta: string | null;
  cuentaCompra: string | null;
  nombreCuentaCompra: string | null;
  /** 2 = ReteIVA (el único tipo que maneja la pantalla). */
  tipo: number;
  anio: number | null;
}
export interface ReteicaCiudad {
  id: number;
  idCiudad: number;
  ciudad: string;
  /** 0 = todas las actividades. */
  agrupacion: number;
  actividad: string;
  /** Por mil. */
  tarifa: string;
  /** UVT; null = la de la actividad. */
  baseUvt: string | null;
  cuentaVenta: string | null;
  nombreCuentaVenta: string | null;
  cuentaCompra: string | null;
  nombreCuentaCompra: string | null;
}

export interface CambioTributario {
  campo: string;
  etiqueta: string;
  antes: string;
  despues: string;
}

/**
 * Información tributaria (custom/integros/src/configuracion/integros_global_conf_tributaria.php y su
 * API conftributaria): UVT, salario mínimo, actividades económicas (CIIU), actividades ICA,
 * conceptos de retención y ReteICA por ciudad. La periodicidad va en llx_const (ConstantesService).
 */
@Injectable()
export class InformacionTributariaRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL, ej: LegacyEjecutor | LegacyDb = this.db): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  // ── Lecturas ─────────────────────────────────────────────────────────────────────────────

  async uvt(): Promise<Uvt[]> {
    const f = await this.filas(
      sql`SELECT rowid, anio, valor FROM ${t('c_uvt')} WHERE active = 1 ORDER BY anio DESC, rowid DESC`,
    );
    return f.map((o) => ({ id: n(o.rowid), anio: n(o.anio), valor: n(o.valor) }));
  }

  async smmlv(): Promise<Smmlv[]> {
    const f = await this.filas(
      sql`SELECT rowid, anio, smmlv, auxilio_transportes, total_smmlv
          FROM ${t('c_salario_minimo_legal_vigente')} WHERE active = 1 ORDER BY anio DESC, rowid DESC`,
    );
    return f.map((o) => ({
      id: n(o.rowid),
      anio: n(o.anio),
      smmlv: n(o.smmlv),
      auxilioTransporte: n(o.auxilio_transportes),
      total: n(o.total_smmlv),
    }));
  }

  async ciiu(): Promise<Ciiu[]> {
    const f = await this.filas(
      sql`SELECT rowid, codigo, descripcion, agrupacion FROM ${t('c_codigos_ciiu')}
          ORDER BY codigo, rowid`,
    );
    return f.map((o) => ({
      id: n(o.rowid),
      codigo: texto(o.codigo),
      descripcion: texto(o.descripcion),
      agrupacion: o.agrupacion === null ? null : n(o.agrupacion),
    }));
  }

  async actividadesIca(): Promise<ActividadIca[]> {
    const f = await this.filas(
      sql`SELECT ica.rowid, ica.actividad, ica.agrupacion, ica.tarifa, ica.base_imponible,
                 ica.cuenta_contable, ccv.nombre AS nombre_venta,
                 ica.cuenta_contable_compra, ccc.nombre AS nombre_compra
          FROM ${t('c_actividad_economica_ica')} ica
          LEFT JOIN ${t('cuentas_contables')} ccv ON ccv.codigo = ica.cuenta_contable
          LEFT JOIN ${t('cuentas_contables')} ccc ON ccc.codigo = ica.cuenta_contable_compra
          ORDER BY ica.agrupacion, ica.rowid`,
    );
    return f.map((o) => ({
      id: n(o.rowid),
      actividad: texto(o.actividad),
      agrupacion: n(o.agrupacion),
      tarifa: texto(o.tarifa),
      baseImponible: texto(o.base_imponible),
      cuentaVenta: n(o.cuenta_contable) ? texto(o.cuenta_contable) : null,
      nombreCuentaVenta: nulo(o.nombre_venta),
      cuentaCompra: n(o.cuenta_contable_compra) ? texto(o.cuenta_contable_compra) : null,
      nombreCuentaCompra: nulo(o.nombre_compra),
    }));
  }

  async retenciones(): Promise<ConceptoRetencion[]> {
    const f = await this.filas(
      sql`SELECT r.rowid, r.concepto, r.base_uvt, r.base_imponible, r.porcentaje, r.tipo,
                 r.${sql.raw('`año`')} AS anio, r.cuenta_contable_default, ccv.nombre AS nombre_venta,
                 r.cuenta_contable_compra, ccc.nombre AS nombre_compra
          FROM ${t('retenciones_conf')} r
          LEFT JOIN ${t('cuentas_contables')} ccv ON ccv.codigo = r.cuenta_contable_default
          LEFT JOIN ${t('cuentas_contables')} ccc ON ccc.codigo = r.cuenta_contable_compra
          ORDER BY r.${sql.raw('`año`')} DESC, r.concepto, r.rowid`,
    );
    return f.map((o) => ({
      id: n(o.rowid),
      concepto: texto(o.concepto),
      baseUvt: n(o.base_uvt),
      basePesos: n(o.base_imponible),
      porcentaje: texto(o.porcentaje),
      cuentaVenta: nulo(o.cuenta_contable_default),
      nombreCuentaVenta: nulo(o.nombre_venta),
      cuentaCompra: nulo(o.cuenta_contable_compra),
      nombreCuentaCompra: nulo(o.nombre_compra),
      tipo: n(o.tipo),
      anio: o.anio === null ? null : n(o.anio),
    }));
  }

  async reteica(): Promise<ReteicaCiudad[]> {
    const f = await this.filas(
      sql`SELECT rc.rowid, rc.fk_ciudad, rc.agrupacion, rc.tarifa, rc.base_imponible,
                 rc.cuenta_contable, rc.cuenta_contable_compra, cf.ciudad, cf.depto, cf.code,
                 (SELECT MAX(a.actividad) FROM ${t('c_actividad_economica_ica')} a
                  WHERE a.agrupacion = rc.agrupacion) AS actividad,
                 ccv.nombre AS nombre_venta, ccc.nombre AS nombre_compra
          FROM ${t('c_reteica_ciudad')} rc
          LEFT JOIN ${t('c_ciudades_fe')} cf ON cf.rowid = rc.fk_ciudad
          LEFT JOIN ${t('cuentas_contables')} ccv ON ccv.codigo = rc.cuenta_contable
          LEFT JOIN ${t('cuentas_contables')} ccc ON ccc.codigo = rc.cuenta_contable_compra
          WHERE rc.active = 1
          ORDER BY cf.depto, cf.ciudad, rc.agrupacion`,
    );
    return f.map((o) => ({
      id: n(o.rowid),
      idCiudad: n(o.fk_ciudad),
      ciudad: o.ciudad ? `${texto(o.ciudad)} - ${texto(o.depto)} (${texto(o.code)})` : '',
      agrupacion: n(o.agrupacion),
      actividad:
        n(o.agrupacion) === 0
          ? 'Todas las actividades'
          : `${n(o.agrupacion)} - ${texto(o.actividad)}`,
      tarifa: texto(o.tarifa),
      baseUvt: nulo(o.base_imponible),
      cuentaVenta: nulo(o.cuenta_contable),
      nombreCuentaVenta: nulo(o.nombre_venta),
      cuentaCompra: nulo(o.cuenta_contable_compra),
      nombreCuentaCompra: nulo(o.nombre_compra),
    }));
  }

  async valorUvt(anio: number): Promise<number> {
    const [o] = await this.filas(
      sql`SELECT valor FROM ${t('c_uvt')} WHERE anio = ${anio} AND active = 1 ORDER BY rowid DESC LIMIT 1`,
    );
    return o ? n(o.valor) : 0;
  }

  async buscarCuentas(q: string): Promise<Array<{ codigo: string; nombre: string }>> {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const f = await this.filas(
      sql`SELECT codigo, nombre FROM ${t('cuentas_contables')}
          WHERE estado = 1 AND (codigo LIKE ${like} OR nombre LIKE ${like})
          ORDER BY codigo LIMIT 30`,
    );
    return f.map((o) => ({ codigo: texto(o.codigo), nombre: texto(o.nombre) }));
  }

  async cuentaExiste(codigo: string): Promise<boolean> {
    const [o] = await this.filas(
      sql`SELECT 1 AS x FROM ${t('cuentas_contables')} WHERE codigo = ${codigo} LIMIT 1`,
    );
    return !!o;
  }

  async buscarCiudades(q: string): Promise<Array<{ id: number; nombre: string }>> {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const f = await this.filas(
      sql`SELECT rowid, ciudad, depto, code FROM ${t('c_ciudades_fe')}
          WHERE active = 1 AND (ciudad LIKE ${like} OR depto LIKE ${like} OR code LIKE ${like})
          ORDER BY ciudad, depto LIMIT 30`,
    );
    return f.map((o) => ({
      id: n(o.rowid),
      nombre: `${texto(o.ciudad)} - ${texto(o.depto)} (${texto(o.code)})`,
    }));
  }

  async ciudadExiste(id: number): Promise<boolean> {
    const [o] = await this.filas(
      sql`SELECT 1 AS x FROM ${t('c_ciudades_fe')} WHERE rowid = ${id} AND active = 1`,
    );
    return !!o;
  }

  async agrupacionIcaExiste(agrupacion: number): Promise<boolean> {
    const [o] = await this.filas(
      sql`SELECT 1 AS x FROM ${t('c_actividad_economica_ica')} WHERE agrupacion = ${agrupacion} LIMIT 1`,
    );
    return !!o;
  }

  /** Otro registro (distinto de `excepto`) con ese valor único; true si existe. */
  async repetido(
    tabla: TablaTributaria,
    condicion: SQL,
    excepto: number | null,
    ej: LegacyEjecutor | LegacyDb = this.db,
  ): Promise<boolean> {
    const [o] = await this.filas(
      sql`SELECT 1 AS x FROM ${t(tabla)} WHERE ${condicion}
          ${excepto === null ? sql`` : sql`AND rowid <> ${excepto}`} LIMIT 1`,
      ej,
    );
    return !!o;
  }

  /** Usos que impiden borrar: terceros con un CIIU, terceros con un ReteIVA, facturas con un ReteICA. */
  async usosCiiu(codigo: string): Promise<number> {
    const [o] = await this.filas(
      sql`SELECT (SELECT COUNT(*) FROM ${t('societe_ciiu')} WHERE codigo = ${codigo})
               + (SELECT COUNT(*) FROM ${t('societe')} WHERE ape = ${codigo}) AS n`,
    );
    return n(o?.n);
  }

  async usosReteiva(id: number): Promise<number> {
    const [o] = await this.filas(
      sql`SELECT COUNT(*) AS n FROM ${t('societe_extrafields')} WHERE fk_reteiva = ${id}`,
    );
    return n(o?.n);
  }

  async usosReteica(id: number): Promise<number> {
    const [o] = await this.filas(
      sql`SELECT COUNT(*) AS n FROM ${t('facture_extrafields')} WHERE fk_reteica_ciudad = ${id}`,
    );
    return n(o?.n);
  }

  async usosAgrupacionIca(agrupacion: number, excepto: number): Promise<number> {
    // La agrupación sigue existiendo si otra actividad la tiene.
    const [o] = await this.filas(
      sql`SELECT CASE WHEN EXISTS (SELECT 1 FROM ${t('c_actividad_economica_ica')}
                                   WHERE agrupacion = ${agrupacion} AND rowid <> ${excepto})
                      THEN 0
                      ELSE (SELECT COUNT(*) FROM ${t('c_reteica_ciudad')} WHERE agrupacion = ${agrupacion})
                 END AS n`,
    );
    return n(o?.n);
  }

  /** La fila tal cual (para la auditoría), o null. */
  async fila(
    tabla: TablaTributaria,
    id: number,
    ej: LegacyEjecutor | LegacyDb = this.db,
  ): Promise<Fila | null> {
    const [o] = await this.filas(sql`SELECT * FROM ${t(tabla)} WHERE rowid = ${id}`, ej);
    return o ?? null;
  }

  async nombreCuenta(codigo: string): Promise<string | null> {
    const [o] = await this.filas(
      sql`SELECT nombre FROM ${t('cuentas_contables')} WHERE codigo = ${codigo} LIMIT 1`,
    );
    return o ? texto(o.nombre) : null;
  }

  async nombreCiudad(id: number): Promise<string | null> {
    const [o] = await this.filas(
      sql`SELECT ciudad, depto FROM ${t('c_ciudades_fe')} WHERE rowid = ${id}`,
    );
    return o ? `${texto(o.ciudad)} (${texto(o.depto)})` : null;
  }

  // ── Escrituras ──────────────────────────────────────────────────────────────────────────

  async insertar(tx: LegacyEjecutor, tabla: TablaTributaria, valores: Record<string, unknown>) {
    const columnas = Object.keys(valores);
    const [r] = await tx.execute(
      sql`INSERT INTO ${t(tabla)} (${sql.raw(columnas.map((c) => `\`${c}\``).join(', '))})
          VALUES (${sql.join(
            columnas.map((c) => sql`${valores[c] as string | number | null}`),
            sql`, `,
          )})`,
    );
    return n((r as unknown as { insertId: number }).insertId);
  }

  async actualizar(
    tx: LegacyEjecutor,
    tabla: TablaTributaria,
    id: number,
    valores: Record<string, unknown>,
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t(tabla)} SET ${sql.join(
        Object.keys(valores).map(
          (c) => sql`${sql.raw(`\`${c}\``)} = ${valores[c] as string | number | null}`,
        ),
        sql`, `,
      )} WHERE rowid = ${id}`,
    );
  }

  async borrar(tx: LegacyEjecutor, tabla: TablaTributaria, id: number): Promise<void> {
    await tx.execute(sql`DELETE FROM ${t(tabla)} WHERE rowid = ${id}`);
  }

  /**
   * Auditoría de integros (integrosConfigTributariaIniciar): módulo config_tributaria, el
   * "documento" es la entidad y la tarjeta, la pestaña de integros_global_conf_tributaria.php.
   */
  async registrarAuditoria(
    tx: LegacyEjecutor,
    a: {
      entidad: number;
      idUsuario: number;
      ahora: string;
      card: string;
      cambios: CambioTributario[];
    },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES ('config_tributaria', ${a.card}, 'config_tributaria', ${a.entidad}, NULL, ${a.idUsuario},
        ${a.ahora}, ${JSON.stringify(a.cambios)})`);
  }
}
