import { Injectable } from '@nestjs/common';
import { Decimal, formatearFecha, Reloj } from '@erp/shared';
import { CarteraRepositorio } from './cartera.repositorio.js';
import {
  type ConteoDocumentos,
  type DocumentoCliente,
  DocumentosClienteRepositorio,
} from './documentos-cliente.repositorio.js';

export type { DocumentoCliente };

/** Resumen de la pestaña Cliente. Montos: texto decimal con 2 decimales. */
export interface ResumenCliente {
  /** Lo que debe en facturas sin pagar (vencidas o no), con IVA. */
  saldoPendiente: string;
  /** De eso, lo vencido (fecha límite anterior a hoy). */
  saldoVencido: string;
  descuentosDisponibles: string;
  cotizaciones: ConteoDocumentos & { totalAbiertas: string };
  pedidos: ConteoDocumentos & { totalEnCurso: string; porFacturar: number };
  facturas: ConteoDocumentos;
}

/** Últimos documentos que se muestran por tipo (MAIN_SIZE_SHORTLIST_LIMIT de mercaboy). */
const ULTIMOS = 3;

/** Texto con exactamente dos decimales. */
function dos(x: Decimal): string {
  const [ent, dec = ''] = x.redondear(2).toString().split('.');
  return `${ent}.${dec.padEnd(2, '0')}`;
}

/**
 * Resumen de ventas de un cliente (bloques de custom/integros/comm/card.php): saldo pendiente y
 * vencido, descuentos disponibles y los últimos documentos.
 *
 * Corrige comm/card.php: la caja de cotizaciones sumaba también borradores y rechazadas (aquí,
 * solo las abiertas); los bloques traían todos los documentos y cortaban en PHP (aquí, LIMIT); sin
 * MAIN_SIZE_SHORTLIST_LIMIT los bloques salían vacíos.
 */
@Injectable()
export class ResumenClienteService {
  constructor(
    private readonly documentos: DocumentosClienteRepositorio,
    private readonly cartera: CarteraRepositorio,
    private readonly reloj: Reloj,
  ) {}

  async resumen(idTercero: number, entity: number): Promise<ResumenCliente> {
    const hoy = formatearFecha(this.reloj.ahora());
    const [noPagadas, descuentos, cotizaciones, pedidos, facturas] = await Promise.all([
      this.cartera.noPagadasDe([idTercero]),
      this.documentos.descuentosDisponibles(idTercero, entity),
      this.documentos.cotizaciones(idTercero, entity, ULTIMOS),
      this.documentos.pedidos(idTercero, entity, ULTIMOS),
      this.documentos.facturas(idTercero, entity, ULTIMOS),
    ]);
    let pendiente = Decimal.CERO;
    let vencido = Decimal.CERO;
    for (const f of noPagadas) {
      const saldo = Decimal.desdeTexto(f.total)
        .restar(Decimal.desdeTexto(f.pagos))
        .restar(Decimal.desdeTexto(f.notasCredito));
      if (!saldo.mayorQue(Decimal.CERO)) continue;
      pendiente = pendiente.sumar(saldo);
      if (f.fechaLimite && f.fechaLimite < hoy) vencido = vencido.sumar(saldo);
    }
    return {
      saldoPendiente: dos(pendiente),
      saldoVencido: dos(vencido),
      descuentosDisponibles: descuentos,
      cotizaciones,
      pedidos,
      facturas,
    };
  }
}
