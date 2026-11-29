import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import {
  carbonParse,
  Decimal,
  fechaDelPosEnHoraLocal,
  formatearFechaHora,
  laravelFilled,
  phpBooleano,
  phpEnteroDeEntrada,
  phpJsonEncode,
  phpString,
  phpTrim,
  Reloj,
} from '@erp/shared';
import { DocumentosCajaRepositorio } from './documentos-caja.repositorio.js';

const rechazo = (m: string) => new HttpException({ message: m }, HttpStatus.UNAUTHORIZED);
const jsonNulable = (v: unknown) => (v === null || v === undefined ? null : phpJsonEncode(v));

/** Texto crudo para una columna de texto; un array es un 500, como en apipos. */
function textoONulo(valor: unknown): string | null {
  if (valor === null || valor === undefined) return null;
  if (typeof valor === 'object') throw new Error('Array to string conversion');
  return phpString(valor);
}

/**
 * Respaldos que sube el POS en segundo plano (pos/backup/pedido y
 * pos/backup/notaCredito): copia tal cual de lo que registró, por ref_local
 * (upsert: el POS reintenta si se pierde la respuesta).
 *
 * Corrige apipos: las fechas con zona se guardan en hora local y una fecha
 * inválida queda NULL (apipos fallaba con 500 y se perdía el respaldo);
 * fecha_recibido en hora local de erp-node.
 */
@Injectable()
export class RespaldosPosService {
  constructor(
    private readonly documentos: DocumentosCajaRepositorio,
    private readonly reloj: Reloj,
  ) {}

  async pedido(e: Record<string, unknown>): Promise<{ ok: true }> {
    const refLocal = this.refLocal(e);
    await this.documentos.respaldarPedido({
      refLocal,
      numeroServidor: textoONulo(e.numeroServidor),
      fechaConfirmacion: this.fecha(e.fechaConfirmacion),
      tipoFactura: laravelFilled(e, 'tipoFactura') ? phpEnteroDeEntrada(e.tipoFactura) : null,
      cotizacion: 'cotizacion' in e ? Number(phpBooleano(e.cotizacion)) : null,
      sincronizadoErp: 'sincronizadoConErp' in e ? Number(phpBooleano(e.sincronizadoConErp)) : null,
      datosPedidoJson: jsonNulable(e.datosPedido),
      pedidoRequestJson: jsonNulable(e.pedidoRequest),
      datosServerJson: jsonNulable(e.datosServer),
      fechaRecibido: formatearFechaHora(this.reloj.ahora()),
    });
    return { ok: true };
  }

  async notaCredito(e: Record<string, unknown>): Promise<{ ok: true }> {
    const refLocal = this.refLocal(e);
    await this.documentos.respaldarNotaCredito({
      refLocal,
      numeroServidor: textoONulo(e.numeroServidor),
      fecha: this.fecha(e.fecha),
      clienteNombre: textoONulo(e.clienteNombre),
      totalConIva: laravelFilled(e, 'totalConIva')
        ? Decimal.desdeValorPhp(e.totalConIva).toString()
        : null,
      payloadJson: jsonNulable(e.payload),
      datosServerJson: jsonNulable(e.datosServer),
      fechaRecibido: formatearFechaHora(this.reloj.ahora()),
    });
    return { ok: true };
  }

  private refLocal(e: Record<string, unknown>): string {
    const valor = e.refLocal ?? '';
    if (valor !== null && typeof valor === 'object') throw new Error('Array to string conversion');
    const refLocal = phpTrim(phpString(valor));
    if (refLocal === '') throw rechazo("El campo 'refLocal' es obligatorio.");
    return refLocal;
  }

  /** Fecha del POS en hora local, o NULL si no viene o no es una fecha. */
  private fecha(valor: unknown): string | null {
    if (typeof valor !== 'string' || !carbonParse(valor)) return null;
    return fechaDelPosEnHoraLocal(valor, this.reloj.ahora());
  }
}
