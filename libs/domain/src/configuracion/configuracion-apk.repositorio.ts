import { Injectable } from '@nestjs/common';
import { ConsultasPdoLegado, PREFIJO_LEGADO as P } from '@erp/database';

type Fila = Record<string, unknown>;

/**
 * Lecturas de la configuración de la APK (integrosapk) para
 * configuracionUsuario: nombres APK_* de llx_const, métodos de pago (cuentas
 * bancarias por categoría) y almacenes activos. Modelo de lectura: toca
 * categorías, bancos y almacenes con las consultas de apipos.
 */
@Injectable()
export class ConfiguracionApkRepositorio {
  private tieneMedioPagoDian: boolean | undefined;

  constructor(private readonly consultas: ConsultasPdoLegado) {}

  /** Nombres distintos de constantes que empiezan por el prefijo (cualquier entidad). */
  async nombresConstantes(prefijo: string): Promise<string[]> {
    const patron = `${prefijo.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const filas = await this.consultas.filas(
      `SELECT DISTINCT name FROM ${P}const WHERE name LIKE ?`,
      [patron],
    );
    return filas.map((f) => String(f.name as string));
  }

  /** rowid de las categorías hijas (cualquier tipo) de esas categorías. */
  async hijasDe(ids: number[]): Promise<number[]> {
    if (ids.length === 0) return [];
    const filas = await this.consultas.filas(
      `SELECT rowid FROM ${P}categorie WHERE fk_parent IN (${ids.map(() => '?').join(', ')})`,
      ids,
    );
    return filas.map((f) => Number(f.rowid));
  }

  /** Cuentas bancarias de esas categorías, "LIQ" primero y luego por ref. */
  async cuentasDeCategorias(ids: number[]): Promise<Fila[]> {
    if (ids.length === 0) return [];
    this.tieneMedioPagoDian ??=
      (
        await this.consultas.filas(
          `SELECT 1 FROM information_schema.columns
            WHERE table_schema = DATABASE() AND table_name = ? AND column_name = 'medio_pago_dian'`,
          [`${P}bank_account_extrafields`],
        )
      ).length > 0;
    const dian = this.tieneMedioPagoDian
      ? `, (SELECT e.medio_pago_dian FROM ${P}bank_account_extrafields e WHERE e.fk_object = ba.rowid LIMIT 1) AS medio_pago_dian`
      : '';
    return this.consultas.filas(
      `SELECT ba.rowid, ba.ref, ba.label${dian}
         FROM ${P}bank_account ba
        WHERE EXISTS (SELECT 1 FROM ${P}categorie c
                        INNER JOIN ${P}categorie_account ca ON ca.fk_categorie = c.rowid
                       WHERE ca.fk_account = ba.rowid AND c.rowid IN (${ids.map(() => '?').join(', ')}))
        ORDER BY (ba.ref = 'LIQ') DESC, ba.ref ASC`,
      ids,
    );
  }

  almacenesActivos(): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT rowid, ref FROM ${P}entrepot WHERE statut = 1 ORDER BY ref ASC`,
    );
  }
}
