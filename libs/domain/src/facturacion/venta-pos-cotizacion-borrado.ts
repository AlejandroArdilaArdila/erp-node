import type { SesionLegado } from '@erp/database';
import { conIntercalacionDeLaBase, ent, txt, uno } from './venta-pos-json-dian.js';
import { recalcularTotales } from './venta-pos-nota-credito.js';
import { registrarEventoFactura } from './venta-pos-pasos.js';

/**
 * Borrado en cotizaciones (borradores del POS) en TypeScript (etapa 13): port de
 * sp_pos_cotizacion_eliminar_factura(_interna) y sp_pos_cotizacion_eliminar_item, con las mismas
 * sentencias y mensajes. Devuelven la misma fila que el SELECT de los procedimientos.
 *
 * No se copia la tabla temporal tmp_ordenes_vinculadas del procedimiento: la crea y la borra
 * sin usarla.
 */

/** Errores SQL: se deshace y se lanza (los procedimientos no los atrapaban). */
async function enTransaccion<T>(s: SesionLegado, trabajo: () => Promise<T>): Promise<T> {
  await s.iniciar();
  try {
    const r = await trabajo();
    await s.confirmar();
    return r;
  } catch (error) {
    await s.deshacer();
    throw error;
  }
}

/** sp_pos_cotizacion_eliminar_factura(p_id_factura) → {status, message}. */
export function eliminarCotizacion(
  s: SesionLegado,
  idFactura: unknown,
): Promise<{ status: number; message: string | null }> {
  return conIntercalacionDeLaBase(s, async () => {
    const [p] = await s.filas('SELECT CAST(? AS SIGNED) AS id', [idFactura]);
    const id = ent(p?.id);
    const f = await uno(
      s,
      "SELECT fk_statut, SUBSTRING(ref, 2, 4) <> 'PROV' AS no_prov FROM llx_facture WHERE rowid = ?",
      [id],
    );
    if (!f || f.fk_statut === null) {
      return { status: 0, message: id === null ? null : `Factura no encontrada [${id}]` };
    }
    if (ent(f.fk_statut) !== 0) {
      return { status: 0, message: 'Solo se pueden eliminar facturas en borrador' };
    }
    // SUBSTRING de un ref NULL da NULL y el procedimiento sigue (no es "<> 'PROV'").
    if (Number(f.no_prov) === 1) {
      return { status: 2, message: 'La factura no puede eliminarse en su estado actual' };
    }
    await enTransaccion(s, async () => {
      await s.ejecutar(
        'UPDATE llx_integros_remision SET fk_statut = 1, fk_facture = NULL WHERE fk_facture = ?',
        [id],
      );
      await s.ejecutar(
        `UPDATE llx_societe_remise_except SET fk_facture_line = NULL
          WHERE fk_facture_line IN (SELECT rowid FROM llx_facturedet WHERE fk_facture = ?)`,
        [id],
      );
      await s.ejecutar(
        'DELETE FROM llx_societe_remise_except WHERE fk_facture_source = ? AND fk_facture_line IS NULL',
        [id],
      );
      await s.ejecutar(
        `DELETE FROM llx_element_element
          WHERE (fk_source = ? AND sourcetype = 'facture') OR (fk_target = ? AND targettype = 'facture')`,
        [id, id],
      );
      await s.ejecutar(
        'DELETE FROM llx_facturedet_extrafields WHERE fk_object IN (SELECT rowid FROM llx_facturedet WHERE fk_facture = ?)',
        [id],
      );
      await s.ejecutar('DELETE FROM llx_facturedet WHERE fk_facture = ?', [id]);
      await s.ejecutar('DELETE FROM llx_facture_extrafields WHERE fk_object = ?', [id]);
      await s.ejecutar('DELETE FROM llx_facture WHERE rowid = ?', [id]);
      await s.ejecutar(
        'UPDATE llx_commandedet_extrafields SET status = 0, fk_facture = NULL WHERE fk_facture = ?',
        [id],
      );
    });
    return { status: 1, message: 'Factura eliminada correctamente' };
  });
}

/**
 * sp_pos_cotizacion_eliminar_item(p_fk_facture, p_ref_local, p_fk_product, p_fk_user)
 * → {fk_facture, status, message}.
 */
export function eliminarItemCotizacion(
  s: SesionLegado,
  fkFacture: unknown,
  refLocal: unknown,
  producto: unknown,
  usuario: unknown,
): Promise<{ fk_facture: number | null; status: number; message: string | null }> {
  return conIntercalacionDeLaBase(s, async () => {
    const [p] = await s.filas(
      'SELECT CAST(? AS SIGNED) AS f, CAST(? AS CHAR(50)) AS r, CAST(? AS SIGNED) AS prod, CAST(? AS SIGNED) AS u',
      [fkFacture, refLocal, producto, usuario],
    );
    let id = ent(p?.f);
    const ref = txt(p?.r);
    const prod = ent(p?.prod);
    if ((id ?? 0) === 0 && (ref ?? '') !== '') {
      const f = await uno(
        s,
        `SELECT fe.fk_object FROM llx_facture_extrafields fe INNER JOIN llx_facture f ON f.rowid = fe.fk_object
          WHERE fe.ref_local = ? AND f.fk_statut = 0 LIMIT 1`,
        [ref],
      );
      // SELECT … INTO sin filas conserva el valor anterior (0 sigue siendo 0, no NULL).
      if (f) id = ent(f.fk_object);
      if (id === null) {
        return { fk_facture: 0, status: 1, message: 'Línea eliminada correctamente' };
      }
    }
    const f = await uno(s, 'SELECT fk_statut FROM llx_facture WHERE rowid = ?', [id]);
    if (!f || f.fk_statut === null) {
      return { fk_facture: id, status: 2, message: 'Factura no encontrada' };
    }
    if (ent(f.fk_statut) !== 0) {
      return {
        fk_facture: id,
        status: 2,
        message: 'Solo se pueden eliminar líneas de facturas en borrador',
      };
    }
    const l = await uno(
      s,
      'SELECT rowid FROM llx_facturedet WHERE fk_facture = ? AND fk_product = ? LIMIT 1',
      [id, prod],
    );
    if (!l) return { fk_facture: id, status: 1, message: 'Línea eliminada correctamente' };
    try {
      await enTransaccion(s, async () => {
        await s.ejecutar(
          'UPDATE llx_societe_remise_except SET fk_facture_line = NULL WHERE fk_facture_line = ?',
          [l.rowid],
        );
        await s.ejecutar('DELETE FROM llx_facturedet_extrafields WHERE fk_object = ?', [l.rowid]);
        await s.ejecutar('DELETE FROM llx_facturedet WHERE rowid = ?', [l.rowid]);
        const fa = await uno(s, 'SELECT ref, fk_soc FROM llx_facture WHERE rowid = ?', [id]);
        await registrarEventoFactura(s, {
          idFactura: id,
          socid: fa ? fa.fk_soc : null,
          usuario: p?.u,
          typeCode: 'AC_OTH',
          code: 'AC_OTH',
          // CONCAT de MySQL: sin producto la etiqueta es NULL.
          label: (prod === null
            ? null
            : `Línea eliminada en factura ${(fa ? txt(fa.ref) : null) ?? ''} (producto ${prod})`) as string,
          note: null,
        });
        await s.ejecutar('SET @rn = 0');
        await s.ejecutar(
          'UPDATE llx_facturedet SET rang = (@rn := @rn + 1) WHERE fk_facture = ? ORDER BY rang',
          [id],
        );
        await recalcularTotales(s, id as number);
      });
    } catch (error) {
      // EXIT HANDLER del procedimiento: ROLLBACK y status 2 con el error.
      const e = error as { sqlState?: string; sqlMessage?: string };
      if (e?.sqlState === undefined) throw error;
      return {
        fk_facture: id,
        status: 2,
        message: `Error SQL [${e.sqlState}]: ${e.sqlMessage ?? ''}`.slice(0, 255),
      };
    }
    return { fk_facture: id, status: 1, message: 'Línea eliminada correctamente' };
  });
}
