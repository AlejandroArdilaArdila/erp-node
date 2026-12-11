import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { ConsultaStockService } from '@erp/domain/inventario';
import { TercerosService } from '@erp/domain/terceros';
import { vencimientoPago } from '@erp/dolibarr';
import { Decimal, formatearFecha, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { permisoBodega, type TienePermisoBodega } from './bodega.service.js';
import {
  type CondicionRemision,
  type LineaRemisionGuardar,
  RemisionesRepositorio,
  type TipoRemision,
} from './remisiones.repositorio.js';

const DECIMAL = /^\d{1,15}(\.\d{1,8})?$/;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const CIEN = Decimal.desdeTexto('100');
const MAX_LINEAS = 500;
const conflicto = (error: string) => new ConflictException({ error });

const decimal = (nombre: string) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim().replace(',', '.'))
    .refine((v) => DECIMAL.test(v), `${nombre}: número inválido`);
const textoOpcional = (nombre: string, max: number) =>
  z
    .string()
    .max(max, `${nombre}: máximo ${max} caracteres`)
    .nullish()
    .transform((v) => (v && v.trim() !== '' ? v.trim() : null));
const id = (mensaje: string) => z.number({ error: mensaje }).int().positive();

const esquemaCabecera = z
  .object({
    idTercero: id('Elija el tercero'),
    fecha: z.string().regex(FECHA, 'Fecha inválida'),
    refTercero: textoOpcional('Ref. del tercero', 255),
    idCondicion: id('Condición de pago inválida').nullish(),
    idModo: id('Modo de pago inválido').nullish(),
    notaPublica: textoOpcional('Nota pública', 65000),
    notaPrivada: textoOpcional('Nota privada', 65000),
  })
  .strict();

const camposLinea = {
  cantidad: decimal('Cantidad'),
  precio: decimal('Precio'),
  precioIncluyeIva: z.boolean().optional(),
  iva: decimal('IVA'),
  /** Descuento en % (por defecto) o, con `descuentoEnPesos`, en pesos por unidad sin IVA. */
  descuento: decimal('Descuento').nullish(),
  descuentoEnPesos: z.boolean().optional(),
  descripcion: z.string().max(65000, 'Descripción: máximo 65000 caracteres').nullish(),
  refProveedor: textoOpcional('Ref. del proveedor', 255),
  lotes: z
    .array(
      z.object({ idLote: id('Lote inválido'), cantidad: decimal('Cantidad del lote') }).strict(),
    )
    .max(100)
    .nullish(),
};
const esquemaLinea = z.object({ idProducto: id('Elija el producto'), ...camposLinea }).strict();
const esquemaCambiarLinea = z.object(camposLinea).strict();

type DatosLinea = z.infer<typeof esquemaCambiarLinea>;

function validar<T>(esquema: z.ZodType<T>, entrada: unknown): T {
  const r = esquema.safeParse(entrada ?? {});
  if (!r.success) {
    throw new BadRequestException({ error: r.error.issues.map((i) => i.message).join('. ') });
  }
  return r.data;
}

/** Importes de la línea, como saveNewLine de integros. */
export interface ImportesLineaRemision {
  precio: string;
  descuento: string;
  totalSinIva: string;
  totalIva: string;
  total: string;
}

/**
 * Cálculo de la línea de saveNewLine (api_remision / api_remisionFourn de integros): el precio
 * sin IVA (el con IVA se divide entre 1 + IVA y se redondea a 2), el descuento por unidad en %
 * o en pesos (el otro valor se deduce, redondeado a 2), el IVA por unidad redondeado a 2 y los
 * totales = unidad × cantidad. Con aritmética exacta en vez de `float`.
 */
export function calcularLineaRemision(l: {
  cantidad: string;
  precio: string;
  precioIncluyeIva?: boolean;
  iva: string;
  descuento?: string | null;
  descuentoEnPesos?: boolean;
}): ImportesLineaRemision {
  const cantidad = Decimal.desdeTexto(l.cantidad);
  const tasa = Decimal.desdeTexto(l.iva);
  const precio = l.precioIncluyeIva
    ? Decimal.desdeTexto(l.precio).dividir(CIEN.sumar(tasa).dividir(CIEN)).redondear(2)
    : Decimal.desdeTexto(l.precio);
  const ingresado = Decimal.desdeTexto(l.descuento ?? '0');
  let monto: Decimal;
  let porcentaje: Decimal;
  if (l.descuentoEnPesos) {
    monto = ingresado;
    porcentaje = precio.mayorQue(Decimal.CERO)
      ? monto.dividir(precio).multiplicar(CIEN).redondear(2)
      : Decimal.CERO;
  } else {
    porcentaje = ingresado;
    monto = precio.multiplicar(porcentaje).dividir(CIEN).redondear(2);
  }
  const neto = precio.restar(monto);
  const ivaUnidad = neto.multiplicar(tasa).dividir(CIEN).redondear(2);
  const totalSinIva = neto.multiplicar(cantidad);
  const totalIva = ivaUnidad.multiplicar(cantidad);
  return {
    precio: precio.toString(),
    descuento: porcentaje.toString(),
    totalSinIva: totalSinIva.toString(),
    totalIva: totalIva.toString(),
    total: totalSinIva.sumar(totalIva).toString(),
  };
}

/**
 * Bodega (EWM) · crear y editar remisiones de salida y de entrada: la cabecera (card.php,
 * action add y los campos editables del borrador) y las líneas (saveNewLine y confirm_deleteline).
 * Exige «Crear remisiones de salida/entrada»; todo se cambia solo en borrador.
 *
 * Corrige integros: saveNewLine no revisaba permisos ni el estado (agregaba líneas a remisiones
 * validadas), armaba el SQL con los valores del formulario sin escapar, guardaba todo producto
 * como tipo 0 (también los servicios), no revisaba en el servidor que los lotes fueran del
 * producto ni que sumaran la cantidad, y los totales de la cabecera se descuadraban al editar.
 */
@Injectable()
export class RemisionesEdicionService {
  constructor(
    private readonly repositorio: RemisionesRepositorio,
    private readonly terceros: TercerosService,
    private readonly stock: ConsultaStockService,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private exigir(actor: UsuarioAutenticado, tiene: TienePermisoBodega, tipo: TipoRemision) {
    if (!actor.admin && !tiene(permisoBodega(`create_remisiones_${tipo}`))) {
      throw new ForbiddenException({
        error: `No tiene permiso para crear ni cambiar remisiones de ${tipo}.`,
      });
    }
  }

  private rol(tipo: TipoRemision) {
    return tipo === 'salida' ? 'cliente' : 'proveedor';
  }

  /** Condiciones y modos de pago para el formulario. */
  async opciones(actor: UsuarioAutenticado, tiene: TienePermisoBodega, tipo: TipoRemision) {
    this.exigir(actor, tiene, tipo);
    return this.repositorio.opciones(actor.entity);
  }

  async buscarTerceros(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    tipo: TipoRemision,
    q: unknown,
  ) {
    this.exigir(actor, tiene, tipo);
    return this.terceros.buscarParaDocumento(
      typeof q === 'string' ? q : '',
      this.rol(tipo),
      actor.entity,
    );
  }

  async buscarProductos(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    tipo: TipoRemision,
    q: unknown,
  ) {
    this.exigir(actor, tiene, tipo);
    return this.stock.buscarParaDocumento(actor.entity, typeof q === 'string' ? q : '');
  }

  async lotes(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    tipo: TipoRemision,
    idProducto: number,
  ) {
    this.exigir(actor, tiene, tipo);
    return this.stock.lotesDeProducto(idProducto, actor.entity);
  }

  /** Revisa la cabecera y calcula el vencimiento según la condición de pago. */
  private async cabecera(actor: UsuarioAutenticado, tipo: TipoRemision, entrada: unknown) {
    const c = validar(esquemaCabecera, entrada);
    const hoy = formatearFecha(this.reloj.ahora());
    if (c.fecha > hoy) throw new BadRequestException({ error: 'La fecha no puede ser futura.' });
    if (tipo === 'salida' && !c.idCondicion) {
      throw new BadRequestException({ error: 'Elija la condición de pago.' });
    }
    if (tipo === 'entrada' && !c.idModo) {
      throw new BadRequestException({ error: 'Elija el modo de pago.' });
    }
    const { condiciones, modos } = await this.repositorio.opciones(actor.entity);
    const condicion: CondicionRemision | undefined = c.idCondicion
      ? condiciones.find((x) => x.id === c.idCondicion)
      : undefined;
    if (c.idCondicion && !condicion) {
      throw new BadRequestException({ error: 'La condición de pago no existe o está inactiva.' });
    }
    if (c.idModo && !modos.some((x) => x.id === c.idModo)) {
      throw new BadRequestException({ error: 'El modo de pago no existe o está inactivo.' });
    }
    const vencimiento = (condicion ? vencimientoPago(c.fecha, condicion) : null) ?? c.fecha;
    let idModo = c.idModo ?? null;
    if (!idModo && tipo === 'salida') {
      // Como card.php: la remisión de salida sin modo toma el predeterminado (PREDEFINED_PAYMENT_MODE).
      const cfg = await this.constantes.valores(['PREDEFINED_PAYMENT_MODE']);
      const pre = Number(cfg.get('PREDEFINED_PAYMENT_MODE') ?? 0);
      if (modos.some((x) => x.id === pre)) idModo = pre;
    }
    return { ...c, idCondicion: c.idCondicion ?? null, idModo, vencimiento };
  }

  private async exigirTercero(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    tipo: TipoRemision,
    idTercero: number,
  ) {
    if (!(await this.terceros.paraDocumento(idTercero, this.rol(tipo), actor.entity, tx))) {
      throw new BadRequestException({
        error:
          tipo === 'salida'
            ? 'El tercero no es un cliente activo.'
            : 'El tercero no es un proveedor activo.',
      });
    }
  }

  private async moneda(): Promise<string> {
    const cfg = await this.constantes.valores(['MAIN_MONNAIE']);
    return (cfg.get('MAIN_MONNAIE') ?? '').trim() || 'COP';
  }

  /** Crea el borrador «(PROVn)». */
  async crear(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    tipo: TipoRemision,
    entrada: unknown,
  ): Promise<{ id: number; ref: string }> {
    this.exigir(actor, tiene, tipo);
    const c = await this.cabecera(actor, tipo, entrada);
    const moneda = await this.moneda();
    const ahora = formatearFechaHora(this.reloj.ahora());
    const idNuevo = await this.transacciones.ejecutar(async (tx) => {
      await this.exigirTercero(tx, actor, tipo, c.idTercero);
      return this.repositorio.crear(tx, tipo, {
        ...c,
        entity: actor.entity,
        idUsuario: actor.id,
        ahora,
        moneda,
      });
    });
    return { id: idNuevo, ref: `(PROV${idNuevo})` };
  }

  /**
   * Crea el borrador con sus líneas en una sola transacción (cargar remisiones desde Excel). No
   * revisa el permiso: lo exige quien llama (cargue_remisiones). Las líneas se revisan igual que
   * al agregarlas a mano.
   */
  async crearConLineas(
    actor: UsuarioAutenticado,
    tipo: TipoRemision,
    entradaCabecera: unknown,
    lineas: Array<{ idProducto: number } & z.input<typeof esquemaCambiarLinea>>,
  ): Promise<{ id: number; ref: string }> {
    if (lineas.length === 0)
      throw new BadRequestException({ error: 'No hay líneas para guardar.' });
    if (lineas.length > MAX_LINEAS) {
      throw new BadRequestException({ error: `Máximo ${MAX_LINEAS} líneas por remisión.` });
    }
    const c = await this.cabecera(actor, tipo, entradaCabecera);
    const armadas: LineaRemisionGuardar[] = [];
    for (const l of lineas) {
      armadas.push(await this.armarLinea(actor, tipo, l.idProducto, validar(esquemaLinea, l)));
    }
    const moneda = await this.moneda();
    const ahora = formatearFechaHora(this.reloj.ahora());
    const idNuevo = await this.transacciones.ejecutar(async (tx) => {
      await this.exigirTercero(tx, actor, tipo, c.idTercero);
      const id = await this.repositorio.crear(tx, tipo, {
        ...c,
        entity: actor.entity,
        idUsuario: actor.id,
        ahora,
        moneda,
      });
      for (const linea of armadas) {
        await this.repositorio.agregarLinea(tx, tipo, id, linea, actor.id);
      }
      await this.repositorio.recalcularTotales(tx, tipo, id);
      return id;
    });
    return { id: idNuevo, ref: `(PROV${idNuevo})` };
  }

  /** Cambia la cabecera del borrador. */
  async cambiarCabecera(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    tipo: TipoRemision,
    idRemision: number,
    entrada: unknown,
  ): Promise<void> {
    this.exigir(actor, tiene, tipo);
    const c = await this.cabecera(actor, tipo, entrada);
    await this.transacciones.ejecutar(async (tx) => {
      await this.borrador(tx, actor, tipo, idRemision);
      await this.exigirTercero(tx, actor, tipo, c.idTercero);
      if (!(await this.repositorio.cambiarCabecera(tx, tipo, idRemision, c))) {
        throw conflicto('Solo se cambia una remisión en borrador.');
      }
    });
  }

  /** Bloquea la remisión y exige que siga en borrador. */
  private async borrador(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    tipo: TipoRemision,
    idRemision: number,
  ) {
    const r = await this.repositorio.paraCambiar(tx, tipo, actor.entity, idRemision);
    if (!r) throw new NotFoundException({ error: 'La remisión no existe.' });
    if (r.fkStatut !== 0) throw conflicto('Solo se cambia una remisión en borrador.');
    return r;
  }

  /** Revisa los importes y los lotes, y arma la línea a guardar. */
  private async armarLinea(
    actor: UsuarioAutenticado,
    tipo: TipoRemision,
    idProducto: number,
    l: DatosLinea,
  ): Promise<LineaRemisionGuardar> {
    const producto = await this.stock.productoParaDocumento(actor.entity, idProducto);
    if (!producto) throw new BadRequestException({ error: 'El producto no existe.' });
    const cantidad = Decimal.desdeTexto(l.cantidad);
    if (!cantidad.mayorQue(Decimal.CERO)) {
      throw new BadRequestException({ error: 'La cantidad debe ser mayor que cero.' });
    }
    if (Decimal.desdeTexto(l.iva).mayorQue(CIEN)) {
      throw new BadRequestException({ error: 'IVA: máximo 100.' });
    }
    const descuento = Decimal.desdeTexto(l.descuento ?? '0');
    if (!l.descuentoEnPesos && descuento.mayorQue(CIEN)) {
      throw new BadRequestException({ error: 'Descuento: máximo 100 %.' });
    }
    const importes = calcularLineaRemision(l);
    if (l.descuentoEnPesos && descuento.mayorQue(Decimal.desdeTexto(importes.precio))) {
      throw new BadRequestException({ error: 'El descuento no puede ser mayor que el precio.' });
    }
    const lotes = await this.revisarLotes(actor, tipo, producto, cantidad, l.lotes ?? []);
    const moneda = await this.moneda();
    return {
      idProducto,
      tipoProducto: producto.servicio ? 1 : 0,
      refExterna: tipo === 'entrada' ? (l.refProveedor ?? null) : null,
      descripcion: (l.descripcion ?? '').trim(),
      iva: Decimal.desdeTexto(l.iva).toString(),
      cantidad: cantidad.toString(),
      ...importes,
      lotes,
      moneda,
    };
  }

  /**
   * Lotes de la línea (detalle_lotes, `[{"loteId":…,"cantidad":…}]`): obligatorios en un producto
   * por lotes (tobatch 1) que tiene lotes con existencia, de ese producto, sin repetir, que sumen
   * la cantidad y, en salida, sin pasar la existencia del lote. Como el formulario de integros,
   * que solo lo revisaba en el navegador.
   */
  private async revisarLotes(
    actor: UsuarioAutenticado,
    tipo: TipoRemision,
    producto: { id: number; porLotes: number },
    cantidad: Decimal,
    lotes: Array<{ idLote: number; cantidad: string }>,
  ): Promise<string | null> {
    const elegidos = lotes.filter((x) => Decimal.desdeTexto(x.cantidad).mayorQue(Decimal.CERO));
    if (producto.porLotes !== 1) {
      if (elegidos.length > 0) {
        throw new BadRequestException({ error: 'El producto no se maneja por lotes.' });
      }
      return null;
    }
    const disponibles = await this.stock.lotesDeProducto(producto.id, actor.entity);
    if (disponibles.length === 0) {
      if (elegidos.length > 0) {
        throw new BadRequestException({ error: 'El producto no tiene lotes con existencia.' });
      }
      return null;
    }
    if (elegidos.length === 0) {
      throw new BadRequestException({ error: 'Reparta la cantidad entre los lotes del producto.' });
    }
    if (new Set(elegidos.map((x) => x.idLote)).size !== elegidos.length) {
      throw new BadRequestException({ error: 'Un lote está repetido.' });
    }
    let suma = Decimal.CERO;
    for (const x of elegidos) {
      const lote = disponibles.find((d) => d.id === x.idLote);
      if (!lote) throw new BadRequestException({ error: 'Un lote no es de este producto.' });
      const c = Decimal.desdeTexto(x.cantidad);
      if (tipo === 'salida' && c.mayorQue(Decimal.desdeTexto(lote.cantidad))) {
        throw new BadRequestException({
          error: `El lote ${lote.lote} solo tiene ${Decimal.desdeTexto(lote.cantidad).toString()}.`,
        });
      }
      suma = suma.sumar(c);
    }
    if (suma.toString() !== cantidad.toString()) {
      throw new BadRequestException({
        error: `La suma de los lotes (${suma.toString()}) no coincide con la cantidad (${cantidad.toString()}).`,
      });
    }
    return JSON.stringify(
      elegidos.map((x) => ({ loteId: x.idLote, cantidad: Number(x.cantidad) })),
    );
  }

  async agregarLinea(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    tipo: TipoRemision,
    idRemision: number,
    entrada: unknown,
  ): Promise<{ idLinea: number }> {
    this.exigir(actor, tiene, tipo);
    const l = validar(esquemaLinea, entrada);
    const linea = await this.armarLinea(actor, tipo, l.idProducto, l);
    const idLinea = await this.transacciones.ejecutar(async (tx) => {
      const r = await this.borrador(tx, actor, tipo, idRemision);
      if (r.lineas >= MAX_LINEAS) throw conflicto(`Máximo ${MAX_LINEAS} líneas por remisión.`);
      const nueva = await this.repositorio.agregarLinea(tx, tipo, idRemision, linea, actor.id);
      await this.repositorio.recalcularTotales(tx, tipo, idRemision);
      return nueva;
    });
    return { idLinea };
  }

  async cambiarLinea(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    tipo: TipoRemision,
    idRemision: number,
    idLinea: number,
    entrada: unknown,
  ): Promise<void> {
    this.exigir(actor, tiene, tipo);
    const l = validar(esquemaCambiarLinea, entrada);
    const actual = await this.transacciones.ejecutar(async (tx) => {
      await this.borrador(tx, actor, tipo, idRemision);
      return this.repositorio.linea(tx, tipo, idRemision, idLinea);
    });
    if (!actual?.idProducto) throw new NotFoundException({ error: 'La línea no existe.' });
    const linea = await this.armarLinea(actor, tipo, actual.idProducto, l);
    await this.transacciones.ejecutar(async (tx) => {
      await this.borrador(tx, actor, tipo, idRemision);
      if (!(await this.repositorio.linea(tx, tipo, idRemision, idLinea))) {
        throw new NotFoundException({ error: 'La línea no existe.' });
      }
      await this.repositorio.cambiarLinea(tx, tipo, idLinea, linea, actor.id);
      await this.repositorio.recalcularTotales(tx, tipo, idRemision);
    });
  }

  async eliminarLinea(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    tipo: TipoRemision,
    idRemision: number,
    idLinea: number,
  ): Promise<void> {
    this.exigir(actor, tiene, tipo);
    await this.transacciones.ejecutar(async (tx) => {
      await this.borrador(tx, actor, tipo, idRemision);
      if (!(await this.repositorio.linea(tx, tipo, idRemision, idLinea))) {
        throw new NotFoundException({ error: 'La línea no existe.' });
      }
      await this.repositorio.eliminarLinea(tx, tipo, idLinea);
      await this.repositorio.recalcularTotales(tx, tipo, idRemision);
    });
  }
}
