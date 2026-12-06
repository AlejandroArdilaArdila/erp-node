import { Injectable } from '@nestjs/common';
import type { SesionLegado } from '@erp/database';
import { phpJsonEncode } from '@erp/shared';
import {
  TABLAS_TRANSACCION_DIAN,
  type TablaTransaccionDian,
  type TransaccionDian,
} from './envio-dian.repositorio.js';

/**
 * Tabla de control de la cola de envío a la DIAN (`llx_erp_envio_dian`,
 * sql/2026-11-30_cola-dian.sql). Los documentos siguen siendo las transacciones de
 * Dolibarr con estado < 0; aquí solo se lleva la cuenta de los reintentos.
 * Todo corre en la sesión de la cola (la que tiene los candados).
 */

/** Candidato: transacción pendiente y el estado de su control (si ya se intentó). */
export interface CandidatoDian extends TransaccionDian {
  /** null si nunca se intentó; 0 reintentar; 1 terminado (Dolibarr lo volvió a dejar pendiente). */
  controlEstado: number | null;
  controlIntentos: number;
}

/** Minutos de gracia desde que se crea la transacción (la venta puede estar terminando su JSON). */
export const GRACIA_MINUTOS = 1;

const txt = (v: unknown): string | null =>
  v === null || v === undefined
    ? null
    : typeof v === 'string'
      ? v
      : typeof v === 'number' || typeof v === 'bigint'
        ? String(v)
        : null;

@Injectable()
export class ColaDianRepositorio {
  /**
   * Pendientes (estado < 0) cuyo turno llegó: nunca intentados, ya terminados que Dolibarr
   * volvió a dejar pendientes (reenvío manual) o con el próximo intento vencido. Los fallidos
   * (estado 2) esperan revisión. En el orden de Dolibarr (date_creation), hasta `limite`.
   * Con `desde` (DIAN_ENVIO_DESDE), solo los creados desde esa fecha.
   */
  async candidatos(
    s: SesionLegado,
    limite: number,
    desde: string | null = null,
  ): Promise<CandidatoDian[]> {
    const out: CandidatoDian[] = [];
    for (const tabla of TABLAS_TRANSACCION_DIAN) {
      if (out.length >= limite) break;
      const filas = await s.filas(
        `SELECT t.rowid, t.type_code, t.id_dian, t.fk_factura, c.estado AS c_estado, c.intentos AS c_intentos
           FROM ${tabla} t
           LEFT JOIN llx_erp_envio_dian c ON c.tabla = ? AND c.fk_transaccion = t.rowid
          WHERE t.estado < 0 AND t.date_creation <= NOW() - INTERVAL ${GRACIA_MINUTOS} MINUTE
            ${desde === null ? '' : 'AND t.date_creation >= CAST(? AS DATETIME)'}
            AND (c.rowid IS NULL OR c.estado = 1 OR (c.estado = 0 AND c.proximo_intento <= NOW()))
          ORDER BY t.date_creation, t.rowid
          LIMIT ${Math.max(1, Math.trunc(limite - out.length))}`,
        desde === null ? [tabla] : [tabla, desde],
      );
      for (const f of filas) {
        out.push({
          tabla,
          rowid: Number(f.rowid),
          typeCode: txt(f.type_code),
          jsonDian: '', // se lee bajo el candado (vigente)
          idDian: txt(f.id_dian),
          fkFactura: Number(f.fk_factura ?? 0),
          controlEstado:
            f.c_estado === null || f.c_estado === undefined ? null : Number(f.c_estado),
          controlIntentos: Number(f.c_intentos ?? 0),
        });
      }
    }
    return out;
  }

  /**
   * La transacción pendiente (estado < 0) del documento soporte de una factura de proveedor, con su
   * control, sin esperar turno: el envío manual desde la ficha.
   */
  async pendienteSoporte(s: SesionLegado, idFactura: number): Promise<CandidatoDian | null> {
    const tabla = 'llx_facturacione_config_cuenta_cobro_transaccion_dian' as const;
    const [f] = await s.filas(
      `SELECT t.rowid, t.type_code, t.id_dian, t.fk_factura, c.estado AS c_estado, c.intentos AS c_intentos
         FROM ${tabla} t
         LEFT JOIN llx_erp_envio_dian c ON c.tabla = ? AND c.fk_transaccion = t.rowid
        WHERE t.fk_factura = ? AND t.estado < 0
        ORDER BY t.rowid DESC LIMIT 1`,
      [tabla, idFactura],
    );
    if (!f) return null;
    return {
      tabla,
      rowid: Number(f.rowid),
      typeCode: txt(f.type_code),
      jsonDian: '',
      idDian: txt(f.id_dian),
      fkFactura: Number(f.fk_factura ?? 0),
      controlEstado: f.c_estado === null || f.c_estado === undefined ? null : Number(f.c_estado),
      controlIntentos: Number(f.c_intentos ?? 0),
    };
  }

  /**
   * La transacción, solo si sigue pendiente (relectura con el candado del documento tomado:
   * Dolibarr pudo enviarla a mano entre la consulta de candidatos y el candado).
   */
  async vigente(
    s: SesionLegado,
    tabla: TablaTransaccionDian,
    rowid: number,
  ): Promise<TransaccionDian | null> {
    if (!(TABLAS_TRANSACCION_DIAN as readonly string[]).includes(tabla)) return null;
    const [f] = await s.filas(
      `SELECT rowid, type_code, json_dian, id_dian, fk_factura FROM ${tabla} WHERE rowid = ? AND estado < 0`,
      [rowid],
    );
    if (!f) return null;
    return {
      tabla,
      rowid: Number(f.rowid),
      typeCode: txt(f.type_code),
      jsonDian: txt(f.json_dian) ?? '',
      idDian: txt(f.id_dian),
      fkFactura: Number(f.fk_factura ?? 0),
    };
  }

  /** Guarda el resultado del intento (una sentencia: crea o actualiza el control). */
  async registrar(
    s: SesionLegado,
    t: Pick<TransaccionDian, 'tabla' | 'rowid' | 'fkFactura'>,
    r: {
      estado: 0 | 1 | 2;
      intentos: number;
      esperaMinutos: number;
      resultado: string;
      error: string | null;
    },
  ): Promise<void> {
    await s.ejecutar(
      `INSERT INTO llx_erp_envio_dian
         (tabla, fk_transaccion, fk_factura, estado, intentos, proximo_intento, ultimo_resultado, ultimo_error, datec)
       VALUES (?, ?, ?, ?, ?, NOW() + INTERVAL ? MINUTE, ?, ?, NOW())
       ON DUPLICATE KEY UPDATE estado = VALUES(estado), intentos = VALUES(intentos),
         proximo_intento = VALUES(proximo_intento), ultimo_resultado = VALUES(ultimo_resultado),
         ultimo_error = VALUES(ultimo_error)`,
      [
        t.tabla,
        t.rowid,
        t.fkFactura,
        r.estado,
        r.intentos,
        r.esperaMinutos,
        r.resultado.slice(0, 64),
        r.error === null ? null : Array.from(r.error).slice(0, 1000).join(''),
      ],
    );
  }

  /**
   * Constancia de la corrida en la auditoría (Usuarios y Grupos > Auditoría, módulo
   * Mantenimiento), como integrosAuditoriaConstanciaScript() del lote de Dolibarr.
   */
  async constanciaCorrida(
    s: SesionLegado,
    c: {
      candidatos: number;
      procesados: number;
      enviados: number;
      conErrores: number;
      resultado: string;
      usuarioSistema: string;
    },
    fecha: string,
  ): Promise<void> {
    const cambios = [
      ['script', 'Script', 'erp-node: cola de envío a la DIAN'],
      ['parametros', 'Parámetros', '(sin parámetros)'],
      ['origen', 'Origen', 'erp-node (cola)'],
      ['usuario_sistema', 'Usuario del sistema', c.usuarioSistema],
      ['resultado', 'Resultado', c.resultado],
      ['conteo_documentos_pendientes', 'Documentos pendientes', String(c.candidatos)],
      ['conteo_procesados', 'Procesados', String(c.procesados)],
      ['conteo_enviados', 'Enviados', String(c.enviados)],
      ['conteo_con_errores', 'Con errores', String(c.conErrores)],
    ]
      .filter(([, , v]) => (v ?? '').trim() !== '')
      .map(([campo, etiqueta, despues]) => ({ campo, etiqueta, antes: '', despues }));
    await s.ejecutar(
      `INSERT INTO llx_integros_auditoria_cambios
         (modulo, card, elementtype, fk_element, fk_actioncomm, fk_user, datec, cambios)
       VALUES ('mantenimiento', '/erp-node/cola-dian', 'mantenimiento', 1, NULL, 0, ?, ?)`,
      [fecha, phpJsonEncode(cambios)],
    );
  }
}
