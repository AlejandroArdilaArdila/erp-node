import { Injectable } from '@nestjs/common';
import type { LegacyTx } from '@erp/database';
import { ConstantesService } from '@erp/domain/configuracion';
import { calcularTotalesLinea, diferenciasAuditoria, type FotoAuditoria } from '@erp/dolibarr';
import { Decimal } from '@erp/shared';
import { fotoPedido, textoEventoPedido } from './pedido-auditoria.js';
import {
  type CabeceraPedidoNuevo,
  PedidoDesdePresupuestoRepositorio,
} from './pedido-desde-presupuesto.repositorio.js';

const activa = (v: string | undefined) => !!v && v.trim() !== '' && v.trim() !== '0';

/** Línea del presupuesto que pasa al pedido (lo que createFromProposal copia de PropaleLigne). */
export interface LineaPresupuestoOrigen {
  /** rowid de la línea del presupuesto (la factura copia solo las elegidas). */
  id?: number;
  idProducto: number | null;
  etiqueta: string | null;
  descripcion: string | null;
  codigoIva: string | null;
  iva: string;
  localtax1: string;
  localtax2: string;
  cantidad: string;
  descuento: string;
  idDescuentoCliente: number | null;
  /** subprice (sin IVA). */
  precio: string;
  tipo: number;
  inicio: string | null;
  fin: string | null;
  infoBits: number;
  precioCompra: string | null;
  idPrecioProveedor: number | null;
  codigoEspecial: number;
  rang: number;
  unidad: number | null;
}

/** Presupuesto firmado del que sale el pedido. */
export interface PresupuestoOrigen extends Omit<
  CabeceraPedidoNuevo,
  'entidad' | 'idUsuario' | 'ahora' | 'moneda'
> {
  id: number;
  ref: string;
  /** Campos adicionales del presupuesto (nombre → valor); pasan los que el pedido también tiene. */
  extras: Record<string, string | null>;
  lineas: LineaPresupuestoOrigen[];
}

/**
 * Pedido de venta desde un presupuesto firmado: el trigger propalCloseSigned de integros
 * (interface_99_modIntegros_IntegrosTriggers) con Commande::createFromProposal de Dolibarr 24, y
 * la auditoría que integros deja del pedido nuevo (foto de antes tomada con la cabecera recién
 * insertada, en el primer LINEORDER_INSERT). Corre dentro de la transacción del cierre.
 */
@Injectable()
export class PedidoDesdePresupuestoService {
  constructor(
    private readonly repositorio: PedidoDesdePresupuestoRepositorio,
    private readonly constantes: ConstantesService,
  ) {}

  /** Id del pedido ya creado desde el presupuesto, o null. */
  pedidoDelPresupuesto(tx: LegacyTx, idPresupuesto: number): Promise<number | null> {
    return this.repositorio.pedidoDelPresupuesto(tx, idPresupuesto);
  }

  /**
   * Crea el pedido en borrador (ref provisional). La auditoría del pedido se registra con
   * `auditar()`, que quien llama ejecuta después de la suya (en integros el motor guarda primero
   * la de la cotización y luego la del pedido).
   */
  async crear(
    tx: LegacyTx,
    p: PresupuestoOrigen,
    actor: { id: number; entity: number },
    ahora: string,
  ): Promise<{ id: number; ref: string; auditar: () => Promise<void> }> {
    const cfg = await this.constantes.valores([
      'MAIN_MONNAIE',
      'MAIN_DISABLE_PROPAGATE_NOTES_FROM_ORIGIN',
      'MAIN_MODULE_AGENDA',
      'MAIN_AGENDA_ACTIONAUTO_ORDER_MODIFY',
    ]);
    const moneda = (cfg.get('MAIN_MONNAIE') ?? '').trim() || 'COP';
    const notas = !activa(cfg.get('MAIN_DISABLE_PROPAGATE_NOTES_FROM_ORIGIN'));
    const defs = await this.repositorio.definicionesExtras(tx, actor.entity);
    const id = await this.repositorio.crearCabecera(tx, {
      ...p,
      notaPrivada: notas ? p.notaPrivada : null,
      notaPublica: notas ? p.notaPublica : null,
      entidad: actor.entity,
      idUsuario: actor.id,
      ahora,
      moneda,
    });
    const foto = async () =>
      fotoPedido(await this.repositorio.datosFoto(tx, id, defs.listas, p.ref), defs, moneda);
    // Sin líneas no hay LINEORDER_INSERT: la foto de antes es la de ORDER_CREATE (vacía).
    const antes: FotoAuditoria =
      p.lineas.length > 0 ? await foto() : new Map<string, { etiqueta: string; valor: string }>();
    for (const l of p.lineas) {
      const cantidad = Decimal.desdeTexto(l.cantidad);
      const t = calcularTotalesLinea({
        cantidad,
        precio: Decimal.desdeTexto(l.precio),
        descuento: Decimal.desdeTexto(l.descuento),
        iva: Decimal.desdeTexto(l.iva),
        base: 'HT',
      });
      await this.repositorio.crearLinea(
        tx,
        id,
        {
          idProducto: l.idProducto,
          etiqueta: l.etiqueta,
          descripcion: (l.descripcion ?? '').trim(),
          codigoIva: l.codigoIva ?? '',
          iva: l.iva,
          localtax1: l.localtax1,
          localtax2: l.localtax2,
          cantidad: cantidad.toString(),
          descuento: l.descuento,
          idDescuentoCliente: l.idDescuentoCliente,
          precio: t.precioSinIva.toString(),
          totalSinIva: t.totalSinIva.toString(),
          totalIva: t.totalIva.toString(),
          totalConIva: t.totalConIva.toString(),
          tipo: l.tipo,
          inicio: l.inicio,
          fin: l.fin,
          infoBits: l.infoBits,
          precioCompra: l.precioCompra ?? '0',
          idPrecioProveedor: l.idPrecioProveedor,
          codigoEspecial: l.codigoEspecial,
          rang: l.rang,
          unidad: l.unidad,
        },
        moneda,
      );
    }
    const ref = await this.repositorio.cerrarCabecera(tx, id, actor.id);
    await this.repositorio.vincular(tx, p.id, id);
    const comunes = new Set(defs.cabecera.map((d) => d.nombre));
    await this.repositorio.crearExtras(
      tx,
      id,
      Object.fromEntries(Object.entries(p.extras).filter(([k]) => comunes.has(k))),
    );
    const auditar = async () => {
      const despues = await foto();
      const cambios = diferenciasAuditoria(antes, despues);
      if (cambios.length > 0) {
        let idEvento = 0;
        if (
          activa(cfg.get('MAIN_MODULE_AGENDA')) &&
          activa(cfg.get('MAIN_AGENDA_ACTIONAUTO_ORDER_MODIFY'))
        ) {
          const { etiqueta, nota } = textoEventoPedido(
            { ref, refCliente: p.refCliente },
            cambios,
            antes.size === 0,
          );
          idEvento = await this.repositorio.registrarEvento(tx, {
            idPedido: id,
            etiqueta,
            nota,
            idUsuario: actor.id,
            entidad: actor.entity,
            ahora,
          });
        }
        await this.repositorio.registrarAuditoria(tx, {
          idPedido: id,
          idEvento,
          idUsuario: actor.id,
          ahora,
          cambios: JSON.stringify(cambios),
        });
      }
    };
    return { id, ref, auditar };
  }
}
