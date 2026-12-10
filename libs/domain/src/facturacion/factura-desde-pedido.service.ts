import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { z } from 'zod';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import type { PedidoParaFacturar, PedidosEdicionService } from '@erp/domain/pedidos';
import {
  calcularTotalesLinea,
  diferenciasAuditoria,
  fotoFacturaAuditoria,
  vencimientoPago,
  type FotoAuditoria,
} from '@erp/dolibarr';
import { Decimal, formatearFecha, formatearFechaHora, Reloj } from '@erp/shared';
import { FacturaDesdePresupuestoRepositorio } from './factura-desde-presupuesto.repositorio.js';
import { textoEventoFactura } from './factura-desde-presupuesto.service.js';
import type { TienePermisoFactura } from './facturas-web.service.js';

const activa = (v: string | undefined) => !!v && v.trim() !== '' && v.trim() !== '0';
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

const ENTRADA = z.object({
  fecha: z.string().regex(FECHA, 'La fecha de la factura no es válida.'),
  /** rowid de las líneas del pedido a facturar; sin el campo, todas las pendientes. */
  lineas: z.array(z.coerce.number().int().positive()).optional(),
});
export type EntradaFacturaPedido = z.input<typeof ENTRADA>;

/** Lo del servicio de pedidos que usa la factura (el controlador lo pasa). */
export type PedidosParaFacturar = Pick<
  PedidosEdicionService,
  'paraFacturar' | 'registrarFactura' | 'exigirVisible'
>;

/** Lo que muestra «Crear factura» del pedido (confirmProducts.php). */
export interface FormularioFacturaPedido {
  ref: string;
  cliente: string;
  fecha: string;
  condicionPago: string;
  modoPago: string;
  contacto: string | null;
  lineas: Array<{
    id: number;
    descripcion: string;
    cantidad: string;
    totalSinIva: string;
    /** Ya salió en una factura: no se puede elegir. */
    facturada: boolean;
  }>;
}

type Linea = PedidoParaFacturar['lineas'][number];

/**
 * Factura de cliente desde un pedido de venta («Crear factura» de la ficha de pedidos de integros:
 * card.php validarCrearFactura y confirmProducts.php confirmFactura): factura estándar electrónica
 * en borrador con la fecha, la condición y el modo de pago del pedido (o del cliente), el contacto
 * «Cliente» del pedido como contacto de facturación, las líneas elegidas (las del mismo producto,
 * precio y descuento se suman en una), el vínculo y las líneas del pedido marcadas como facturadas.
 * Deja la auditoría del pedido y la de la factura. La validación de la factura (DIAN) sigue en
 * Dolibarr.
 */
@Injectable()
export class FacturaDesdePedidoService {
  constructor(
    private readonly repositorio: FacturaDesdePresupuestoRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly reloj: Reloj,
  ) {}

  async formulario(
    actor: UsuarioAutenticado,
    idPedido: number,
    tiene: TienePermisoFactura,
    pedidos: PedidosParaFacturar,
  ): Promise<FormularioFacturaPedido> {
    this.exigir(actor, tiene);
    await pedidos.exigirVisible(actor, idPedido, tiene);
    return this.transacciones.ejecutar(async (tx) => {
      const p = await pedidos.paraFacturar(tx, actor, idPedido);
      const op = await this.repositorio.opciones(tx, p.idTercero, actor.entity);
      const contacto = p.contacto
        ? (op.contactos.find((c) => c.id === p.contacto)?.etiqueta ?? `Contacto ${p.contacto}`)
        : null;
      return {
        ref: p.ref,
        cliente: p.cliente,
        fecha: formatearFecha(this.reloj.ahora()),
        condicionPago:
          op.condiciones.find((c) => c.id === p.condicionPago)?.etiqueta ?? String(p.condicionPago),
        modoPago: (await this.repositorio.modoPago(tx, p.modoPago ?? 0)) ?? String(p.modoPago),
        contacto,
        lineas: p.lineas.map((l) => ({
          id: l.id,
          descripcion: [l.refProducto, l.etiqueta ?? l.descripcion].filter(Boolean).join(' · '),
          cantidad: l.cantidad,
          totalSinIva: totales(l, Decimal.desdeTexto(l.cantidad)).totalSinIva.toString(),
          facturada: l.facturada,
        })),
      };
    });
  }

  /** Crea la factura en borrador; devuelve su id y su ref provisional. */
  async crear(
    actor: UsuarioAutenticado,
    idPedido: number,
    entrada: unknown,
    tiene: TienePermisoFactura,
    pedidos: PedidosParaFacturar,
  ): Promise<{ id: number; ref: string }> {
    this.exigir(actor, tiene);
    const r = ENTRADA.safeParse(entrada);
    if (!r.success) {
      throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos no válidos.' });
    }
    const e = r.data;
    await pedidos.exigirVisible(actor, idPedido, tiene);
    const cfg = await this.constantes.valores([
      'MAIN_MONNAIE',
      'INVOICE_MAX_FUTURE_DELAY',
      'MAIN_MODULE_AGENDA',
      'MAIN_AGENDA_ACTIONAUTO_BILL_MODIFY',
    ]);
    // Como la ficha de facturas: la fecha (a las 00:00) no puede pasar del final de hoy.
    const tope = new Date(`${formatearFecha(this.reloj.ahora())}T23:59:59Z`).getTime() / 1000;
    if (
      new Date(`${e.fecha}T00:00:00Z`).getTime() / 1000 >
      tope + Number(cfg.get('INVOICE_MAX_FUTURE_DELAY') || 0)
    ) {
      throw new BadRequestException({ error: 'Error, la fecha no puede ser futura' });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const p = await pedidos.paraFacturar(tx, actor, idPedido);
      const pendientes = p.lineas.filter((l) => !l.facturada);
      const elegidas = e.lineas ? new Set(e.lineas) : null;
      if (elegidas) {
        for (const id of elegidas) {
          const l = p.lineas.find((x) => x.id === id);
          if (!l)
            throw new BadRequestException({ error: 'Alguna línea elegida no es del pedido.' });
          // Corrige integros: confirmProducts.php volvía a facturar una línea ya facturada.
          if (l.facturada) {
            throw new ConflictException({ error: 'Alguna línea elegida ya está facturada.' });
          }
        }
      }
      const lineas = pendientes.filter((l) => !elegidas || elegidas.has(l.id));
      if (lineas.length === 0) {
        throw new BadRequestException({ error: 'Elija al menos una línea para facturar.' });
      }
      const condicion = p.condicionPago ?? 0;
      const moneda = (cfg.get('MAIN_MONNAIE') ?? '').trim() || 'COP';
      const vencimiento = vencimientoPago(e.fecha, await this.repositorio.plazo(tx, condicion));
      const idFactura = await this.repositorio.crearCabecera(tx, {
        entidad: actor.entity,
        idTercero: p.idTercero,
        idUsuario: actor.id,
        ahora,
        fecha: e.fecha,
        vencimiento: vencimiento ?? e.fecha,
        // FactureIntegros::create sin la ficha de facturas: sin modelo, subtipo ni garantía.
        vencimientoGarantia: null,
        subtipo: null,
        notaPrivada: '',
        notaPublica: '',
        refCliente: null,
        cuenta: null,
        idProyecto: null,
        condicionPago: condicion,
        modoPago: p.modoPago ?? 0,
        modeloPdf: null,
        moneda,
      });
      const extras: Record<string, string | null> = { tipo_fac: '1' };
      if (p.contacto) extras.contacto = String(p.contacto);
      await this.repositorio.crearExtras(tx, idFactura, extras);
      let rang = 0;
      for (const g of agrupar(lineas)) {
        const l = g.linea;
        const t = totales(l, g.cantidad);
        const idLinea = await this.repositorio.crearLinea(
          tx,
          idFactura,
          {
            idProducto: l.idProducto,
            etiqueta: l.etiqueta,
            descripcion: l.descripcion,
            codigoIva: l.codigoIva,
            iva: l.iva,
            localtax1: l.localtax1,
            localtax2: l.localtax2,
            cantidad: g.cantidad.toString(),
            descuento: l.descuento,
            idDescuentoCliente: null,
            precio: t.precioSinIva.toString(),
            totalSinIva: t.totalSinIva.toString(),
            totalIva: t.totalIva.toString(),
            totalConIva: t.totalConIva.toString(),
            tipo: l.tipo,
            inicio: l.inicio,
            fin: l.fin,
            infoBits: l.infoBits,
            precioCompra: l.precioCompra,
            idPrecioProveedor: l.idPrecioProveedor,
            codigoEspecial: l.codigoEspecial,
            rang: ++rang,
            unidad: l.unidad,
            idUsuario: actor.id,
          },
          moneda,
        );
        await this.repositorio.crearExtrasLinea(tx, idLinea, {
          tipo_descuento: l.tipoDescuento,
          monto_descuento: l.montoDescuento,
        });
      }
      const ref = await this.repositorio.cerrarCabecera(tx, idFactura, actor.id);
      if (p.contacto) {
        await this.repositorio.agregarContactoFacturacion(tx, idFactura, p.contacto, ahora);
      }
      // El pedido: vínculo, líneas facturadas y su auditoría (va antes que la de la factura).
      await pedidos.registrarFactura(
        tx,
        actor,
        p,
        idFactura,
        lineas.map((l) => l.id),
        ahora,
      );

      const defs = await this.repositorio.definicionesExtras(tx, actor.entity);
      const despues = fotoFacturaAuditoria(
        await this.repositorio.datosFoto(tx, idFactura, defs.listas),
        defs,
        'cliente',
      );
      const cambios = diferenciasAuditoria(new Map() as FotoAuditoria, despues);
      if (cambios.length > 0) {
        let idEvento = 0;
        if (
          activa(cfg.get('MAIN_MODULE_AGENDA')) &&
          activa(cfg.get('MAIN_AGENDA_ACTIONAUTO_BILL_MODIFY'))
        ) {
          const { etiqueta, nota } = textoEventoFactura({ ref, refCliente: null }, cambios);
          idEvento = await this.repositorio.registrarEvento(tx, {
            idFactura,
            etiqueta,
            nota,
            idUsuario: actor.id,
            entidad: actor.entity,
            ahora,
          });
        }
        await this.repositorio.registrarAuditoria(tx, {
          idFactura,
          idEvento,
          idUsuario: actor.id,
          ahora,
          cambios: JSON.stringify(cambios),
        });
      }
      return { id: idFactura, ref };
    });
  }

  private exigir(actor: UsuarioAutenticado, tiene: TienePermisoFactura) {
    if (!actor.admin && !tiene('facture.creer')) {
      throw new ForbiddenException({ error: 'No tiene permiso para crear facturas.' });
    }
  }
}

function totales(l: Linea, cantidad: Decimal) {
  return calcularTotalesLinea({
    cantidad,
    precio: Decimal.desdeTexto(l.precio),
    descuento: Decimal.desdeTexto(l.descuento),
    iva: Decimal.desdeTexto(l.iva),
    base: 'HT',
  });
}

/**
 * confirmProducts.php suma en una línea las del mismo producto y precio. Corrige integros: también
 * exige el mismo descuento, IVA y descuento de integros (antes la línea sumada tomaba el descuento
 * de la primera) y no junta las líneas libres (sin producto, que además no salían en la factura).
 */
export function agrupar(lineas: Linea[]): Array<{ linea: Linea; cantidad: Decimal }> {
  const grupos = new Map<string, { linea: Linea; cantidad: Decimal }>();
  const r: Array<{ linea: Linea; cantidad: Decimal }> = [];
  for (const l of lineas) {
    const cantidad = Decimal.desdeTexto(l.cantidad);
    const clave =
      l.idProducto === null
        ? null
        : [
            l.idProducto,
            Decimal.desdeTexto(l.precio).toString(),
            Decimal.desdeTexto(l.descuento).toString(),
            Decimal.desdeTexto(l.iva).toString(),
            l.tipoDescuento,
            Decimal.desdeTexto(l.montoDescuento).toString(),
          ].join('|');
    const g = clave === null ? undefined : grupos.get(clave);
    if (g) {
      g.cantidad = g.cantidad.sumar(cantidad);
      continue;
    }
    const nuevo = { linea: l, cantidad };
    if (clave !== null) grupos.set(clave, nuevo);
    r.push(nuevo);
  }
  return r;
}
