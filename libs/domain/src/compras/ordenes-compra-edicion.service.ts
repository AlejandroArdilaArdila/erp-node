import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado, type LegacyTx } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { DocumentosService } from '@erp/domain/documentos';
import { AlmacenesService, MovimientosStockService } from '@erp/domain/inventario';
import { calcularTotalesLinea } from '@erp/dolibarr';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { AlcanceComprasService, type TienePermisoCompras } from './alcance-compras.service.js';
import type { AlcanceFacturasProveedor } from './facturas-proveedor.repositorio.js';
import {
  type DatosCabecera,
  type EventoAgenda,
  type LineaGuardar,
  type OrdenBloqueada,
  OrdenesCompraEdicionRepositorio,
} from './ordenes-compra-edicion.repositorio.js';
import { OrdenesCompraRepositorio } from './ordenes-compra.repositorio.js';

/** Un número a la vez: el consecutivo de muguet sale de MAX(ref). */
const CANDADO_NUMERACION = 'ordenes-compra-numeracion';
const MAX_LINEAS = 500;
const DECIMAL = /^\d{1,15}(\.\d{1,8})?$/;

const decimal = (
  nombre: string,
  { positivo = false, maximo }: { positivo?: boolean; maximo?: number } = {},
) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim().replace(',', '.'))
    .refine((v) => DECIMAL.test(v), `${nombre}: número inválido`)
    .refine(
      (v) => !positivo || Decimal.desdeTexto(v).mayorQue(Decimal.CERO),
      `${nombre} debe ser mayor que cero`,
    )
    .refine(
      (v) =>
        maximo === undefined || !Decimal.desdeTexto(v).mayorQue(Decimal.desdeTexto(String(maximo))),
      `${nombre}: máximo ${maximo}`,
    );
const textoOpcional = (max: number, nombre: string) =>
  z
    .string()
    .trim()
    .max(max, `${nombre}: máximo ${max} caracteres`)
    .nullish()
    .transform((v) => (v ? v : null));
const FECHA = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha de entrega inválida')
  .nullish()
  .transform((v) => v ?? null);
const idOpcional = z
  .number()
  .int()
  .positive()
  .nullish()
  .transform((v) => v ?? null);

const esquemaLinea = z
  .object({
    idProducto: z.number({ error: 'Elija el producto' }).int().positive(),
    cantidad: decimal('Cantidad', { positivo: true }),
    /** Sin precio: el de la lista de precios del proveedor. */
    precio: decimal('Precio').nullish(),
    precioIncluyeIva: z.boolean().optional(),
    descuento: decimal('Descuento', { maximo: 100 }).nullish(),
    iva: decimal('IVA', { maximo: 100 }).nullish(),
    descripcion: textoOpcional(2000, 'Descripción'),
  })
  .strict();

const camposCabecera = {
  refProveedor: textoOpcional(255, 'Ref. del proveedor'),
  entrega: FECHA,
  condicionPago: idOpcional,
  modoPago: idOpcional,
  notaPublica: textoOpcional(65000, 'Nota pública'),
  notaPrivada: textoOpcional(65000, 'Nota privada'),
  idAlmacen: idOpcional,
  /**
   * % de descuento global del proveedor: informativo (no cambia los totales; se aplica en el
   * egreso). Con descuento, las observaciones (nota pública) son obligatorias.
   */
  descuentoGlobal: decimal('Descuento global', { maximo: 100 })
    .nullish()
    .transform((v) => (v === null || v === undefined || Number(v) === 0 ? null : v)),
};

const esquemaCrear = z
  .object({
    idProveedor: z.number({ error: 'Elija el proveedor' }).int().positive(),
    /** Línea (categoría de proveedor) con la que se arma la orden; el proveedor debe estar en ella. */
    idLinea: idOpcional,
    ...camposCabecera,
    lineas: z.array(esquemaLinea).max(MAX_LINEAS, `Máximo ${MAX_LINEAS} líneas`).default([]),
  })
  .strict();
const esquemaCabecera = z.object(camposCabecera).partial().strict();
const esquemaEditarLinea = esquemaLinea.omit({ idProducto: true });
const esquemaValidar = z.object({ aprobar: z.boolean().optional() }).strict();
const esquemaRechazar = z.object({ motivo: textoOpcional(1000, 'Motivo') }).strict();

type EntradaLinea = z.infer<typeof esquemaLinea>;

/** Lo que la grilla por línea deja en la orden: cantidad 0 quita el producto. */
export interface LineaPedido {
  idProducto: number;
  cantidad: string;
  /** Precio unitario neto sin IVA (sin descuento aparte). */
  precio: string;
}

const MENSAJE_OBSERVACIONES =
  'Con descuento global, las observaciones son obligatorias: explique el descuento.';

function validar<T>(esquema: z.ZodType<T>, entrada: unknown): T {
  const r = esquema.safeParse(entrada ?? {});
  if (!r.success) {
    throw new BadRequestException({ error: r.error.issues.map((i) => i.message).join('. ') });
  }
  return r.data;
}

const activa = (v: string | undefined) => !['', '0'].includes((v ?? '').trim());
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

export interface AccionesOrden {
  editar: boolean;
  editarNotas: boolean;
  validar: boolean;
  validarYAprobar: boolean;
  aprobar: boolean;
  aprobar2: boolean;
  rechazar: boolean;
  aBorrador: boolean;
  borrar: boolean;
  /** La orden pasa del umbral de doble aprobación. */
  dobleAprobacion: boolean;
}

export interface ResultadoOrden {
  id: number;
  ref: string;
  estado: string;
}

/**
 * Crear, editar, validar, aprobar, rechazar, devolver a borrador y borrar órdenes de compra desde
 * la aplicación web (reemplaza esas acciones de la ficha de integros, fourn/commande/card.php,
 * sobre CommandeFournisseur de Dolibarr 24).
 *
 * Permisos: crear y editar, fournisseur.commande.creer; validar, el mismo (o
 * fournisseur.supplier_order_advance.validate con MAIN_USE_ADVANCED_PERMS); aprobar y rechazar,
 * fournisseur.commande.approuver (segundo nivel: approve2); borrar, creer en borrador o supprimer.
 *
 * Corrige integros (verificado en su código):
 * - Aprobar dos veces (doble clic o reintento) volvía a ejecutar todo aunque la orden ya no estuviera
 *   validada: ahora cada cambio de estado exige el estado de origen y falla si otro lo cambió.
 * - Validar no revisaba el número que da la numeración (podía guardar la ref "-1") y dos
 *   validaciones a la vez podían tomar el mismo: ahora se numera con un candado y se revisa.
 * - El segundo nivel de aprobación solo exigía `approuver` y lo podía hacer el mismo usuario del
 *   primero: ahora exige `approve2` y otro usuario.
 * - Rechazar y borrar no miraban el estado (se podía rechazar o borrar una orden recibida): se
 *   rechaza una validada y se borra un borrador (o una rechazada, con `supprimer`), sin recepciones
 *   ni movimientos de stock.
 * - Reabrir no revisaba permisos ni revertía el stock: ahora exige el permiso y no reabre una orden
 *   que movió stock.
 * - El botón "Validar y aprobar" solo validaba: ahora aprueba en el mismo paso si se pide.
 * - Una línea con cantidad 0 se aceptaba al agregarla y se volvía 1 al editarla: ahora se rechaza.
 * - La cabecera y el almacén se podían cambiar en cualquier estado: ahora solo en borrador (la ref.
 *   del proveedor, la entrega y las notas, hasta que se reciba).
 */
@Injectable()
export class OrdenesCompraEdicionService {
  private readonly logger = new Logger(OrdenesCompraEdicionService.name);

  constructor(
    private readonly repositorio: OrdenesCompraEdicionRepositorio,
    private readonly consulta: OrdenesCompraRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly alcances: AlcanceComprasService,
    private readonly almacenes: AlmacenesService,
    private readonly movimientos: MovimientosStockService,
    private readonly documentos: DocumentosService,
    private readonly reloj: Reloj,
  ) {}

  // ── Opciones del formulario ─────────────────────────────────────────────────────────────

  async opciones(actor: UsuarioAutenticado, tiene: TienePermisoCompras) {
    this.exigir(actor, tiene, 'fournisseur.commande.creer', 'crear órdenes de compra');
    const [pago, almacenes, regla] = await Promise.all([
      this.consulta.opcionesPago(),
      this.almacenes.jerarquia(),
      this.reglaAlmacen(actor, tiene),
    ]);
    const lista = almacenes.flatMap((s) => [
      { id: s.id, nombre: s.nombre },
      ...s.hijos.map((h) => ({ id: h.id, nombre: `${s.nombre} › ${h.nombre}` })),
    ]);
    return {
      ...pago,
      almacenes: regla.permitidos ? lista.filter((a) => regla.permitidos?.includes(a.id)) : lista,
      almacenObligatorio: regla.obligatorio,
      almacenPorDefecto: regla.porDefecto,
    };
  }

  async buscarProveedores(actor: UsuarioAutenticado, q: unknown, tiene: TienePermisoCompras) {
    this.exigir(actor, tiene, 'fournisseur.commande.creer', 'crear órdenes de compra');
    const texto = typeof q === 'string' ? q.trim().slice(0, 100) : '';
    if (texto.length < 2) return [];
    return this.consulta.buscarProveedores(texto, await this.alcances.alcance(actor, tiene));
  }

  async buscarProductos(
    actor: UsuarioAutenticado,
    q: unknown,
    idProveedor: unknown,
    tiene: TienePermisoCompras,
  ) {
    this.exigir(actor, tiene, 'fournisseur.commande.creer', 'crear órdenes de compra');
    const texto = typeof q === 'string' ? q.trim().slice(0, 100) : '';
    const proveedor =
      typeof idProveedor === 'string' || typeof idProveedor === 'number'
        ? Number.parseInt(String(idProveedor), 10)
        : 0;
    if (texto.length < 2 || !(proveedor > 0)) return [];
    return this.consulta.buscarProductos(texto, proveedor, actor.entity);
  }

  /** Qué puede hacer el usuario con la orden, según su estado y permisos (botones de la ficha). */
  async acciones(
    actor: UsuarioAutenticado,
    o: {
      estadoDolibarr: number;
      aprobadaPor: string | null;
      aprobada2Por: string | null;
      subtotal: string;
    },
    tiene: TienePermisoCompras,
  ): Promise<AccionesOrden> {
    const p = (permiso: string) => actor.admin || tiene(permiso);
    const cfg = await this.constantes.valores([
      'MAIN_USE_ADVANCED_PERMS',
      'SUPPLIER_ORDER_NO_DIRECT_APPROVE',
    ]);
    const regla = await this.reglaAprobacion();
    const crear = p('fournisseur.commande.creer');
    const validar = activa(cfg.get('MAIN_USE_ADVANCED_PERMS'))
      ? p('fournisseur.supplier_order_advance.validate')
      : crear;
    const aprobar = p('fournisseur.commande.approuver') && !regla.stockAlAprobar;
    const doble =
      regla.umbral !== null && !regla.umbral.mayorQue(Decimal.desdeValorPhp(o.subtotal));
    const e = o.estadoDolibarr;
    return {
      editar: crear && e === 0,
      editarNotas: crear && e >= 0 && e <= 4,
      validar: validar && e === 0,
      validarYAprobar:
        validar && aprobar && e === 0 && !activa(cfg.get('SUPPLIER_ORDER_NO_DIRECT_APPROVE')),
      aprobar: aprobar && e === 1 && !o.aprobadaPor,
      aprobar2:
        p('fournisseur.commande.approve2') &&
        !regla.stockAlAprobar &&
        doble &&
        e === 1 &&
        !o.aprobada2Por,
      rechazar:
        (p('fournisseur.commande.approuver') || p('fournisseur.commande.approve2')) && e === 1,
      aBorrador:
        (e === 1 && (crear || p('fournisseur.commande.commander'))) ||
        (e === 2 && p('fournisseur.commande.approuver')),
      borrar:
        (e === 0 && (crear || p('fournisseur.commande.supprimer'))) ||
        (e === 9 && p('fournisseur.commande.supprimer')),
      dobleAprobacion: doble,
    };
  }

  // ── Crear y editar (borrador) ───────────────────────────────────────────────────────────

  /**
   * `despues`: lo que otro flujo guarda con la orden en la misma transacción (p. ej. el historial
   * de compras sugeridas); si falla, la orden no se crea.
   */
  async crear(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoCompras,
    despues?: (tx: LegacyTx, orden: { id: number; ref: string }) => Promise<void>,
  ): Promise<ResultadoOrden> {
    this.exigir(actor, tiene, 'fournisseur.commande.creer', 'crear órdenes de compra');
    const e = validar(esquemaCrear, entrada);
    const [alcance, regla, cfg] = await Promise.all([
      this.alcances.alcance(actor, tiene),
      this.reglaAlmacen(actor, tiene),
      this.constantes.valores(['COMMANDE_SUPPLIER_ADDON_PDF', 'MAIN_MONNAIE']),
    ]);
    const almacen = this.almacenElegido(regla, e.idAlmacen, true);
    if (almacen !== null) await this.exigirAlmacenAbierto(almacen);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const moneda = (cfg.get('MAIN_MONNAIE') ?? '').trim() || 'COP';

    return this.transacciones.ejecutar(async (tx) => {
      const proveedor = await this.repositorio.proveedor(
        tx,
        e.idProveedor,
        actor.entity,
        alcance.comercial,
      );
      if (!proveedor) {
        throw new BadRequestException({
          error: 'El proveedor no existe, no está activo o no es un proveedor.',
        });
      }
      if (e.idLinea !== null) {
        const l = await this.repositorio.proveedorEnLinea(
          tx,
          e.idLinea,
          proveedor.id,
          actor.entity,
        );
        if (!l.existe) throw new BadRequestException({ error: 'La línea no existe.' });
        if (!l.contiene) {
          throw new BadRequestException({
            error: `${proveedor.nombre} no está en la línea ${l.nombre ?? ''}.`.replace(' .', '.'),
          });
        }
      }
      if (e.descuentoGlobal !== null && !e.notaPublica) {
        throw new BadRequestException({ error: MENSAJE_OBSERVACIONES });
      }
      const condicionPago = e.condicionPago ?? proveedor.condicionPago;
      const modoPago = e.modoPago ?? proveedor.modoPago;
      await this.exigirPagos(tx, { condicionPago, modoPago });
      const { id, ref } = await this.repositorio.crear(tx, {
        idProveedor: proveedor.id,
        refProveedor: e.refProveedor,
        entrega: e.entrega,
        condicionPago,
        modoPago,
        notaPublica: e.notaPublica,
        notaPrivada: e.notaPrivada,
        entidad: actor.entity,
        idUsuario: actor.id,
        ahora,
        modeloPdf: (cfg.get('COMMANDE_SUPPLIER_ADDON_PDF') ?? '').trim(),
        moneda,
      });
      await this.repositorio.guardarAlmacen(tx, id, almacen);
      if (e.idLinea !== null || e.descuentoGlobal !== null) {
        await this.repositorio.guardarDatosErp(tx, id, {
          idLinea: e.idLinea,
          descuentoGlobal: e.descuentoGlobal,
        });
      }
      const errores: string[] = [];
      for (const [i, l] of e.lineas.entries()) {
        try {
          await this.agregarLineaEn(tx, id, proveedor.id, l, actor.entity, moneda);
        } catch (err) {
          if (!(err instanceof BadRequestException)) throw err;
          errores.push(`Línea ${i + 1}: ${(err.getResponse() as { error: string }).error}`);
        }
      }
      if (errores.length > 0) throw new BadRequestException({ error: errores.join(' ') });
      await this.recalcularTotales(tx, id);
      await this.evento(tx, actor, {
        codigo: 'AC_ORDER_SUPPLIER_MODIFY',
        etiqueta: `Orden de compra ${ref} creada (Orden de compra)`,
        nota:
          `Orden de compra ${ref} creada para ${proveedor.nombre}` +
          (e.lineas.length ? ` con ${e.lineas.length} líneas.` : '.'),
        idOrden: id,
        idTercero: null,
        ahora,
        cambios: [
          { campo: 'ref', etiqueta: 'Referencia', antes: '', despues: ref },
          { campo: 'fk_statut', etiqueta: 'Estado', antes: '', despues: 'Borrador' },
          { campo: 'fk_soc', etiqueta: 'Proveedor', antes: '', despues: proveedor.nombre },
        ],
      });
      if (despues) await despues(tx, { id, ref });
      return { id, ref, estado: 'borrador' };
    });
  }

  /** Cambia la cabecera: todo en borrador; después, solo ref. del proveedor, entrega y notas. */
  async editarCabecera(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<ResultadoOrden> {
    this.exigir(actor, tiene, 'fournisseur.commande.creer', 'modificar órdenes de compra');
    const e = validar(esquemaCabecera, entrada);
    const alcance = await this.visible(actor, id, tiene);
    const regla = 'idAlmacen' in e ? await this.reglaAlmacen(actor, tiene) : null;
    const almacen = regla ? this.almacenElegido(regla, e.idAlmacen ?? null, false) : null;
    if (almacen !== null) await this.exigirAlmacenAbierto(almacen);
    const ahora = formatearFechaHora(this.reloj.ahora());

    return this.transacciones.ejecutar(async (tx) => {
      const o = await this.bloquear(tx, id, alcance);
      const soloBorrador = ['condicionPago', 'modoPago', 'idAlmacen'].filter((k) => k in e);
      if (o.estado !== 0 && soloBorrador.length > 0) {
        throw new ConflictException({
          error: `La orden ${o.ref} no está en borrador: solo se pueden cambiar la ref. del proveedor, la entrega y las notas.`,
        });
      }
      if (o.estado >= 5) {
        throw new ConflictException({
          error: `La orden ${o.ref} está ${ESTADOS[o.estado]?.toLowerCase()}: ya no se puede modificar.`,
        });
      }
      await this.exigirPagos(tx, e);
      const antes = await this.repositorio.cabecera(tx, id);
      const { idAlmacen: _a, descuentoGlobal, ...cabecera } = e;
      const erp = await this.repositorio.datosErp(tx, id);
      const descuentoFinal =
        'descuentoGlobal' in e ? (descuentoGlobal ?? null) : erp.descuentoGlobal;
      const notaFinal = 'notaPublica' in e ? (cabecera.notaPublica ?? null) : antes.notaPublica;
      if (descuentoFinal !== null && Number(descuentoFinal) > 0 && !notaFinal?.trim()) {
        throw new BadRequestException({ error: MENSAJE_OBSERVACIONES });
      }
      await this.repositorio.actualizarCabecera(tx, id, cabecera, actor.id);
      const cambios = this.diferencias(antes, cabecera);
      const pct = (v: string | null) =>
        v === null || Number(v) === 0 ? '' : `${Decimal.desdeTexto(v).toString()} %`;
      if ('descuentoGlobal' in e && pct(erp.descuentoGlobal) !== pct(descuentoGlobal ?? null)) {
        await this.repositorio.guardarDatosErp(tx, id, {
          descuentoGlobal: descuentoGlobal ?? null,
        });
        cambios.push({
          campo: 'erp_descuento_global',
          etiqueta: 'Descuento global (informativo)',
          antes: pct(erp.descuentoGlobal),
          despues: pct(descuentoGlobal ?? null),
        });
      }
      if ('idAlmacen' in e) {
        const anterior = await this.repositorio.almacenDe(tx, id);
        if (anterior !== almacen) {
          await this.repositorio.guardarAlmacen(tx, id, almacen);
          const refs = await this.almacenes.refsPorIds([anterior ?? 0, almacen ?? 0]);
          cambios.push({
            campo: 'fk_almacen_compra',
            etiqueta: 'Almacén',
            antes: anterior ? (refs.get(anterior) ?? String(anterior)) : '',
            despues: almacen ? (refs.get(almacen) ?? String(almacen)) : '',
          });
        }
      }
      if (cambios.length > 0) {
        await this.evento(tx, actor, {
          codigo: 'AC_ORDER_SUPPLIER_MODIFY',
          etiqueta: `Orden de compra ${o.ref} modificada`,
          nota: cambios
            .map((c) => `${c.etiqueta}: ${c.antes || '(vacío)'} -> ${c.despues || '(vacío)'}`)
            .join('\n'),
          idOrden: id,
          idTercero: o.idTercero,
          ahora,
          cambios,
        });
      }
      return this.resultado(o);
    });
  }

  async agregarLinea(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ) {
    this.exigir(actor, tiene, 'fournisseur.commande.creer', 'modificar órdenes de compra');
    const l = validar(esquemaLinea, entrada);
    const alcance = await this.visible(actor, id, tiene);
    const moneda = await this.moneda();
    return this.transacciones.ejecutar(async (tx) => {
      const o = await this.bloquearBorrador(tx, id, alcance);
      if ((await this.repositorio.lineas(tx, id)).length >= MAX_LINEAS) {
        throw new ConflictException({ error: `La orden ya tiene ${MAX_LINEAS} líneas.` });
      }
      const idLinea = await this.agregarLineaEn(tx, id, o.idTercero, l, actor.entity, moneda);
      await this.recalcularTotales(tx, id);
      return { idLinea };
    });
  }

  async editarLinea(
    actor: UsuarioAutenticado,
    id: number,
    idLinea: number,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ) {
    this.exigir(actor, tiene, 'fournisseur.commande.creer', 'modificar órdenes de compra');
    const e = validar(esquemaEditarLinea, entrada);
    const alcance = await this.visible(actor, id, tiene);
    return this.transacciones.ejecutar(async (tx) => {
      const o = await this.bloquearBorrador(tx, id, alcance);
      const actual = await this.repositorio.linea(tx, id, idLinea);
      if (!actual) throw new NotFoundException({ error: 'La línea no existe.' });
      // Lo que no llega se conserva; un producto nuevo no (como updateline de Dolibarr).
      let precio = e.precio ?? null;
      let descuento = e.descuento ?? actual.descuento;
      let iva = e.iva ?? actual.iva;
      let refProveedor = actual.refProveedor;
      if (precio === null && actual.idProducto && e.cantidad !== actual.cantidad) {
        // Cambió la cantidad sin precio: la tarifa de esa cantidad, si el proveedor la tiene.
        const p = await this.repositorio.productoParaLinea(
          tx,
          actual.idProducto,
          o.idTercero,
          e.cantidad,
          actor.entity,
        );
        if (p?.tarifa) {
          precio = p.tarifa.precio;
          if (e.descuento === null || e.descuento === undefined) descuento = p.tarifa.descuento;
          if (e.iva === null || e.iva === undefined) iva = p.tarifa.iva ?? iva;
          refProveedor = p.tarifa.refProveedor ?? refProveedor;
        }
      }
      const totales = calcularTotalesLinea({
        cantidad: Decimal.desdeTexto(e.cantidad),
        precio: Decimal.desdeTexto(precio ?? actual.precioSinIva),
        descuento: Decimal.desdeTexto(descuento),
        iva: Decimal.desdeTexto(iva),
        base: precio !== null && e.precioIncluyeIva ? 'TTC' : 'HT',
      });
      await this.repositorio.actualizarLinea(tx, id, idLinea, {
        refProveedor,
        descripcion: e.descripcion ?? actual.descripcion,
        cantidad: e.cantidad,
        descuento: Decimal.desdeTexto(descuento).toString(),
        iva: Decimal.desdeTexto(iva).toString(),
        ...this.textos(totales),
      });
      await this.recalcularTotales(tx, id);
      return { idLinea };
    });
  }

  /**
   * Deja en la orden (borrador) lo pedido en la grilla por línea, en una transacción: agrega,
   * cambia o quita (cantidad 0) la línea de cada producto con su precio neto. `antes` corre en la
   * misma transacción, antes de las líneas (crear la tarifa de un producto nuevo del proveedor).
   */
  async aplicarPedido(
    actor: UsuarioAutenticado,
    id: number,
    pedido: LineaPedido[],
    tiene: TienePermisoCompras,
    antes?: (tx: LegacyTx, o: OrdenBloqueada) => Promise<void>,
  ): Promise<{ agregadas: number; cambiadas: number; quitadas: number }> {
    this.exigir(actor, tiene, 'fournisseur.commande.creer', 'modificar órdenes de compra');
    const alcance = await this.visible(actor, id, tiene);
    const moneda = await this.moneda();
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const o = await this.bloquearBorrador(tx, id, alcance);
      if (antes) await antes(tx, o);
      const existentes = await this.repositorio.lineas(tx, id);
      const porProducto = new Map<number, (typeof existentes)[number]>();
      for (const l of existentes) {
        if (l.idProducto && !porProducto.has(l.idProducto)) porProducto.set(l.idProducto, l);
      }
      let agregadas = 0;
      let cambiadas = 0;
      let quitadas = 0;
      const detalle: string[] = [];
      for (const p of pedido) {
        const cantidad = Decimal.desdeTexto(p.cantidad);
        const linea = porProducto.get(p.idProducto);
        if (!cantidad.mayorQue(Decimal.CERO)) {
          if (!linea) continue;
          if (await this.repositorio.recibidoDeLinea(tx, linea.id)) {
            throw new ConflictException({
              error: `${linea.ref ?? 'La línea'} ya tiene cantidades recibidas: no se puede quitar.`,
            });
          }
          await this.repositorio.borrarLinea(tx, id, linea.id);
          quitadas++;
          detalle.push(`${linea.ref ?? p.idProducto}: quitado`);
          continue;
        }
        if (linea) {
          const actual = await this.repositorio.linea(tx, id, linea.id);
          if (!actual) continue;
          const netoActual = Decimal.desdeTexto(actual.precioSinIva)
            .restar(
              Decimal.desdeTexto(actual.precioSinIva)
                .multiplicar(Decimal.desdeTexto(actual.descuento))
                .dividir(CIEN),
            )
            .redondear(2);
          if (
            Decimal.desdeTexto(actual.cantidad)
              .restar(cantidad)
              .absoluto()
              .mayorQue(Decimal.CERO) ||
            netoActual.restar(Decimal.desdeTexto(p.precio)).absoluto().mayorQue(Decimal.CERO)
          ) {
            const totales = calcularTotalesLinea({
              cantidad,
              precio: Decimal.desdeTexto(p.precio),
              descuento: Decimal.CERO,
              iva: Decimal.desdeTexto(actual.iva),
              base: 'HT',
            });
            await this.repositorio.actualizarLinea(tx, id, linea.id, {
              refProveedor: actual.refProveedor,
              descripcion: actual.descripcion,
              cantidad: p.cantidad,
              descuento: '0',
              iva: Decimal.desdeTexto(actual.iva).toString(),
              ...this.textos(totales),
            });
            cambiadas++;
            detalle.push(`${linea.ref ?? p.idProducto}: ${actual.cantidad} -> ${p.cantidad}`);
          }
          continue;
        }
        if (porProducto.size + agregadas - quitadas >= MAX_LINEAS) {
          throw new ConflictException({
            error: `La orden no puede pasar de ${MAX_LINEAS} líneas.`,
          });
        }
        await this.agregarLineaEn(
          tx,
          id,
          o.idTercero,
          {
            idProducto: p.idProducto,
            cantidad: p.cantidad,
            precio: p.precio,
            descuento: '0',
            descripcion: null,
          },
          actor.entity,
          moneda,
        );
        agregadas++;
        detalle.push(`${p.idProducto}: agregado ${p.cantidad}`);
      }
      if (quitadas > 0) await this.repositorio.renumerarLineas(tx, id);
      if (agregadas + cambiadas + quitadas > 0) {
        await this.recalcularTotales(tx, id);
        await this.evento(tx, actor, {
          codigo: 'AC_ORDER_SUPPLIER_MODIFY',
          etiqueta: `Orden de compra ${o.ref} modificada`,
          nota: [
            `Productos de la orden (grilla por línea): ${agregadas} agregados, ${cambiadas} cambiados, ${quitadas} quitados.`,
            ...detalle.slice(0, 100),
          ].join('\n'),
          idOrden: id,
          idTercero: o.idTercero,
          ahora,
        });
      }
      return { agregadas, cambiadas, quitadas };
    });
  }

  async borrarLinea(
    actor: UsuarioAutenticado,
    id: number,
    idLinea: number,
    tiene: TienePermisoCompras,
  ) {
    this.exigir(actor, tiene, 'fournisseur.commande.creer', 'modificar órdenes de compra');
    const alcance = await this.visible(actor, id, tiene);
    return this.transacciones.ejecutar(async (tx) => {
      await this.bloquearBorrador(tx, id, alcance);
      if (await this.repositorio.recibidoDeLinea(tx, idLinea)) {
        throw new ConflictException({
          error: 'La línea ya tiene cantidades recibidas: no se puede eliminar.',
        });
      }
      if (!(await this.repositorio.borrarLinea(tx, id, idLinea))) {
        throw new NotFoundException({ error: 'La línea no existe.' });
      }
      await this.repositorio.renumerarLineas(tx, id);
      await this.recalcularTotales(tx, id);
      return { ok: true };
    });
  }

  // ── Cambios de estado ───────────────────────────────────────────────────────────────────

  /** Borrador → validada (número definitivo); con `aprobar`, también aprobada en el mismo paso. */
  async validar(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<ResultadoOrden> {
    const { aprobar } = validar(esquemaValidar, entrada);
    const cfg = await this.constantes.valores([
      'MAIN_USE_ADVANCED_PERMS',
      'COMMANDE_SUPPLIER_ADDON_NUMBER',
      'MAIN_VERSION_LAST_INSTALL',
      'SUPPLIER_ORDER_NOCHECK_ONBUY_PRODUCTS_ONVALID',
      'SUPPLIER_ORDER_NO_DIRECT_APPROVE',
    ]);
    const permiso = activa(cfg.get('MAIN_USE_ADVANCED_PERMS'))
      ? 'fournisseur.supplier_order_advance.validate'
      : 'fournisseur.commande.creer';
    this.exigir(actor, tiene, permiso, 'validar órdenes de compra');
    if (aprobar) {
      this.exigir(actor, tiene, 'fournisseur.commande.approuver', 'aprobar órdenes de compra');
      if (activa(cfg.get('SUPPLIER_ORDER_NO_DIRECT_APPROVE'))) {
        throw new ConflictException({
          error: 'La configuración exige validar y aprobar por separado.',
        });
      }
    }
    const modulo = (cfg.get('COMMANDE_SUPPLIER_ADDON_NUMBER') ?? '').trim();
    if (modulo !== 'mod_commande_fournisseur_muguet') {
      throw new ConflictException({
        error: modulo
          ? 'La numeración de órdenes de compra configurada no está disponible aquí: valide la orden en el ERP clásico.'
          : 'No está configurada la numeración de órdenes de compra.',
      });
    }
    const prefijo =
      (Number.parseInt(cfg.get('MAIN_VERSION_LAST_INSTALL') ?? '', 10) || 0) < 5 ? 'CF' : 'PO';
    const alcance = await this.visible(actor, id, tiene);
    const doble = aprobar ? await this.reglaAprobacion() : null;
    const ahoraFecha = this.reloj.ahora();
    const ahora = formatearFechaHora(ahoraFecha);
    let refVieja = '';

    const r = await this.transacciones.ejecutarConBloqueo(CANDADO_NUMERACION, async (tx) => {
      const o = await this.bloquear(tx, id, alcance);
      if (o.estado !== 0) {
        throw new ConflictException({
          error: `La orden ${o.ref} ya no está en borrador (${ESTADOS[o.estado]?.toLowerCase()}).`,
        });
      }
      const lineas = await this.repositorio.lineas(tx, id);
      if (lineas.length === 0) {
        throw new ConflictException({
          error: 'La orden no tiene líneas: agregue al menos una antes de validarla.',
        });
      }
      if (!activa(cfg.get('SUPPLIER_ORDER_NOCHECK_ONBUY_PRODUCTS_ONVALID'))) {
        const noCompra = lineas.filter((l) => !l.seCompra).map((l) => l.ref ?? `#${l.idProducto}`);
        if (noCompra.length > 0) {
          throw new ConflictException({
            error: `Productos que ya no están para compra: ${noCompra.join(', ')}.`,
          });
        }
      }
      refVieja = o.ref;
      let ref = o.ref;
      if (/^\(?PROV/i.test(o.ref) || !o.ref) {
        const aamm = ahora.slice(2, 4) + ahora.slice(5, 7);
        ref = await this.repositorio.siguienteRef(tx, prefijo, aamm, actor.entity);
        if (await this.repositorio.refExiste(tx, ref, actor.entity)) {
          throw new ConflictException({
            error: `La numeración dio ${ref}, que ya existe: revise las órdenes de compra.`,
          });
        }
      }
      if (!(await this.repositorio.validar(tx, id, ref, actor.id, ahora))) {
        throw new ConflictException({ error: `La orden ${o.ref} ya no está en borrador.` });
      }
      await this.evento(tx, actor, {
        codigo: 'AC_ORDER_SUPPLIER_VALIDATE',
        etiqueta: `Pedido ${ref} validado`,
        nota: `Pedido ${ref} validado`,
        idOrden: id,
        idTercero: o.idTercero,
        ahora,
      });
      const validada: OrdenBloqueada = { ...o, ref, estado: 1 };
      return doble
        ? this.aprobarEn(tx, actor, validada, 1, doble, ahora)
        : this.resultado(validada);
    });
    if (refVieja !== r.ref) await this.renombrarDocumentos(id, refVieja, r.ref, actor.entity);
    return r;
  }

  async aprobar(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<ResultadoOrden> {
    const { nivel } = validar(
      z.object({ nivel: z.union([z.literal(1), z.literal(2)]).default(1) }).strict(),
      entrada,
    );
    this.exigir(
      actor,
      tiene,
      nivel === 2 ? 'fournisseur.commande.approve2' : 'fournisseur.commande.approuver',
      nivel === 2 ? 'hacer la segunda aprobación' : 'aprobar órdenes de compra',
    );
    const alcance = await this.visible(actor, id, tiene);
    const regla = await this.reglaAprobacion();
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const o = await this.bloquear(tx, id, alcance);
      if (o.estado !== 1) {
        throw new ConflictException({
          error: `Solo se aprueba una orden validada; ${o.ref} está ${ESTADOS[o.estado]?.toLowerCase()}.`,
        });
      }
      return this.aprobarEn(tx, actor, o, nivel, regla, ahora);
    });
  }

  async rechazar(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<ResultadoOrden> {
    if (!(
      actor.admin ||
      tiene('fournisseur.commande.approuver') ||
      tiene('fournisseur.commande.approve2')
    )) {
      throw new ForbiddenException({ error: 'No tiene permiso para rechazar órdenes de compra.' });
    }
    const { motivo } = validar(esquemaRechazar, entrada);
    const alcance = await this.visible(actor, id, tiene);
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const o = await this.bloquear(tx, id, alcance);
      if (o.estado !== 1 || !(await this.repositorio.rechazar(tx, id))) {
        throw new ConflictException({
          error: `Solo se rechaza una orden validada; ${o.ref} está ${ESTADOS[o.estado]?.toLowerCase()}.`,
        });
      }
      // Como el trigger de agenda de Dolibarr: el motivo queda en la nota del evento.
      await this.evento(tx, actor, {
        codigo: 'AC_ORDER_SUPPLIER_REFUSE',
        etiqueta: `Pedido ${o.ref} rechazado`,
        nota: `Pedido ${o.ref} rechazado${motivo ? `\nMotivo: ${motivo}` : ''}`,
        idOrden: id,
        idTercero: o.idTercero,
        ahora,
      });
      return this.resultado({ ...o, estado: 9 });
    });
  }

  /** Validada o aprobada → borrador (para corregirla). Conserva la ref y quita las aprobaciones. */
  async aBorrador(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoCompras,
  ): Promise<ResultadoOrden> {
    const alcance = await this.visible(actor, id, tiene);
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const o = await this.bloquear(tx, id, alcance);
      if (o.estado === 1) {
        if (!(
          actor.admin ||
          tiene('fournisseur.commande.creer') ||
          tiene('fournisseur.commande.commander')
        )) {
          throw new ForbiddenException({
            error: 'No tiene permiso para modificar órdenes de compra validadas.',
          });
        }
      } else if (o.estado === 2) {
        this.exigir(actor, tiene, 'fournisseur.commande.approuver', 'desaprobar órdenes de compra');
      } else {
        throw new ConflictException({
          error: `Solo vuelve a borrador una orden validada o aprobada; ${o.ref} está ${ESTADOS[o.estado]?.toLowerCase()}.`,
        });
      }
      if (await this.movimientos.tieneMovimientos(tx, 'order_supplier', id)) {
        throw new ConflictException({
          error: `La orden ${o.ref} ya movió inventario: no puede volver a borrador.`,
        });
      }
      if (!(await this.repositorio.aBorrador(tx, id, o.estado))) {
        throw new ConflictException({
          error: `La orden ${o.ref} cambió de estado: vuelva a cargarla.`,
        });
      }
      await this.evento(tx, actor, {
        codigo: 'AC_ORDER_SUPPLIER_MODIFY',
        etiqueta: `Pedido ${o.ref} devuelto a borrador`,
        nota: `Pedido ${o.ref} devuelto a borrador`,
        idOrden: id,
        idTercero: o.idTercero,
        ahora,
        cambios: [
          {
            campo: 'fk_statut',
            etiqueta: 'Estado',
            antes: ESTADOS[o.estado] ?? '',
            despues: 'Borrador',
          },
        ],
      });
      return this.resultado({ ...o, estado: 0 });
    });
  }

  async borrar(actor: UsuarioAutenticado, id: number, tiene: TienePermisoCompras) {
    const alcance = await this.visible(actor, id, tiene);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const ref = await this.transacciones.ejecutar(async (tx) => {
      const o = await this.bloquear(tx, id, alcance);
      const puede =
        actor.admin ||
        tiene('fournisseur.commande.supprimer') ||
        (o.estado === 0 && tiene('fournisseur.commande.creer'));
      if (!puede)
        throw new ForbiddenException({
          error: 'No tiene permiso para eliminar esta orden de compra.',
        });
      if (o.estado !== 0 && o.estado !== 9) {
        throw new ConflictException({
          error: `Solo se elimina una orden en borrador o rechazada; ${o.ref} está ${ESTADOS[o.estado]?.toLowerCase()}.`,
        });
      }
      const posteriores = await this.repositorio.documentosPosteriores(tx, id);
      if (posteriores.recepciones > 0 || posteriores.facturas > 0) {
        throw new ConflictException({
          error: `La orden ${o.ref} tiene recepciones o facturas: no se puede eliminar.`,
        });
      }
      if (await this.movimientos.tieneMovimientos(tx, 'order_supplier', id)) {
        throw new ConflictException({
          error: `La orden ${o.ref} ya movió inventario: no se puede eliminar.`,
        });
      }
      await this.evento(tx, actor, {
        codigo: 'AC_ORDER_SUPPLIER_DELETE',
        etiqueta: `Orden de compra ${o.ref} eliminada`,
        nota: `Orden de compra ${o.ref} eliminada`,
        idOrden: id,
        idTercero: o.idTercero,
        ahora,
      });
      if (!(await this.repositorio.borrar(tx, id))) {
        throw new NotFoundException({ error: 'La orden de compra no existe.' });
      }
      return o.ref;
    });
    try {
      await this.documentos.eliminarCarpeta(
        { modulo: 'fournisseur/commande', id, subcarpeta: ref, tipoObjeto: 'order_supplier' },
        actor.entity,
      );
    } catch (e) {
      this.logger.warn(`No se borró la carpeta de documentos de ${ref}: ${(e as Error).message}`);
    }
    return { ok: true, ref };
  }

  // ── Internos ────────────────────────────────────────────────────────────────────────────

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
    const o = await this.repositorio.bloquear(tx, id, alcance.entidad);
    if (!o) throw new NotFoundException({ error: 'La orden de compra no existe.' });
    return o;
  }

  private async bloquearBorrador(tx: LegacyTx, id: number, alcance: AlcanceFacturasProveedor) {
    const o = await this.bloquear(tx, id, alcance);
    if (o.estado !== 0) {
      throw new ConflictException({
        error: `Solo se cambian las líneas de una orden en borrador; ${o.ref} está ${ESTADOS[o.estado]?.toLowerCase()}.`,
      });
    }
    return o;
  }

  private resultado(o: { id: number; ref: string; estado: number }): ResultadoOrden {
    const estados: Record<number, string> = {
      0: 'borrador',
      1: 'validada',
      2: 'aprobada',
      9: 'rechazada',
    };
    return { id: o.id, ref: o.ref, estado: estados[o.estado] ?? 'pedida' };
  }

  private async moneda(): Promise<string> {
    return (
      ((await this.constantes.valores(['MAIN_MONNAIE'])).get('MAIN_MONNAIE') ?? '').trim() || 'COP'
    );
  }

  /**
   * Almacén de la orden (extrafield fk_almacen_compra de integros). Con compras por almacén y sin
   * integros.almacenes.cualquiera: el asignado o uno de sus hijos (sin almacén asignado no se
   * crean órdenes); con ese permiso, obligatorio; sin compras por almacén, opcional.
   */
  private async reglaAlmacen(actor: UsuarioAutenticado, tiene: TienePermisoCompras) {
    if (!(await this.alcances.comprasPorAlmacen())) {
      return {
        obligatorio: false,
        permitidos: null as number[] | null,
        porDefecto: null as number | null,
      };
    }
    if (actor.admin || tiene('integros.almacenes.cualquiera')) {
      return { obligatorio: true, permitidos: null, porDefecto: null };
    }
    const permitidos = await this.almacenes.permitidosDeUsuario(actor.id);
    return { obligatorio: true, permitidos, porDefecto: permitidos[0] ?? null };
  }

  private almacenElegido(
    regla: Awaited<ReturnType<OrdenesCompraEdicionService['reglaAlmacen']>>,
    elegido: number | null,
    creando: boolean,
  ): number | null {
    if (regla.permitidos !== null && regla.permitidos.length === 0) {
      throw new ConflictException({
        error: 'Configura un almacén para tu usuario antes de crear órdenes de compra.',
      });
    }
    const almacen = elegido ?? (creando ? regla.porDefecto : null);
    if (regla.obligatorio && almacen === null) {
      throw new BadRequestException({ error: 'Elige el almacén de esta orden de compra.' });
    }
    if (almacen !== null && regla.permitidos !== null && !regla.permitidos.includes(almacen)) {
      throw new BadRequestException({ error: 'Elige tu almacén asignado o uno de sus hijos.' });
    }
    return almacen;
  }

  private async exigirAlmacenAbierto(id: number) {
    const abiertos = (await this.almacenes.jerarquia()).flatMap((s) => [
      s.id,
      ...s.hijos.map((h) => h.id),
    ]);
    if (!abiertos.includes(id))
      throw new BadRequestException({ error: 'El almacén no existe o está cerrado.' });
  }

  private async exigirPagos(
    tx: LegacyTx,
    p: { condicionPago?: number | null; modoPago?: number | null },
  ) {
    if (p.condicionPago && !(await this.repositorio.condicionPagoExiste(tx, p.condicionPago))) {
      throw new BadRequestException({ error: 'La condición de pago no existe.' });
    }
    if (p.modoPago && !(await this.repositorio.modoPagoExiste(tx, p.modoPago))) {
      throw new BadRequestException({ error: 'El modo de pago no existe.' });
    }
  }

  /** addline de Dolibarr con un producto: precio, descuento e IVA de la tarifa del proveedor si no se dan. */
  private async agregarLineaEn(
    tx: LegacyTx,
    idOrden: number,
    idProveedor: number,
    l: EntradaLinea,
    entidad: number,
    moneda: string,
  ): Promise<number> {
    const p = await this.repositorio.productoParaLinea(
      tx,
      l.idProducto,
      idProveedor,
      l.cantidad,
      entidad,
    );
    if (!p) throw new BadRequestException({ error: 'El producto no existe.' });
    if (!p.seCompra)
      throw new BadRequestException({ error: `${p.ref} no está marcado para compra.` });
    const precio = l.precio ?? p.tarifa?.precio ?? null;
    if (precio === null) {
      throw new BadRequestException({
        error: `${p.ref}: el proveedor no tiene precio para esta cantidad; escriba el precio.`,
      });
    }
    const descuento = l.descuento ?? p.tarifa?.descuento ?? '0';
    const iva = l.iva ?? p.tarifa?.iva ?? p.ivaProducto;
    const totales = calcularTotalesLinea({
      cantidad: Decimal.desdeTexto(l.cantidad),
      precio: Decimal.desdeTexto(precio),
      descuento: Decimal.desdeValorPhp(descuento),
      iva: Decimal.desdeValorPhp(iva),
      base: l.precio !== null && l.precio !== undefined && l.precioIncluyeIva ? 'TTC' : 'HT',
    });
    const linea: LineaGuardar = {
      idProducto: p.id,
      tipo: p.tipo,
      refProveedor: p.tarifa?.refProveedor ?? null,
      descripcion: l.descripcion ?? '',
      cantidad: l.cantidad,
      descuento: Decimal.desdeValorPhp(descuento).toString(),
      iva: Decimal.desdeValorPhp(iva).toString(),
      unidad: p.unidad,
      moneda,
      ...this.textos(totales),
    };
    if (Decimal.desdeTexto(linea.descuento).mayorQue(CIEN)) {
      throw new BadRequestException({ error: `${p.ref}: el descuento no puede pasar de 100%.` });
    }
    return this.repositorio.insertarLinea(tx, idOrden, linea);
  }

  private textos(t: ReturnType<typeof calcularTotalesLinea>) {
    return {
      precioSinIva: t.precioSinIva.toString(),
      precioConIva: t.precioConIva.toString(),
      totalSinIva: t.totalSinIva.toString(),
      totalIva: t.totalIva.toString(),
      totalConIva: t.totalConIva.toString(),
    };
  }

  /** update_price de Dolibarr (redondeo por defecto): la cabecera suma las líneas. */
  private async recalcularTotales(tx: LegacyTx, id: number) {
    const lineas = await this.repositorio.lineas(tx, id);
    const suma = (k: 'totalSinIva' | 'totalIva' | 'totalConIva') =>
      lineas.reduce((s, l) => s.sumar(Decimal.desdeTexto(l[k])), Decimal.CERO).toString();
    await this.repositorio.guardarTotales(tx, id, {
      sinIva: suma('totalSinIva'),
      iva: suma('totalIva'),
      conIva: suma('totalConIva'),
    });
  }

  /**
   * Doble aprobación (SUPPLIER_ORDER_3_STEPS_TO_BE_APPROVED: umbral del total sin IVA desde el que
   * hacen falta dos aprobaciones) y stock al aprobar (INTEGROS_STOCK_INCREASE_ON_ORDER/BOTH).
   */
  private async reglaAprobacion() {
    const v = await this.constantes.valores([
      'SUPPLIER_ORDER_3_STEPS_TO_BE_APPROVED',
      'INTEGROS_STOCK_INCREASE_ON_ORDER',
      'INTEGROS_STOCK_INCREASE_ON_BOTH',
    ]);
    const umbral = (v.get('SUPPLIER_ORDER_3_STEPS_TO_BE_APPROVED') ?? '').trim();
    return {
      umbral: umbral && /^\d+(\.\d+)?$/.test(umbral) ? Decimal.desdeTexto(umbral) : null,
      stockAlAprobar:
        (v.get('INTEGROS_STOCK_INCREASE_ON_ORDER') ?? '').trim() === '1' ||
        (v.get('INTEGROS_STOCK_INCREASE_ON_BOTH') ?? '').trim() === '1',
    };
  }

  private async aprobarEn(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    o: OrdenBloqueada,
    nivel: 1 | 2,
    regla: Awaited<ReturnType<OrdenesCompraEdicionService['reglaAprobacion']>>,
    ahora: string,
  ): Promise<ResultadoOrden> {
    if (regla.stockAlAprobar) {
      // Pendiente: el ingreso de stock al aprobar (con bodega y lotes) sigue en Dolibarr.
      throw new ConflictException({
        error:
          'Esta empresa ingresa el inventario al aprobar la orden: apruébela en el ERP clásico.',
      });
    }
    const doble =
      regla.umbral !== null && !regla.umbral.mayorQue(Decimal.desdeTexto(o.totalSinIva));
    if (nivel === 2 && !doble) {
      throw new ConflictException({ error: 'Esta orden no necesita segunda aprobación.' });
    }
    if (nivel === 1 && o.idAprobo) {
      throw new ConflictException({ error: `La orden ${o.ref} ya tiene la primera aprobación.` });
    }
    if (nivel === 2 && o.idAprobo2) {
      throw new ConflictException({ error: `La orden ${o.ref} ya tiene la segunda aprobación.` });
    }
    const otro = nivel === 1 ? o.idAprobo2 : o.idAprobo;
    if (doble && otro === actor.id) {
      throw new ConflictException({
        error: 'Las dos aprobaciones deben hacerlas usuarios distintos.',
      });
    }
    const completa = !doble || otro !== null;
    const queda = completa ? 2 : 1;
    if (!(await this.repositorio.aprobar(tx, o.id, { nivel, idUsuario: actor.id, ahora, queda }))) {
      throw new ConflictException({ error: `La orden ${o.ref} ya no está validada.` });
    }
    await this.evento(tx, actor, {
      codigo: 'AC_ORDER_SUPPLIER_APPROVE',
      etiqueta: `Pedido ${o.ref} aprobado${doble ? (nivel === 1 ? ' (primer nivel)' : ' (segundo nivel)') : ''}`,
      nota: `Pedido ${o.ref} aprobado${doble ? (nivel === 1 ? ' (primer nivel)' : ' (segundo nivel)') : ''}`,
      idOrden: o.id,
      idTercero: o.idTercero,
      ahora,
    });
    return this.resultado({ ...o, estado: queda });
  }

  private diferencias(
    antes: DatosCabecera,
    despues: Partial<DatosCabecera>,
  ): Array<{ campo: string; etiqueta: string; antes: string; despues: string }> {
    const etiquetas: Record<keyof DatosCabecera, string> = {
      refProveedor: 'Ref. proveedor',
      entrega: 'Fecha de entrega',
      condicionPago: 'Condición de pago',
      modoPago: 'Modo de pago',
      notaPublica: 'Nota pública',
      notaPrivada: 'Nota privada',
    };
    const txt = (v: string | number | null | undefined) =>
      v === null || v === undefined ? '' : String(v);
    return (Object.keys(despues) as Array<keyof DatosCabecera>)
      .filter((k) => k in etiquetas && txt(antes[k]) !== txt(despues[k]))
      .map((k) => ({
        campo: k,
        etiqueta: etiquetas[k],
        antes: txt(antes[k]),
        despues: txt(despues[k]),
      }));
  }

  /** Evento de agenda si MAIN_AGENDA_ACTIONAUTO_<acción> está activa (como ActionsAuto). */
  private async evento(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    e: Omit<EventoAgenda, 'idUsuario' | 'entidad'>,
  ) {
    const constante = `MAIN_AGENDA_ACTIONAUTO_${e.codigo.replace(/^AC_/, '')}`;
    const v = await this.constantes.valores(['MAIN_MODULE_AGENDA', constante]);
    if (!activa(v.get('MAIN_MODULE_AGENDA')) || !activa(v.get(constante))) return;
    await this.repositorio.registrarEvento(tx, {
      ...e,
      idUsuario: actor.id,
      entidad: actor.entity,
    });
  }

  private async renombrarDocumentos(
    id: number,
    refVieja: string,
    refNueva: string,
    entidad: number,
  ) {
    try {
      await this.documentos.renombrarCarpeta(
        { modulo: 'fournisseur/commande', id, subcarpeta: refVieja, tipoObjeto: 'order_supplier' },
        refNueva,
        entidad,
      );
    } catch (e) {
      this.logger.warn(
        `No se renombró la carpeta de documentos ${refVieja} → ${refNueva}: ${(e as Error).message}`,
      );
    }
  }
}
