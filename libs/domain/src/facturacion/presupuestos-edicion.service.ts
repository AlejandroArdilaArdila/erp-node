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
import type { PedidoDesdePresupuestoService } from '@erp/domain/pedidos';
import { DocumentosService } from '@erp/domain/documentos';
import { calcularTotalesLinea, dolConcatDesc } from '@erp/dolibarr';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import type { TienePermisoFactura } from './facturas-web.service.js';
import {
  type CambioAuditoria,
  diferencias,
  type FotoPresupuesto,
  fotoPresupuesto,
  PESTANAS,
  type PestanaPresupuesto,
  textoEventoAuditoria,
} from './presupuesto-auditoria.js';
import {
  type CampoCabecera,
  type EventoPresupuesto,
  type LineaPresupuestoGuardar,
  type PresupuestoBloqueado,
  PresupuestosEdicionRepositorio,
  type ProductoPresupuesto,
} from './presupuestos-edicion.repositorio.js';
import { PresupuestosRepositorio } from './presupuestos.repositorio.js';

type EventoCorreo = EventoPresupuesto['correo'];

/** Un número a la vez: el consecutivo de marbre sale de MAX(ref). */
const CANDADO_NUMERACION = 'presupuestos-numeracion';
const MAX_LINEAS = 500;
const DECIMAL = /^\d{1,15}(\.\d{1,8})?$/;
const CIEN = Decimal.desdeTexto('100');
const UNO = Decimal.desdeTexto('1');

const decimal = (nombre: string, { maximo }: { maximo?: number } = {}) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim().replace(',', '.'))
    .refine((v) => DECIMAL.test(v), `${nombre}: número inválido`)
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
const fecha = (nombre: string) =>
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, `${nombre}: fecha inválida`)
    .refine((v) => !Number.isNaN(Date.parse(`${v}T12:00:00Z`)), `${nombre}: fecha inválida`);
const idOpcional = z
  .number()
  .int()
  .positive()
  .nullish()
  .transform((v) => v ?? null);

const esquemaCrear = z
  .object({
    idCliente: z.number({ error: 'Elija el cliente' }).int().positive(),
    fecha: fecha('Fecha'),
    /** Días de validez (sin dato: PROPALE_VALIDITY_DURATION). */
    diasValidez: z.number().int().min(1, 'Días de validez: mínimo 1').max(3650).nullish(),
    entrega: fecha('Fecha de entrega').nullish(),
    refCliente: textoOpcional(255, 'Ref. del cliente'),
    condicionPago: idOpcional,
    modoPago: idOpcional,
    notaPublica: textoOpcional(65000, 'Nota pública'),
    notaPrivada: textoOpcional(65000, 'Nota privada'),
  })
  .strict();

const esquemaCabecera = z
  .object({
    fecha: fecha('Fecha'),
    finValidez: fecha('Válida hasta').nullable(),
    entrega: fecha('Fecha de entrega').nullable(),
    refCliente: textoOpcional(255, 'Ref. del cliente'),
    condicionPago: idOpcional,
    modoPago: idOpcional,
    notaPublica: textoOpcional(65000, 'Nota pública'),
    notaPrivada: textoOpcional(65000, 'Nota privada'),
  })
  .partial()
  .strict();

const camposLinea = {
  cantidad: decimal('Cantidad'),
  /** Sin precio: el de venta del producto (al agregar) o el de la línea (al editar). */
  precio: decimal('Precio').nullish(),
  precioIncluyeIva: z.boolean().optional(),
  descuento: decimal('Descuento', { maximo: 100 }).nullish(),
  /** Descuento en pesos sin IVA sobre el total de la línea (integros prepararDescuento). */
  descuentoMonto: decimal('Descuento').nullish(),
  iva: decimal('IVA', { maximo: 100 }).nullish(),
  descripcion: z.string().max(65000, 'Descripción: máximo 65000 caracteres').nullish(),
};
const esquemaLinea = z
  .object({ idProducto: z.number({ error: 'Elija el producto' }).int().positive(), ...camposLinea })
  .strict();
const esquemaEditarLinea = z
  .object({ ...camposLinea, cantidad: camposLinea.cantidad.optional() })
  .strict();

function validar<T>(esquema: z.ZodType<T>, entrada: unknown): T {
  const r = esquema.safeParse(entrada ?? {});
  if (!r.success) {
    throw new BadRequestException({ error: r.error.issues.map((i) => i.message).join('. ') });
  }
  return r.data;
}

/** Foto sin campos: el presupuesto antes de crearlo o después de eliminarlo. */
const fotoVacia = (): FotoPresupuesto => new Map();
const activa = (v: string | undefined) => !['', '0'].includes((v ?? '').trim());
const ESTADOS: Record<number, string> = {
  0: 'en borrador',
  1: 'validado',
  2: 'firmado',
  3: 'no firmado',
  4: 'facturado',
};

/** AAAA-MM-DD + días, a las 12:00 (dol_mktime(12, …) + días × 86400; Colombia no tiene horario de verano). */
export function sumarDias(fechaTexto: string, dias: number): string {
  const [a, m, d] = fechaTexto.split('-').map(Number);
  const f = new Date(Date.UTC(a, m - 1, d + dias));
  return `${f.toISOString().slice(0, 10)} 12:00:00`;
}

/** dol_htmlcleanlastbr: sin los <br> ni espacios del final. */
const sinBrFinal = (t: string) => t.replace(/(<br\s*\/?>|&nbsp;|\s)+$/gi, '');

/**
 * Precio de una línea nueva como la ficha de cotizaciones de integros (action=addline, sin precios
 * por almacén ni margen de redondeo TTC: mercaboy no los tiene). Devuelve el precio en la base del
 * producto (la de su ficha, no la del precio digitado) y el mínimo que aplica.
 */
export function precioLineaNueva(
  p: Pick<
    ProductoPresupuesto,
    'precio' | 'precioConIva' | 'base' | 'precioMinimo' | 'precioMinimoConIva' | 'iva'
  >,
  entrada: { precio: string | null; incluyeIva: boolean; iva: string },
): { sinIva: Decimal; conIva: Decimal; base: 'HT' | 'TTC' } {
  const factor = UNO.sumar(Decimal.desdeTexto(entrada.iva).dividir(CIEN));
  let sinIva = Decimal.desdeTexto(p.precio);
  let conIva = Decimal.desdeTexto(p.precioConIva);
  if (entrada.precio !== null && !entrada.incluyeIva) {
    const digitado = Decimal.desdeTexto(entrada.precio).redondear(5);
    // Solo si difiere (a 2 decimales) del precio del producto.
    if (digitado.redondear(2).toString() !== sinIva.redondear(2).toString()) {
      sinIva = digitado;
      conIva = digitado.multiplicar(factor).redondear(5);
    }
  } else if (entrada.precio !== null) {
    conIva = Decimal.desdeTexto(entrada.precio).redondear(5);
    sinIva = conIva.dividir(factor); // con todos sus decimales (integros, COP)
  } else if (Decimal.desdeTexto(entrada.iva).toString() !== Decimal.desdeTexto(p.iva).toString()) {
    if (p.base !== 'HT') sinIva = conIva.dividir(factor).redondear(5);
    else conIva = sinIva.multiplicar(factor).redondear(5);
  }
  return { sinIva, conIva, base: p.base };
}

/** price($v, 0, $langs, 0, 0, -1, 'COP') de Dolibarr en es_CO: «$2.950» o «$2.950,5». */
export function pesosMinimo(v: Decimal): string {
  const [e = '0', d = ''] = v.redondear(5).toString().split('.');
  return `$${e.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}${d ? `,${d}` : ''}`;
}

/**
 * usermustrespectpricemin: el precio (con el descuento) no puede quedar por debajo del mínimo del
 * producto, en la base con que se guarda la línea.
 */
export function revisarPrecioMinimo(
  p: Pick<ProductoPresupuesto, 'precioMinimo' | 'precioMinimoConIva'>,
  linea: { sinIva: Decimal; conIva: Decimal; base: 'HT' | 'TTC'; descuento: Decimal },
): string | null {
  const neto = (x: Decimal) => x.multiplicar(UNO.restar(linea.descuento.dividir(CIEN)));
  const minimo = Decimal.desdeTexto(p.precioMinimo).redondear(5);
  const minimoConIva = Decimal.desdeTexto(p.precioMinimoConIva).redondear(5);
  if (
    linea.base === 'HT' &&
    !linea.sinIva.redondear(8).toString().startsWith('0') &&
    minimo.mayorQue(Decimal.CERO) &&
    minimo.mayorQue(neto(linea.sinIva))
  ) {
    return `El precio de venta no puede ser inferior al mínimo permitido para este producto (${pesosMinimo(minimo)} sin impuestos). Este mensaje también puede aparecer si escribes un descuento significativo.`;
  }
  if (
    linea.base === 'TTC' &&
    linea.conIva.mayorQue(Decimal.CERO) &&
    minimoConIva.mayorQue(Decimal.CERO) &&
    minimoConIva.mayorQue(neto(linea.conIva))
  ) {
    return `El precio de venta no puede ser inferior al mínimo permitido para este producto (${pesosMinimo(minimoConIva)} impuestos incluidos). Este mensaje también puede aparecer si escribes un descuento demasiado importante.`;
  }
  return null;
}

/** % de un descuento en pesos (sin IVA) sobre precio × cantidad (prepararDescuento de integros). */
export function descuentoDeMonto(monto: string, precioSinIva: Decimal, cantidad: string): string {
  const q = Decimal.desdeTexto(cantidad);
  const base = precioSinIva.multiplicar(q.mayorQue(Decimal.CERO) ? q : UNO);
  if (!base.mayorQue(Decimal.CERO)) return '0';
  return Decimal.desdeTexto(monto).multiplicar(CIEN).dividir(base).toString();
}

/** calcul_price_total + los valores que guarda PropaleLigne (subprice_ttc solo en base TTC). */
export function valoresLinea(l: {
  cantidad: string;
  precio: Decimal;
  base: 'HT' | 'TTC';
  descuento: string;
  iva: string;
}): Pick<
  LineaPresupuestoGuardar,
  | 'cantidad'
  | 'iva'
  | 'descuento'
  | 'precioSinIva'
  | 'precioConIva'
  | 'totalSinIva'
  | 'totalIva'
  | 'totalConIva'
  | 'codigoEspecial'
> {
  const cantidad = Decimal.desdeTexto(l.cantidad).redondear(5);
  const t = calcularTotalesLinea({
    cantidad,
    precio: l.precio,
    descuento: Decimal.desdeTexto(l.descuento),
    iva: Decimal.desdeTexto(l.iva),
    base: l.base,
  });
  return {
    cantidad: cantidad.toString(),
    iva: Decimal.desdeTexto(l.iva).toString(),
    descuento: Decimal.desdeTexto(l.descuento).toString(),
    precioSinIva: t.precioSinIva.toString(),
    precioConIva: l.base === 'TTC' ? t.precioConIva.toString() : '0',
    totalSinIva: t.totalSinIva.toString(),
    totalIva: t.totalIva.toString(),
    totalConIva: t.totalConIva.toString(),
    // Cantidad 0: la línea queda como opción (no suma).
    codigoEspecial: cantidad.toString() === '0' ? 3 : 0,
  };
}

export interface AccionesPresupuesto {
  editar: boolean;
  editarNotas: boolean;
  validar: boolean;
  aBorrador: boolean;
  borrar: boolean;
  cerrar: boolean;
  clasificarFacturado: boolean;
  reabrir: boolean;
  /** «Crear factura»: firmado, facturable y con permiso de crear facturas. */
  facturar: boolean;
}

export type EstadoResultado = 'borrador' | 'validado' | 'firmado' | 'no_firmado' | 'facturado';
const NOMBRE_ESTADO: Record<number, EstadoResultado> = {
  0: 'borrador',
  1: 'validado',
  2: 'firmado',
  3: 'no_firmado',
  4: 'facturado',
};

export interface ResultadoPresupuesto {
  id: number;
  ref: string;
  estado: EstadoResultado;
  /** Pedido de venta creado al firmar. */
  pedido?: { id: number; ref: string };
}

/** Lo que el cierre firmado usa del dominio pedidos (lo pasa el controlador: evita un ciclo). */
export type CreadorPedidos = Pick<PedidoDesdePresupuestoService, 'pedidoDelPresupuesto' | 'crear'>;

const esquemaCierre = z.object({
  estado: z.enum(['firmado', 'no_firmado'], { message: 'Elija firmado o no firmado.' }),
  nota: z.string().trim().max(5000, 'Nota: máximo 5000 caracteres').nullish(),
});

/**
 * Crear y editar presupuestos (cotizaciones) desde la aplicación web, como la ficha de cotizaciones
 * de integros (custom/integros/src/cotizaciones/card.php sobre Propal de Dolibarr 24), con su
 * auditoría (eventos y llx_integros_auditoria_cambios). Cerrar firmado crea el pedido de venta
 * (trigger de integros). La factura desde el presupuesto, el PDF y el correo siguen en integros.
 */
@Injectable()
export class PresupuestosEdicionService {
  private readonly logger = new Logger(PresupuestosEdicionService.name);

  constructor(
    private readonly repositorio: PresupuestosEdicionRepositorio,
    private readonly consulta: PresupuestosRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly documentos: DocumentosService,
    private readonly reloj: Reloj,
  ) {}

  // ── Opciones del formulario ─────────────────────────────────────────────────────────────

  async opciones(actor: UsuarioAutenticado, tiene: TienePermisoFactura) {
    this.exigir(actor, tiene, 'propale.creer', 'crear presupuestos');
    const [pago, cfg] = await Promise.all([
      this.consulta.opcionesPago(),
      this.constantes.valores(['PROPALE_VALIDITY_DURATION']),
    ]);
    const dias = Number.parseInt(cfg.get('PROPALE_VALIDITY_DURATION') ?? '', 10);
    return { ...pago, diasValidez: dias > 0 ? dias : 15 };
  }

  async buscarClientes(actor: UsuarioAutenticado, q: unknown, tiene: TienePermisoFactura) {
    this.exigir(actor, tiene, 'propale.creer', 'crear presupuestos');
    const texto = typeof q === 'string' ? q.trim().slice(0, 100) : '';
    if (texto.length < 2) return [];
    return this.consulta.buscarClientes(texto, actor.entity, this.comercial(actor, tiene));
  }

  async buscarProductos(actor: UsuarioAutenticado, q: unknown, tiene: TienePermisoFactura) {
    this.exigir(actor, tiene, 'propale.creer', 'modificar presupuestos');
    const texto = typeof q === 'string' ? q.trim().slice(0, 100) : '';
    if (texto.length < 2) return [];
    return this.consulta.buscarProductos(texto, actor.entity);
  }

  /** Botones de la ficha según el estado y los permisos. */
  async acciones(
    actor: UsuarioAutenticado,
    p: { estado: string; lineas: unknown[]; facturas?: unknown[] },
    tiene: TienePermisoFactura,
  ): Promise<AccionesPresupuesto> {
    const puede = (permiso: string) => actor.admin || tiene(permiso);
    const crear = puede('propale.creer');
    const validar = puede(await this.permisoValidar());
    const cerrar = puede(await this.permisoCerrar());
    const cfg = await this.constantes.valores([
      'PROPOSAL_ARE_NOT_BILLABLE',
      'WORKFLOW_PROPAL_NEED_INVOICE_TO_BE_CLASSIFIED_BILLED',
      'PROPAL_REOPEN_UNSIGNED_ONLY',
    ]);
    const borrador = p.estado === 'borrador';
    const facturas = p.facturas?.length ?? 0;
    return {
      editar: crear && borrador,
      editarNotas: crear,
      validar: validar && borrador && p.lineas.length > 0,
      aBorrador: crear && p.estado === 'validado',
      borrar: (borrador && crear) || puede('propale.supprimer'),
      cerrar: cerrar && p.estado === 'validado',
      clasificarFacturado:
        cerrar &&
        p.estado === 'firmado' &&
        !activa(cfg.get('PROPOSAL_ARE_NOT_BILLABLE')) &&
        (facturas > 0 || !activa(cfg.get('WORKFLOW_PROPAL_NEED_INVOICE_TO_BE_CLASSIFIED_BILLED'))),
      reabrir:
        cerrar &&
        (activa(cfg.get('PROPAL_REOPEN_UNSIGNED_ONLY'))
          ? p.estado === 'no_firmado'
          : ['firmado', 'no_firmado', 'facturado'].includes(p.estado)),
      facturar:
        puede('facture.creer') &&
        p.estado === 'firmado' &&
        !activa(cfg.get('PROPOSAL_ARE_NOT_BILLABLE')),
    };
  }

  // ── Crear y editar ───────────────────────────────────────────────────────────────────────

  async crear(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoFactura,
  ): Promise<ResultadoPresupuesto> {
    this.exigir(actor, tiene, 'propale.creer', 'crear presupuestos');
    const e = validar(esquemaCrear, entrada);
    const cfg = await this.constantes.valores([
      'PROPALE_VALIDITY_DURATION',
      'PROPALE_ADDON_PDF',
      'MAIN_MONNAIE',
    ]);
    const dias =
      e.diasValidez ?? (Number.parseInt(cfg.get('PROPALE_VALIDITY_DURATION') ?? '', 10) || 0);
    if (!(dias > 0)) {
      throw new BadRequestException({ error: "El campo 'Duración de validez' es obligatorio" });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const cliente = await this.repositorio.cliente(
        tx,
        e.idCliente,
        actor.entity,
        this.comercial(actor, tiene),
      );
      if (!cliente) {
        throw new BadRequestException({
          error: 'El cliente no existe, no está activo o no es un cliente.',
        });
      }
      const condicionPago = e.condicionPago ?? cliente.condicionPago;
      const modoPago = e.modoPago ?? cliente.modoPago;
      await this.exigirPagos(tx, { condicionPago, modoPago });
      const { id, ref } = await this.repositorio.crear(tx, {
        idCliente: cliente.id,
        fecha: e.fecha,
        finValidez: sumarDias(e.fecha, dias),
        entrega: e.entrega ?? null,
        refCliente: e.refCliente ?? '',
        condicionPago,
        modoPago,
        notaPublica: e.notaPublica ?? '',
        notaPrivada: e.notaPrivada ?? '',
        modeloPdf: (cfg.get('PROPALE_ADDON_PDF') ?? '').trim(),
        moneda: (cfg.get('MAIN_MONNAIE') ?? '').trim() || 'COP',
        entidad: actor.entity,
        idUsuario: actor.id,
        ahora,
      });
      await this.auditar(tx, actor, id, null, ahora, 'ficha');
      return { id, ref, estado: 'borrador' };
    });
  }

  /**
   * Los lápices de la ficha: en borrador, todo; después, solo la ref. del cliente y las notas.
   * Cada campo con su método de Propal (set_date mueve el vencimiento con la duración por
   * defecto, como la ficha de integros).
   */
  async editarCabecera(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoFactura,
  ): Promise<ResultadoPresupuesto> {
    this.exigir(actor, tiene, 'propale.creer', 'modificar presupuestos');
    const e = validar(esquemaCabecera, entrada);
    await this.visible(actor, id, tiene);
    const cfg = await this.constantes.valores(['PROPALE_VALIDITY_DURATION']);
    const duracion = Number.parseInt(cfg.get('PROPALE_VALIDITY_DURATION') ?? '', 10) || 0;
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const p = await this.bloquear(tx, id, actor.entity);
      const soloBorrador = (
        ['fecha', 'finValidez', 'entrega', 'condicionPago', 'modoPago'] as const
      ).filter((k) => k in e);
      if (p.estado !== 0 && soloBorrador.length > 0) {
        throw new ConflictException({
          error: `El presupuesto ${p.ref} no está en borrador: solo se pueden cambiar la ref. del cliente y las notas.`,
        });
      }
      if (p.estado < 0) {
        throw new ConflictException({ error: `El presupuesto ${p.ref} ya no se puede modificar.` });
      }
      await this.exigirPagos(tx, e);
      // Pestaña Cotización: cada lápiz por separado.
      const cambiosFicha: Array<[CampoCabecera, string | number | null]> = [];
      if (e.fecha !== undefined) {
        cambiosFicha.push(['datep', e.fecha]);
        if (duracion > 0 && p.finValidez) {
          cambiosFicha.push(['fin_validite', sumarDias(e.fecha, duracion)]);
        }
      }
      if (e.finValidez !== undefined) {
        cambiosFicha.push(['fin_validite', e.finValidez ? `${e.finValidez} 12:00:00` : null]);
      }
      if (e.entrega !== undefined) cambiosFicha.push(['date_livraison', e.entrega]);
      if ('refCliente' in e) cambiosFicha.push(['ref_client', e.refCliente ?? null]);
      if ('condicionPago' in e) cambiosFicha.push(['fk_cond_reglement', e.condicionPago ?? null]);
      if ('modoPago' in e) cambiosFicha.push(['fk_mode_reglement', e.modoPago ?? null]);
      if (cambiosFicha.length > 0) {
        const antes = await this.foto(tx, id, actor.entity);
        for (const [campo, valor] of cambiosFicha) {
          await this.repositorio.cambiarCampo(tx, id, campo, valor);
        }
        await this.auditarModificacion(tx, actor, p, antes, ahora, 'ficha');
      }
      // Pestaña Notas (update_note).
      if ('notaPublica' in e || 'notaPrivada' in e) {
        const antes = await this.foto(tx, id, actor.entity);
        if ('notaPublica' in e) {
          await this.repositorio.cambiarNota(
            tx,
            id,
            'note_public',
            e.notaPublica ?? null,
            actor.id,
          );
        }
        if ('notaPrivada' in e) {
          await this.repositorio.cambiarNota(
            tx,
            id,
            'note_private',
            e.notaPrivada ?? null,
            actor.id,
          );
        }
        await this.auditarModificacion(tx, actor, p, antes, ahora, 'notas');
      }
      return this.resultado(p);
    });
  }

  async agregarLinea(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoFactura,
  ) {
    this.exigir(actor, tiene, 'propale.creer', 'modificar presupuestos');
    const l = validar(esquemaLinea, entrada);
    await this.visible(actor, id, tiene);
    const cfg = await this.constantes.valores([
      'MAIN_MONNAIE',
      'PRODUIT_AUTOFILL_DESC',
      'MAIN_NO_CONCAT_DESCRIPTION',
      'MAIN_PRODUCT_DISABLE_CUSTOMCOUNTRYCODE',
    ]);
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const p = await this.bloquearBorrador(tx, id, actor.entity);
      if ((await this.repositorio.lineas(tx, id)).length >= MAX_LINEAS) {
        throw new ConflictException({ error: `El presupuesto ya tiene ${MAX_LINEAS} líneas.` });
      }
      const prod = await this.repositorio.producto(tx, l.idProducto, actor.entity);
      if (!prod) throw new BadRequestException({ error: 'El producto no existe.' });
      if (!prod.seVende) {
        throw new BadRequestException({ error: `${prod.ref} no está en venta.` });
      }
      const iva = l.iva ?? Decimal.desdeTexto(prod.iva).toString();
      const precio = precioLineaNueva(prod, {
        precio: l.precio ?? null,
        incluyeIva: !!l.precioIncluyeIva,
        iva,
      });
      const descuento = this.descuento(l, l.precio && !l.precioIncluyeIva ? l.precio : null);
      const error = revisarPrecioMinimo(prod, {
        ...precio,
        descuento: Decimal.desdeTexto(descuento),
      });
      if (error) throw new BadRequestException({ error });
      const valores = valoresLinea({
        cantidad: l.cantidad,
        precio: precio.base === 'HT' ? precio.sinIva : precio.conIva,
        base: precio.base,
        descuento,
        iva,
      });
      const antes = await this.foto(tx, id, actor.entity);
      const idLinea = await this.repositorio.insertarLinea(tx, id, {
        ...valores,
        idProducto: prod.id,
        tipo: prod.tipo,
        descripcion: this.descripcionNueva(prod, l.descripcion ?? '', cfg),
        unidad: prod.unidad,
        moneda: (cfg.get('MAIN_MONNAIE') ?? '').trim() || 'COP',
      });
      if (precio.base === 'HT') {
        await this.precisionCompleta(tx, idLinea, precio.sinIva, descuento);
      }
      await this.repositorio.guardarTotales(tx, id);
      await this.auditarModificacion(tx, actor, p, antes, ahora, 'ficha');
      return { idLinea };
    });
  }

  /**
   * action=updateline de integros: precio sin IVA (o con IVA si se digita así), cantidad,
   * descuento, IVA y descripción. Corrige integros: revisa el precio mínimo (su revisión nunca
   * aplicaba al editar) y, sin precio nuevo, conserva el precio con IVA de una línea digitada con IVA.
   */
  async editarLinea(
    actor: UsuarioAutenticado,
    id: number,
    idLinea: number,
    entrada: unknown,
    tiene: TienePermisoFactura,
  ) {
    this.exigir(actor, tiene, 'propale.creer', 'modificar presupuestos');
    const e = validar(esquemaEditarLinea, entrada);
    await this.visible(actor, id, tiene);
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const p = await this.bloquearBorrador(tx, id, actor.entity);
      const actual = (await this.repositorio.lineas(tx, id)).find((x) => x.id === idLinea);
      if (!actual) throw new NotFoundException({ error: 'La línea no existe.' });
      const iva = e.iva ?? Decimal.desdeTexto(actual.iva).toString();
      const cantidad = e.cantidad ?? actual.cantidad;
      const conIvaActual = Decimal.desdeTexto(actual.precioConIva);
      const base: 'HT' | 'TTC' =
        e.precio !== null && e.precio !== undefined
          ? e.precioIncluyeIva
            ? 'TTC'
            : 'HT'
          : conIvaActual.mayorQue(Decimal.CERO)
            ? 'TTC'
            : 'HT';
      const pu = Decimal.desdeTexto(
        e.precio ?? (base === 'TTC' ? actual.precioConIva : actual.precioSinIva),
      );
      const factor = UNO.sumar(Decimal.desdeTexto(iva).dividir(CIEN));
      const sinIva = base === 'HT' ? pu : pu.dividir(factor);
      const descuento =
        e.descuento !== undefined || e.descuentoMonto !== undefined
          ? this.descuento({ ...e, cantidad }, base === 'HT' ? pu.toString() : null)
          : Decimal.desdeTexto(actual.descuento).toString();
      if (actual.idProducto) {
        const prod = await this.repositorio.producto(tx, actual.idProducto, actor.entity);
        const error = prod
          ? revisarPrecioMinimo(prod, {
              sinIva,
              conIva: base === 'TTC' ? pu : pu.multiplicar(factor),
              base,
              descuento: Decimal.desdeTexto(descuento),
            })
          : null;
        if (error) throw new BadRequestException({ error });
      }
      const valores = valoresLinea({ cantidad, precio: pu, base, descuento, iva });
      const antes = await this.foto(tx, id, actor.entity);
      await this.repositorio.actualizarLinea(tx, id, idLinea, {
        ...valores,
        idProducto: actual.idProducto,
        tipo: actual.tipo,
        descripcion:
          e.descripcion !== undefined && e.descripcion !== null
            ? sinBrFinal(e.descripcion)
            : actual.descripcion,
        unidad: actual.unidad,
        moneda: '',
      });
      if (base === 'HT') await this.precisionCompleta(tx, idLinea, pu, descuento);
      await this.repositorio.guardarTotales(tx, id);
      await this.auditarModificacion(tx, actor, p, antes, ahora, 'ficha');
      return { ok: true };
    });
  }

  async borrarLinea(
    actor: UsuarioAutenticado,
    id: number,
    idLinea: number,
    tiene: TienePermisoFactura,
  ) {
    this.exigir(actor, tiene, 'propale.creer', 'modificar presupuestos');
    await this.visible(actor, id, tiene);
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const p = await this.bloquearBorrador(tx, id, actor.entity);
      const antes = await this.foto(tx, id, actor.entity);
      if (!(await this.repositorio.borrarLinea(tx, id, idLinea))) {
        throw new NotFoundException({ error: 'La línea no existe.' });
      }
      await this.repositorio.renumerarLineas(tx, id);
      await this.repositorio.guardarTotales(tx, id);
      await this.auditarModificacion(tx, actor, p, antes, ahora, 'ficha');
      return { ok: true };
    });
  }

  // ── Cambios de estado ───────────────────────────────────────────────────────────────────

  /** Borrador → validado con el número de marbre (PR<aamm>-<nnnn>); una revalidación lo conserva. */
  async validar(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoFactura,
  ): Promise<ResultadoPresupuesto> {
    this.exigir(actor, tiene, await this.permisoValidar(), 'validar presupuestos');
    const cfg = await this.constantes.valores([
      'PROPALE_ADDON',
      'PROPALE_NOCHECK_ONSALE_PRODUCTS_ONVALID',
    ]);
    if ((cfg.get('PROPALE_ADDON') ?? '').trim() !== 'mod_propale_marbre') {
      throw new ConflictException({
        error:
          'La numeración de presupuestos configurada no está disponible aquí: valide el presupuesto en el ERP clásico.',
      });
    }
    await this.visible(actor, id, tiene);
    const ahora = formatearFechaHora(this.reloj.ahora());
    let refVieja = '';
    const r = await this.transacciones.ejecutarConBloqueo(CANDADO_NUMERACION, async (tx) => {
      const p = await this.bloquear(tx, id, actor.entity);
      if (p.estado !== 0) {
        throw new ConflictException({
          error: `El presupuesto ${p.ref} ya no está en borrador (${ESTADOS[p.estado] ?? p.estado}).`,
        });
      }
      const lineas = await this.repositorio.lineas(tx, id);
      if (lineas.length === 0) {
        throw new ConflictException({
          error: 'El presupuesto no tiene líneas: agregue al menos una antes de validarlo.',
        });
      }
      if (!activa(cfg.get('PROPALE_NOCHECK_ONSALE_PRODUCTS_ONVALID'))) {
        const fuera = lineas.filter((l) => !l.seVende).map((l) => l.ref ?? `#${l.idProducto}`);
        if (fuera.length > 0) {
          throw new ConflictException({
            error: `Productos que ya no están en venta: ${fuera.join(', ')}.`,
          });
        }
      }
      const antes = await this.foto(tx, id, actor.entity);
      refVieja = p.ref;
      let ref = p.ref;
      if (/^\(?PROV/i.test(p.ref) || !p.ref) {
        const aamm = ahora.slice(2, 4) + ahora.slice(5, 7);
        ref = await this.repositorio.siguienteRef(tx, 'PR', aamm, actor.entity);
        if (await this.repositorio.refExiste(tx, ref, actor.entity)) {
          throw new ConflictException({
            error: `La numeración dio ${ref}, que ya existe: revise los presupuestos.`,
          });
        }
      }
      if (!(await this.repositorio.validar(tx, id, ref, actor.id, ahora))) {
        throw new ConflictException({ error: `El presupuesto ${p.ref} ya no está en borrador.` });
      }
      const idEvento = await this.eventoAgenda(tx, actor, 'AC_PROPAL_VALIDATE', {
        etiqueta: `Propuesta ${ref} validada`,
        id,
        idTercero: p.idTercero,
        ahora,
      });
      await this.auditar(tx, actor, id, antes, ahora, 'ficha', idEvento);
      return this.resultado({ ...p, ref, estado: 1 });
    });
    if (refVieja !== r.ref) await this.renombrarDocumentos(id, refVieja, r.ref, actor.entity);
    return r;
  }

  /** Validado → borrador (setDraft, «Modificar» en la ficha). Conserva la ref. */
  async aBorrador(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoFactura,
  ): Promise<ResultadoPresupuesto> {
    this.exigir(actor, tiene, 'propale.creer', 'modificar presupuestos');
    await this.visible(actor, id, tiene);
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const p = await this.bloquear(tx, id, actor.entity);
      if (p.estado !== 1) {
        throw new ConflictException({
          error: `Solo vuelve a borrador un presupuesto validado; ${p.ref} está ${ESTADOS[p.estado] ?? p.estado}.`,
        });
      }
      const antes = await this.foto(tx, id, actor.entity);
      if (!(await this.repositorio.aBorrador(tx, id))) {
        throw new ConflictException({
          error: `El presupuesto ${p.ref} cambió de estado: vuelva a cargarlo.`,
        });
      }
      // PROPAL_MODIFY con el presupuesto todavía validado: la agenda lo registra.
      const idEvento = await this.eventoAgenda(tx, actor, 'AC_PROPAL_MODIFY', {
        etiqueta: `Propuesta ${p.ref} volver al estado de borrador`,
        id,
        idTercero: p.idTercero,
        ahora,
      });
      await this.auditar(tx, actor, id, antes, ahora, 'ficha', idEvento);
      return this.resultado({ ...p, estado: 0 });
    });
  }

  /**
   * Propal::delete. En borrador con «Crear»; en otro estado con «Eliminar». Corrige integros: no
   * elimina un presupuesto del que ya salieron facturas o pedidos (perdía el vínculo).
   */
  async borrar(actor: UsuarioAutenticado, id: number, tiene: TienePermisoFactura) {
    await this.visible(actor, id, tiene);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const ref = await this.transacciones.ejecutar(async (tx) => {
      const p = await this.bloquear(tx, id, actor.entity);
      const puede =
        actor.admin || tiene('propale.supprimer') || (p.estado === 0 && tiene('propale.creer'));
      if (!puede) {
        throw new ForbiddenException({ error: 'No tiene permiso para eliminar este presupuesto.' });
      }
      if ((await this.repositorio.documentosPosteriores(tx, id)) > 0) {
        throw new ConflictException({
          error: `Del presupuesto ${p.ref} ya salieron facturas o pedidos: no se puede eliminar.`,
        });
      }
      const antes = await this.foto(tx, id, actor.entity);
      const idEvento = await this.eventoAgenda(tx, actor, 'AC_PROPAL_DELETE', {
        etiqueta: `Registro ${p.ref} eliminado`,
        id,
        idTercero: p.idTercero,
        ahora,
      });
      if (!(await this.repositorio.borrar(tx, id))) {
        throw new NotFoundException({ error: 'El presupuesto no existe.' });
      }
      await this.auditar(tx, actor, id, antes, ahora, 'ficha', idEvento, fotoVacia());
      return p.ref;
    });
    try {
      await this.documentos.eliminarCarpeta(
        { modulo: 'propale', id, subcarpeta: ref, tipoObjeto: 'propal' },
        actor.entity,
      );
    } catch (e) {
      this.logger.warn(`No se borró la carpeta de documentos de ${ref}: ${(e as Error).message}`);
    }
    return { ok: true, ref };
  }

  // ── Cerrar, facturado y reabrir ───────────────────────────────────────────────────────────

  /**
   * Cerrar como firmado o no firmado (confirm_closeas de la ficha, Propal::closeProposal). Firmado
   * marca al tercero como cliente y, como el trigger propalCloseSigned de integros, crea el pedido
   * de venta si el presupuesto todavía no tiene uno. Corrige integros: si el pedido no se puede
   * crear no queda firmado a medias con un aviso en la nota; no se cierra y se informa el error.
   * Sin correo: integros solo avisa cuando el cliente firma en la página pública.
   */
  async cerrar(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoFactura,
    pedidos: CreadorPedidos,
  ): Promise<ResultadoPresupuesto> {
    this.exigir(actor, tiene, await this.permisoCerrar(), 'cerrar presupuestos');
    const r = esquemaCierre.safeParse(entrada);
    if (!r.success) {
      throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos inválidos.' });
    }
    const firmado = r.data.estado === 'firmado';
    const cfg = await this.constantes.valores([
      'STOCK_MUST_BE_ENOUGH_FOR_ORDER',
      'SOCIETE_DISABLE_PROSPECTSCUSTOMERS',
    ]);
    if (firmado && activa(cfg.get('STOCK_MUST_BE_ENOUGH_FOR_ORDER'))) {
      throw new ConflictException({
        error:
          'Con el control de stock al crear pedidos activo, firme el presupuesto en el ERP clásico: aquí no se revisa el stock.',
      });
    }
    await this.visible(actor, id, tiene);
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const p = await this.bloquear(tx, id, actor.entity);
      if (p.estado !== 1) {
        throw new ConflictException({
          error: `Solo se cierra un presupuesto validado; ${p.ref} está ${ESTADOS[p.estado] ?? p.estado}.`,
        });
      }
      const antes = await this.foto(tx, id, actor.entity);
      const nota = dolConcatDesc(
        (await this.repositorio.notaPrivada(tx, id)) ?? '',
        r.data.nota ?? '',
      );
      const estado = firmado ? 2 : 3;
      if (
        !(await this.repositorio.cerrar(tx, id, {
          estado,
          notaPrivada: nota,
          idUsuario: actor.id,
          ahora,
        }))
      ) {
        throw new ConflictException({
          error: `El presupuesto ${p.ref} cambió de estado: vuelva a cargarlo.`,
        });
      }
      if (firmado) {
        await this.repositorio.marcarCliente(
          tx,
          p.idTercero,
          !activa(cfg.get('SOCIETE_DISABLE_PROSPECTSCUSTOMERS')),
        );
      }
      const idEvento = await this.eventoAgenda(
        tx,
        actor,
        firmado ? 'AC_PROPAL_CLOSE_SIGNED' : 'AC_PROPAL_CLOSE_REFUSED',
        {
          etiqueta: `Propuesta ${p.ref} ${firmado ? 'firmada' : 'rechazada'}`,
          id,
          idTercero: p.idTercero,
          ahora,
        },
      );
      let pedido: Awaited<ReturnType<CreadorPedidos['crear']>> | null = null;
      if (firmado && !(await pedidos.pedidoDelPresupuesto(tx, id))) {
        const origen = await this.repositorio.origenPedido(tx, id, actor.entity);
        if (!origen) throw new NotFoundException({ error: 'El presupuesto no existe.' });
        pedido = await pedidos.crear(tx, origen, actor, ahora);
      }
      await this.auditar(tx, actor, id, antes, ahora, 'ficha', idEvento);
      if (pedido) await pedido.auditar();
      return {
        ...this.resultado({ ...p, estado }),
        ...(pedido ? { pedido: { id: pedido.id, ref: pedido.ref } } : {}),
      };
    });
  }

  /** Clasificar facturado (classifybilled, Propal::classifyBilled): solo desde firmado. */
  async clasificarFacturado(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoFactura,
  ): Promise<ResultadoPresupuesto> {
    this.exigir(actor, tiene, await this.permisoCerrar(), 'clasificar presupuestos');
    await this.visible(actor, id, tiene);
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const p = await this.bloquear(tx, id, actor.entity);
      if (p.estado !== 2) {
        throw new ConflictException({
          error: `Solo se clasifica como facturado un presupuesto firmado; ${p.ref} está ${ESTADOS[p.estado] ?? p.estado}.`,
        });
      }
      const antes = await this.foto(tx, id, actor.entity);
      if (!(await this.repositorio.clasificarFacturado(tx, id, actor.id, ahora))) {
        throw new ConflictException({
          error: `El presupuesto ${p.ref} cambió de estado: vuelva a cargarlo.`,
        });
      }
      const idEvento = await this.eventoAgenda(tx, actor, 'AC_PROPAL_CLASSIFY_BILLED', {
        etiqueta: `Propuesta ${p.ref} clasificados facturados`,
        id,
        idTercero: p.idTercero,
        ahora,
      });
      await this.auditar(tx, actor, id, antes, ahora, 'ficha', idEvento);
      return this.resultado({ ...p, estado: 4 });
    });
  }

  /**
   * Reabrir (confirm_reopen, Propal::reopen): vuelve a validado desde firmado, no firmado o
   * facturado. Conserva la firma y la nota; la agenda no tiene evento propio (lo pone la auditoría).
   */
  async reabrir(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoFactura,
  ): Promise<ResultadoPresupuesto> {
    this.exigir(actor, tiene, await this.permisoCerrar(), 'reabrir presupuestos');
    const cfg = await this.constantes.valores(['PROPAL_REOPEN_UNSIGNED_ONLY']);
    const permitidos = activa(cfg.get('PROPAL_REOPEN_UNSIGNED_ONLY')) ? [3] : [2, 3, 4, -1];
    await this.visible(actor, id, tiene);
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const p = await this.bloquear(tx, id, actor.entity);
      if (!permitidos.includes(p.estado)) {
        throw new ConflictException({
          error: `El presupuesto ${p.ref} está ${ESTADOS[p.estado] ?? p.estado}: no se puede reabrir.`,
        });
      }
      const antes = await this.foto(tx, id, actor.entity);
      if (!(await this.repositorio.reabrir(tx, id))) {
        throw new ConflictException({
          error: `El presupuesto ${p.ref} cambió de estado: vuelva a cargarlo.`,
        });
      }
      await this.auditar(tx, actor, id, antes, ahora, 'ficha');
      return this.resultado({ ...p, estado: 1 });
    });
  }

  /**
   * Después de enviar el presupuesto por correo (fuera de la transacción): el evento
   * AC_PROPAL_SENTBYMAIL que deja actions_sendmails.inc.php con el trigger de la agenda, y la
   * auditoría de integros («enviada por correo»), ligada a ese evento.
   */
  async registrarEnvio(
    actor: UsuarioAutenticado,
    id: number,
    envio: {
      etiqueta: string;
      nota: string;
      idTercero: number;
      correo: NonNullable<EventoCorreo>;
    },
  ): Promise<void> {
    const ahora = formatearFechaHora(this.reloj.ahora());
    const cfg = await this.constantes.valores([
      'MAIN_MODULE_AGENDA',
      'MAIN_AGENDA_ACTIONAUTO_PROPAL_SENTBYMAIL',
    ]);
    await this.transacciones.ejecutar(async (tx) => {
      const antes = await this.foto(tx, id, actor.entity);
      const idEvento =
        activa(cfg.get('MAIN_MODULE_AGENDA')) &&
        activa(cfg.get('MAIN_AGENDA_ACTIONAUTO_PROPAL_SENTBYMAIL'))
          ? await this.repositorio.registrarEvento(tx, {
              codigo: 'AC_PROPAL_SENTBYMAIL',
              etiqueta: envio.etiqueta,
              // ActionComm::create: dol_htmlcleanlastbr(trim($note)).
              nota: envio.nota
                .trim()
                .replace(/&nbsp;$/i, '')
                .replace(/(<br>|<br(\s[\sa-zA-Z_="]*)?\/?>|\n|\r)+$/i, ''),
              idPresupuesto: id,
              idTercero: envio.idTercero,
              idUsuario: actor.id,
              entidad: actor.entity,
              ahora,
              correo: envio.correo,
            })
          : 0;
      await this.auditar(tx, actor, id, antes, ahora, 'ficha', idEvento);
    });
  }

  // ── Internos ────────────────────────────────────────────────────────────────────────────

  private exigir(
    actor: UsuarioAutenticado,
    tiene: TienePermisoFactura,
    permiso: string,
    accion: string,
  ) {
    if (!actor.admin && !tiene(permiso)) {
      throw new ForbiddenException({ error: `No tiene permiso para ${accion}.` });
    }
  }

  private comercial(actor: UsuarioAutenticado, tiene: TienePermisoFactura): number | null {
    return actor.admin || tiene('societe.client.voir') ? null : actor.id;
  }

  /** Sin permisos avanzados, validar es «Crear» (Propal::valid). */
  private async permisoValidar(): Promise<string> {
    const cfg = await this.constantes.valores(['MAIN_USE_ADVANCED_PERMS']);
    return activa(cfg.get('MAIN_USE_ADVANCED_PERMS'))
      ? 'propale.propal_advance.validate'
      : 'propale.creer';
  }

  /** $usercanclose de la ficha: «Crear» sin permisos avanzados. */
  private async permisoCerrar(): Promise<string> {
    const cfg = await this.constantes.valores(['MAIN_USE_ADVANCED_PERMS']);
    return activa(cfg.get('MAIN_USE_ADVANCED_PERMS'))
      ? 'propale.propal_advance.close'
      : 'propale.creer';
  }

  /** 404 si el usuario no ve el presupuesto (empresa y comercial), como la consulta. */
  private async visible(actor: UsuarioAutenticado, id: number, tiene: TienePermisoFactura) {
    if (!(await this.consulta.ficha(id, actor.entity, this.comercial(actor, tiene)))) {
      throw new NotFoundException({ error: 'El presupuesto no existe.' });
    }
  }

  private async bloquear(tx: LegacyTx, id: number, entidad: number) {
    const p = await this.repositorio.bloquear(tx, id, entidad);
    if (!p) throw new NotFoundException({ error: 'El presupuesto no existe.' });
    return p;
  }

  private async bloquearBorrador(tx: LegacyTx, id: number, entidad: number) {
    const p = await this.bloquear(tx, id, entidad);
    if (p.estado !== 0) {
      throw new ConflictException({
        error: `Solo se cambian las líneas de un presupuesto en borrador; ${p.ref} está ${ESTADOS[p.estado] ?? p.estado}.`,
      });
    }
    return p;
  }

  private resultado(p: Pick<PresupuestoBloqueado, 'id' | 'ref' | 'estado'>): ResultadoPresupuesto {
    return { id: p.id, ref: p.ref, estado: NOMBRE_ESTADO[p.estado] ?? 'validado' };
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

  /** % de descuento: el digitado o el de un monto sobre precio sin IVA × cantidad. */
  private descuento(
    l: { descuento?: string | null; descuentoMonto?: string | null; cantidad: string },
    precioSinIva: string | null,
  ): string {
    if (l.descuentoMonto !== null && l.descuentoMonto !== undefined) {
      if (precioSinIva === null) {
        throw new BadRequestException({
          error: 'El descuento en pesos necesita el precio sin IVA de la línea.',
        });
      }
      return descuentoDeMonto(l.descuentoMonto, Decimal.desdeTexto(precioSinIva), l.cantidad);
    }
    return l.descuento ? Decimal.desdeTexto(l.descuento).toString() : '0';
  }

  /** Descripción de la línea nueva: la del producto + la digitada (+ código aduanero/país). */
  private descripcionNueva(
    p: ProductoPresupuesto,
    digitada: string,
    cfg: Map<string, string>,
  ): string {
    let propia = digitada;
    if (propia === p.descripcion && activa(cfg.get('PRODUIT_AUTOFILL_DESC'))) propia = '';
    let desc =
      propia !== '' && activa(cfg.get('MAIN_NO_CONCAT_DESCRIPTION'))
        ? propia
        : dolConcatDesc(p.descripcion, propia);
    if (
      !activa(cfg.get('MAIN_PRODUCT_DISABLE_CUSTOMCOUNTRYCODE')) &&
      (p.codigoAduanero || p.pais)
    ) {
      const partes = [
        p.codigoAduanero ? `CustomCode: ${p.codigoAduanero}` : '',
        p.pais ? `País de origen: ${p.pais}` : '',
      ].filter((x) => x);
      desc = dolConcatDesc(desc, `(${partes.join(' - ')})`);
    }
    return desc;
  }

  /** integrosPropalLineaPrecisionCompleta (solo líneas en base sin IVA). */
  private async precisionCompleta(
    tx: LegacyTx,
    idLinea: number,
    precio: Decimal,
    descuento: string,
  ) {
    const d = Decimal.desdeTexto(descuento);
    await this.repositorio.precisionCompleta(tx, idLinea, {
      ...(precio.toString() !== precio.redondear(2).toString()
        ? { precio: precio.toString() }
        : {}),
      ...(d.toString() !== d.redondear(3).toString() ? { descuento: d.toString() } : {}),
    });
  }

  private async foto(tx: LegacyTx, id: number, entidad: number): Promise<FotoPresupuesto> {
    const [defs, cfg] = await Promise.all([
      this.repositorio.definicionesExtras(tx, entidad),
      this.constantes.valores(['MAIN_MONNAIE']),
    ]);
    return fotoPresupuesto(
      await this.repositorio.datosFoto(tx, id, defs.listas),
      defs,
      (cfg.get('MAIN_MONNAIE') ?? '').trim() || 'COP',
    );
  }

  /** Evento automático de la agenda de Dolibarr si MAIN_AGENDA_ACTIONAUTO_<acción> está activa. */
  private async eventoAgenda(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    codigo: string,
    e: { etiqueta: string; id: number; idTercero: number; ahora: string },
  ): Promise<number> {
    const constante = `MAIN_AGENDA_ACTIONAUTO_${codigo.replace(/^AC_/, '')}`;
    const v = await this.constantes.valores(['MAIN_MODULE_AGENDA', constante]);
    if (!activa(v.get('MAIN_MODULE_AGENDA')) || !activa(v.get(constante))) return 0;
    return this.repositorio.registrarEvento(tx, {
      codigo,
      etiqueta: e.etiqueta,
      nota: e.etiqueta,
      idPresupuesto: e.id,
      idTercero: e.idTercero,
      idUsuario: actor.id,
      entidad: actor.entity,
      ahora: e.ahora,
    });
  }

  /**
   * Un cambio de la ficha o de las notas: con el presupuesto en borrador la agenda no registra
   * PROPAL_MODIFY (y la auditoría crea su evento); validado, sí, y la auditoría se liga a él.
   */
  private async auditarModificacion(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    p: PresupuestoBloqueado,
    antes: FotoPresupuesto,
    ahora: string,
    pestana: PestanaPresupuesto,
  ) {
    const despues = await this.foto(tx, p.id, actor.entity);
    if (diferencias(antes, despues).length === 0) return;
    const idEvento =
      p.estado !== 0
        ? await this.eventoAgenda(tx, actor, 'AC_PROPAL_MODIFY', {
            etiqueta: `Propuesta ${despues.get('ref')?.valor ?? p.ref} volver al estado de borrador`,
            id: p.id,
            idTercero: p.idTercero,
            ahora,
          })
        : 0;
    await this.auditar(tx, actor, p.id, antes, ahora, pestana, idEvento, despues);
  }

  /**
   * integrosAuditoriaTabsRegistrar: foto de antes (null = presupuesto nuevo) contra la de ahora;
   * sin evento de la acción, el propio «Cotización REF creada / modificada (…)».
   */
  private async auditar(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    id: number,
    antes: FotoPresupuesto | null,
    ahora: string,
    pestana: PestanaPresupuesto,
    idEventoAccion = 0,
    despuesDado?: FotoPresupuesto,
  ) {
    const despues = despuesDado ?? (await this.foto(tx, id, actor.entity));
    const cambios: CambioAuditoria[] = diferencias(antes ?? fotoVacia(), despues);
    if (cambios.length === 0) return;
    let idEvento = idEventoAccion;
    if (!idEvento) {
      const cfg = await this.constantes.valores([
        'MAIN_MODULE_AGENDA',
        'MAIN_AGENDA_ACTIONAUTO_PROPAL_MODIFY',
      ]);
      if (
        activa(cfg.get('MAIN_MODULE_AGENDA')) &&
        activa(cfg.get('MAIN_AGENDA_ACTIONAUTO_PROPAL_MODIFY')) &&
        despues.size > 0
      ) {
        const { etiqueta, nota } = textoEventoAuditoria(
          {
            ref: despues.get('ref')?.valor ?? '',
            refCliente: despues.get('ref_client')?.valor || null,
          },
          cambios,
          antes === null,
          pestana,
        );
        idEvento = await this.repositorio.registrarEvento(tx, {
          codigo: 'AC_PROPAL_MODIFY',
          etiqueta,
          nota,
          idPresupuesto: id,
          idTercero: null,
          idUsuario: actor.id,
          entidad: actor.entity,
          ahora,
        });
      }
    }
    await this.repositorio.registrarAuditoria(tx, {
      idPresupuesto: id,
      pagina: PESTANAS[pestana].pagina,
      idEvento,
      idUsuario: actor.id,
      ahora,
      cambios: JSON.stringify(cambios),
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
        { modulo: 'propale', id, subcarpeta: refVieja, tipoObjeto: 'propal' },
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
