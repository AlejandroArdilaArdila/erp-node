import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado, type LegacyTx } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { AlmacenesService, MovimientosStockService } from '@erp/domain/inventario';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { AlcanceComprasService, type TienePermisoCompras } from './alcance-compras.service.js';
import type { AlcanceFacturasProveedor } from './facturas-proveedor.repositorio.js';
import {
  type EventoAgenda,
  type OrdenBloqueada,
  OrdenesCompraEdicionRepositorio,
} from './ordenes-compra-edicion.repositorio.js';
import {
  type LineaPorRecibir,
  OrdenesCompraRecepcionRepositorio,
} from './ordenes-compra-recepcion.repositorio.js';
import { OrdenesCompraRepositorio } from './ordenes-compra.repositorio.js';

const MAX_LINEAS = 500;
const CANTIDAD = /^\d{1,15}(\.\d{1,8})?$/;

function validar<T>(esquema: z.ZodType<T>, entrada: unknown): T {
  const r = esquema.safeParse(entrada ?? {});
  if (!r.success) {
    throw new BadRequestException({ error: r.error.issues.map((i) => i.message).join('. ') });
  }
  return r.data;
}

const textoOpcional = (max: number, nombre: string) =>
  z
    .string()
    .max(max, `${nombre}: máximo ${max} caracteres`)
    .transform((v) => v.trim())
    .optional();
const FECHA = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'La fecha debe ser AAAA-MM-DD')
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), 'La fecha no es válida');

const esquemaPedir = z
  .object({
    fecha: FECHA.optional(),
    idMetodo: z.number().int().positive().nullable().optional(),
    comentario: textoOpcional(255, 'Comentario'),
  })
  .strict();
const esquemaMotivo = z.object({ motivo: textoOpcional(255, 'Motivo') }).strict();
const esquemaRecibir = z
  .object({
    lineas: z
      .array(
        z
          .object({
            idLinea: z.number().int().positive(),
            cantidad: z
              .string()
              .trim()
              .regex(CANTIDAD, 'La cantidad debe ser un número positivo (punto decimal)'),
            idAlmacen: z.number().int().positive('Elija la bodega'),
          })
          .strict(),
      )
      .min(1, 'Indique qué se recibió')
      .max(MAX_LINEAS, `Máximo ${MAX_LINEAS} líneas por recepción`),
    comentario: textoOpcional(255, 'Comentario'),
    /** Si llegó todo, cerrar la orden como recibida (casilla de Dolibarr, marcada por defecto). */
    cerrar: z.boolean().default(true),
  })
  .strict();
const TIPOS_RECIBIDO = { total: 5, parcial: 4, nunca: 7, cancelada: 7 } as const;
const esquemaClasificarRecibido = z
  .object({
    tipo: z.enum(['total', 'parcial', 'nunca', 'cancelada'], {
      message: 'Indique si llegó todo, una parte, nunca llegó o se canceló',
    }),
    fecha: FECHA.optional(),
    comentario: textoOpcional(255, 'Comentario'),
  })
  .strict();

const activa = (v: string | undefined) => !['', '0'].includes((v ?? '').trim());
const uno = (v: string | undefined) => (v ?? '').trim() === '1';
const CIEN = Decimal.desdeTexto('100');

const ESTADOS: Record<number, string> = {
  0: 'Borrador',
  1: 'Validada',
  2: 'Aprobada',
  3: 'Pedida',
  4: 'Recibida parcialmente',
  5: 'Recibida',
  6: 'Cancelada',
  7: 'Cancelada',
  9: 'Rechazada',
};
const ESTADO_RESULTADO: Record<number, string> = {
  1: 'validada',
  2: 'aprobada',
  3: 'pedida',
  4: 'recibida_parcial',
  5: 'recibida',
  6: 'cancelada',
  7: 'cancelada',
  9: 'rechazada',
};
/** action=reopen de la ficha: a qué estado vuelve cada uno. */
const REABRIR_A: Record<number, number> = { 3: 2, 4: 3, 5: 4, 6: 2, 7: 3, 9: 1 };
/** Métodos de pedido (c_input_method.code) con su texto de es_CO, como getInputMethod(). */
const METODOS: Record<string, string> = {
  OrderByMail: 'Correo',
  OrderByFax: 'Fax',
  OrderByEMail: 'Correo electrónico',
  OrderByPhone: 'Teléfono',
  OrderByWWW: 'En línea',
};

export interface AccionesRecepcionOrden {
  pedir: boolean;
  cancelar: boolean;
  reabrir: boolean;
  recibir: boolean;
  clasificarRecibido: boolean;
  clasificarFacturada: boolean;
  deshacerRecepcion: boolean;
}

export interface ResultadoRecepcion {
  id: number;
  ref: string;
  estado: string;
}

/** dol_textishtml (simplificado): la nota ya tiene HTML. */
const esHtml = (s: string) =>
  /<(br|div|font|img|li|p|span|strong|table|tr|td|b|i|u)\b[^>]*>/i.test(s) || /&[a-z]+;/i.test(s);
/** dol_concatdesc: une con salto de línea (o <br> si alguno de los dos es HTML). */
const concatenar = (a: string, b: string) =>
  !a ? b : !b ? a : `${a}${esHtml(a) || esHtml(b) ? '<br>\n' : '\n'}${b}`;

/**
 * Pedir, recibir, cancelar, reabrir y clasificar órdenes de compra desde la aplicación web
 * (reemplaza esas acciones de la ficha de integros, fourn/commande/card.php, y la recepción del
 * núcleo, fourn/commande/dispatch.php, sobre CommandeFournisseur de Dolibarr 24).
 *
 * Permisos: pedir, cancelar y reabrir, fournisseur.commande.commander; recibir y clasificar
 * recibido, fournisseur.commande.receptionner; clasificar facturada, fournisseur.commande.creer y
 * (con el módulo Facturas) fournisseur.facture.creer.
 *
 * Stock: la recepción sube el inventario solo si la empresa lo calcula al recibir
 * (STOCK_CALCULATE_ON_SUPPLIER_DISPATCH_ORDER) y no lo hace ya al aprobar la orden
 * (INTEGROS_STOCK_INCREASE_ON_ORDER/BOTH) ni con la factura (INTEGROS_STOCK_INCREASE_ON_INVOICE,
 * STOCK_CALCULATE_ON_SUPPLIER_BILL), para no contarlo dos veces. Si no, solo registra lo recibido.
 *
 * Corrige integros (verificado en su código):
 * - Al pedir, el comentario se perdía (la ficha lo leía con GETPOSTINT): queda en la nota privada
 *   y en el evento.
 * - Reabrir no revisaba permisos: exige `commander` (lo que pedía el botón).
 * - La recepción ofrecía todas las bodegas: solo las abiertas y, con compras por almacén, las del
 *   usuario; aceptaba más de lo pedido sin SUPPLIER_ORDER_MORE_THAN_WISHED; y con
 *   SUPPLIER_ORDER_MORE_THAN_WISHED cerraba la orden aunque un producto no hubiera llegado.
 * - Las unidades que entraban al aprobar (INTEGROS_STOCK_INCREASE_ON_ORDER) volvían a entrar al
 *   recibir: la recepción no mueve stock en ese caso.
 * - Deshacer una recepción no recalculaba el estado (seguía "Recibida" sin nada recibido).
 * - Clasificar recibido sobre una orden en otro estado no cambiaba nada pero registraba el evento.
 * - La fecha de recepción no se guardaba (date_reception): se guarda al quedar recibida completa.
 */
@Injectable()
export class OrdenesCompraRecepcionService {
  constructor(
    private readonly repositorio: OrdenesCompraRecepcionRepositorio,
    private readonly edicion: OrdenesCompraEdicionRepositorio,
    private readonly consulta: OrdenesCompraRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly alcances: AlcanceComprasService,
    private readonly almacenes: AlmacenesService,
    private readonly movimientos: MovimientosStockService,
    private readonly reloj: Reloj,
  ) {}

  /** Botones de la ficha para estas acciones, según el estado y los permisos. */
  async acciones(
    actor: UsuarioAutenticado,
    o: {
      estadoDolibarr: number;
      facturada: boolean;
      facturas: unknown[];
      lineas: Array<{
        cantidad: string;
        recibido: string;
        servicio: boolean;
        idProducto: number | null;
      }>;
    },
    tiene: TienePermisoCompras,
  ): Promise<AccionesRecepcionOrden> {
    const p = (permiso: string) => actor.admin || tiene(permiso);
    const cfg = await this.config();
    const e = o.estadoDolibarr;
    const pedir = p('fournisseur.commande.commander');
    const recibir = this.puedeRecibir(actor, tiene, cfg);
    const pendiente = o.lineas.some(
      (l) =>
        !l.servicio &&
        l.idProducto !== null &&
        Decimal.desdeValorPhp(l.cantidad).mayorQue(Decimal.desdeValorPhp(l.recibido)),
    );
    return {
      pedir: pedir && e === 2,
      cancelar: pedir && e === 2,
      reabrir: pedir && e in REABRIR_A,
      recibir:
        recibir &&
        !cfg.moduloRecepcion &&
        [3, 4, 5].includes(e) &&
        (pendiente || cfg.masDeLoPedido),
      clasificarRecibido: recibir && (e === 3 || e === 4),
      clasificarFacturada:
        e >= 2 &&
        e !== 7 &&
        !o.facturada &&
        this.puedeFacturar(actor, tiene, cfg) &&
        (o.facturas.length > 0 || !cfg.sinClasificarSinFactura),
      deshacerRecepcion: recibir && !cfg.moduloRecepcion && [3, 4, 5].includes(e),
    };
  }

  /** Métodos de pedido activos (correo, teléfono…) para el diálogo de pedir. */
  async metodosPedido(actor: UsuarioAutenticado, tiene: TienePermisoCompras) {
    this.exigir(actor, tiene, 'fournisseur.commande.commander', 'pedir órdenes de compra');
    const cfg = await this.config();
    const metodos = await this.transacciones.ejecutar((tx) => this.repositorio.metodosPedido(tx));
    return {
      obligatorio: !cfg.metodoOpcional,
      metodos: metodos.map((m) => ({ id: m.id, nombre: METODOS[m.codigo] ?? m.nombre })),
    };
  }

  /** Lo pendiente por recibir de cada línea y las bodegas donde se puede recibir. */
  async porRecibir(actor: UsuarioAutenticado, id: number, tiene: TienePermisoCompras) {
    const cfg = await this.config();
    if (!this.puedeRecibir(actor, tiene, cfg)) {
      throw new ForbiddenException({ error: 'No tiene permiso para recibir órdenes de compra.' });
    }
    await this.visible(actor, id, tiene);
    const [lineas, almacenes, almacenOrden] = await this.transacciones.ejecutar(
      async (tx) =>
        [
          await this.repositorio.lineasPorRecibir(tx, id, cfg.estadoDespacho),
          await this.bodegas(actor, tiene),
          await this.edicion.almacenDe(tx, id),
        ] as const,
    );
    const permitidos = new Set(almacenes.map((a) => a.id));
    return {
      mueveStock: cfg.mueveStock,
      masDeLoPedido: cfg.masDeLoPedido,
      almacenes,
      lineas: lineas
        .filter((l) => l.idProducto !== null && l.tipo === 0)
        .map((l) => {
          const pendiente = Decimal.desdeValorPhp(l.cantidad).restar(
            Decimal.desdeValorPhp(l.recibido),
          );
          const sugerido = [almacenOrden, l.idAlmacenProducto].find(
            (a) => a !== null && permitidos.has(a),
          );
          return {
            idLinea: l.id,
            ref: l.ref,
            cantidad: Decimal.desdeValorPhp(l.cantidad).toString(),
            recibido: Decimal.desdeValorPhp(l.recibido).toString(),
            pendiente: pendiente.mayorQue(Decimal.CERO) ? pendiente.toString() : '0',
            idAlmacen: sugerido ?? null,
          };
        }),
    };
  }

  // ── Pedir, cancelar, reabrir ────────────────────────────────────────────────────────────

  /** Aprobada → pedida al proveedor (CommandeFournisseur::commande). */
  async pedir(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<ResultadoRecepcion> {
    this.exigir(actor, tiene, 'fournisseur.commande.commander', 'pedir órdenes de compra');
    const e = validar(esquemaPedir, entrada);
    const cfg = await this.config();
    if (!e.idMetodo && !cfg.metodoOpcional) {
      throw new BadRequestException({ error: 'Indique cómo se hizo el pedido (método).' });
    }
    const alcance = await this.visible(actor, id, tiene);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const fecha = `${e.fecha ?? ahora.slice(0, 10)} 00:00:00`;
    return this.transacciones.ejecutar(async (tx) => {
      const o = await this.bloquear(tx, id, alcance);
      this.exigirEstado(o, [2], 'Solo se pide una orden aprobada');
      let metodo = '';
      if (e.idMetodo) {
        const codigo = await this.repositorio.metodoPedido(tx, e.idMetodo);
        if (codigo === null) throw new BadRequestException({ error: 'El método no existe.' });
        metodo = METODOS[codigo] ?? codigo;
      }
      const nota = e.comentario
        ? concatenar(await this.repositorio.notaPrivada(tx, id), `Comentario: ${e.comentario}`)
        : await this.repositorio.notaPrivada(tx, id);
      if (
        !(await this.repositorio.pedir(tx, id, {
          fecha,
          metodo: e.idMetodo ?? 0,
          notaPrivada: nota,
        }))
      ) {
        throw this.cambio(o);
      }
      const etiqueta = `Orden de compra ${o.ref} enviada (${metodo})`;
      await this.evento(tx, actor, o, ahora, {
        codigo: 'AC_ORDER_SUPPLIER_SUBMIT',
        etiqueta,
        nota: e.comentario ? `${etiqueta}\nComentario: ${e.comentario}` : etiqueta,
      });
      return this.resultado(o, 3);
    });
  }

  /** Aprobada → cancelada (CommandeFournisseur::cancel). */
  async cancelar(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<ResultadoRecepcion> {
    this.exigir(actor, tiene, 'fournisseur.commande.commander', 'cancelar órdenes de compra');
    const { motivo } = validar(esquemaMotivo, entrada);
    const alcance = await this.visible(actor, id, tiene);
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const o = await this.bloquear(tx, id, alcance);
      this.exigirEstado(o, [2], 'Solo se cancela una orden aprobada');
      if (!(await this.repositorio.cambiarEstado(tx, id, 2, 6))) throw this.cambio(o);
      const etiqueta = `Pedido ${o.ref} cancelado`;
      await this.evento(tx, actor, o, ahora, {
        codigo: 'AC_ORDER_SUPPLIER_CANCEL',
        etiqueta,
        nota: motivo ? `${etiqueta}\nRazón: ${motivo}` : etiqueta,
      });
      return this.resultado(o, 6);
    });
  }

  /**
   * Reabrir (action=reopen): pedida → aprobada, recibida → recibida parcialmente → pedida,
   * cancelada → aprobada o pedida, rechazada → validada. Quita la marca de facturada.
   * (Validada o aprobada → borrador está en OrdenesCompraEdicionService.aBorrador.)
   */
  async reabrir(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoCompras,
  ): Promise<ResultadoRecepcion> {
    this.exigir(actor, tiene, 'fournisseur.commande.commander', 'reabrir órdenes de compra');
    const alcance = await this.visible(actor, id, tiene);
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const o = await this.bloquear(tx, id, alcance);
      const a = REABRIR_A[o.estado];
      if (a === undefined) {
        throw new ConflictException({
          error: `${o.ref} está ${ESTADOS[o.estado]?.toLowerCase()}: no hay nada que reabrir.`,
        });
      }
      if (!(await this.repositorio.reabrir(tx, id, o.estado, a))) throw this.cambio(o);
      if (o.estado === 5) await this.repositorio.fechaRecepcion(tx, id, null);
      await this.evento(tx, actor, o, ahora, {
        codigo: 'AC_ORDER_SUPPLIER_MODIFY',
        etiqueta: `Pedido ${o.ref} reabierto`,
        nota: `Pedido ${o.ref} reabierto`,
        cambios: [
          {
            campo: 'fk_statut',
            etiqueta: 'Estado',
            antes: ESTADOS[o.estado] ?? '',
            despues: ESTADOS[a] ?? '',
          },
        ],
      });
      return this.resultado(o, a);
    });
  }

  // ── Recibir ─────────────────────────────────────────────────────────────────────────────

  /**
   * Recibir productos (dispatch.php del núcleo, sin el módulo Recepción): un despacho por línea
   * en llx_receptiondet_batch, la entrada de stock si corresponde y el estado de la orden
   * (calcAndSetStatusDispatch: recibida si llegó todo y se pide cerrar; si no, parcial).
   */
  async recibir(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<ResultadoRecepcion> {
    const cfg = await this.config();
    if (!this.puedeRecibir(actor, tiene, cfg)) {
      throw new ForbiddenException({ error: 'No tiene permiso para recibir órdenes de compra.' });
    }
    if (cfg.moduloRecepcion) {
      throw new ConflictException({
        error: 'Esta empresa usa el módulo Recepciones: reciba la orden en Dolibarr.',
      });
    }
    const e = validar(esquemaRecibir, entrada);
    const repetidas = e.lineas.map((l) => `${l.idLinea}-${l.idAlmacen}`);
    if (new Set(repetidas).size !== repetidas.length) {
      throw new BadRequestException({ error: 'Hay una línea repetida con la misma bodega.' });
    }
    const alcance = await this.visible(actor, id, tiene);
    const bodegas = new Set((await this.bodegas(actor, tiene)).map((b) => b.id));
    for (const l of e.lineas) {
      if (!bodegas.has(l.idAlmacen)) {
        throw new BadRequestException({
          error: 'La bodega no existe, está cerrada o no es de su almacén.',
        });
      }
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const o = await this.bloquear(tx, id, alcance);
      this.exigirEstado(o, [3, 4, 5], 'Solo se recibe una orden pedida');
      const lineas = new Map(
        (await this.repositorio.lineasPorRecibir(tx, id, false)).map((l) => [l.id, l]),
      );
      const porLinea = new Map<number, Decimal>();
      for (const r of e.lineas) {
        const l = lineas.get(r.idLinea);
        if (!l || l.idProducto === null || l.tipo !== 0) {
          throw new BadRequestException({ error: 'La línea no existe o no es un producto.' });
        }
        const cantidad = Decimal.desdeTexto(r.cantidad);
        if (!cantidad.mayorQue(Decimal.CERO)) {
          throw new BadRequestException({
            error: `${l.ref ?? ''}: la cantidad debe ser mayor que 0.`,
          });
        }
        porLinea.set(l.id, (porLinea.get(l.id) ?? Decimal.CERO).sumar(cantidad));
        if (cfg.mueveStock && cfg.lotes && l.porLotes) {
          throw new ConflictException({
            error: `${l.ref ?? ''} va por lotes o series: reciba la orden en Dolibarr.`,
          });
        }
      }
      if (!cfg.masDeLoPedido) {
        for (const [idLinea, recibe] of porLinea) {
          const l = lineas.get(idLinea)!;
          const pendiente = Decimal.desdeValorPhp(l.cantidad).restar(
            Decimal.desdeValorPhp(l.recibido),
          );
          if (recibe.mayorQue(pendiente)) {
            throw new BadRequestException({
              error: `${l.ref ?? ''}: solo faltan ${pendiente.mayorQue(Decimal.CERO) ? pendiente.toString() : '0'} por recibir.`,
            });
          }
        }
      }
      const codigo = ahora.replace(/\D/g, '');
      const comentario = e.comentario ?? '';
      // Productos bloqueados en orden de id, antes de tocar sus existencias.
      if (cfg.mueveStock) {
        const productos = [...new Set(e.lineas.map((r) => lineas.get(r.idLinea)!.idProducto!))];
        for (const p of productos.sort((a, b) => a - b)) {
          await this.movimientos.bloquearProducto(tx, p);
        }
      }
      for (const r of e.lineas) {
        const l = lineas.get(r.idLinea)!;
        await this.repositorio.insertarDespacho(tx, {
          idOrden: id,
          idLinea: l.id,
          idProducto: l.idProducto!,
          cantidad: r.cantidad,
          idAlmacen: r.idAlmacen,
          idUsuario: actor.id,
          ahora,
          estado: cfg.estadoDespacho ? 0 : 1,
          comentario,
        });
        if (cfg.mueveStock) {
          await this.movimientos.registrar(tx, {
            idUsuario: actor.id,
            idAlmacen: r.idAlmacen,
            idProducto: l.idProducto!,
            cantidad: Number(r.cantidad),
            precio: Number(this.costoUnitario(l, cfg).toString()),
            etiqueta: comentario,
            codigo,
            fecha: ahora,
            origen: { tipo: 'order_supplier', id },
            causa: null,
            tipo: 3,
            lote: '',
            decimalesPmp: cfg.decimalesUnitario,
          });
        }
      }
      const estado = await this.estadoTrasRecibir(tx, id, e.cerrar, cfg);
      return this.cerrarRecepcion(tx, actor, o, estado, ahora, comentario);
    });
  }

  /** Quitar un despacho (confirm_deleteline de dispatch.php) y devolver su stock si entró. */
  async deshacerRecepcion(
    actor: UsuarioAutenticado,
    id: number,
    idDespacho: number,
    tiene: TienePermisoCompras,
  ): Promise<ResultadoRecepcion> {
    const cfg = await this.config();
    if (!this.puedeRecibir(actor, tiene, cfg)) {
      throw new ForbiddenException({ error: 'No tiene permiso para recibir órdenes de compra.' });
    }
    const alcance = await this.visible(actor, id, tiene);
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const o = await this.bloquear(tx, id, alcance);
      this.exigirEstado(o, [3, 4, 5], 'Solo se deshace la recepción de una orden pedida');
      const d = await this.repositorio.despacho(tx, id, idDespacho);
      if (!d) throw new NotFoundException({ error: 'Esa recepción no existe.' });
      if (d.idRecepcion !== null) {
        throw new ConflictException({
          error: 'Viene de una recepción de Dolibarr: deshágala desde esa recepción.',
        });
      }
      const linea = (await this.repositorio.lineasPorRecibir(tx, id, false)).find(
        (l) => l.id === d.idLinea,
      );
      const devolver =
        cfg.mueveStock &&
        d.idAlmacen !== null &&
        d.idProducto > 0 &&
        (await this.movimientos.tieneMovimientos(tx, 'order_supplier', id));
      if (devolver) {
        await this.movimientos.bloquearProducto(tx, d.idProducto);
        // Como _create de Dolibarr con STOCK_DISALLOW_NEGATIVE_TRANSFER: si ya salieron, no se devuelven.
        const hay = await this.movimientos.existencia(tx, d.idProducto, d.idAlmacen!);
        if (cfg.sinNegativos && hay < Number(d.cantidad)) {
          throw new ConflictException({
            error: `En la bodega solo quedan ${hay} de ${linea?.ref ?? 'ese producto'}: no se puede deshacer la recepción de ${Decimal.desdeValorPhp(d.cantidad).toString()}.`,
          });
        }
      }
      if (!(await this.repositorio.borrarDespacho(tx, d.id))) {
        throw new NotFoundException({ error: 'Esa recepción no existe.' });
      }
      if (devolver) {
        await this.movimientos.registrar(tx, {
          idUsuario: actor.id,
          idAlmacen: d.idAlmacen!,
          idProducto: d.idProducto,
          cantidad: -Number(d.cantidad),
          precio: linea ? Number(this.costoUnitario(linea, cfg).toString()) : 0,
          etiqueta: d.comentario ?? '',
          // MouvementStock::livraison sin inventorycode, como confirm_deleteline de dispatch.php.
          codigo: null,
          fecha: ahora,
          origen: { tipo: 'order_supplier', id },
          causa: null,
          tipo: 2,
          lote: '',
          decimalesPmp: cfg.decimalesUnitario,
        });
      }
      // Corrige Dolibarr: el estado se recalcula (no queda "Recibida" sin lo recibido).
      const recibido = await this.repositorio.recibidoPorProducto(tx, id, cfg.estadoDespacho);
      const algo = [...recibido.values()].some((q) =>
        Decimal.desdeValorPhp(q).mayorQue(Decimal.CERO),
      );
      const a = !algo ? 3 : o.estado === 5 ? 4 : o.estado;
      if (a !== o.estado) {
        if (!(await this.repositorio.cambiarEstado(tx, id, o.estado, a))) throw this.cambio(o);
        if (o.estado === 5) await this.repositorio.fechaRecepcion(tx, id, null);
      }
      const ref = linea?.ref ?? '';
      await this.evento(tx, actor, o, ahora, {
        codigo: 'AC_ORDER_SUPPLIER_MODIFY',
        etiqueta: `Recepción deshecha en ${o.ref}`,
        nota: `Se quitó la recepción de ${Decimal.desdeValorPhp(d.cantidad).toString()} de ${ref} en ${o.ref}`,
        cambios:
          a !== o.estado
            ? [
                {
                  campo: 'fk_statut',
                  etiqueta: 'Estado',
                  antes: ESTADOS[o.estado] ?? '',
                  despues: ESTADOS[a] ?? '',
                },
              ]
            : undefined,
      });
      return this.resultado(o, a);
    });
  }

  /**
   * Clasificar recibido sin registrar cantidades (CommandeFournisseur::Livraison): llegó todo,
   * una parte, nunca llegó o se canceló. No mueve stock.
   */
  async clasificarRecibido(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<ResultadoRecepcion> {
    const cfg = await this.config();
    if (!this.puedeRecibir(actor, tiene, cfg)) {
      throw new ForbiddenException({ error: 'No tiene permiso para recibir órdenes de compra.' });
    }
    const e = validar(esquemaClasificarRecibido, entrada);
    const alcance = await this.visible(actor, id, tiene);
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const o = await this.bloquear(tx, id, alcance);
      this.exigirEstado(o, [3, 4], 'Solo se clasifica la recepción de una orden pedida');
      if (cfg.estadoDespacho && e.tipo === 'total') {
        const lineas = await this.repositorio.lineasPorRecibir(tx, id, false);
        const aprobado = await this.repositorio.lineasPorRecibir(tx, id, true);
        const total = (ls: LineaPorRecibir[]) =>
          ls.reduce((s, l) => s.sumar(Decimal.desdeValorPhp(l.recibido)), Decimal.CERO);
        if (total(lineas).mayorQue(total(aprobado))) {
          throw new ConflictException({
            error: 'Hay recepciones sin aprobar: apruébelas antes de cerrar la orden.',
          });
        }
      }
      const fecha = e.tipo === 'total' ? `${e.fecha ?? ahora.slice(0, 10)} 00:00:00` : null;
      return this.cerrarRecepcion(
        tx,
        actor,
        o,
        TIPOS_RECIBIDO[e.tipo],
        ahora,
        e.comentario ?? '',
        fecha,
      );
    });
  }

  /** Marcar la orden como facturada (CommandeFournisseur::classifyBilled). */
  async clasificarFacturada(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoCompras,
  ): Promise<ResultadoRecepcion> {
    const cfg = await this.config();
    if (!this.puedeFacturar(actor, tiene, cfg)) {
      throw new ForbiddenException({
        error: 'No tiene permiso para clasificar órdenes de compra como facturadas.',
      });
    }
    const alcance = await this.visible(actor, id, tiene);
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const o = await this.bloquear(tx, id, alcance);
      if (o.estado < 2 || o.estado === 7 || o.estado === 6 || o.estado === 9) {
        throw new ConflictException({
          error: `Solo se clasifica facturada una orden aprobada o posterior; ${o.ref} está ${ESTADOS[o.estado]?.toLowerCase()}.`,
        });
      }
      if (await this.repositorio.facturada(tx, id)) {
        throw new ConflictException({ error: `La orden ${o.ref} ya está facturada.` });
      }
      if (
        cfg.sinClasificarSinFactura &&
        (await this.repositorio.facturasVinculadas(tx, id)) === 0
      ) {
        throw new ConflictException({
          error: 'La orden no tiene facturas: haga la factura del proveedor desde la orden.',
        });
      }
      if (!(await this.repositorio.clasificarFacturada(tx, id))) throw this.cambio(o);
      const etiqueta = `Orden de compra ${o.ref} clasificada como facturada`;
      await this.evento(tx, actor, o, ahora, {
        codigo: 'AC_ORDER_SUPPLIER_CLASSIFY_BILLED',
        etiqueta,
        nota: etiqueta,
      });
      return this.resultado(o, o.estado);
    });
  }

  // ── Internos ────────────────────────────────────────────────────────────────────────────

  private async config() {
    const v = await this.constantes.valores([
      'MAIN_MODULE_RECEPTION',
      'MAIN_MODULE_STOCK',
      'MAIN_MODULE_PRODUCTBATCH',
      'MAIN_MODULE_FACTURE',
      'STOCK_CALCULATE_ON_SUPPLIER_DISPATCH_ORDER',
      'STOCK_CALCULATE_ON_SUPPLIER_BILL',
      'STOCK_EXCLUDE_DISCOUNT_FOR_PMP',
      'INTEGROS_STOCK_INCREASE_ON_ORDER',
      'INTEGROS_STOCK_INCREASE_ON_BOTH',
      'INTEGROS_STOCK_INCREASE_ON_INVOICE',
      'SUPPLIER_ORDER_USE_DISPATCH_STATUS',
      'SUPPLIER_ORDER_MORE_THAN_WISHED',
      'SUPPLIER_ORDER_MODE_OPTIONAL',
      'SUPPLIER_ORDER_DISABLE_CLASSIFY_BILLED_FROM_SUPPLIER_ORDER',
      'MAIN_MAX_DECIMALS_UNIT',
      'STOCK_DISALLOW_NEGATIVE_TRANSFER',
    ]);
    const stockEnOtroLado =
      uno(v.get('INTEGROS_STOCK_INCREASE_ON_ORDER')) ||
      uno(v.get('INTEGROS_STOCK_INCREASE_ON_BOTH')) ||
      uno(v.get('INTEGROS_STOCK_INCREASE_ON_INVOICE')) ||
      activa(v.get('STOCK_CALCULATE_ON_SUPPLIER_BILL'));
    const decimales = Number.parseInt(v.get('MAIN_MAX_DECIMALS_UNIT') ?? '', 10);
    return {
      moduloRecepcion: activa(v.get('MAIN_MODULE_RECEPTION')),
      mueveStock:
        activa(v.get('MAIN_MODULE_STOCK')) &&
        activa(v.get('STOCK_CALCULATE_ON_SUPPLIER_DISPATCH_ORDER')) &&
        !stockEnOtroLado,
      lotes: activa(v.get('MAIN_MODULE_PRODUCTBATCH')),
      moduloFacturas: activa(v.get('MAIN_MODULE_FACTURE')),
      sinDescuentoEnPmp: activa(v.get('STOCK_EXCLUDE_DISCOUNT_FOR_PMP')),
      estadoDespacho: activa(v.get('SUPPLIER_ORDER_USE_DISPATCH_STATUS')),
      masDeLoPedido: activa(v.get('SUPPLIER_ORDER_MORE_THAN_WISHED')),
      metodoOpcional: activa(v.get('SUPPLIER_ORDER_MODE_OPTIONAL')),
      sinClasificarSinFactura:
        activa(v.get('MAIN_MODULE_FACTURE')) &&
        activa(v.get('SUPPLIER_ORDER_DISABLE_CLASSIFY_BILLED_FROM_SUPPLIER_ORDER')),
      sinNegativos:
        (Number.parseInt(v.get('STOCK_DISALLOW_NEGATIVE_TRANSFER') ?? '', 10) || 0) !== 0,
      decimalesUnitario: Number.isFinite(decimales) && decimales >= 0 ? decimales : 5,
    };
  }

  private puedeRecibir(
    actor: UsuarioAutenticado,
    tiene: TienePermisoCompras,
    cfg: { moduloRecepcion: boolean },
  ) {
    return (
      actor.admin ||
      tiene(cfg.moduloRecepcion ? 'reception.creer' : 'fournisseur.commande.receptionner')
    );
  }

  /** Botón "Clasificar facturada" de la ficha de integros. */
  private puedeFacturar(
    actor: UsuarioAutenticado,
    tiene: TienePermisoCompras,
    cfg: { moduloFacturas: boolean },
  ) {
    if (actor.admin) return true;
    const crear = tiene('fournisseur.commande.creer') || tiene('supplier_order.creer');
    return (
      crear &&
      (!cfg.moduloFacturas || tiene('fournisseur.facture.creer') || tiene('supplier_invoice.creer'))
    );
  }

  /** Costo de la entrada: precio unitario con el descuento de la línea (salvo STOCK_EXCLUDE_DISCOUNT_FOR_PMP). */
  private costoUnitario(
    l: LineaPorRecibir,
    cfg: { sinDescuentoEnPmp: boolean; decimalesUnitario: number },
  ): Decimal {
    const precio = Decimal.desdeValorPhp(l.precio);
    const descuento = Decimal.desdeValorPhp(l.descuento);
    if (cfg.sinDescuentoEnPmp || !descuento.mayorQue(Decimal.CERO)) return precio;
    return precio
      .multiplicar(CIEN.restar(descuento))
      .dividir(CIEN)
      .redondear(cfg.decimalesUnitario);
  }

  /**
   * calcAndSetStatusDispatch: compara lo recibido con lo pedido por producto. Todo (o más, con
   * SUPPLIER_ORDER_MORE_THAN_WISHED) y cerrar → recibida (5); si no → parcial (4).
   */
  private async estadoTrasRecibir(
    tx: LegacyTx,
    id: number,
    cerrar: boolean,
    cfg: { estadoDespacho: boolean; masDeLoPedido: boolean },
  ): Promise<4 | 5> {
    const pedido = new Map<number, Decimal>();
    for (const l of await this.repositorio.lineasPorRecibir(tx, id, cfg.estadoDespacho)) {
      if (l.idProducto === null || l.tipo !== 0) continue;
      pedido.set(
        l.idProducto,
        (pedido.get(l.idProducto) ?? Decimal.CERO).sumar(Decimal.desdeValorPhp(l.cantidad)),
      );
    }
    const recibido = await this.repositorio.recibidoPorProducto(tx, id, cfg.estadoDespacho);
    const llego = (p: number) => Decimal.desdeValorPhp(recibido.get(p) ?? '0');
    const mismosProductos =
      [...recibido.keys()].every((p) => pedido.has(p)) &&
      [...pedido.keys()].every((p) => recibido.has(p));
    const exacto =
      mismosProductos &&
      [...pedido].every(([p, q]) => !llego(p).mayorQue(q) && !q.mayorQue(llego(p)));
    const completo =
      exacto || (cfg.masDeLoPedido && [...pedido].every(([p, q]) => !q.mayorQue(llego(p))));
    return completo && cerrar ? 5 : 4;
  }

  /** Livraison: estado (solo desde pedida o parcial), fecha de recepción y evento. */
  private async cerrarRecepcion(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    o: OrdenBloqueada,
    estado: number,
    ahora: string,
    comentario: string,
    fecha: string | null = ahora,
  ): Promise<ResultadoRecepcion> {
    let final = o.estado;
    if (o.estado === 3 || o.estado === 4) {
      if (
        estado !== o.estado &&
        !(await this.repositorio.cambiarEstado(tx, o.id, o.estado, estado))
      ) {
        throw this.cambio(o);
      }
      final = estado;
      if (estado === 5) await this.repositorio.fechaRecepcion(tx, o.id, fecha);
    }
    const etiqueta =
      final === 5
        ? `Orden de compra ${o.ref} recibida`
        : final === 7
          ? `Orden de compra ${o.ref} cerrada sin recibir`
          : `Orden de compra ${o.ref} recibida parcialmente`;
    await this.evento(tx, actor, o, ahora, {
      codigo: 'AC_ORDER_SUPPLIER_RECEIVE',
      etiqueta,
      nota: comentario ? `${etiqueta}\nComentario: ${comentario}` : etiqueta,
    });
    return this.resultado(o, final);
  }

  private exigir(
    actor: UsuarioAutenticado,
    tiene: TienePermisoCompras,
    permiso: string,
    accion: string,
  ) {
    if (!actor.admin && !tiene(permiso)) {
      throw new ForbiddenException({ error: `No tiene permiso para ${accion}.` });
    }
  }

  private exigirEstado(o: OrdenBloqueada, estados: number[], mensaje: string) {
    if (!estados.includes(o.estado)) {
      throw new ConflictException({
        error: `${mensaje}; ${o.ref} está ${ESTADOS[o.estado]?.toLowerCase()}.`,
      });
    }
  }

  private cambio(o: OrdenBloqueada) {
    return new ConflictException({
      error: `La orden ${o.ref} cambió de estado: vuelva a cargarla.`,
    });
  }

  /** 404 si el usuario no ve la orden (empresa, comercial, almacén), como la consulta. */
  private async visible(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoCompras,
  ): Promise<AlcanceFacturasProveedor> {
    const alcance = await this.alcances.alcance(actor, tiene);
    if (!(await this.consulta.ficha(id, alcance))) {
      throw new NotFoundException({ error: 'La orden de compra no existe.' });
    }
    return alcance;
  }

  private async bloquear(tx: LegacyTx, id: number, alcance: AlcanceFacturasProveedor) {
    const o = await this.edicion.bloquear(tx, id, alcance.entidad);
    if (!o) throw new NotFoundException({ error: 'La orden de compra no existe.' });
    return o;
  }

  /**
   * Bodegas donde se recibe: abiertas, sin la sucursal que tiene hijos (se eligen sus hijos, como
   * integrosQuitarSucursales) y, con compras por almacén, solo las del usuario.
   */
  private async bodegas(actor: UsuarioAutenticado, tiene: TienePermisoCompras) {
    const [jerarquia, alcance] = await Promise.all([
      this.almacenes.jerarquia(),
      this.alcances.alcance(actor, tiene),
    ]);
    const lista = jerarquia.flatMap((s) =>
      s.hijos.length === 0
        ? [{ id: s.id, nombre: s.nombre }]
        : s.hijos.map((h) => ({ id: h.id, nombre: `${s.nombre} › ${h.nombre}` })),
    );
    return alcance.almacenes === null
      ? lista
      : lista.filter((a) => alcance.almacenes?.includes(a.id));
  }

  private resultado(o: OrdenBloqueada, estado: number): ResultadoRecepcion {
    return { id: o.id, ref: o.ref, estado: ESTADO_RESULTADO[estado] ?? 'borrador' };
  }

  private async evento(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    o: OrdenBloqueada,
    ahora: string,
    e: Pick<EventoAgenda, 'codigo' | 'etiqueta' | 'nota' | 'cambios'>,
  ) {
    const constante = `MAIN_AGENDA_ACTIONAUTO_${e.codigo.replace(/^AC_/, '')}`;
    const v = await this.constantes.valores(['MAIN_MODULE_AGENDA', constante]);
    if (!activa(v.get('MAIN_MODULE_AGENDA')) || !activa(v.get(constante))) return;
    await this.edicion.registrarEvento(tx, {
      ...e,
      idOrden: o.id,
      idTercero: o.idTercero,
      idUsuario: actor.id,
      entidad: actor.entity,
      ahora,
    });
  }
}
