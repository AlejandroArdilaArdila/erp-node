import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const n = (v: unknown): number => Number(v ?? 0);
const s = (v: unknown): string | null =>
  v === null || v === undefined ? null : typeof v === 'string' ? v : `${v as number}`;

/** Fila de llx_integrospos_bold_config (las llaves secretas llegan cifradas con dolcrypt). */
export interface FilaBold {
  rowid: number;
  fk_sucursal: number;
  ambiente: string;
  llave_identidad_datafono: string | null;
  llave_secreta_datafono: string | null;
  llave_identidad_boton: string | null;
  llave_secreta_boton: string | null;
  llave_identidad_pagos: string | null;
  llave_secreta_pagos: string | null;
  user_email: string | null;
  terminal_model: string | null;
  terminal_serial: string | null;
  metodo_pago: string;
  impresion_modo: string;
  impresion_tamano_qr: number;
  impresion_lineas_arriba: number;
  impresion_lineas_final: number;
  impresion_mostrar_cliente: number;
  impresion_mostrar_total: number;
  impresion_texto_pie: string | null;
  activo: number;
  sucursal_ref: string | null;
}
export type DatosBold = Omit<FilaBold, 'rowid' | 'fk_sucursal' | 'sucursal_ref'>;

/** Bold del POS (integrospos/admin/bold.php). */
@Injectable()
export class BoldWebRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(ej: LegacyEjecutor | LegacyDb, consulta: ReturnType<typeof sql>) {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  async todas(entidad: number, ej: LegacyEjecutor | LegacyDb = this.db): Promise<FilaBold[]> {
    const f = await this.filas(
      ej,
      sql`SELECT b.*, e.ref AS sucursal_ref FROM ${t('integrospos_bold_config')} b
            LEFT JOIN ${t('entrepot')} e ON e.rowid = b.fk_sucursal
           WHERE b.entity = ${entidad} ORDER BY b.fk_sucursal`,
    );
    return f.map((o) => ({
      rowid: n(o.rowid),
      fk_sucursal: n(o.fk_sucursal),
      ambiente: s(o.ambiente) ?? 'pruebas',
      llave_identidad_datafono: s(o.llave_identidad_datafono),
      llave_secreta_datafono: s(o.llave_secreta_datafono),
      llave_identidad_boton: s(o.llave_identidad_boton),
      llave_secreta_boton: s(o.llave_secreta_boton),
      llave_identidad_pagos: s(o.llave_identidad_pagos),
      llave_secreta_pagos: s(o.llave_secreta_pagos),
      user_email: s(o.user_email),
      terminal_model: s(o.terminal_model),
      terminal_serial: s(o.terminal_serial),
      metodo_pago: s(o.metodo_pago) ?? '',
      impresion_modo: s(o.impresion_modo) ?? 'BOTON',
      impresion_tamano_qr: n(o.impresion_tamano_qr),
      impresion_lineas_arriba: n(o.impresion_lineas_arriba),
      impresion_lineas_final: n(o.impresion_lineas_final),
      impresion_mostrar_cliente: n(o.impresion_mostrar_cliente),
      impresion_mostrar_total: n(o.impresion_mostrar_total),
      impresion_texto_pie: s(o.impresion_texto_pie),
      activo: n(o.activo),
      sucursal_ref: s(o.sucursal_ref),
    }));
  }

  /** La de una sucursal, bloqueada hasta el commit (null si no existe). */
  async deSucursal(
    tx: LegacyEjecutor,
    entidad: number,
    sucursal: number,
  ): Promise<FilaBold | null> {
    await tx.execute(
      sql`SELECT rowid FROM ${t('integrospos_bold_config')} WHERE entity = ${entidad} AND fk_sucursal = ${sucursal} FOR UPDATE`,
    );
    return (await this.todas(entidad, tx)).find((b) => b.fk_sucursal === sucursal) ?? null;
  }

  /** Sin bloqueo (para consultar los datáfonos con la llave guardada). */
  async leer(entidad: number, sucursal: number): Promise<FilaBold | null> {
    return (await this.todas(entidad)).find((b) => b.fk_sucursal === sucursal) ?? null;
  }

  async guardar(
    tx: LegacyEjecutor,
    a: {
      entidad: number;
      sucursal: number;
      rowid: number | null;
      datos: DatosBold;
      idUsuario: number;
    },
  ): Promise<void> {
    const d = a.datos;
    const valores = sql`ambiente = ${d.ambiente},
      llave_identidad_datafono = ${d.llave_identidad_datafono}, llave_secreta_datafono = ${d.llave_secreta_datafono},
      llave_identidad_boton = ${d.llave_identidad_boton}, llave_secreta_boton = ${d.llave_secreta_boton},
      llave_identidad_pagos = ${d.llave_identidad_pagos}, llave_secreta_pagos = ${d.llave_secreta_pagos},
      user_email = ${d.user_email}, terminal_model = ${d.terminal_model}, terminal_serial = ${d.terminal_serial},
      impresion_modo = ${d.impresion_modo}, impresion_tamano_qr = ${d.impresion_tamano_qr},
      impresion_lineas_arriba = ${d.impresion_lineas_arriba}, impresion_lineas_final = ${d.impresion_lineas_final},
      impresion_mostrar_cliente = ${d.impresion_mostrar_cliente},
      impresion_mostrar_total = ${d.impresion_mostrar_total}, impresion_texto_pie = ${d.impresion_texto_pie},
      metodo_pago = ${d.metodo_pago}, activo = ${d.activo}, fk_user_modif = ${a.idUsuario}`;
    if (a.rowid !== null) {
      await tx.execute(
        sql`UPDATE ${t('integrospos_bold_config')} SET ${valores} WHERE rowid = ${a.rowid}`,
      );
    } else {
      await tx.execute(sql`INSERT INTO ${t('integrospos_bold_config')}
        SET entity = ${a.entidad}, fk_sucursal = ${a.sucursal}, ${valores}`);
    }
  }
}
