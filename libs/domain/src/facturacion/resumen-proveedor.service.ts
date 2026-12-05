import { Injectable } from '@nestjs/common';
import { Decimal, formatearFecha, Reloj } from '@erp/shared';
import type { DocumentoCliente } from './documentos-cliente.repositorio.js';
import { DocumentosProveedorRepositorio } from './documentos-proveedor.repositorio.js';

/** Resumen de la pestaña Proveedor. Montos: texto decimal con 2 decimales. */
export interface ResumenProveedor {
  /** Lo que se le debe en facturas de proveedor sin pagar, con IVA. */
  saldoPendiente: string;
  saldoVencido: string;
  descuentosDisponibles: string;
  pedidos: {
    cantidad: number;
    totalAbiertos: string;
    porFacturar: number;
    ultimos: DocumentoCliente[];
  };
  facturas: { cantidad: number; ultimos: DocumentoCliente[] };
}

const ULTIMOS = 3;

function dos(x: Decimal): string {
  const [ent, dec = ''] = x.redondear(2).toString().split('.');
  return `${ent}.${dec.padEnd(2, '0')}`;
}

/** Resumen de compras de un proveedor (bloques de fourn/card.php), en decimal exacto. */
@Injectable()
export class ResumenProveedorService {
  constructor(
    private readonly documentos: DocumentosProveedorRepositorio,
    private readonly reloj: Reloj,
  ) {}

  async resumen(idTercero: number, entity: number): Promise<ResumenProveedor> {
    const hoy = formatearFecha(this.reloj.ahora());
    const [pendientes, descuentos, pedidos, facturas] = await Promise.all([
      this.documentos.pendientes(idTercero, entity),
      this.documentos.descuentosDisponibles(idTercero, entity),
      this.documentos.pedidos(idTercero, entity, ULTIMOS),
      this.documentos.facturas(idTercero, entity, ULTIMOS),
    ]);
    let pendiente = Decimal.CERO;
    let vencido = Decimal.CERO;
    for (const f of pendientes) {
      const saldo = Decimal.desdeTexto(f.total).restar(Decimal.desdeTexto(f.pagos));
      if (!saldo.mayorQue(Decimal.CERO)) continue;
      pendiente = pendiente.sumar(saldo);
      if (f.fechaLimite && f.fechaLimite < hoy) vencido = vencido.sumar(saldo);
    }
    return {
      saldoPendiente: dos(pendiente),
      saldoVencido: dos(vencido),
      descuentosDisponibles: descuentos,
      pedidos,
      facturas,
    };
  }
}
