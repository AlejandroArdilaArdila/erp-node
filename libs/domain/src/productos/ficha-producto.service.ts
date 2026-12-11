import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { type AvisoPos, AvisosPosService, escaparHtml } from '@erp/domain/tiempo-real';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  type DatosProducto,
  ETIQUETAS_PRODUCTO,
  FichaProductoRepositorio,
  type PrecioProducto,
  type ProductoFicha,
} from './ficha-producto.repositorio.js';
import {
  exigirPermisoServicio,
  puedeConServicio,
  type TienePermisoProducto,
} from './permisos-servicio.js';

/** Pestaña Precios: precio vigente, base del margen, reglas e historial. */
export interface PreciosProducto {
  precioVenta: string;
  precioSinIva: string;
  precioMinimo: string | null;
  iva: string;
  /** Último precio de proveedor (con descuento) o costo del producto; null si no hay. */
  precioCompra: string | null;
  compraDeProveedor: boolean;
  /** Margen % del último cambio o, si no hay, el máximo configurado. */
  margen: string | null;
  margenMaximo: string | null;
  /** PRECIOS_TIPO_MARGEN: utilidad = compra × (1 + m); rentabilidad = compra / (1 − m). */
  tipoMargen: 'utilidad' | 'rentabilidad';
  /** PRECIOS_REDONDEO_TTC_MARGEN: null = el precio con IVA se redondea siempre al entero. */
  redondeoMargen: string | null;
  editable: boolean;
  /** Motivo si la web aún no puede cambiar el precio en esta instalación. */
  noSoportado: string | null;
  total: number;
  historial: Array<{
    id: number;
    fecha: string;
    precioVenta: string;
    precioSinIva: string;
    precioMinimo: string | null;
    iva: string;
    nivel: number;
    autor: string | null;
  }>;
}

/** Mismo candado que las altas y ediciones del POS: ref y códigos no se cruzan. */
const CANDADO_CATALOGO = 'productos-alta-edicion';

export interface CatalogosProducto {
  plantillas: Array<{ id: number; texto: string; iva: string }>;
  categorias: CategoriaCatalogo[];
  /** Categorías de proveedor (tipo 1): las "líneas" que también se asignan al producto. */
  categoriasProveedor: CategoriaCatalogo[];
  bodegas: Array<{ id: number; texto: string }>;
}

export interface CategoriaCatalogo {
  id: number;
  texto: string;
  idPadre: number | null;
  /** Código rápido (llx_categorie.codigo). */
  codigo: string | null;
}

/**
 * Lo que llega a crear y editar: las categorías de proveedor pueden no venir (null), y entonces se
 * conservan las que tiene (al crear, ninguna).
 */
export type EntradaProducto = Omit<DatosProducto, 'idsCategoriasProveedor' | 'duracion'> & {
  idsCategoriasProveedor: number[] | null;
  /** Sin enviarla (undefined) se conserva la que tiene; null la borra. */
  duracion?: string | null;
};

export interface EliminableProducto {
  eliminable: boolean;
  motivos: string[];
}

const NOMBRE_TABLA: Record<string, string> = {
  facturedet: 'facturas de venta',
  facture_fourn_det: 'facturas de proveedor',
  commandedet: 'pedidos de venta',
  commande_fournisseurdet: 'órdenes de compra',
  propaldet: 'cotizaciones',
  supplier_proposaldet: 'cotizaciones de proveedor',
  contratdet: 'contratos',
  expeditiondet: 'envíos',
  receptiondet_batch: 'recepciones',
  stock_mouvement: 'movimientos de inventario',
  product_stock: 'existencias en bodega',
  pos_ticketdet: 'tickets del POS',
  integros_tomafisica_det: 'tomas físicas',
  integros_promociones_products: 'promociones',
  product_packs: 'packs',
  product_codoperativos: 'códigos operativos',
  mrp_production: 'órdenes de fabricación',
  bom_bomline: 'listas de materiales',
  integrosecommerce_tienda: 'la tienda en línea (ya se envió)',
};

const DECIMAL = /^\d{1,15}(\.\d{1,8})?$/;
/**
 * Duración de un servicio: entero + unidad, como la guarda el ERP clásico (product/card.php:
 * duration_value entero y duration_unit de llx_c_units tipo time). Además de las de llx_c_units
 * (s, mn, h, d, w, m, y) se aceptan i y min, que Product::getProductDurationHours entiende.
 */
const DURACION = /^[1-9]\d{0,5}(s|i|mn|min|h|d|w|m|y)$/;
const UNIDADES_DURACION: Record<string, [string, string]> = {
  s: ['segundo', 'segundos'],
  i: ['minuto', 'minutos'],
  mn: ['minuto', 'minutos'],
  min: ['minuto', 'minutos'],
  h: ['hora', 'horas'],
  d: ['día', 'días'],
  w: ['semana', 'semanas'],
  m: ['mes', 'meses'],
  y: ['año', 'años'],
};

/** '8h' → '8 horas' (auditoría). */
export function textoDuracion(d: string | null): string {
  const m = /^(\d+(?:\.\d+)?)([a-z]+)$/.exec(d ?? '');
  if (!m) return d ?? '';
  const u = UNIDADES_DURACION[m[2] ?? ''];
  return u ? `${m[1]} ${Number(m[1]) === 1 ? u[0] : u[1]}` : (d ?? '');
}
const decimal = (etiqueta: string) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim().replace(',', '.'))
    .refine((v) => DECIMAL.test(v), `${etiqueta}: valor inválido`);
const opcional = (max: number, etiqueta: string) =>
  z
    .string()
    .trim()
    .max(max, `${etiqueta}: máximo ${max} caracteres`)
    .nullish()
    .transform((v) => (v ? v : null));

const esquemaDatos = z
  .object({
    ref: z
      .string()
      .trim()
      .min(1, 'La referencia es obligatoria')
      .max(128, 'Ref: máximo 128 caracteres')
      .regex(/^[^\s,;'"`<>\\]+$/, 'La referencia no puede tener espacios ni , ; \' " ` < > \\'),
    nombre: z.string().trim().min(1, 'La etiqueta es obligatoria').max(255),
    descripcion: opcional(65_000, 'Descripción'),
    tipo: z.union([z.literal(0), z.literal(1)]).default(0),
    duracion: z
      .string()
      .trim()
      .transform((v) => v.toLowerCase() || null)
      .refine(
        (v) => v === null || DURACION.test(v),
        'Duración inválida: un número entero mayor que 0 y la unidad (p. ej. 8h, 30mn, 2d)',
      )
      .nullable()
      .optional(),
    enVenta: z.boolean().default(true),
    enCompra: z.boolean().default(true),
    url: opcional(255, 'URL'),
    idPlantilla: z.number({ error: 'La plantilla contable es obligatoria' }).int().positive(),
    codigosBarras: z
      .array(
        z
          .string()
          .trim()
          .regex(/^[0-9A-Za-z-]{1,20}$/, 'Código de barras inválido (1 a 20 letras o números)'),
      )
      .max(20, 'Máximo 20 códigos de barras')
      .default([])
      .refine((l) => new Set(l).size === l.length, 'Hay códigos de barras repetidos'),
    idsCategorias: z
      .array(z.number().int().positive())
      .max(50)
      .default([])
      .transform((l) => [...new Set(l)].sort((a, b) => a - b)),
    idsCategoriasProveedor: z
      .array(z.number().int().positive())
      .max(200)
      .nullish()
      .transform((l) => (l ? [...new Set(l)].sort((a, b) => a - b) : null)),
    idBodega: z
      .number()
      .int()
      .positive()
      .nullish()
      .transform((v) => v ?? null),
    stockAlerta: decimal('Stock de alerta')
      .nullish()
      .transform((v) => v ?? null),
    stockDeseado: decimal('Stock deseado')
      .nullish()
      .transform((v) => v ?? null),
    publicado: z.boolean().default(true),
    ecommerce: z.boolean().default(false),
    ventaGramos: z.boolean().default(false),
    ventaPrecio: z.boolean().default(false),
    ventaCantidad: z.boolean().default(false),
    productoPuntos: z.boolean().default(false),
    cantidadPuntos: z
      .number()
      .int()
      .min(0)
      .nullish()
      .transform((v) => v ?? null),
    descuentoGlobal: decimal('Descuento global')
      .refine((v) => Number(v) <= 100, 'El descuento global va de 0 a 100')
      .default('100'),
    aplicaFlete: z.boolean().default(false),
    consignacion: z.boolean().default(false),
    retiro: z.boolean().default(false),
    resumenCierreCaja: z.boolean().default(false),
  })
  .strict();

/** Al crear también el precio de venta (con IVA) y el mínimo; después, en la pestaña Precios. */
const esquemaNuevo = esquemaDatos
  .extend({
    precioVenta: decimal('Precio de venta'),
    precioMinimo: decimal('Precio mínimo')
      .nullish()
      .transform((v) => v ?? null),
  })
  .strict();

const esquemaPrecio = z
  .object({
    precioVenta: decimal('Precio de venta').refine(
      (v) => Number(v) > 0,
      'El precio debe ser mayor que 0',
    ),
    precioMinimo: decimal('Precio mínimo')
      .nullish()
      .transform((v) => v ?? null),
    margen: decimal('Margen')
      .nullish()
      .transform((v) => v ?? null),
  })
  .strict();

const TEXTO_POS = {
  create: 'Nuevo producto registrado',
  modify: 'Producto modificado',
  precio: 'Precio actualizado',
  delete: 'Producto eliminado',
} as const;

/** Pesos sin decimales con punto de miles (number_format($x, 0, ',', '.') de PHP). */
function pesosPos(valor: string): string {
  const entero = Decimal.desdeTexto(valor).redondear(0).toString().split('.')[0] ?? '0';
  const negativo = entero.startsWith('-');
  const digitos = negativo ? entero.slice(1) : entero;
  return (negativo ? '-' : '') + digitos.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/**
 * Redondeo del precio con IVA (preciosRedondearTTCMargen de integros): al entero más cercano o,
 * con PRECIOS_REDONDEO_TTC_MARGEN, solo si queda a esa distancia o menos del entero.
 */
export function redondearPrecioConIva(precio: string, margen: string | null): string {
  const x = Decimal.desdeTexto(precio);
  const entero = x.redondear(0);
  if (margen && Decimal.desdeTexto(margen).mayorQue(Decimal.CERO)) {
    return x.restar(entero).absoluto().mayorQue(Decimal.desdeTexto(margen))
      ? x.toString()
      : entero.toString();
  }
  return entero.toString();
}

function tipoMargen(valor: string | undefined): 'utilidad' | 'rentabilidad' {
  return valor === 'rentabilidad' ? 'rentabilidad' : 'utilidad';
}

function validar<T>(e: z.ZodType<T>, entrada: unknown): T {
  const r = e.safeParse(entrada);
  if (!r.success) {
    throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos inválidos.' });
  }
  return r.data;
}

const UNO = Decimal.desdeTexto('1');
const CIEN = Decimal.desdeTexto('100');
/** Texto con exactamente `d` decimales. */
function fijo(x: Decimal, d: number): string {
  const [ent, dec = ''] = x.redondear(d).toString().split('.');
  return d === 0 ? ent : `${ent}.${dec.padEnd(d, '0')}`;
}

/** Precio con IVA → precio sin IVA (8 decimales, como Dolibarr) para un IVA %. */
export function precioDesdeConIva(
  conIva: string,
  minimo: string | null,
  iva: string,
): PrecioProducto {
  const factor = UNO.sumar(Decimal.desdeTexto(iva).dividir(CIEN));
  const ttc = Decimal.desdeTexto(conIva);
  const min = Decimal.desdeTexto(minimo ?? '0');
  return {
    precioVenta: fijo(ttc, 8),
    precioSinIva: fijo(ttc.dividir(factor), 8),
    minimo: fijo(min, 8),
    minimoSinIva: fijo(min.dividir(factor), 8),
    iva: fijo(Decimal.desdeTexto(iva), 4),
  };
}

/**
 * Ficha de productos de la aplicación web (reemplaza custom/integros/product/card.php): ver, crear,
 * editar y eliminar. Mismos efectos que Product::create/update/delete y sus triggers: evento
 * AC_PRODUCT_*, detalle en la auditoría de integros, cola de la tienda en línea
 * (integrosecommerce) y aviso `ProductoCambiado` a los POS. Permisos: produit.lire / creer /
 * supprimer (los exige el controlador) y, para un servicio, además service.lire / creer / supprimer
 * como el ERP clásico (permisos-servicio.ts).
 *
 * Corrige la ficha de integros (ver docs/pendientes-equipo.md):
 *  - el IVA sale de la plantilla contable en el servidor (antes lo mandaba el navegador: se podía
 *    crear con IVA 0 y plantilla del 19 %);
 *  - cambiar la plantilla con otro IVA conserva el precio con IVA y deja historial de precio, avisa
 *    al POS y a la tienda (antes un UPDATE directo sin historial ni aviso);
 *  - los códigos de barras se validan en el servidor (repetidos en otro producto o pack) y se
 *    guardan en la misma transacción que el producto (antes se borraban antes de validar);
 *  - una sola fuente de los códigos (llx_product_barcode); los campos adicionales que la ficha no
 *    edita (impuestos especiales, unidades…) se conservan;
 *  - eliminar explica por qué no se puede; el historial de precios ya no impide eliminar.
 *  - no se convierte en servicio un producto con existencias (el clásico lo permite).
 */
@Injectable()
export class FichaProductoService {
  constructor(
    private readonly repositorio: FichaProductoRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly avisos: AvisosPosService,
    private readonly reloj: Reloj,
  ) {}

  async catalogos(actor: UsuarioAutenticado): Promise<CatalogosProducto> {
    const c = await this.repositorio.catalogos(actor.entity);
    return {
      plantillas: c.plantillas.map((p) => ({
        id: p.id,
        texto: p.texto,
        iva: ivaDePlantilla(p.porcentaje),
      })),
      categorias: c.categorias,
      categoriasProveedor: c.categoriasProveedor,
      bodegas: c.bodegas,
    };
  }

  /** Ficha del producto; la de un servicio exige además service.lire. */
  async ficha(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoProducto,
  ): Promise<ProductoFicha> {
    const f = await this.leer(actor, id);
    exigirPermisoServicio(f.tipo, 'lire', tiene);
    return f;
  }

  private async leer(actor: UsuarioAutenticado, id: number): Promise<ProductoFicha> {
    const f = await this.repositorio.ficha(this.repositorio.ejecutorLectura(), id, actor.entity);
    if (!f) throw new NotFoundException({ error: 'El producto no existe.' });
    return f;
  }

  async crear(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoProducto,
  ): Promise<ProductoFicha> {
    const { precioVenta, precioMinimo, ...resto } = validar(esquemaNuevo, entrada);
    exigirPermisoServicio(resto.tipo, 'creer', tiene);
    const datos: DatosProducto = {
      ...resto,
      duracion: resto.tipo === 1 ? (resto.duracion ?? null) : null,
      idsCategoriasProveedor: resto.idsCategoriasProveedor ?? [],
    };
    const c = await this.validarCatalogos(actor, datos);
    if (
      precioMinimo &&
      Decimal.desdeTexto(precioMinimo).mayorQue(Decimal.desdeTexto(precioVenta))
    ) {
      throw new BadRequestException({
        error: 'El precio mínimo no puede ser mayor que el precio.',
      });
    }
    const precio = precioDesdeConIva(precioVenta, precioMinimo, c.iva);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const agenda = await this.agenda();
    const id = await this.transacciones.ejecutarConBloqueo(CANDADO_CATALOGO, async (tx) => {
      await this.validarUnicos(tx, datos, actor.entity, null);
      const nuevo = await this.repositorio.crear(tx, datos, precio, actor.entity, actor.id, ahora);
      await this.repositorio.guardarExtras(tx, nuevo, datos);
      await this.repositorio.guardarCodigos(tx, nuevo, datos.codigosBarras, ahora);
      await this.repositorio.guardarCategorias(tx, nuevo, datos.idsCategorias);
      await this.repositorio.guardarCategoriasProveedor(tx, nuevo, datos.idsCategoriasProveedor);
      await this.repositorio.fijarPrecio(tx, {
        id: nuevo,
        precio,
        anterior: null,
        idAutor: actor.id,
        ahora,
        entity: actor.entity,
      });
      if (datos.ecommerce) {
        await this.repositorio.marcarEcommerce(tx, nuevo, datos.ref, {
          datos: true,
          precio: true,
          imagen: true,
        });
      }
      if (agenda.has('CREATE')) {
        await this.repositorio.registrarEvento(tx, {
          codigo: 'AC_PRODUCT_CREATE',
          titulo: `Producto ${datos.ref} creado`,
          nota: `Producto ${datos.ref} - ${datos.nombre}\nCreado desde la aplicación web.`,
          idProducto: nuevo,
          idAutor: actor.id,
          ahora,
          entity: actor.entity,
        });
      }
      return nuevo;
    });
    this.avisarPos('create', id, datos.ref, datos.nombre, actor.entity);
    return this.leer(actor, id);
  }

  /**
   * Editar. Un servicio (antes o después) exige service.creer. Corrige Dolibarr: no se puede
   * convertir en servicio un producto con existencias distintas de cero (el clásico lo cambia sin
   * revisar y el inventario queda fuera de las tomas y existencias, que solo cuentan productos).
   */
  async actualizar(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoProducto,
  ): Promise<ProductoFicha> {
    const recibido = validar(esquemaDatos, entrada);
    const c = await this.validarCatalogos(actor, recibido);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const agenda = await this.agenda();
    const etiquetas = await this.etiquetas(actor);
    const r = await this.transacciones.ejecutarConBloqueo(CANDADO_CATALOGO, async (tx) => {
      await this.repositorio.bloquear(tx, id);
      const antes = await this.repositorio.ficha(tx, id, actor.entity);
      if (!antes) throw new NotFoundException({ error: 'El producto no existe.' });
      exigirPermisoServicio(antes.tipo, 'creer', tiene);
      exigirPermisoServicio(recibido.tipo, 'creer', tiene);
      if (antes.tipo === 0 && recibido.tipo === 1) {
        const existencias = await this.repositorio.existenciasDistintasDeCero(tx, id);
        if (existencias.length > 0) {
          throw new ConflictException({
            error:
              'No se puede convertir en servicio: tiene existencias en ' +
              existencias
                .map((e) => `${e.bodega} (${Decimal.desdeTexto(e.cantidad).toString()})`)
                .join(', ') +
              '. Lleve el inventario a cero antes de cambiar el tipo.',
          });
        }
      }
      const datos: DatosProducto = {
        ...recibido,
        duracion:
          recibido.tipo === 1
            ? recibido.duracion === undefined
              ? antes.duracion
              : recibido.duracion
            : null,
        idsCategoriasProveedor: recibido.idsCategoriasProveedor ?? antes.idsCategoriasProveedor,
      };
      await this.validarUnicos(tx, datos, actor.entity, id);
      const cambios = diferencias(antes, datos, etiquetas);
      // Otra plantilla con otro IVA: se conserva el precio con IVA y se recalcula sin IVA.
      const cambiaIva =
        fijo(Decimal.desdeTexto(antes.iva), 2) !== fijo(Decimal.desdeTexto(c.iva), 2);
      if (cambios.length === 0) return null;
      await this.repositorio.actualizar(tx, id, datos, actor.id);
      await this.repositorio.guardarExtras(tx, id, datos);
      if (antes.codigosBarras.join('|') !== datos.codigosBarras.join('|')) {
        await this.repositorio.guardarCodigos(tx, id, datos.codigosBarras, ahora);
      }
      if (antes.idsCategorias.join(',') !== datos.idsCategorias.join(',')) {
        await this.repositorio.guardarCategorias(tx, id, datos.idsCategorias);
      }
      if (antes.idsCategoriasProveedor.join(',') !== datos.idsCategoriasProveedor.join(',')) {
        await this.repositorio.guardarCategoriasProveedor(tx, id, datos.idsCategoriasProveedor);
      }
      if (cambiaIva) {
        const precio = precioDesdeConIva(antes.precioVenta, antes.precioMinimo, c.iva);
        await this.repositorio.fijarPrecio(tx, {
          id,
          precio,
          anterior: antes.precioVenta,
          idAutor: actor.id,
          ahora,
          entity: actor.entity,
        });
        cambios.push({
          campo: 'tva_tx',
          etiqueta: 'IVA %',
          antes: fijo(Decimal.desdeTexto(antes.iva), 2),
          despues: fijo(Decimal.desdeTexto(c.iva), 2),
        });
      }
      if (datos.ecommerce || (await this.repositorio.enEcommerce(tx, id))) {
        await this.repositorio.marcarEcommerce(tx, id, datos.ref, {
          datos: true,
          precio: cambiaIva,
        });
      }
      const idEvento = agenda.has('MODIFY')
        ? await this.repositorio.registrarEvento(tx, {
            codigo: 'AC_PRODUCT_MODIFY',
            titulo: `Producto ${datos.ref} modificado`,
            nota: [
              `Producto ${datos.ref} - ${datos.nombre}`,
              'Pestaña: Ficha (aplicación web)',
              ...cambios.map(
                (x) => `${x.etiqueta}: ${x.antes || '(vacío)'} -> ${x.despues || '(vacío)'}`,
              ),
            ].join('\n'),
            idProducto: id,
            idAutor: actor.id,
            ahora,
            entity: actor.entity,
          })
        : null;
      await this.repositorio.registrarCambios(tx, {
        idProducto: id,
        idEvento,
        idAutor: actor.id,
        ahora,
        cambios,
      });
      return { cambiaIva };
    });
    if (r)
      this.avisarPos(
        r.cambiaIva ? 'precio' : 'modify',
        id,
        recibido.ref,
        recibido.nombre,
        actor.entity,
      );
    return this.leer(actor, id);
  }

  /** Un servicio exige además service.supprimer. */
  async eliminable(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoProducto,
  ): Promise<EliminableProducto> {
    const f = await this.leer(actor, id);
    exigirPermisoServicio(f.tipo, 'supprimer', tiene);
    const { tablas, sinRevisar } = await this.repositorio.registrosDe(id);
    const motivos = tablas.map((t) => NOMBRE_TABLA[t] ?? t);
    if (await this.repositorio.enEcommerce(this.repositorio.ejecutorLectura(), id)) {
      motivos.push(NOMBRE_TABLA.integrosecommerce_tienda);
    }
    if (sinRevisar.length > 0) {
      motivos.push(`no se pudo revisar: ${sinRevisar.join(', ')} (intente de nuevo)`);
    }
    return { eliminable: motivos.length === 0, motivos: [...new Set(motivos)] };
  }

  async eliminar(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoProducto,
  ): Promise<void> {
    const { eliminable, motivos } = await this.eliminable(actor, id, tiene);
    if (!eliminable) {
      throw new ConflictException({
        error: `Se usa en: ${motivos.join(', ')}. Déjelo fuera de venta y compra en su lugar.`,
      });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    const agenda = await this.agenda();
    const antes = await this.transacciones.ejecutarConBloqueo(CANDADO_CATALOGO, async (tx) => {
      await this.repositorio.bloquear(tx, id);
      const f = await this.repositorio.ficha(tx, id, actor.entity);
      if (!f) throw new NotFoundException({ error: 'El producto no existe.' });
      exigirPermisoServicio(f.tipo, 'supprimer', tiene);
      await this.repositorio.eliminar(tx, id);
      if (agenda.has('DELETE')) {
        await this.repositorio.registrarEvento(tx, {
          codigo: 'AC_PRODUCT_DELETE',
          titulo: `Producto ${f.ref} eliminado`,
          nota: `Producto ${f.ref} - ${f.nombre} (id ${id}) eliminado desde la aplicación web.`,
          idProducto: null,
          idAutor: actor.id,
          ahora,
          entity: actor.entity,
        });
      }
      return f;
    });
    if (antes.publicado) this.avisarPos('delete', id, antes.ref, antes.nombre, actor.entity, true);
  }

  // ── Precios (custom/precios/product/price.php) ───────────────────────────────────────────

  /** Reglas de precio de la instalación (también para la lista de cambios de precio). */
  async reglasPrecio() {
    const v = await this.constantes.valores([
      'PRODUIT_MULTIPRICES',
      'PRODUIT_CUSTOMER_PRICES_BY_QTY_MULTIPRICES',
      'PRECIOS_VENTA_POR_ALMACEN',
      'PRECIOS_REDONDEO_TTC_MARGEN',
      'PRECIOS_MARGEN_MAXIMO',
      'PRECIOS_TIPO_MARGEN',
      'MAIN_MODULE_AGENDA',
      'MAIN_AGENDA_ACTIONAUTO_PRODUCT_PRICE_MODIFY',
    ]);
    const positivo = (c: string) => {
      const x = (v.get(c) ?? '').trim().replace(',', '.');
      return /^\d+(\.\d+)?$/.test(x) && Number(x) > 0 ? x : null;
    };
    const noSoportado =
      v.get('PRODUIT_MULTIPRICES') || v.get('PRODUIT_CUSTOMER_PRICES_BY_QTY_MULTIPRICES')
        ? 'Esta instalación usa varios niveles de precio: por ahora cámbielo en el ERP clásico.'
        : v.get('PRECIOS_VENTA_POR_ALMACEN')
          ? 'Esta instalación usa precio por almacén: por ahora cámbielo en el ERP clásico.'
          : null;
    return {
      noSoportado,
      redondeo: positivo('PRECIOS_REDONDEO_TTC_MARGEN'),
      margenMaximo: positivo('PRECIOS_MARGEN_MAXIMO'),
      tipoMargen: tipoMargen(v.get('PRECIOS_TIPO_MARGEN')),
      evento: Boolean(
        v.get('MAIN_MODULE_AGENDA') && v.get('MAIN_AGENDA_ACTIONAUTO_PRODUCT_PRICE_MODIFY'),
      ),
    };
  }

  async precios(
    actor: UsuarioAutenticado,
    id: number,
    consulta: { desde?: string; cantidad?: string },
    tiene: TienePermisoProducto,
  ): Promise<PreciosProducto> {
    const f = await this.ficha(actor, id, tiene);
    const puedeEditar = tiene('produit.creer') && puedeConServicio(f.tipo, 'creer', tiene);
    const desde = Math.max(0, Number.parseInt(consulta.desde ?? '0', 10) || 0);
    const cantidad = Math.min(
      100,
      Math.max(1, Number.parseInt(consulta.cantidad ?? '25', 10) || 25),
    );
    const [reglas, base, h] = await Promise.all([
      this.reglasPrecio(),
      this.repositorio.baseMargen(id),
      this.repositorio.historialPrecios(id, desde, cantidad),
    ]);
    return {
      precioVenta: f.precioVenta,
      precioSinIva: f.precioSinIva,
      precioMinimo: f.precioMinimo,
      iva: f.iva,
      precioCompra: base.compra,
      compraDeProveedor: base.deProveedor,
      margen: base.margen && Number(base.margen) > 0 ? base.margen : reglas.margenMaximo,
      margenMaximo: reglas.margenMaximo,
      tipoMargen: reglas.tipoMargen,
      redondeoMargen: reglas.redondeo,
      editable: puedeEditar && reglas.noSoportado === null,
      noSoportado: reglas.noSoportado,
      total: h.total,
      historial: h.historial,
    };
  }

  /**
   * Cambia el precio de venta con IVA (y el mínimo): redondeo de integros, historial en
   * llx_product_price y en la lista de precios de integros (con el precio anterior y el margen),
   * auditoría, tienda en línea y aviso "precio" a los POS.
   *
   * Corrige integros: un mínimo mayor que el precio o un margen por encima del máximo se rechazan
   * con su motivo (antes se recortaban en silencio y se guardaba otro valor del que se escribió).
   */
  async cambiarPrecio(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoProducto,
  ): Promise<ProductoFicha> {
    const d = validar(esquemaPrecio, entrada);
    await this.aplicarPrecio(actor, id, d, {
      antes: async (tx) => {
        const f = await this.repositorio.ficha(tx, id, actor.entity);
        if (f) exigirPermisoServicio(f.tipo, 'creer', tiene);
      },
    });
    return this.leer(actor, id);
  }

  /**
   * Núcleo de cambiarPrecio, también para confirmar un cambio de la lista de precios
   * (CambiosPrecioService): `antes` corre en la transacción con el producto ya bloqueado y `despues`
   * con el precio y el mínimo que quedaron (aunque no cambien). Sin `historial` no se agrega fila a
   * la lista de precios de integros (la confirmación ya es esa fila). Con `minimoActual`, sin mínimo
   * se conserva el del producto si no supera el precio (confirmPriceUpdate de integros).
   */
  async aplicarPrecio(
    actor: UsuarioAutenticado,
    id: number,
    d: { precioVenta: string; precioMinimo: string | null; margen: string | null },
    o: {
      antes?: (tx: LegacyEjecutor) => Promise<void>;
      despues?: (tx: LegacyEjecutor, precio: string, minimo: string) => Promise<void>;
      historial?: boolean;
      minimoActual?: boolean;
      pantalla?: string;
    },
  ): Promise<{ cambio: boolean }> {
    const reglas = await this.reglasPrecio();
    if (reglas.noSoportado) throw new ConflictException({ error: reglas.noSoportado });
    if (
      d.margen !== null &&
      reglas.margenMaximo !== null &&
      Decimal.desdeTexto(d.margen).mayorQue(Decimal.desdeTexto(reglas.margenMaximo))
    ) {
      throw new BadRequestException({
        error: `El margen máximo permitido es ${reglas.margenMaximo} %.`,
      });
    }
    const ttc = redondearPrecioConIva(d.precioVenta, reglas.redondeo);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const r = await this.transacciones.ejecutar(async (tx) => {
      await this.repositorio.bloquear(tx, id);
      const antes = await this.repositorio.ficha(tx, id, actor.entity);
      if (!antes) throw new NotFoundException({ error: 'El producto no existe.' });
      if (o.antes) await o.antes(tx);
      // Sin mínimo, el mínimo es el mismo precio (price.php de integros); al confirmar un cambio de
      // la lista, el que ya tenía el producto mientras no supere el precio nuevo.
      const minimo =
        d.precioMinimo !== null
          ? redondearPrecioConIva(d.precioMinimo, reglas.redondeo)
          : o.minimoActual &&
              antes.precioMinimo !== null &&
              Decimal.desdeTexto(antes.precioMinimo).mayorQue(Decimal.CERO) &&
              !Decimal.desdeTexto(antes.precioMinimo).mayorQue(Decimal.desdeTexto(ttc))
            ? antes.precioMinimo
            : ttc;
      if (Decimal.desdeTexto(minimo).mayorQue(Decimal.desdeTexto(ttc))) {
        throw new BadRequestException({
          error: `El precio mínimo ($ ${pesosPos(minimo)}) no puede superar el precio de venta ($ ${pesosPos(ttc)}).`,
        });
      }
      const igual = (a: string | null, b: string) =>
        !Decimal.desdeTexto(a ?? '0')
          .restar(Decimal.desdeTexto(b))
          .absoluto()
          .mayorQue(Decimal.CERO);
      if (igual(antes.precioVenta, ttc) && igual(antes.precioMinimo, minimo)) {
        if (o.despues) await o.despues(tx, ttc, minimo);
        return null;
      }
      await this.repositorio.fijarPrecio(tx, {
        id,
        precio: precioDesdeConIva(ttc, minimo, antes.iva),
        anterior: antes.precioVenta,
        idAutor: actor.id,
        ahora,
        entity: actor.entity,
        margen: d.margen,
        historial: o.historial ?? true,
      });
      const cambios = [
        {
          campo: 'price_ttc',
          etiqueta: 'Precio de venta (con IVA)',
          antes: antes.precioVenta,
          despues: ttc,
        },
        {
          campo: 'price_min_ttc',
          etiqueta: 'Precio mínimo (con IVA)',
          antes: antes.precioMinimo ?? '',
          despues: minimo,
        },
      ]
        .filter((c) => !igual(c.antes || '0', c.despues))
        .map((c) => ({
          ...c,
          antes: c.antes ? fijo(Decimal.desdeTexto(c.antes), 2) : '',
          despues: fijo(Decimal.desdeTexto(c.despues), 2),
        }));
      const idEvento = reglas.evento
        ? await this.repositorio.registrarEvento(tx, {
            codigo: 'AC_PRODUCT_PRICE_MODIFY',
            titulo: `Precio del producto ${antes.ref} modificado`,
            nota: [
              `Producto ${antes.ref} - ${antes.nombre}`,
              o.pantalla ?? 'Pestaña: Precios (aplicación web)',
            ]
              .concat(cambios.map((c) => `${c.etiqueta}: ${c.antes || '—'} → ${c.despues}`))
              .join('\n'),
            idProducto: id,
            idAutor: actor.id,
            ahora,
            entity: actor.entity,
          })
        : null;
      await this.repositorio.registrarCambios(tx, {
        idProducto: id,
        idEvento,
        idAutor: actor.id,
        ahora,
        cambios,
        card: '/custom/precios/product/price.php',
      });
      if (antes.ecommerce || (await this.repositorio.enEcommerce(tx, id))) {
        await this.repositorio.marcarEcommerce(tx, id, antes.ref, { precio: true });
      }
      if (o.despues) await o.despues(tx, ttc, minimo);
      return antes;
    });
    if (r) this.avisarPos('precio', id, r.ref, r.nombre, actor.entity);
    return { cambio: r !== null };
  }

  /**
   * Para otros dominios (categorías): sus datos cambiaron en la tienda en línea, dentro de la
   * transacción de quien llama. Solo los que van a la tienda o ya están en ella.
   */
  async marcarDatosTienda(tx: LegacyEjecutor, ids: number[]): Promise<void> {
    await this.repositorio.marcarDatosEcommerce(tx, [...new Set(ids)]);
  }

  // ── Reglas ───────────────────────────────────────────────────────────────────────────────

  /** Plantilla, categorías y bodega existen; devuelve el IVA de la plantilla. */
  private async validarCatalogos(
    actor: UsuarioAutenticado,
    d: EntradaProducto,
  ): Promise<{ iva: string }> {
    const c = await this.catalogos(actor);
    const plantilla = c.plantillas.find((p) => p.id === d.idPlantilla);
    if (!plantilla) throw new BadRequestException({ error: 'La plantilla contable no existe.' });
    const categorias = new Set(c.categorias.map((x) => x.id));
    if (d.idsCategorias.some((x) => !categorias.has(x))) {
      throw new BadRequestException({ error: 'Una categoría no existe.' });
    }
    const deProveedor = new Set(c.categoriasProveedor.map((x) => x.id));
    if ((d.idsCategoriasProveedor ?? []).some((x) => !deProveedor.has(x))) {
      throw new BadRequestException({ error: 'Una categoría de proveedor no existe.' });
    }
    if (d.idBodega !== null && !c.bodegas.some((b) => b.id === d.idBodega)) {
      throw new BadRequestException({ error: 'La bodega no existe o está cerrada.' });
    }
    return { iva: plantilla.iva };
  }

  private async validarUnicos(
    tx: LegacyEjecutor,
    d: EntradaProducto,
    entity: number,
    excepto: number | null,
  ): Promise<void> {
    if (await this.repositorio.refEnUso(tx, d.ref, entity, excepto)) {
      throw new ConflictException({ error: `Ya existe un producto con la referencia ${d.ref}.` });
    }
    const [usado] = await this.repositorio.codigosEnUso(tx, d.codigosBarras, excepto);
    if (usado) {
      throw new ConflictException({
        error: `El código de barras ${usado.codigo} ya lo tiene ${usado.ref}.`,
      });
    }
  }

  /** Nombres de catálogos para el detalle de auditoría. */
  private async etiquetas(actor: UsuarioAutenticado) {
    const c = await this.catalogos(actor);
    return {
      plantillas: new Map(c.plantillas.map((p) => [p.id, p.texto])),
      categorias: new Map(c.categorias.map((p) => [p.id, p.texto])),
      categoriasProveedor: new Map(c.categoriasProveedor.map((p) => [p.id, p.texto])),
      bodegas: new Map(c.bodegas.map((p) => [p.id, p.texto])),
    };
  }

  private async agenda(): Promise<Set<string>> {
    const nombres = ['CREATE', 'MODIFY', 'DELETE'].map(
      (a) => `MAIN_AGENDA_ACTIONAUTO_PRODUCT_${a}`,
    );
    const v = await this.constantes.valores([...nombres, 'MAIN_MODULE_AGENDA']);
    if (!v.get('MAIN_MODULE_AGENDA')) return new Set();
    return new Set(
      nombres.filter((c) => (v.get(c) ?? '') !== '').map((c) => c.split('_').at(-1) ?? ''),
    );
  }

  /**
   * ProductoCambiado a los POS después del commit (integrospos_wss_emit_producto): solo productos
   * publicados y, sin VENTAS_SIN_STOCK, con existencias.
   */
  private avisarPos(
    tipo: 'create' | 'modify' | 'precio' | 'delete',
    id: number,
    ref: string,
    nombre: string,
    entity: number,
    yaVerificado = false,
  ): void {
    this.avisos.avisar(async (): Promise<AvisoPos | null> => {
      let precio: string | null = null;
      if (!yaVerificado) {
        const f = await this.repositorio.ficha(this.repositorio.ejecutorLectura(), id, entity);
        precio = f?.precioVenta ?? null;
        const sinStock = !(await this.constantes.valores(['VENTAS_SIN_STOCK'])).get(
          'VENTAS_SIN_STOCK',
        );
        // El POS solo vende productos publicados (y con existencias si no vende sin stock).
        if (!f?.publicado || (sinStock && !Decimal.desdeTexto(f.stock).mayorQue(Decimal.CERO))) {
          return null;
        }
      }
      return {
        evento: 'ProductoCambiado',
        tipo,
        entidad: 'producto',
        datos: {
          type: tipo,
          // Mismos textos de integrospos_wss_emit_producto (el POS los muestra tal cual); el nombre
          // va escapado (integros lo concatenaba sin escapar).
          mensaje:
            `${TEXTO_POS[tipo]}: <b>${escaparHtml(ref)}</b> ${escaparHtml(nombre)}` +
            (tipo === 'precio' && precio !== null ? ` — $${pesosPos(precio)}` : ''),
          producto: { rowid: id, ref, label: nombre },
        },
      };
    });
  }
}

/** Porcentaje de la cuenta de IVA de la plantilla (0.19000) → IVA % ("19"); sin cuenta: "0". */
export function ivaDePlantilla(porcentaje: string | null): string {
  if (!porcentaje) return '0';
  return Decimal.desdeTexto(porcentaje).multiplicar(CIEN).redondear(4).toString();
}

/** Cambios con valores legibles (nombres de plantilla, categorías y bodega). */
export function diferencias(
  antes: ProductoFicha,
  d: DatosProducto,
  e: {
    plantillas: Map<number, string>;
    categorias: Map<number, string>;
    categoriasProveedor: Map<number, string>;
    bodegas: Map<number, string>;
  },
): Array<{ campo: string; etiqueta: string; antes: string; despues: string }> {
  const v = (campo: keyof DatosProducto, x: DatosProducto): string => {
    const valor = x[campo];
    if (campo === 'idPlantilla') return e.plantillas.get(x.idPlantilla) ?? String(x.idPlantilla);
    if (campo === 'idBodega') return x.idBodega === null ? '' : (e.bodegas.get(x.idBodega) ?? '');
    if (campo === 'idsCategorias')
      return x.idsCategorias.map((c) => e.categorias.get(c) ?? c).join(', ');
    if (campo === 'idsCategoriasProveedor')
      return x.idsCategoriasProveedor.map((c) => e.categoriasProveedor.get(c) ?? c).join(', ');
    if (campo === 'tipo') return x.tipo === 1 ? 'Servicio' : 'Producto';
    if (campo === 'duracion') return textoDuracion(x.duracion);
    if (campo === 'stockAlerta' || campo === 'stockDeseado' || campo === 'descuentoGlobal') {
      const s = valor as string | null;
      return s === null ? '' : Decimal.desdeTexto(s).toString();
    }
    if (typeof valor === 'boolean') return valor ? 'Sí' : 'No';
    if (Array.isArray(valor)) return valor.join(', ');
    return valor === null || valor === undefined ? '' : String(valor);
  };
  const cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }> = [];
  for (const campo of Object.keys(ETIQUETAS_PRODUCTO) as Array<keyof DatosProducto>) {
    // En un producto la duración no se guarda (la columna se conserva).
    if (campo === 'duracion' && d.tipo === 0) continue;
    const a = v(campo, antes);
    const b = v(campo, d);
    if (a.trim() !== b.trim()) {
      cambios.push({ campo, etiqueta: ETIQUETAS_PRODUCTO[campo], antes: a, despues: b });
    }
  }
  return cambios;
}
