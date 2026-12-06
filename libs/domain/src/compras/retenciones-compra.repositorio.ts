import { Injectable } from '@nestjs/common';
import { type LegacyTx, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';
import type { Grupo, RetencionLinea } from './retenciones-compra.js';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);

async function filas(tx: LegacyTx, consulta: SQL): Promise<Fila[]> {
  const [r] = await tx.execute(consulta);
  return r as unknown as Fila[];
}

export interface FacturaRetenciones {
  tipo: number;
  /** fk_facture_source (la factura que corrige una nota crédito). */
  idOrigen: number | null;
  idProveedor: number;
  totalSinIva: string;
  totalIva: string;
  /** Extrafield ciiu_aplicado. */
  ciiu: string;
  /** Extrafield cuenta_cobro (tipo de documento 3 en las plantillas). */
  cuentaCobro: boolean;
  lineas: Array<{
    id: number;
    idProducto: number | null;
    totalSinIva: string;
    totalIva: string;
    totalConIva: string;
    regalo: boolean;
  }>;
}

export interface ProveedorRetenciones {
  clasificacion: number;
  ciudad: number;
  ciiuPrincipal: string;
  aplica: { retefuente: boolean; reteica: boolean; reteiva: boolean };
  conceptoReteiva: number | null;
  /** "ReteICA con tarifa de la ciudad del tercero". */
  reteicaCiudad: boolean;
}

/**
 * Lecturas y escrituras de las retenciones de una factura de proveedor (productos.lib.php y
 * movimientosContables.lib.php de integros): plantillas contables de los productos, conceptos de
 * reteIVA (llx_retenciones_conf), tarifas de ICA (c_codigos_ciiu, c_actividad_economica_ica,
 * c_reteica_ciudad), UVT y los extrafields de la factura y sus líneas.
 */
@Injectable()
export class RetencionesCompraRepositorio {
  async factura(tx: LegacyTx, id: number): Promise<FacturaRetenciones | null> {
    const [f] = await filas(
      tx,
      sql`SELECT f.type, f.fk_facture_source, f.fk_soc, f.total_ht, f.total_tva, fe.ciiu_aplicado, fe.cuenta_cobro
          FROM ${t('facture_fourn')} f
          LEFT JOIN ${t('facture_fourn_extrafields')} fe ON fe.fk_object = f.rowid
          WHERE f.rowid = ${id}`,
    );
    if (!f) return null;
    const lineas = await filas(
      tx,
      sql`SELECT d.rowid, d.fk_product, d.total_ht, d.tva, d.total_ttc, de.es_regalo
          FROM ${t('facture_fourn_det')} d
          LEFT JOIN ${t('facture_fourn_det_extrafields')} de ON de.fk_object = d.rowid
          WHERE d.fk_facture_fourn = ${id} ORDER BY d.rang, d.rowid`,
    );
    return {
      tipo: n(f.type),
      idOrigen: n(f.fk_facture_source) || null,
      idProveedor: n(f.fk_soc),
      totalSinIva: texto(f.total_ht) ?? '0',
      totalIva: texto(f.total_tva) ?? '0',
      ciiu: (texto(f.ciiu_aplicado) ?? '').trim(),
      cuentaCobro: n(f.cuenta_cobro) === 1,
      lineas: lineas.map((l) => ({
        id: n(l.rowid),
        idProducto: n(l.fk_product) || null,
        totalSinIva: texto(l.total_ht) ?? '0',
        totalIva: texto(l.tva) ?? '0',
        totalConIva: texto(l.total_ttc) ?? '0',
        regalo: n(l.es_regalo) === 1,
      })),
    };
  }

  /** validarRetenciones de integros: qué retenciones practicó la factura de origen (valor > 0). */
  async retencionesOrigen(
    tx: LegacyTx,
    id: number,
  ): Promise<{ retefuente: boolean; reteiva: boolean; reteica: boolean }> {
    const [f] = await filas(
      tx,
      sql`SELECT retefuente, reteiva, reteica FROM ${t('facture_fourn_extrafields')}
          WHERE fk_object = ${id}`,
    );
    return {
      retefuente: Number(f?.retefuente ?? 0) > 0,
      reteiva: Number(f?.reteiva ?? 0) > 0,
      reteica: Number(f?.reteica ?? 0) > 0,
    };
  }

  async proveedor(tx: LegacyTx, id: number): Promise<ProveedorRetenciones | null> {
    const [s] = await filas(
      tx,
      sql`SELECT s.town, s.ape, se.* FROM ${t('societe')} s
          LEFT JOIN ${t('societe_extrafields')} se ON se.fk_object = s.rowid
          WHERE s.rowid = ${id}`,
    );
    if (!s) return null;
    return {
      clasificacion: Math.trunc(n(s.clasificacion_tributaria)),
      ciudad: Math.trunc(Number(texto(s.town) ?? 0)) || 0,
      ciiuPrincipal: (texto(s.ape) ?? '').trim(),
      aplica: {
        retefuente: !['', '0'].includes(texto(s.retefuente) ?? ''),
        reteica: !['', '0'].includes(texto(s.reteica) ?? ''),
        reteiva: !['', '0'].includes(texto(s.reteiva) ?? ''),
      },
      conceptoReteiva: n(s.fk_reteiva) || null,
      reteicaCiudad: !['', '0'].includes(texto(s.reteica_ciudad_tercero) ?? ''),
    };
  }

  /**
   * getMovimientosContablesProducto: grupos de cuenta de la plantilla de cada producto para el
   * tipo de documento y la clasificación del proveedor, en el orden de las líneas.
   */
  async gruposPorProducto(
    tx: LegacyTx,
    productos: number[],
    tipoDoc: number,
    clasificacion: number,
  ): Promise<Array<{ producto: number; grupo: number }>> {
    if (productos.length === 0) return [];
    const r = await filas(
      tx,
      sql`SELECT p.rowid AS producto, COALESCE(plc.fk_grupo_cuenta_override, cc.fk_grupo_cuenta) AS grupo
          FROM ${t('integros_plantillas_contables_cuentas')} plc
          JOIN ${t('cuentas_contables')} cc ON cc.codigo = plc.cuenta
          JOIN ${t('product_extrafields')} pe ON pe.fk_plantilla_contable = plc.fk_plantilla
          JOIN ${t('product')} p ON p.rowid = pe.fk_object
          WHERE p.rowid IN (${sql.join(
            productos.map((p) => sql`${p}`),
            sql`, `,
          )}) AND plc.tipo_doc = ${tipoDoc} AND plc.tipo_contribuyente = ${clasificacion}
          ORDER BY plc.rowid`,
    );
    return r.map((f) => ({ producto: n(f.producto), grupo: n(f.grupo) }));
  }

  /** getGruposCuentaExcluidos de compras. */
  async gruposExcluidos(
    tx: LegacyTx,
    entidad: number,
    clasifEmpresa: number,
    clasifProveedor: number,
  ): Promise<Set<number>> {
    const r = await filas(
      tx,
      sql`SELECT DISTINCT fk_grupo_cuenta FROM ${t('integros_exclusiones_grupo_cuenta')}
          WHERE entity = ${entidad} AND active = 1 AND aplica_compra = 1
            AND ((ambito = 'empresa' AND fk_clasificacion_tributaria = ${clasifEmpresa})
              OR (ambito = 'tercero' AND fk_clasificacion_tributaria = ${clasifProveedor}))`,
    );
    return new Set(r.map((f) => n(f.fk_grupo_cuenta)));
  }

  /** getPrecioUVT: el del año más reciente activo (null: no hay). */
  async uvt(tx: LegacyTx): Promise<string | null> {
    const [u] = await filas(
      tx,
      sql`SELECT valor FROM ${t('c_uvt')} WHERE active = 1 ORDER BY anio DESC LIMIT 1`,
    );
    return u ? String(Math.trunc(n(u.valor))) : null;
  }

  /** Cuenta de retefuente (grupo 11) de la plantilla del producto: la última fila. */
  async cuentaRetefuente(
    tx: LegacyTx,
    producto: number,
    tipoDoc: number,
    clasificacion: number,
  ): Promise<{ codigo: string; porcentaje: string; base: string } | null> {
    const [c] = await filas(
      tx,
      sql`SELECT cc.codigo, cc.porcentaje, cc.base
          FROM ${t('product_extrafields')} pe
          INNER JOIN ${t('integros_plantillas_contables_cuentas')} pcc ON pcc.fk_plantilla = pe.fk_plantilla_contable
            AND pcc.tipo_doc = ${String(tipoDoc)} AND pcc.tipo_contribuyente = ${String(clasificacion)}
          INNER JOIN ${t('cuentas_contables')} cc ON cc.codigo = pcc.cuenta
            AND COALESCE(pcc.fk_grupo_cuenta_override, cc.fk_grupo_cuenta) = 11
          WHERE pe.fk_object = ${producto} ORDER BY pcc.rowid DESC LIMIT 1`,
    );
    if (!c) return null;
    return {
      codigo: texto(c.codigo) ?? '',
      porcentaje: texto(c.porcentaje) ?? '0',
      base: texto(c.base) ?? '0',
    };
  }

  /** Base (UVT) y tarifa (%) de retención de compra del producto (modo "producto"). */
  async retencionDeProducto(
    tx: LegacyTx,
    producto: number,
  ): Promise<{ base: string | null; tarifa: string | null }> {
    const [p] = await filas(
      tx,
      sql`SELECT pe.base_retencion_compra AS base, pe.tarifa_retencion_compra AS tarifa
          FROM ${t('product_extrafields')} pe INNER JOIN ${t('product')} p ON p.rowid = pe.fk_object
          WHERE pe.fk_object = ${producto}`,
    );
    return { base: texto(p?.base), tarifa: texto(p?.tarifa) };
  }

  async conceptoReteiva(
    tx: LegacyTx,
    id: number,
  ): Promise<{ porcentaje: string; baseUvt: string } | null> {
    const [c] = await filas(
      tx,
      sql`SELECT porcentaje, base_uvt FROM ${t('retenciones_conf')} WHERE rowid = ${id} AND tipo = 2`,
    );
    return c ? { porcentaje: texto(c.porcentaje) ?? '0', baseUvt: texto(c.base_uvt) ?? '0' } : null;
  }

  /** Actividad de ICA del código CIIU (c_codigos_ciiu → c_actividad_economica_ica). */
  async actividadIca(
    tx: LegacyTx,
    ciiu: string,
  ): Promise<{
    id: number;
    agrupacion: number;
    tarifa: string;
    cuentaVenta: string | null;
    base: string;
  } | null> {
    const [a] = await filas(
      tx,
      sql`SELECT aei.rowid, aei.agrupacion, aei.tarifa, aei.cuenta_contable, aei.base_imponible
          FROM ${t('c_codigos_ciiu')} cc
          INNER JOIN ${t('c_actividad_economica_ica')} aei ON aei.agrupacion = cc.agrupacion
          WHERE cc.codigo = ${ciiu} LIMIT 1`,
    );
    if (!a) return null;
    return {
      id: n(a.rowid),
      agrupacion: n(a.agrupacion),
      tarifa: texto(a.tarifa) ?? '0',
      cuentaVenta: texto(a.cuenta_contable),
      base: texto(a.base_imponible) ?? '0',
    };
  }

  /** getRetencionIcaCiudad: la de la agrupación o la comodín (agrupación 0). */
  async tarifaIcaCiudad(
    tx: LegacyTx,
    ciudad: number,
    agrupacion: number,
  ): Promise<{ id: number; tarifa: string; base: string | null } | null> {
    try {
      const [c] = await filas(
        tx,
        sql`SELECT rowid, tarifa, base_imponible FROM ${t('c_reteica_ciudad')}
            WHERE active = 1 AND fk_ciudad = ${ciudad} AND agrupacion IN (${agrupacion}, 0)
            ORDER BY agrupacion DESC LIMIT 1`,
      );
      return c
        ? { id: n(c.rowid), tarifa: texto(c.tarifa) ?? '0', base: texto(c.base_imponible) }
        : null;
    } catch {
      // La tabla no existe si el módulo no se ha reinicializado: se calcula como siempre.
      return null;
    }
  }

  /**
   * Deja las retenciones calculadas: borrarRetencionAplicada (todo en 0, sin cuentas), las de cada
   * línea (con su fila de extrafields, integrosAsegurarFilaExtrafields), la cabecera y el total con
   * IVA neto (setRetencionesATotalFactura).
   */
  async guardar(
    tx: LegacyTx,
    id: number,
    r: {
      lineas: Map<number, RetencionLinea>;
      cabecera: {
        retefuente: string;
        reteiva: string;
        reteica: string;
        reteicaCiudad: number | null | undefined;
      };
      totalConIva: string;
      /** Grupos que corrieron: solo esos escriben su total en la cabecera. */
      calculados: Set<Grupo>;
    },
  ): Promise<void> {
    await tx.execute(sql`
      UPDATE ${t('facture_fourn_extrafields')} SET reteiva = 0, reteica = 0, retefuente = 0
      WHERE fk_object = ${id}`);
    await tx.execute(sql`
      UPDATE ${t('facture_fourn_det')} fd
      INNER JOIN ${t('facture_fourn_det_extrafields')} fde ON fd.rowid = fde.fk_object
      SET fde.retefuente = 0, fde.ica = 0, fde.reteiva = 0, fde.ventilation_retefuente = NULL,
          fde.ventilation_reteica = NULL, fde.ventilation_reteiva = NULL
      WHERE fd.fk_facture_fourn = ${id}`);
    for (const [linea, v] of r.lineas) {
      const sets: SQL[] = [];
      if (v.cuentaRetefuente !== null) {
        sets.push(
          sql`retefuente = ${v.retefuente}, ventilation_retefuente = ${v.cuentaRetefuente}`,
        );
      }
      if (v.actividadIca !== null)
        sets.push(sql`ica = ${v.ica}, ventilation_reteica = ${v.actividadIca}`);
      if (v.conceptoReteiva !== null) {
        sets.push(sql`reteiva = ${v.reteiva}, ventilation_reteiva = ${v.conceptoReteiva}`);
      }
      if (sets.length === 0) continue;
      await this.asegurarFila(tx, 'facture_fourn_det_extrafields', linea);
      await tx.execute(sql`
        UPDATE ${t('facture_fourn_det_extrafields')} SET ${sql.join(sets, sql`, `)}
        WHERE fk_object = ${linea}`);
    }
    const sets: SQL[] = [];
    if (r.calculados.has(11)) sets.push(sql`retefuente = ${r.cabecera.retefuente}`);
    if (r.calculados.has(9)) {
      sets.push(sql`reteica = ${r.cabecera.reteica}`);
      // updateReteicaCiudadFactura: solo si el extrafield ya existe.
      const [col] = await filas(
        tx,
        sql`SHOW COLUMNS FROM ${t('facture_fourn_extrafields')} LIKE 'fk_reteica_ciudad'`,
      );
      if (col) sets.push(sql`fk_reteica_ciudad = ${r.cabecera.reteicaCiudad ?? null}`);
    }
    if (r.calculados.has(10)) sets.push(sql`reteiva = ${r.cabecera.reteiva}`);
    if (sets.length > 0) {
      await this.asegurarFila(tx, 'facture_fourn_extrafields', id);
      await tx.execute(sql`
        UPDATE ${t('facture_fourn_extrafields')} SET ${sql.join(sets, sql`, `)} WHERE fk_object = ${id}`);
    }
    await tx.execute(
      sql`UPDATE ${t('facture_fourn')} SET total_ttc = ${r.totalConIva} WHERE rowid = ${id}`,
    );
  }

  private async asegurarFila(
    tx: LegacyTx,
    tabla: 'facture_fourn_extrafields' | 'facture_fourn_det_extrafields',
    id: number,
  ): Promise<void> {
    const [f] = await filas(tx, sql`SELECT rowid FROM ${t(tabla)} WHERE fk_object = ${id} LIMIT 1`);
    if (!f) await tx.execute(sql`INSERT INTO ${t(tabla)} (fk_object) VALUES (${id})`);
  }
}
