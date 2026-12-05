import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown): number => Number(v ?? 0);
const s = (v: unknown): string | null =>
  v === null || v === undefined ? null : typeof v === 'string' ? v : `${v as number}`;

/** Fila de llx_integrospos_wompi_config (los secretos llegan cifrados con dolcrypt). */
export interface FilaWompi {
  rowid: number;
  fk_sucursal: number;
  ambiente: string;
  llave_publica: string | null;
  llave_privada: string | null;
  secreto_eventos: string | null;
  secreto_integridad: string | null;
  activo: number;
  modo_qr: string;
  qr_fijo: string | null;
  tolerancia_qr_fijo: number;
  impresion_modo: string;
  impresion_tamano_qr: number;
  impresion_lineas_arriba: number;
  impresion_lineas_final: number;
  impresion_mostrar_cliente: number;
  impresion_mostrar_total: number;
  impresion_texto_pie: string | null;
  /** ref de la sucursal (entrepot), para la auditoría. */
  sucursal_ref: string | null;
}

/** Columnas que se escriben (todas menos rowid, entity, fk_sucursal y fechas). */
export type DatosWompi = Omit<FilaWompi, 'rowid' | 'fk_sucursal' | 'sucursal_ref'>;

/** Wompi / NEQUI del POS (integrospos/admin/wompi.php). */
@Injectable()
export class WompiWebRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(ej: LegacyEjecutor | LegacyDb, consulta: ReturnType<typeof sql>) {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  private aFila(o: Fila): FilaWompi {
    return {
      rowid: n(o.rowid),
      fk_sucursal: n(o.fk_sucursal),
      ambiente: s(o.ambiente) ?? 'sandbox',
      llave_publica: s(o.llave_publica),
      llave_privada: s(o.llave_privada),
      secreto_eventos: s(o.secreto_eventos),
      secreto_integridad: s(o.secreto_integridad),
      activo: n(o.activo),
      modo_qr: s(o.modo_qr) ?? 'DINAMICO',
      qr_fijo: s(o.qr_fijo),
      tolerancia_qr_fijo: n(o.tolerancia_qr_fijo),
      impresion_modo: s(o.impresion_modo) ?? 'BOTON',
      impresion_tamano_qr: n(o.impresion_tamano_qr),
      impresion_lineas_arriba: n(o.impresion_lineas_arriba),
      impresion_lineas_final: n(o.impresion_lineas_final),
      impresion_mostrar_cliente: n(o.impresion_mostrar_cliente),
      impresion_mostrar_total: n(o.impresion_mostrar_total),
      impresion_texto_pie: s(o.impresion_texto_pie),
      sucursal_ref: s(o.sucursal_ref),
    };
  }

  /** Configuración de cada sucursal (0 = global) de la entidad. */
  async todas(entidad: number, ej: LegacyEjecutor | LegacyDb = this.db): Promise<FilaWompi[]> {
    const f = await this.filas(
      ej,
      sql`SELECT w.*, e.ref AS sucursal_ref FROM ${t('integrospos_wompi_config')} w
            LEFT JOIN ${t('entrepot')} e ON e.rowid = w.fk_sucursal
           WHERE w.entity = ${entidad} ORDER BY w.fk_sucursal`,
    );
    return f.map((o) => this.aFila(o));
  }

  /** La de una sucursal, bloqueada hasta el commit (null si no existe). */
  async deSucursal(
    tx: LegacyEjecutor,
    entidad: number,
    sucursal: number,
  ): Promise<FilaWompi | null> {
    await tx.execute(
      sql`SELECT rowid FROM ${t('integrospos_wompi_config')} WHERE entity = ${entidad} AND fk_sucursal = ${sucursal} FOR UPDATE`,
    );
    return (await this.todas(entidad, tx)).find((w) => w.fk_sucursal === sucursal) ?? null;
  }

  async guardar(
    tx: LegacyEjecutor,
    a: {
      entidad: number;
      sucursal: number;
      rowid: number | null;
      datos: DatosWompi;
      idUsuario: number;
    },
  ): Promise<void> {
    const d = a.datos;
    const valores = sql`ambiente = ${d.ambiente}, llave_publica = ${d.llave_publica},
      llave_privada = ${d.llave_privada}, secreto_eventos = ${d.secreto_eventos},
      secreto_integridad = ${d.secreto_integridad}, modo_qr = ${d.modo_qr},
      tolerancia_qr_fijo = ${d.tolerancia_qr_fijo}, impresion_modo = ${d.impresion_modo},
      impresion_tamano_qr = ${d.impresion_tamano_qr}, impresion_lineas_arriba = ${d.impresion_lineas_arriba},
      impresion_lineas_final = ${d.impresion_lineas_final},
      impresion_mostrar_cliente = ${d.impresion_mostrar_cliente},
      impresion_mostrar_total = ${d.impresion_mostrar_total}, impresion_texto_pie = ${d.impresion_texto_pie},
      qr_fijo = ${d.qr_fijo}, activo = ${d.activo}, fk_user_modif = ${a.idUsuario}`;
    if (a.rowid !== null) {
      await tx.execute(
        sql`UPDATE ${t('integrospos_wompi_config')} SET ${valores} WHERE rowid = ${a.rowid}`,
      );
    } else {
      await tx.execute(sql`INSERT INTO ${t('integrospos_wompi_config')}
        SET entity = ${a.entidad}, fk_sucursal = ${a.sucursal}, ${valores}`);
    }
  }

  /** Sucursales (almacenes raíz activos): "ref - lugar". */
  async sucursales(entidad: number): Promise<Array<{ id: number; nombre: string }>> {
    const f = await this.filas(
      this.db,
      sql`SELECT rowid, ref, lieu FROM ${t('entrepot')}
           WHERE fk_parent IS NULL AND entity = ${entidad} AND statut = 1 ORDER BY ref ASC`,
    );
    return f.map((o) => ({
      id: n(o.rowid),
      nombre: `${s(o.ref) ?? ''}${s(o.lieu) ? ` - ${s(o.lieu)}` : ''}`,
    }));
  }

  /**
   * Cuentas bancarias de los métodos de una pasarela (ref PREFIJO_… o las refs dadas), con sus
   * categorías y el medio de pago DIAN.
   */
  async metodosRegistrados(entidad: number, refs: string[], prefijo: 'WOMPI' | 'BOLD' = 'WOMPI') {
    const f = await this.filas(
      this.db,
      sql`SELECT b.rowid, b.ref, b.label, b.account_number, b.clos, e.medio_pago_dian,
                 (SELECT GROUP_CONCAT(c.label ORDER BY c.label SEPARATOR ', ')
                    FROM ${t('categorie_account')} ca JOIN ${t('categorie')} c ON c.rowid = ca.fk_categorie
                   WHERE ca.fk_account = b.rowid) AS categorias
            FROM ${t('bank_account')} b
            LEFT JOIN ${t('bank_account_extrafields')} e ON e.fk_object = b.rowid
           WHERE (b.ref LIKE ${`${prefijo}\\_%`} OR b.ref IN (${sql.join(
             refs.map((r) => sql`${r}`),
             sql`, `,
           )})) AND b.entity = ${entidad}
           ORDER BY b.ref`,
    );
    return f.map((o) => ({
      id: n(o.rowid),
      ref: s(o.ref) ?? '',
      nombre: s(o.label) ?? '',
      cuentaContable: s(o.account_number) ?? '',
      cerrada: n(o.clos) === 1,
      medioPagoDian: s(o.medio_pago_dian),
      categorias: s(o.categorias) ?? '',
    }));
  }
}
