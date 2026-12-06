import { Injectable } from '@nestjs/common';
import { ConsultasPdoLegado, PREFIJO_LEGADO as P } from '@erp/database';
import {
  armarJsonDocumentoSoporte,
  type OpcionesJsonDocumentoSoporte,
} from './documento-soporte-json.js';
import { armarJsonNotaCreditoDian } from './venta-pos-json-dian-nc.js';
import { armarJsonFacturaDian } from './venta-pos-json-dian.js';

type Fila = Record<string, unknown>;

/** Tablas de transacciones DIAN: factura electrónica y documento equivalente POS. */
export const TABLAS_TRANSACCION_DIAN = [
  'facturacione_config_factura_transaccion_dian',
  'facturacione_config_factura_pos_transaccion_dian',
] as const;
export type TablaTransaccionDian = (typeof TABLAS_TRANSACCION_DIAN)[number];

const marcadores = (n: number) => Array.from({ length: n }, () => '?').join(', ');

/** Transacciones DIAN (JSON del documento, CUFE) y sus procedimientos. */
@Injectable()
export class TransaccionesDianRepositorio {
  constructor(private readonly consultas: ConsultasPdoLegado) {}

  /**
   * JSON DIAN de una factura o nota crédito (antes CALL sp_pos_dian_armar_json_factura / _nc),
   * en TypeScript (venta-pos-json-dian*.ts), con el mismo candado por factura y la misma fila
   * de respuesta: {status, message, cufe | cude, qr}.
   *
   * Corrige el procedimiento: las escrituras (transacción DIAN, resolución, nota de facturación)
   * van en una transacción; antes quedaban sueltas.
   */
  armarJson(idFactura: number, notaCredito: boolean, regenerarCufe: boolean): Promise<Fila> {
    return this.consultas.sesion(async (s) => {
      await s.bloquear(`dian-json:${idFactura}`, 15);
      await s.iniciar();
      const [status, message, clave, qr] = notaCredito
        ? await armarJsonNotaCreditoDian(s, idFactura, regenerarCufe ? 1 : 0)
        : await armarJsonFacturaDian(s, idFactura, regenerarCufe ? 1 : 0);
      await s.confirmar();
      return { status, message, [notaCredito ? 'cude' : 'cufe']: clave, qr };
    });
  }

  /**
   * JSON DIAN del documento soporte o de su nota de ajuste (antes CALL
   * sp_pos_dian_armar_json_cuenta_cobro_interna / _nc_), con candado por documento y sus
   * escrituras en una transacción.
   */
  armarJsonDocumentoSoporte(
    idFactura: number,
    opciones: OpcionesJsonDocumentoSoporte,
  ): Promise<{ status: number; message: string; cude: string | null; qr: string | null }> {
    return this.consultas.sesion(async (s) => {
      await s.bloquear(`dian-json-ds:${idFactura}`, 15);
      await s.iniciar();
      // Al rearmarlo (reenvío), la resolución con que se numeró: la de su consecutivo.
      let idResolucion = opciones.idResolucion ?? null;
      if (idResolucion === null) {
        const [v] = await s.filas(
          `SELECT fk_config_resolution AS r FROM ${P}facturacione_resolucion_cuenta_cobro_dian
            WHERE fk_facture = ? ORDER BY rowid DESC LIMIT 1`,
          [idFactura],
        );
        idResolucion = v?.r === null || v?.r === undefined ? null : Number(v.r);
      }
      const [status, message, cude, qr] = await armarJsonDocumentoSoporte(s, idFactura, {
        ...opciones,
        idResolucion,
      });
      await s.confirmar();
      return { status, message, cude, qr };
    });
  }

  async tiposDeFacturas(ids: number[]): Promise<Map<number, number>> {
    if (ids.length === 0) return new Map();
    const filas = await this.consultas.filas(
      `SELECT rowid, type FROM ${P}facture WHERE rowid IN (${marcadores(ids.length)})`,
      ids,
    );
    return new Map(filas.map((f) => [Number(f.rowid), Number(f.type)]));
  }

  /** Cierra (estado 1) las pendientes que la DIAN rechazó por "Documento procesado anteriormente". */
  async cerrarProcesadasAnteriormente(
    tabla: TablaTransaccionDian,
    desde: string | null,
  ): Promise<void> {
    await this.consultas.filas(
      `UPDATE ${P}${tabla} SET estado = 1
       WHERE estado = 0 AND response_dian LIKE '%90, Rechazo: Documento procesado anteriormente%'
       ${desde !== null ? 'AND date_creation >= ?' : ''}`,
      desde !== null ? [desde] : [],
    );
  }

  pendientes(tabla: TablaTransaccionDian, desde: string | null): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT rowid, fk_factura FROM ${P}${tabla} WHERE estado IN (0)
       ${desde !== null ? 'AND date_creation >= ?' : ''} ORDER BY rowid`,
      desde !== null ? [desde] : [],
    );
  }

  /** Filas con json_dian: de una factura, o hasta 100 sin validar (validado NULL). */
  conJson(tabla: TablaTransaccionDian, idFactura: number): Promise<Fila[]> {
    return this.consultas.filas(
      `SELECT rowid, fk_factura, json_dian FROM ${P}${tabla}
       WHERE json_dian IS NOT NULL AND json_dian != ''
       ${idFactura > 0 ? 'AND fk_factura = ?' : 'AND validado IS NULL ORDER BY rowid LIMIT 100'}`,
      idFactura > 0 ? [idFactura] : [],
    );
  }

  async marcarValidado(
    tabla: TablaTransaccionDian,
    rowid: number,
    validado: 1 | -1,
    json?: string,
  ) {
    await this.consultas.filas(
      json === undefined
        ? `UPDATE ${P}${tabla} SET validado = ? WHERE rowid = ?`
        : `UPDATE ${P}${tabla} SET validado = ?, json_dian = ? WHERE rowid = ?`,
      json === undefined ? [validado, rowid] : [validado, json, rowid],
    );
  }

  /** label del producto con esa ref (el primero), o null. */
  async etiquetaPorRef(ref: string): Promise<unknown> {
    const [f] = await this.consultas.filas(`SELECT label FROM ${P}product WHERE ref = ? LIMIT 1`, [
      ref,
    ]);
    return f?.label ?? null;
  }
}
