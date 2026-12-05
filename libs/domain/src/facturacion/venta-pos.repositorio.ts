import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { ConsultasPdoLegado, facturasExtrafields, LEGACY_DB, type LegacyDb } from '@erp/database';
import { eq } from 'drizzle-orm';

/** Lo que devuelve `sp_pos_validar_factura_pos`. */
export interface ResultadoVentaPos {
  /** 'OK' o la razón del rechazo (REQUIRED_FIELD, AUTH_ERROR…). */
  reason: string | null;
  /** Cuerpo de la respuesta para el POS, como texto JSON. */
  responseJson: string | null;
}

/** Campos de la cotización que el POS puede marcar antes de validarla. */
export interface MarcasCotizacion {
  bloqueoUsuario?: number;
  enPedido?: number | null;
}

/**
 * Nombre del candado de una venta (o cotización) por su ref_local. Lo comparten
 * ticket/payment y los borrados de cotización, para que no se crucen.
 */
export function candadoDeVenta(refLocal: string): string {
  return `venta-pos:${createHash('sha256').update(refLocal).digest('hex').slice(0, 24)}`;
}

/**
 * La venta POS. Por ahora llama al procedimiento de Dolibarr como apipos
 * (~4.900 líneas en 27 procedimientos); se porta a TypeScript por partes con
 * golden tests (docs/analisis-venta-pos.md §4).
 */
@Injectable()
export class VentaPosRepositorio {
  constructor(
    @Inject(LEGACY_DB) private readonly db: LegacyDb,
    private readonly consultas: ConsultasPdoLegado,
  ) {}

  /**
   * `CALL sp_pos_validar_factura_pos(…)` en READ COMMITTED y con un candado por
   * `refLocal`: dos envíos simultáneos de la misma venta se procesan uno
   * detrás del otro (el segundo encuentra la factura ya creada).
   */
  async validar(parametros: unknown[], refLocal: string): Promise<ResultadoVentaPos> {
    const fila = await this.consultas.llamarProcedimientoConBloqueo(
      'sp_pos_validar_factura_pos',
      parametros,
      candadoDeVenta(refLocal),
    );
    return {
      reason: typeof fila.reason === 'string' ? fila.reason : null,
      responseJson: typeof fila.response_json === 'string' ? fila.response_json : null,
    };
  }

  /** UPDATE de bloqueo_usuario / en_pedido de la factura con ese ref_local (si existe). */
  async marcarCotizacion(refLocal: string, marcas: MarcasCotizacion): Promise<void> {
    await this.db
      .update(facturasExtrafields)
      .set(marcas)
      .where(eq(facturasExtrafields.refLocal, refLocal));
  }
}
