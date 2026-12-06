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
import { AlmacenesService } from '@erp/domain/inventario';
import { calcularTotalesLinea, dolConcatDesc } from '@erp/dolibarr';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { AlcanceComprasService, type TienePermisoCompras } from './alcance-compras.service.js';
import {
  type CambioAuditoria,
  diferencias,
  type FotoFactura,
  fotoFactura,
  textoEventoAuditoria,
} from './factura-proveedor-auditoria.js';
import {
  type CambiosCabecera,
  FacturasProveedorEdicionRepositorio,
  type LineaOrdenFacturar,
  type ProveedorFactura,
} from './facturas-proveedor-edicion.repositorio.js';
import {
  type AlcanceFacturasProveedor,
  FacturasProveedorRepositorio,
} from './facturas-proveedor.repositorio.js';
import {
  errorIvaPlantilla,
  precioAjustadoATtcEntero,
  precioEditadoATtcEntero,
} from './lineas-factura-proveedor.js';
import {
  acreditadoPorClave,
  errorTopeNota,
  fechaHoraDolibarr,
  restantePorLinea,
} from './nota-credito-proveedor.js';
import { RetencionesCompraRepositorio } from './retenciones-compra.repositorio.js';
import { RetencionesCompraService } from './retenciones-compra.service.js';
import { OrdenesCompraRepositorio } from './ordenes-compra.repositorio.js';
import { vencimientoPago } from './vencimiento-pago.js';

const DECIMAL = /^\d{1,15}(\.\d{1,8})?$/;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const MAX_LINEAS = 500;

const fecha = (nombre: string) =>
  z
    .string({ error: `${nombre}: requerida` })
    .regex(FECHA, `${nombre} inválida`)
    .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), `${nombre} inválida`);
const texto = (max: number, nombre: string) =>
  z
    .string()
    .max(max, `${nombre}: máximo ${max} caracteres`)
    .transform((v) => v.trim());
const idOpcional = z
  .number()
  .int()
  .positive()
  .nullish()
  .transform((v) => v ?? null);

const camposCabecera = {
  refProveedor: texto(255, 'Ref. del proveedor').refine(
    (v) => v !== '',
    'La ref. de la factura del proveedor es obligatoria',
  ),
  etiqueta: texto(255, 'Etiqueta'),
  fecha: fecha('Fecha de la factura'),
  /** Sin vencimiento: el de la condición de pago. */
  vencimiento: fecha('Fecha de vencimiento').nullish(),
  condicionPago: idOpcional,
  modoPago: idOpcional,
  cuenta: idOpcional,
  notaPublica: texto(65000, 'Nota pública'),
  notaPrivada: texto(65000, 'Nota privada'),
};

const esquemaCrear = z
  .object({
    ...camposCabecera,
    etiqueta: camposCabecera.etiqueta.default(''),
    notaPublica: camposCabecera.notaPublica.default(''),
    notaPrivada: camposCabecera.notaPrivada.default(''),
    /** Ciiu aplicado: uno de los del proveedor (con uno solo, ese). */
    ciiu: z.string().trim().max(8).nullish(),
    lineas: z
      .array(
        z
          .object({
            idLinea: z.number().int().positive(),
            cantidad: z
              .union([z.string(), z.number()])
              .transform((v) => String(v).trim().replace(',', '.'))
              .refine((v) => DECIMAL.test(v), 'Cantidad: número inválido')
              .refine((v) => Number(v) > 0, 'La cantidad debe ser mayor que cero'),
          })
          .strict(),
      )
      .min(1, 'Elija al menos una línea de la orden')
      .max(MAX_LINEAS, `Máximo ${MAX_LINEAS} líneas`),
  })
  .strict();
/** Factura sin orden (integros: action=add sin origin): la cabecera, sin líneas. */
const esquemaCrearSinOrden = z
  .object({
    idProveedor: z.number({ error: 'Elija el proveedor' }).int().positive('Elija el proveedor'),
    /** Línea (categoría de proveedor) con que se eligió el proveedor: la grilla de la ficha la usa. */
    idLinea: idOpcional,
    ...camposCabecera,
    etiqueta: camposCabecera.etiqueta.default(''),
    notaPublica: camposCabecera.notaPublica.default(''),
    notaPrivada: camposCabecera.notaPrivada.default(''),
    ciiu: z.string().trim().max(8).nullish(),
  })
  .strict();
type CabeceraNueva = Omit<z.infer<typeof esquemaCrearSinOrden>, 'idProveedor' | 'idLinea'>;
/**
 * Nota crédito (integros: action=add con type=2): de una factura (fac_avoir), copiando las líneas
 * elegidas con su cantidad, o sin factura de origen (con el proveedor) y vacía.
 */
const esquemaNotaCredito = z
  .object({
    idOrigen: idOpcional,
    idProveedor: idOpcional,
    ...camposCabecera,
    etiqueta: camposCabecera.etiqueta.default(''),
    notaPublica: camposCabecera.notaPublica.default(''),
    notaPrivada: camposCabecera.notaPrivada.default(''),
    ciiu: z.string().trim().max(8).nullish(),
    lineas: z
      .array(
        z
          .object({
            idLinea: z.number().int().positive(),
            cantidad: z
              .union([z.string(), z.number()])
              .transform((v) => String(v).trim().replace(',', '.'))
              .refine((v) => DECIMAL.test(v), 'Cantidad: número inválido')
              .refine((v) => Number(v) > 0, 'La cantidad debe ser mayor que cero'),
          })
          .strict(),
      )
      .max(MAX_LINEAS, `Máximo ${MAX_LINEAS} líneas`)
      .default([]),
  })
  .strict()
  .refine((e) => e.idOrigen !== null || e.idProveedor !== null, {
    message: 'Elija la factura que corrige o el proveedor',
  })
  .refine((e) => e.idOrigen !== null || e.lineas.length === 0, {
    message: 'Sin factura de origen la nota crédito se crea vacía',
  });
const esquemaCabecera = z
  .object({
    ...camposCabecera,
    /** CIIU aplicado: uno de los del proveedor; vacío o null = sin elegir (el principal). */
    ciiu: z.string().trim().max(8).nullable(),
  })
  .partial()
  .strict();

const decimal = (
  nombre: string,
  { positivo = false, maximo }: { positivo?: boolean; maximo?: number } = {},
) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim().replace(',', '.'))
    .refine((v) => DECIMAL.test(v), `${nombre}: número inválido`)
    .refine((v) => !positivo || Number(v) > 0, `${nombre} debe ser mayor que cero`)
    .refine((v) => maximo === undefined || Number(v) <= maximo, `${nombre}: máximo ${maximo}`);
const camposLinea = {
  cantidad: decimal('Cantidad', { positivo: true }),
  /** Precio unitario sin IVA. */
  precio: decimal('Precio'),
  descuento: decimal('Descuento', { maximo: 100 }).default('0'),
  iva: decimal('IVA', { maximo: 100 }),
  descripcion: z
    .string()
    .max(65000, 'Descripción: máximo 65000 caracteres')
    .nullish()
    .transform((v) => (v ?? '').trim()),
};
const esquemaLinea = z
  .object({
    /** Sin producto: línea libre (con descripción). */
    idProducto: idOpcional,
    /** Línea libre: 0 producto, 1 servicio. */
    tipo: z.union([z.literal(0), z.literal(1)]).default(0),
    ...camposLinea,
  })
  .strict()
  .refine((l) => l.idProducto !== null || l.descripcion !== '', {
    message: 'Escriba la descripción de la línea',
  });
/** Lo que no llega se conserva (el precio guardado tiene más decimales de los que se muestran). */
const esquemaEditarLinea = z
  .object({
    cantidad: camposLinea.cantidad.optional(),
    precio: camposLinea.precio.optional(),
    descuento: decimal('Descuento', { maximo: 100 }).optional(),
    iva: camposLinea.iva.optional(),
    descripcion: z.string().max(65000, 'Descripción: máximo 65000 caracteres').optional(),
  })
  .strict();

function validar<T>(esquema: z.ZodType<T>, entrada: unknown): T {
  const r = esquema.safeParse(entrada ?? {});
  if (!r.success) {
    throw new BadRequestException({
      error: r.error.issues.map((i) => i.message).join('. ') || 'Datos inválidos.',
    });
  }
  return r.data;
}

const activa = (v: string | undefined) => !['', '0'].includes((v ?? '').trim());

/** precio_unitario_anterior: precio de la tarifa × (1 + IVA), como float de PHP. */
const price2numAnterior = (precio: string, iva: string) =>
  String(Number((Number(precio) * (1 + Number(iva) / 100)).toPrecision(14)));
const max0 = (d: Decimal) => (Decimal.CERO.mayorQue(d) ? Decimal.CERO : d);

/** Línea de la orden con lo que se propone facturar. */
export interface LineaPropuestaFactura {
  idLinea: number;
  ref: string | null;
  producto: string;
  pedido: string;
  recibido: string;
  facturado: string;
  /** Lo recibido aún sin facturar (sin recepciones: lo pedido sin facturar). */
  propuesta: string;
  precio: string;
  descuento: string;
  iva: string;
}

export interface PropuestaFacturaOrden {
  idOrden: number;
  ref: string;
  proveedor: string;
  /** La orden no tiene recepciones: se propone lo pedido. */
  sinRecepciones: boolean;
  cabecera: {
    refProveedor: string;
    fecha: string;
    condicionPago: number | null;
    modoPago: number | null;
    cuenta: number | null;
  };
  /** CIIU del proveedor (si tiene varios, se elige uno). */
  ciius: string[];
  lineas: LineaPropuestaFactura[];
  condiciones: Array<{ id: number; nombre: string }>;
  modos: Array<{ id: number; nombre: string }>;
  cuentas: Array<{ id: number; nombre: string }>;
}

/** `GET nueva?proveedor=`: el formulario de la factura sin orden. */
export interface PropuestaFacturaSinOrden {
  idProveedor: number;
  proveedor: string;
  cabecera: PropuestaFacturaOrden['cabecera'];
  ciius: string[];
  condiciones: Array<{ id: number; nombre: string }>;
  modos: Array<{ id: number; nombre: string }>;
  cuentas: Array<{ id: number; nombre: string }>;
}

/** `GET :id/nota-credito`: el formulario de la nota crédito de una factura. */
export interface PropuestaNotaCredito {
  idOrigen: number;
  ref: string;
  /** El origen es un documento soporte: la nota es su nota de ajuste ante la DIAN. */
  soporte: boolean;
  refProveedor: string;
  idProveedor: number;
  proveedor: string;
  cabecera: PropuestaFacturaOrden['cabecera'];
  lineas: Array<{
    idLinea: number;
    ref: string | null;
    producto: string;
    cantidad: string;
    /** Lo que aún se puede acreditar (la factura menos sus otras notas crédito). */
    restante: string;
    /** Precio sin IVA (positivo). */
    precio: string;
    descuento: string;
    iva: string;
  }>;
  condiciones: Array<{ id: number; nombre: string }>;
  modos: Array<{ id: number; nombre: string }>;
  cuentas: Array<{ id: number; nombre: string }>;
}

/** Producto de la grilla por línea: cantidad (0 lo quita), precio sin IVA e IVA del producto. */
export interface LineaPedidoFactura {
  idProducto: number;
  cantidad: string;
  /** Precio neto sin IVA (el escrito o el de compra); null si ningún proveedor tiene precio. */
  precio: string | null;
  iva: string;
}

export interface AccionesFacturaProveedor {
  editar: boolean;
  eliminar: boolean;
  /** Agregar, cambiar y quitar líneas y recalcular retenciones (borrador estándar o nota crédito). */
  lineas: boolean;
  /** Crear una nota crédito de la factura (de compra, validada o pagada). */
  notaCredito: boolean;
  /** Anular con nota crédito ("Anular" de integros): la misma condición que notaCredito. */
  anularConNota: boolean;
}

/** La orden admite factura: aprobada o más (no cancelada ni rechazada) y sin marcar facturada. */
const ESTADOS_FACTURABLES = [2, 3, 4, 5];

/**
 * Facturas de proveedor en borrador, etapa 2a (reemplaza en la ficha de integros
 * custom/integros/fourn/card.php las acciones add desde una orden, setref_supplier, setlabel,
 * setdatef, setdate_lim_reglement, setconditions, setmode, setbankaccount, notas y confirm_delete).
 *
 * Permisos: crear y editar con fournisseur.facture.creer (o supplier_invoice.creer); eliminar con
 * fournisseur.facture.supprimer o, si la ref. sigue provisional, con creer.
 *
 * Corrige integros:
 *  - Desde la orden se propone lo **recibido aún sin facturar** (integros copia siempre lo pedido,
 *    también lo que no ha llegado o ya se facturó). El usuario puede ajustar cada cantidad.
 *  - La cabecera solo se cambia en borrador (integros no lo revisaba en el servidor).
 *  - La ref. del proveedor no puede quedar vacía al editarla, y la repetida responde con la
 *    factura que ya la usa (integros: "ErrorRefAlreadyExists").
 *  - Eliminar libera la remisión de entrada en la misma transacción que borra la factura.
 *  - La orden debe estar aprobada o más y no facturada (integros solo lo revisaba al mostrar el
 *    botón).
 */
@Injectable()
export class FacturasProveedorEdicionService {
  private readonly logger = new Logger(FacturasProveedorEdicionService.name);

  constructor(
    private readonly repositorio: FacturasProveedorEdicionRepositorio,
    private readonly consulta: FacturasProveedorRepositorio,
    private readonly ordenes: OrdenesCompraRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly alcances: AlcanceComprasService,
    private readonly almacenes: AlmacenesService,
    private readonly documentos: DocumentosService,
    private readonly reloj: Reloj,
    private readonly retenciones: RetencionesCompraService,
    private readonly datosRetenciones: RetencionesCompraRepositorio,
  ) {}

  /** Qué puede hacer el usuario con la factura (botones de la ficha). */
  acciones(
    actor: UsuarioAutenticado,
    f: { estado: string; ref: string; tipo?: string },
    tiene: TienePermisoCompras,
  ): AccionesFacturaProveedor {
    const borrador = f.estado === 'borrador';
    const crear = this.puedeCrear(actor, tiene);
    const provisional = /^\(PROV/.test(f.ref);
    return {
      editar: borrador && crear,
      lineas:
        borrador &&
        crear &&
        (f.tipo === undefined ||
          f.tipo === 'factura' ||
          f.tipo === 'soporte' ||
          f.tipo === 'nota_credito' ||
          f.tipo === 'nota_ajuste'),
      // En un documento soporte, su nota de ajuste.
      notaCredito:
        crear &&
        (f.tipo === 'factura' || f.tipo === 'soporte') &&
        f.estado !== 'borrador' &&
        f.estado !== 'abandonada',
      anularConNota:
        crear && f.tipo === 'factura' && f.estado !== 'borrador' && f.estado !== 'abandonada',
      eliminar:
        borrador &&
        (actor.admin || tiene('fournisseur.facture.supprimer') || (crear && provisional)),
    };
  }

  /** Botón "Crear factura" de la ficha de la orden (ordenFacturable lo vuelve a revisar). */
  accionesOrden(
    actor: UsuarioAutenticado,
    o: { estadoDolibarr: number; facturada: boolean },
    tiene: TienePermisoCompras,
  ): { crearFactura: boolean } {
    return {
      crearFactura:
        this.puedeCrear(actor, tiene) &&
        ESTADOS_FACTURABLES.includes(o.estadoDolibarr) &&
        !o.facturada,
    };
  }

  /** Formulario de la cabecera: los valores actuales y las opciones de pago. */
  async datosEdicion(actor: UsuarioAutenticado, id: number, tiene: TienePermisoCompras) {
    this.exigirCrear(actor, tiene);
    await this.facturaVisible(actor, id, tiene);
    return this.transacciones.ejecutar(async (tx) => {
      const [cabecera, opciones] = await Promise.all([
        this.repositorio.cabeceraEditable(tx, id),
        this.repositorio.opcionesPago(tx, actor.entity),
      ]);
      if (!cabecera) throw new NotFoundException({ error: 'La factura de proveedor no existe.' });
      const { idProveedor, ...valores } = cabecera;
      const proveedor = await this.repositorio.proveedor(tx, idProveedor);
      const ciius = proveedor ? await this.ciius(tx, proveedor) : [];
      return { valores, ...opciones, ciius };
    });
  }

  // ── Crear desde la orden ────────────────────────────────────────────────────────────────

  /** Formulario de la factura desde la orden: cabecera propuesta y cantidades por línea. */
  async propuesta(
    actor: UsuarioAutenticado,
    idOrden: number,
    tiene: TienePermisoCompras,
  ): Promise<PropuestaFacturaOrden> {
    this.exigirCrear(actor, tiene);
    await this.ordenVisible(actor, idOrden, tiene);
    return this.transacciones.ejecutar(async (tx) => {
      const o = await this.ordenFacturable(tx, idOrden, actor.entity);
      const proveedor = await this.repositorio.proveedor(tx, o.idProveedor);
      const { lineas, sinRecepciones } = await this.lineasPropuestas(tx, o.id);
      return {
        idOrden: o.id,
        ref: o.ref,
        proveedor: proveedor?.nombre ?? '',
        sinRecepciones,
        cabecera: {
          refProveedor: '',
          fecha: formatearFechaHora(this.reloj.ahora()).slice(0, 10),
          condicionPago: o.condicionPago ?? proveedor?.condicionPago ?? null,
          modoPago: o.modoPago ?? proveedor?.modoPago ?? null,
          cuenta: o.cuenta,
        },
        ciius: proveedor ? await this.ciius(tx, proveedor) : [],
        lineas,
        ...(await this.repositorio.opcionesPago(tx, actor.entity)),
      };
    });
  }

  async crearDesdeOrden(
    actor: UsuarioAutenticado,
    idOrden: number,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<{ id: number; ref: string }> {
    this.exigirCrear(actor, tiene);
    const e = validar(esquemaCrear, entrada);
    await this.ordenVisible(actor, idOrden, tiene);
    const hoy = formatearFechaHora(this.reloj.ahora()).slice(0, 10);
    if (e.fecha > hoy) {
      throw new BadRequestException({ error: 'La fecha de la factura no puede ser futura.' });
    }
    const [cfg, almacenUsuario] = await Promise.all([
      this.constantes.valores([
        'MAIN_MONNAIE',
        'MAIN_INFO_COSTCENTER',
        'INTEGROS_CC_REGLAS',
        'MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_MODIFY',
        'MAIN_MODULE_AGENDA',
      ]),
      this.almacenDelUsuario(actor, tiene),
    ]);
    if (activa(cfg.get('MAIN_INFO_COSTCENTER')) && activa(cfg.get('INTEGROS_CC_REGLAS'))) {
      // integrosCCDeDocumento (centro de costos por bodega): pendiente en erp-node.
      throw new ConflictException({
        error:
          'Con centros de costos por bodega, la factura desde la orden se crea por ahora en Dolibarr.',
      });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    const monedaEmpresa = (cfg.get('MAIN_MONNAIE') ?? '').trim() || 'COP';

    const creada = await this.transacciones.ejecutar(async (tx) => {
      const o = await this.ordenFacturable(tx, idOrden, actor.entity);
      const proveedor = await this.repositorio.proveedor(tx, o.idProveedor);
      if (!proveedor) throw new ConflictException({ error: 'El proveedor de la orden no existe.' });
      const moneda = o.moneda ?? monedaEmpresa;
      const tasa = o.tasaMoneda ?? '1';
      if (moneda !== monedaEmpresa || Decimal.desdeValorPhp(tasa).toString() !== '1') {
        throw new ConflictException({
          error: 'La orden está en otra moneda: su factura se crea por ahora en Dolibarr.',
        });
      }
      // integros, solo con compras por almacén (PRECIOS_COMPRA_POR_ALMACEN): el del usuario (sin
      // "cualquiera"); si no, el de la orden. Sin esa regla el campo está apagado y queda en '0'.
      let almacen: string | null = null;
      if (almacenUsuario.regla) {
        almacen = almacenUsuario.asignado ?? o.almacen;
        if (almacen === null) {
          throw new BadRequestException({
            error: almacenUsuario.cualquiera
              ? 'Elige el almacén de esta factura antes de crearla.'
              : 'Configura un almacén para tu usuario antes de crear facturas de compra.',
          });
        }
      }

      const lineasOrden = await this.repositorio.lineasOrden(tx, o.id);
      const porId = new Map(lineasOrden.map((l) => [l.id, l]));
      const vistas = new Set<number>();
      for (const l of e.lineas) {
        if (!porId.has(l.idLinea)) {
          throw new BadRequestException({
            error: `La línea ${l.idLinea} no es de la orden ${o.ref}.`,
          });
        }
        if (vistas.has(l.idLinea)) {
          throw new BadRequestException({ error: `La línea ${l.idLinea} está repetida.` });
        }
        vistas.add(l.idLinea);
      }

      return this.crearBorrador(tx, actor, e, {
        proveedor,
        proyecto: o.proyecto,
        moneda,
        tasa,
        almacen,
        almacenRegla: almacenUsuario.regla,
        centroCostos: activa(cfg.get('MAIN_INFO_COSTCENTER')) ? o.centroCostos : null,
        ahora,
        cfg,
        despues: async (id) => {
          await this.repositorio.vincularOrden(tx, o.id, id);
          // En el orden de la orden (como el formulario de Dolibarr), con la cantidad elegida.
          const cantidades = new Map(e.lineas.map((l) => [l.idLinea, l.cantidad]));
          for (const l of lineasOrden) {
            const cantidad = cantidades.get(l.id);
            if (cantidad === undefined) continue;
            await this.insertarLinea(tx, id, l, cantidad, moneda);
          }
        },
      });
    });
    return creada;
  }

  // ── Crear sin orden ─────────────────────────────────────────────────────────────────────

  /** Proveedores para una factura nueva (?q=, mínimo 2 letras). */
  async buscarProveedores(actor: UsuarioAutenticado, q: unknown, tiene: TienePermisoCompras) {
    this.exigirCrear(actor, tiene);
    const texto = typeof q === 'string' ? q.trim().slice(0, 100) : '';
    if (texto.length < 2) return [];
    return this.ordenes.buscarProveedores(texto, await this.alcances.alcance(actor, tiene));
  }

  /**
   * Formulario de la factura sin orden para un proveedor (action=create de integros): fecha de hoy
   * y la condición, el modo de pago y la cuenta del proveedor; sus CIIU y las opciones de pago.
   */
  async nueva(
    actor: UsuarioAutenticado,
    idProveedor: number,
    tiene: TienePermisoCompras,
  ): Promise<PropuestaFacturaSinOrden> {
    this.exigirCrear(actor, tiene);
    const alcance = await this.alcances.alcance(actor, tiene);
    return this.transacciones.ejecutar(async (tx) => {
      const proveedor = await this.proveedorParaCrear(tx, idProveedor, alcance);
      return {
        idProveedor: proveedor.id,
        proveedor: proveedor.nombre,
        cabecera: {
          refProveedor: '',
          fecha: formatearFechaHora(this.reloj.ahora()).slice(0, 10),
          condicionPago: proveedor.condicionPago,
          modoPago: proveedor.modoPago,
          cuenta: proveedor.cuenta,
        },
        ciius: await this.ciius(tx, proveedor),
        ...(await this.repositorio.opcionesPago(tx, actor.entity)),
      };
    });
  }

  /** action=add sin origin: el borrador con su cabecera, sin líneas (se agregan después). */
  async crear(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<{ id: number; ref: string }> {
    this.exigirCrear(actor, tiene);
    const { idProveedor, idLinea, ...e } = validar(esquemaCrearSinOrden, entrada);
    const hoy = formatearFechaHora(this.reloj.ahora()).slice(0, 10);
    if (e.fecha > hoy) {
      throw new BadRequestException({ error: 'La fecha de la factura no puede ser futura.' });
    }
    const [cfg, alcance] = await Promise.all([
      this.constantes.valores([
        'MAIN_MONNAIE',
        'MAIN_INFO_COSTCENTER',
        'MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_MODIFY',
        'MAIN_MODULE_AGENDA',
      ]),
      this.alcances.alcance(actor, tiene),
    ]);
    // Las líneas con compras por almacén y el centro de costos elegido a mano siguen en Dolibarr.
    if (await this.alcances.comprasPorAlmacen()) {
      throw new ConflictException({
        error: 'Con compras por almacén, la factura sin orden se crea por ahora en Dolibarr.',
      });
    }
    if (activa(cfg.get('MAIN_INFO_COSTCENTER'))) {
      throw new ConflictException({
        error: 'Con centros de costos, la factura sin orden se crea por ahora en Dolibarr.',
      });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const proveedor = await this.proveedorParaCrear(tx, idProveedor, alcance);
      if (idLinea !== null) {
        const l = await this.repositorio.proveedorEnLinea(tx, idLinea, proveedor.id, actor.entity);
        if (!l.existe) throw new BadRequestException({ error: 'La línea no existe.' });
        if (!l.contiene) {
          throw new BadRequestException({
            error: `${proveedor.nombre} no está en la línea ${l.nombre ?? ''}.`.replace(' .', '.'),
          });
        }
      }
      return this.crearBorrador(tx, actor, e, {
        proveedor,
        proyecto: null,
        moneda: (cfg.get('MAIN_MONNAIE') ?? '').trim() || 'COP',
        tasa: '1',
        almacen: null,
        almacenRegla: false,
        centroCostos: null,
        ahora,
        cfg,
        despues: async (id) => {
          if (idLinea !== null) await this.repositorio.guardarLineaFactura(tx, id, idLinea);
        },
      });
    });
  }

  // ── Notas crédito (compras 3c) ─────────────────────────────────────────────────────────

  /** Facturas del proveedor que admiten nota crédito: para elegir el origen desde el listado. */
  async origenesNota(actor: UsuarioAutenticado, idProveedor: number, tiene: TienePermisoCompras) {
    this.exigirCrear(actor, tiene);
    return this.consulta.origenesNota(idProveedor, await this.alcances.alcance(actor, tiene));
  }

  /** Formulario "Nota crédito" de una factura: la cabecera propuesta y lo que queda por acreditar. */
  async propuestaNotaCredito(
    actor: UsuarioAutenticado,
    idOrigen: number,
    tiene: TienePermisoCompras,
  ): Promise<PropuestaNotaCredito> {
    this.exigirCrear(actor, tiene);
    await this.facturaVisible(actor, idOrigen, tiene);
    return this.transacciones.ejecutar(async (tx) => {
      const o = await this.origenNota(tx, idOrigen, actor.entity, true);
      const proveedor = await this.repositorio.proveedor(tx, o.idProveedor);
      const lineas = await this.repositorio.lineasOrigenNota(tx, o.id);
      const restante = restantePorLinea(
        lineas,
        acreditadoPorClave(await this.repositorio.lineasDeNotas(tx, o.id, null)),
      );
      return {
        idOrigen: o.id,
        ref: o.ref,
        soporte: o.cuentaCobro,
        refProveedor: o.refProveedor,
        idProveedor: o.idProveedor,
        proveedor: proveedor?.nombre ?? '',
        cabecera: {
          refProveedor: '',
          fecha: formatearFechaHora(this.reloj.ahora()).slice(0, 10),
          condicionPago: o.condicionPago,
          modoPago: o.modoPago,
          cuenta: o.cuenta,
        },
        lineas: lineas
          .filter((l) => l.tipo !== 9)
          .map((l) => ({
            idLinea: l.id,
            ref: l.refProveedor,
            producto: l.etiqueta ?? l.descripcion,
            cantidad: Decimal.desdeValorPhp(l.cantidad).toString(),
            restante: (restante.get(l.id) ?? Decimal.CERO).toString(),
            precio: Decimal.desdeValorPhp(l.precio).absoluto().toString(),
            descuento: Decimal.desdeValorPhp(l.descuento).toString(),
            iva: Decimal.desdeValorPhp(l.iva).toString(),
          })),
        ...(await this.repositorio.opcionesPago(tx, actor.entity)),
      };
    });
  }

  /**
   * action=add con type=2 (integros fourn/card.php): la nota crédito en borrador. Con factura de
   * origen copia las líneas elegidas con la cantidad indicada (invoiceAvoirWithLines: precio y
   * totales negados, impuestos adicionales negados) y hereda su CIIU, almacén y centro de costos;
   * sin origen queda vacía (se le agregan líneas en la ficha). Calcula las retenciones como nota
   * crédito (tipo de documento 5).
   *
   * Corrige integros: no se acredita más de lo que queda de cada línea ni más que el total sin IVA
   * de la factura (contando las demás notas, también las en borrador); la factura de origen debe
   * ser una factura de compra validada del mismo proveedor (integros no lo revisaba en el
   * servidor); el documento soporte (nota de ajuste ante la DIAN) sigue en Dolibarr.
   */
  async crearNotaCredito(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<{ id: number; ref: string }> {
    this.exigirCrear(actor, tiene);
    return this.crearNota(actor, validar(esquemaNotaCredito, entrada), tiene, null);
  }

  /**
   * "Anular" de integros (anular_abandonar_factura_fourn.lib.php, integrosAnularFacturaFourn): la
   * nota crédito en borrador por lo que falta devolver de la factura (todas sus líneas menos lo de
   * sus otras notas), con la ref. "NC-<ref. del proveedor>-<id>", fecha de hoy, la condición, el
   * modo de pago, la cuenta y el proyecto de la factura, vinculada como nota de anulación
   * (`integros_anulacion`) y anotada en la nota privada de la factura. Al validarla se cruza con la
   * factura por lo pendiente (egreso de cruce por $0).
   *
   * Corrige integros: lo ya devuelto cuenta también las notas en borrador (no solo las validadas).
   */
  async anularConNotaCredito(
    actor: UsuarioAutenticado,
    idFactura: number,
    tiene: TienePermisoCompras,
  ): Promise<{ id: number; ref: string; parcial: boolean }> {
    this.exigirCrear(actor, tiene);
    await this.facturaVisible(actor, idFactura, tiene);
    const datos = await this.transacciones.ejecutar(async (tx) => {
      const o = await this.origenNota(tx, idFactura, actor.entity);
      const previas = await this.repositorio.notasDeAnulacion(tx, o.id);
      const borrador = previas.find((x) => x.estado === 0);
      if (borrador) {
        throw new ConflictException({
          error: `Ya tiene la nota crédito de anulación ${borrador.ref} en borrador: valídela o elimínela.`,
        });
      }
      const lineas = (await this.repositorio.lineasOrigenNota(tx, o.id)).filter(
        (l) => l.tipo !== 9,
      );
      const restante = restantePorLinea(
        lineas,
        acreditadoPorClave(await this.repositorio.lineasDeNotas(tx, o.id, null)),
      );
      const elegidas = lineas
        .map((l) => ({ idLinea: l.id, cantidad: (restante.get(l.id) ?? Decimal.CERO).toString() }))
        .filter((l) => Decimal.desdeTexto(l.cantidad).mayorQue(Decimal.CERO));
      if (elegidas.length === 0) {
        throw new ConflictException({
          error: `La factura ${o.ref} ya está anulada por completo con notas crédito.`,
        });
      }
      const parcial = lineas.some(
        (l) =>
          (restante.get(l.id) ?? Decimal.CERO).restar(Decimal.desdeValorPhp(l.cantidad)).aNumero() <
          0,
      );
      return { o, elegidas, previas: previas.length > 0, parcial };
    });
    const ahora = this.reloj.ahora();
    const sello = formatearFechaHora(ahora).replace(/[-: ]/g, '').slice(2, 14);
    const r = await this.crearNota(
      actor,
      {
        idOrigen: datos.o.id,
        idProveedor: null,
        refProveedor: `NC-${datos.o.refProveedor}-${datos.o.id}${datos.previas ? `-${sello}` : ''}`,
        etiqueta: '',
        fecha: formatearFechaHora(ahora).slice(0, 10),
        vencimiento: null,
        condicionPago: datos.o.condicionPago,
        modoPago: datos.o.modoPago,
        cuenta: datos.o.cuenta,
        notaPublica: '',
        notaPrivada: `Nota crédito de anulación de ${datos.o.ref}.`,
        ciiu: null,
        lineas: datos.elegidas,
      },
      tiene,
      { parcial: datos.parcial },
    );
    return { ...r, parcial: datos.parcial };
  }

  private async crearNota(
    actor: UsuarioAutenticado,
    datos: z.infer<typeof esquemaNotaCredito>,
    tiene: TienePermisoCompras,
    anulacion: { parcial: boolean } | null,
  ): Promise<{ id: number; ref: string }> {
    const { idOrigen, idProveedor, lineas, ...e } = datos;
    const hoy = formatearFechaHora(this.reloj.ahora()).slice(0, 10);
    if (e.fecha > hoy) {
      throw new BadRequestException({ error: 'La fecha de la nota crédito no puede ser futura.' });
    }
    if (idOrigen !== null) await this.facturaVisible(actor, idOrigen, tiene);
    const [cfg, alcance, { moneda, cfg: cfgLineas }] = await Promise.all([
      this.constantes.valores([
        'MAIN_MONNAIE',
        'MAIN_INFO_COSTCENTER',
        'MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_MODIFY',
        'MAIN_MODULE_AGENDA',
      ]),
      this.alcances.alcance(actor, tiene),
      this.configuracionLineas(),
    ]);
    if (await this.alcances.comprasPorAlmacen()) {
      throw new ConflictException({
        error: 'Con compras por almacén, la nota crédito se crea por ahora en Dolibarr.',
      });
    }
    if (activa(cfg.get('MAIN_INFO_COSTCENTER'))) {
      throw new ConflictException({
        error: 'Con centros de costos, la nota crédito se crea por ahora en Dolibarr.',
      });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const origen =
        idOrigen === null
          ? null
          : await this.origenNota(tx, idOrigen, actor.entity, anulacion === null);
      if (origen && idProveedor !== null && idProveedor !== origen.idProveedor) {
        throw new BadRequestException({ error: 'La factura de origen es de otro proveedor.' });
      }
      const proveedor = await this.proveedorParaCrear(
        tx,
        origen?.idProveedor ?? idProveedor!,
        alcance,
      );
      const r = await this.crearBorrador(
        tx,
        actor,
        { ...e, ciiu: e.ciiu ?? origen?.ciiu ?? null },
        {
          proveedor,
          proyecto: origen?.proyecto ?? null,
          moneda,
          tasa: '1',
          // integrosAnularFacturaFourn copia el almacén de compra de la factura.
          almacen: anulacion ? (origen?.almacen ?? null) : null,
          almacenRegla: false,
          centroCostos: null,
          ahora,
          cfg,
          notaCredito: {
            idOrigen: origen?.id ?? null,
            anulacion: anulacion !== null,
            // La nota de un documento soporte es su nota de ajuste: hereda la marca (en integros
            // se marcaba a mano en el formulario; sin ella se contabilizaba como nota de compra).
            soporte: origen?.cuentaCobro === true,
          },
          despues: async (id) => {
            if (origen) await this.copiarLineasNota(tx, id, origen.id, lineas, moneda);
            if (origen && anulacion) await this.repositorio.vincularAnulacion(tx, origen.id, id);
          },
        },
      );
      if (origen && anulacion) {
        const cuando = fechaHoraDolibarr(formatearFechaHora(this.reloj.ahora()));
        await this.repositorio.anteponerNotaPrivada(
          tx,
          origen.id,
          `=== ANULACIÓN CON NOTA CRÉDITO ${cuando} por ${actor.login} (ID:${actor.id}) ===\n` +
            `Se creó la nota crédito ${r.ref} en borrador ${anulacion.parcial ? 'por lo que faltaba devolver' : 'por el total'}.\n` +
            '================================\n',
        );
      }
      if (origen) {
        await this.repositorio.sumarImpuestosAdicionales(tx, r.id);
        await this.revisarTopeNota(tx, r.id, origen.id, origen.totalSinIva);
        await this.retenciones.recalcular(tx, r.id, actor.entity, cfgLineas);
      }
      // Sin origen la nota nace vacía: las retenciones se calculan al agregarle líneas.
      return r;
    });
  }

  /**
   * La factura que corrige una nota crédito: de compra, validada o pagada. Un documento soporte
   * solo admite su nota de ajuste (no la nota de anulación de "Anular", como integros).
   */
  private async origenNota(tx: LegacyTx, id: number, entidad: number, permitirSoporte = false) {
    const o = await this.repositorio.facturaOrigenNota(tx, id, entidad);
    if (!o) throw new NotFoundException({ error: 'La factura de proveedor no existe.' });
    if (o.tipo !== 0) {
      throw new ConflictException({
        error: `${o.ref} no es una factura de compra: no admite nota crédito.`,
      });
    }
    if (o.estado !== 1 && o.estado !== 2) {
      throw new ConflictException({
        error: `La factura ${o.ref} no está validada: no admite nota crédito.`,
      });
    }
    if (o.cuentaCobro && !permitirSoporte) {
      throw new ConflictException({
        error:
          'Es un documento soporte electrónico: se anula con su nota de ajuste ante la DIAN, no con este botón.',
      });
    }
    return o;
  }

  /** invoiceAvoirWithLines con las cantidades elegidas (sin pasar lo que queda de cada línea). */
  private async copiarLineasNota(
    tx: LegacyTx,
    idNota: number,
    idOrigen: number,
    elegidas: Array<{ idLinea: number; cantidad: string }>,
    moneda: string,
  ): Promise<void> {
    const lineas = await this.repositorio.lineasOrigenNota(tx, idOrigen);
    const restante = restantePorLinea(
      lineas,
      acreditadoPorClave(await this.repositorio.lineasDeNotas(tx, idOrigen, idNota)),
    );
    const porId = new Map(lineas.map((l) => [l.id, l]));
    const vistas = new Set<number>();
    const neg = (v: Decimal | string) =>
      Decimal.CERO.restar(typeof v === 'string' ? Decimal.desdeValorPhp(v) : v).toString();
    let rang = 0;
    // En el orden de la factura.
    const orden = [...elegidas].sort(
      (a, b) =>
        lineas.findIndex((l) => l.id === a.idLinea) - lineas.findIndex((l) => l.id === b.idLinea),
    );
    for (const x of orden) {
      const l = porId.get(x.idLinea);
      if (!l || l.tipo === 9) {
        throw new BadRequestException({ error: 'Una de las líneas no es de la factura.' });
      }
      if (vistas.has(l.id)) {
        throw new BadRequestException({ error: 'Una línea de la factura está repetida.' });
      }
      vistas.add(l.id);
      const cantidad = Decimal.desdeTexto(x.cantidad);
      const queda = restante.get(l.id) ?? Decimal.CERO;
      const nombre = l.etiqueta ?? l.descripcion;
      if (cantidad.mayorQue(queda)) {
        throw new ConflictException({
          error: `${nombre}: quedan ${queda.toString()} por acreditar y pidió ${cantidad.toString()}.`,
        });
      }
      const total = Decimal.desdeValorPhp(l.cantidad);
      const completa = !total.mayorQue(cantidad) && !cantidad.mayorQue(total);
      const precio = Decimal.desdeValorPhp(l.precio).absoluto();
      const t = completa
        ? null
        : calcularTotalesLinea({
            cantidad,
            precio,
            descuento: Decimal.desdeValorPhp(l.descuento),
            iva: Decimal.desdeValorPhp(l.iva),
            base: 'HT',
          });
      const totalSinIva = t
        ? neg(t.totalSinIva)
        : neg(Decimal.desdeValorPhp(l.totalSinIva).absoluto());
      const totalIva = t ? neg(t.totalIva) : neg(Decimal.desdeValorPhp(l.totalIva).absoluto());
      const totalConIva = t
        ? neg(t.totalConIva)
        : neg(Decimal.desdeValorPhp(l.totalConIva).absoluto());
      const idLinea = await this.repositorio.insertarLinea(tx, idNota, {
        descripcion: l.descripcion,
        refProveedor: l.refProveedor,
        cantidad: cantidad.toString(),
        iva: Decimal.desdeValorPhp(l.iva).toString(),
        idProducto: l.idProducto,
        tipo: l.tipo,
        descuento: Decimal.desdeValorPhp(l.descuento).toString(),
        precio: neg(precio),
        precioConIva: Decimal.desdeTexto(totalConIva).dividir(cantidad).toString(),
        fechaInicio: l.fechaInicio,
        fechaFin: l.fechaFin,
        rang: ++rang,
        codigoEspecial: l.codigoEspecial,
        infoBits: l.infoBits,
        totalSinIva,
        totalIva,
        totalConIva,
        unidad: l.unidad,
        moneda,
        etiqueta: l.etiqueta,
      });
      await this.repositorio.copiarExtrasLineaNota(
        tx,
        l.id,
        idLinea,
        cantidad.dividir(total).toString(),
      );
    }
  }

  /**
   * Tope de una nota crédito con factura de origen: por producto (o línea libre), no más cantidad
   * de la que la factura tiene menos lo de sus otras notas; y en total, no más que su total sin IVA.
   */
  private async revisarTopeNota(
    tx: LegacyTx,
    idNota: number,
    idOrigen: number,
    totalOrigen: string,
  ): Promise<void> {
    const [origen, otras, nota] = await Promise.all([
      this.repositorio.lineasOrigenNota(tx, idOrigen),
      this.repositorio.lineasDeNotas(tx, idOrigen, idNota),
      this.repositorio.lineasDeNota(tx, idNota),
    ]);
    const error = errorTopeNota(origen, otras, nota, totalOrigen);
    if (error) throw new ConflictException({ error });
  }

  private async proveedorParaCrear(
    tx: LegacyTx,
    id: number,
    alcance: AlcanceFacturasProveedor,
  ): Promise<ProveedorFactura> {
    const p = (await this.repositorio.proveedorElegible(tx, id, alcance))
      ? await this.repositorio.proveedor(tx, id)
      : null;
    if (!p) throw new NotFoundException({ error: 'El proveedor no existe o no está activo.' });
    return p;
  }

  /**
   * FactureFournisseur::create con la cabecera del formulario de integros: ref. del proveedor sin
   * repetir, condición y modo de pago, vencimiento, CIIU aplicado y extrafields; `despues` agrega
   * lo propio (vínculo con la orden y sus líneas) antes de los totales y la auditoría.
   */
  private async crearBorrador(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    e: CabeceraNueva,
    d: {
      proveedor: ProveedorFactura;
      proyecto: number | null;
      moneda: string;
      tasa: string;
      almacen: string | null;
      almacenRegla: boolean;
      centroCostos: string | null;
      ahora: string;
      cfg: Map<string, string>;
      despues: (id: number) => Promise<void>;
      /**
       * Nota crédito: tipo 2 y la factura que corrige (o null). La de anulación se crea como
       * integrosAnularFacturaFourn: sin formulario (los extrafields con su DEFAULT) y subtype NULL.
       */
      notaCredito?: { idOrigen: number | null; anulacion?: boolean; soporte?: boolean };
    },
  ): Promise<{ id: number; ref: string }> {
    const usada = await this.repositorio.refProveedorUsada(
      tx,
      e.refProveedor,
      d.proveedor.id,
      actor.entity,
      null,
    );
    if (usada !== null) {
      throw new ConflictException({
        error: `La ref. ${e.refProveedor} ya está en la factura ${usada} de ${d.proveedor.nombre}.`,
      });
    }
    const pago = await this.pagos(tx, e, actor.entity);
    // La nota crédito no calcula vencimiento (integros guarda solo el que se escriba).
    const vencimiento = d.notaCredito
      ? (e.vencimiento ?? null)
      : await this.vencimiento(tx, e.fecha, e.vencimiento ?? null, pago.condicion);
    const ciius = await this.ciius(tx, d.proveedor);
    const ciiu = e.ciiu && ciius.includes(e.ciiu) ? e.ciiu : ciius.length === 1 ? ciius[0] : '';
    const { id, ref } = await this.repositorio.crear(tx, {
      idProveedor: d.proveedor.id,
      refProveedor: e.refProveedor,
      etiqueta: e.etiqueta,
      fecha: e.fecha,
      vencimiento,
      proyecto: d.proyecto,
      condicionPago: pago.condicion,
      modoPago: pago.modo,
      cuenta: pago.cuenta,
      notaPublica: e.notaPublica,
      notaPrivada: e.notaPrivada,
      moneda: d.moneda,
      tasaMoneda: d.tasa,
      entidad: actor.entity,
      idUsuario: actor.id,
      ahora: d.ahora,
      ...(d.notaCredito ? { tipo: 2 as const, idOrigen: d.notaCredito.idOrigen } : {}),
      ...(d.notaCredito?.anulacion ? { subtipo: null } : {}),
    });
    await d.despues(id);
    await this.repositorio.recalcularTotales(tx, id, actor.id);
    // setOptionalsFromPost sin nada enviado: NULL en los extrafields del formulario (list ≠ 0);
    // los ocultos quedan con el DEFAULT de la columna.
    const { cabecera: definiciones } = await this.repositorio.definicionesExtras(tx, actor.entity);
    const enFormulario = definiciones
      .filter((x) => x.visible && !x.calculado)
      .map((x) => x.nombre)
      .filter((nombre) => nombre !== 'fk_almacen_compra' || d.almacenRegla);
    const anulacion = d.notaCredito?.anulacion === true;
    await this.repositorio.insertarExtras(tx, id, {
      almacen: d.almacen,
      centroCostos: anulacion ? undefined : d.centroCostos,
      ciiu: ciiu ?? '',
      enFormulario: anulacion ? [] : enFormulario,
      ...(d.notaCredito?.soporte ? { cuentaCobro: true } : {}),
    });
    await this.auditar(tx, actor, id, null, d.ahora, d.cfg);
    return { id, ref };
  }

  // ── Cabecera ────────────────────────────────────────────────────────────────────────────

  async editarCabecera(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<{ id: number; ref: string }> {
    this.exigirCrear(actor, tiene);
    const e = validar(esquemaCabecera, entrada);
    await this.facturaVisible(actor, id, tiene);
    const hoy = formatearFechaHora(this.reloj.ahora()).slice(0, 10);
    const ahora = formatearFechaHora(this.reloj.ahora());
    // El CIIU aplicado recalcula las retenciones: hacen falta las constantes de la empresa.
    const cfg =
      e.ciiu !== undefined
        ? (await this.configuracionLineas()).cfg
        : await this.constantes.valores([
            'MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_MODIFY',
            'MAIN_MODULE_AGENDA',
          ]);
    return this.transacciones.ejecutar(async (tx) => {
      const f = await this.repositorio.bloquear(tx, id, actor.entity);
      if (!f) throw new NotFoundException({ error: 'La factura de proveedor no existe.' });
      if (f.estado !== 0) {
        throw new ConflictException({
          error: `La factura ${f.ref} no está en borrador: su cabecera ya no se cambia.`,
        });
      }
      // update_extras de ciiu_aplicado: solo uno de los CIIU del proveedor (o ninguno).
      let ciiu: string | undefined;
      if (e.ciiu !== undefined) {
        ciiu = e.ciiu === null || e.ciiu === '-1' ? '' : e.ciiu;
        if (ciiu !== '') {
          const proveedor = await this.repositorio.proveedor(tx, f.idProveedor);
          const ciius = proveedor ? await this.ciius(tx, proveedor) : [];
          if (!ciius.includes(ciiu)) {
            throw new BadRequestException({
              error: 'El código CIIU seleccionado no está asignado a este proveedor.',
            });
          }
        }
      }
      const antes = await this.foto(tx, id, actor.entity);
      const cambios: CambiosCabecera = {};
      if (e.refProveedor !== undefined && e.refProveedor !== f.refProveedor) {
        const usada = await this.repositorio.refProveedorUsada(
          tx,
          e.refProveedor,
          f.idProveedor,
          actor.entity,
          id,
        );
        if (usada !== null) {
          throw new ConflictException({
            error: `La ref. ${e.refProveedor} ya está en la factura ${usada} de este proveedor.`,
          });
        }
        cambios.refProveedor = e.refProveedor;
      }
      if (e.etiqueta !== undefined) cambios.etiqueta = e.etiqueta;
      if (e.notaPublica !== undefined) cambios.notaPublica = e.notaPublica;
      if (e.notaPrivada !== undefined) cambios.notaPrivada = e.notaPrivada;
      const pago = await this.pagos(tx, e, actor.entity);
      if (e.modoPago !== undefined) cambios.modoPago = pago.modo;
      if (e.cuenta !== undefined) cambios.cuenta = pago.cuenta;

      // Fecha, condición y vencimiento: como setdatef, setconditions y setdate_lim_reglement.
      let fechaFactura = f.fecha ?? hoy;
      let vencimiento = f.vencimiento;
      let condicion = f.condicionPago;
      if (e.fecha !== undefined) {
        if (e.fecha > hoy) {
          throw new BadRequestException({ error: 'La fecha de la factura no puede ser futura.' });
        }
        fechaFactura = e.fecha;
        cambios.fecha = e.fecha;
        // setdatef recalcula el vencimiento solo si la factura ya tenía uno.
        if (vencimiento) {
          vencimiento = await this.vencimiento(tx, fechaFactura, null, condicion);
        }
      }
      if (e.condicionPago !== undefined) {
        condicion = pago.condicion;
        cambios.condicionPago = condicion;
        vencimiento = await this.vencimiento(tx, fechaFactura, null, condicion);
      }
      if (e.vencimiento !== undefined && e.vencimiento !== null) vencimiento = e.vencimiento;
      if (vencimiento !== null && vencimiento < fechaFactura) vencimiento = fechaFactura;
      if (vencimiento !== f.vencimiento) cambios.vencimiento = vencimiento;

      await this.repositorio.actualizarCabecera(tx, id, cambios, actor.id);
      if (ciiu !== undefined) {
        // Corrige integros: si las retenciones no se pueden recalcular no queda guardado nada
        // (integros dejaba el CIIU nuevo con las retenciones del anterior).
        await this.repositorio.cambiarCiiu(tx, id, ciiu);
        await this.retenciones.recalcular(tx, id, actor.entity, cfg);
      }
      await this.auditar(tx, actor, id, antes, ahora, cfg);
      return { id, ref: f.ref };
    });
  }

  // ── Eliminar ────────────────────────────────────────────────────────────────────────────

  async borrar(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoCompras,
  ): Promise<{ ok: true; ref: string }> {
    await this.facturaVisible(actor, id, tiene);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const cfg = await this.constantes.valores([
      'MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_DELETE',
      'MAIN_MODULE_AGENDA',
    ]);
    const ref = await this.transacciones.ejecutar(async (tx) => {
      const f = await this.repositorio.bloquear(tx, id, actor.entity);
      if (!f) throw new NotFoundException({ error: 'La factura de proveedor no existe.' });
      if (f.estado !== 0) {
        throw new ConflictException({
          error:
            'Solo se puede eliminar una factura en borrador. Para quitar una factura validada, anúlala o pásala a borrador.',
        });
      }
      const puede =
        actor.admin ||
        tiene('fournisseur.facture.supprimer') ||
        (this.puedeCrear(actor, tiene) && /^\(PROV/.test(f.ref));
      if (!puede) {
        throw new ForbiddenException({ error: 'No tiene permiso para eliminar esta factura.' });
      }
      await this.borrarEnTx(tx, actor, { id, idProveedor: f.idProveedor }, ahora, cfg);
      return f.ref;
    });
    const nivel1 = id % 10;
    const nivel2 = Math.floor(id / 10) % 10;
    try {
      await this.documentos.eliminarCarpeta(
        {
          modulo: `fournisseur/facture/${nivel1}/${nivel2}`,
          id,
          subcarpeta: ref,
          tipoObjeto: 'invoice_supplier',
        },
        actor.entity,
      );
    } catch (err) {
      this.logger.warn(`No se borró la carpeta de documentos de ${ref}: ${(err as Error).message}`);
    }
    return { ok: true, ref };
  }

  /**
   * FactureFournisseur::delete de un borrador ya bloqueado: evento BILL_SUPPLIER_DELETE, el borrado
   * y la auditoría (lo que tenía). Lo usa también "Reabrir" con la nota de anulación en borrador.
   */
  async borrarEnTx(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    f: { id: number; idProveedor: number },
    ahora: string,
    cfg?: Map<string, string>,
  ): Promise<void> {
    const c =
      cfg ??
      (await this.constantes.valores([
        'MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_DELETE',
        'MAIN_MODULE_AGENDA',
      ]));
    const antes = await this.foto(tx, f.id, actor.entity);
    let idEvento = 0;
    if (
      activa(c.get('MAIN_MODULE_AGENDA')) &&
      activa(c.get('MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_DELETE'))
    ) {
      idEvento = await this.repositorio.registrarEvento(tx, {
        codigo: 'AC_BILL_SUPPLIER_DELETE',
        etiqueta: 'Factura de proveedor eliminada',
        nota: 'Factura de proveedor eliminada',
        idFactura: f.id,
        idTercero: f.idProveedor,
        idUsuario: actor.id,
        entidad: actor.entity,
        ahora,
      });
    }
    if (!(await this.repositorio.borrar(tx, f.id))) {
      throw new NotFoundException({ error: 'La factura de proveedor no existe.' });
    }
    const cambios = diferencias(antes, new Map() as FotoFactura);
    if (cambios.length > 0) {
      await this.repositorio.registrarAuditoria(tx, {
        idFactura: f.id,
        idEvento,
        idUsuario: actor.id,
        ahora,
        cambios: JSON.stringify(cambios),
      });
    }
  }

  /**
   * Evento de agenda BILL_SUPPLIER_UNVALIDATE ("Factura … volver al estado de borrador") de setDraft.
   */
  async eventoABorrador(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    f: { id: number; ref: string; idTercero: number },
    ahora: string,
  ): Promise<void> {
    const cfg = await this.constantes.valores([
      'MAIN_MODULE_AGENDA',
      'MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_UNVALIDATE',
    ]);
    if (
      !activa(cfg.get('MAIN_MODULE_AGENDA')) ||
      !activa(cfg.get('MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_UNVALIDATE'))
    ) {
      return;
    }
    const titulo = `Factura ${f.ref} volver al estado de borrador`;
    await this.repositorio.registrarEvento(tx, {
      codigo: 'AC_BILL_SUPPLIER_UNVALIDATE',
      etiqueta: titulo,
      nota: titulo,
      idFactura: f.id,
      idTercero: f.idTercero,
      idUsuario: actor.id,
      entidad: actor.entity,
      ahora,
    });
  }

  // ── Líneas y retenciones (etapa 2b) ────────────────────────────────────────────────────

  /** Productos que se pueden agregar (con la tarifa del proveedor de la factura). */
  async buscarProductos(
    actor: UsuarioAutenticado,
    id: number,
    q: unknown,
    tiene: TienePermisoCompras,
  ) {
    this.exigirCrear(actor, tiene);
    const texto = typeof q === 'string' ? q.trim().slice(0, 100) : '';
    if (texto.length < 2) return [];
    const proveedor = await this.transacciones.ejecutar((tx) =>
      this.repositorio.bloquear(tx, id, actor.entity),
    );
    if (!proveedor) throw new NotFoundException({ error: 'La factura de proveedor no existe.' });
    await this.facturaVisible(actor, id, tiene);
    return this.ordenes.buscarProductos(texto, proveedor.idProveedor, actor.entity);
  }

  /**
   * action=addline de la ficha de integros: un producto del catálogo (descripción del producto,
   * ref. de la tarifa del proveedor, IVA validado contra la plantilla contable) o una línea libre,
   * con el precio sin IVA ajustado al peso entero, los totales, las retenciones y el último precio
   * de compra.
   */
  async agregarLinea(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<{ idLinea: number }> {
    this.exigirCrear(actor, tiene);
    const e = validar(esquemaLinea, entrada);
    await this.facturaVisible(actor, id, tiene);
    const { cfg, margen, moneda } = await this.configuracionLineas();
    if (e.idProducto !== null && (await this.alcances.comprasPorAlmacen())) {
      throw new ConflictException({
        error: 'Con precios de compra por almacén, los productos se agregan por ahora en Dolibarr.',
      });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const f = await this.borradorParaLineas(tx, id, actor.entity, true);
      const antes = await this.foto(tx, id, actor.entity);
      const { cantidad: n, rangMax } = await this.repositorio.contarLineas(tx, id);
      if (n >= MAX_LINEAS) {
        throw new ConflictException({
          error: `La factura no puede pasar de ${MAX_LINEAS} líneas.`,
        });
      }
      const idLinea = await this.insertarLineaNueva(tx, id, f.idProveedor, actor.entity, e, {
        margen,
        moneda,
        rang: rangMax + 1,
        nota: f.tipo === 2,
      });
      await this.repositorio.recalcularTotales(tx, id, null);
      await this.topeSiNota(tx, f, actor.entity);
      await this.retenciones.recalcular(tx, id, actor.entity, cfg);
      await this.auditar(tx, actor, id, antes, ahora, cfg);
      return { idLinea };
    });
  }

  /**
   * FactureFournisseur::addline de la ficha de integros (agregarLinea y la grilla por línea): un
   * producto del catálogo (descripción del producto, ref. de la tarifa del proveedor, IVA validado
   * contra la plantilla contable) o una línea libre, con el precio sin IVA ajustado al peso entero
   * y el último precio de compra. Los totales de la factura y las retenciones los recalcula quien
   * llama.
   */
  private async insertarLineaNueva(
    tx: LegacyTx,
    id: number,
    idProveedor: number,
    entidad: number,
    e: {
      idProducto: number | null;
      tipo: number;
      cantidad: string;
      precio: string;
      descuento: string;
      iva: string;
      descripcion: string;
    },
    c: { margen: number; moneda: string; rang: number; nota?: boolean },
  ): Promise<number> {
    const { margen, moneda } = c;
    // Nota crédito (addline con type=2): se calcula con el precio positivo y se guarda negado.
    const signo = (v: Decimal | string) =>
      c.nota
        ? Decimal.CERO.restar(typeof v === 'string' ? Decimal.desdeTexto(v) : v).toString()
        : v.toString();
    const precio = Decimal.desdeTexto(e.precio).redondear(5).toString();
    let descripcion = e.descripcion;
    let refProveedor: string | null = null;
    let tipo = e.tipo;
    let unidad: number | null = null;
    let precioAnterior: string | null = null;
    if (e.idProducto !== null) {
      const p = await this.repositorio.productoFactura(tx, e.idProducto, idProveedor, entidad);
      if (!p) throw new BadRequestException({ error: 'El producto no existe.' });
      await this.validarIva(tx, id, e.idProducto, e.iva);
      // La descripción del producto; lo escrito se agrega debajo si es distinto.
      descripcion =
        e.descripcion !== '' && e.descripcion !== p.descripcion.trim()
          ? dolConcatDesc(p.descripcion, e.descripcion)
          : p.descripcion;
      refProveedor = p.refProveedor;
      tipo = p.tipo;
      unidad = p.unidad;
      if (p.precioAnterior) {
        precioAnterior = price2numAnterior(p.precioAnterior.precio, p.precioAnterior.iva);
      }
    }
    const totales = calcularTotalesLinea({
      cantidad: Decimal.desdeTexto(e.cantidad),
      precio: Decimal.desdeTexto(precio),
      descuento: Decimal.desdeTexto(e.descuento),
      iva: Decimal.desdeTexto(e.iva),
      base: 'HT',
    });
    const idLinea = await this.repositorio.insertarLinea(tx, id, {
      descripcion,
      refProveedor,
      cantidad: Decimal.desdeTexto(e.cantidad).toString(),
      iva: Decimal.desdeTexto(e.iva).toString(),
      idProducto: e.idProducto,
      tipo,
      descuento: Decimal.desdeTexto(e.descuento).toString(),
      precio: signo(precio),
      precioConIva: signo(totales.totalConIva.dividir(Decimal.desdeTexto(e.cantidad))),
      fechaInicio: null,
      fechaFin: null,
      rang: c.rang,
      codigoEspecial: 0,
      infoBits: 0,
      totalSinIva: signo(totales.totalSinIva),
      totalIva: signo(totales.totalIva),
      totalConIva: signo(totales.totalConIva),
      unidad,
      moneda,
    });
    await this.repositorio.insertarExtrasLinea(tx, idLinea);
    const ajustado = precioAjustadoATtcEntero(precio, e.iva, e.descuento, margen);
    if (ajustado !== null) {
      if (e.idProducto !== null) {
        // Con producto, los totales se recalculan con el precio completo.
        const t = calcularTotalesLinea({
          cantidad: Decimal.desdeTexto(e.cantidad),
          precio: Decimal.desdeTexto(ajustado),
          descuento: Decimal.desdeTexto(e.descuento),
          iva: Decimal.desdeTexto(e.iva),
          base: 'HT',
        });
        await this.repositorio.ajustarPrecioLinea(tx, idLinea, signo(ajustado), {
          totalSinIva: signo(t.totalSinIva),
          totalIva: signo(t.totalIva),
          totalConIva: signo(t.totalConIva),
        });
      } else if ((ajustado.split('.')[1]?.length ?? 0) > 5) {
        // Línea libre: solo el precio, y solo si tiene más decimales de los que se guardan.
        await this.repositorio.ajustarPrecioLinea(tx, idLinea, signo(ajustado), null);
      }
    }
    if (precioAnterior !== null) await this.repositorio.precioAnterior(tx, idLinea, precioAnterior);
    return idLinea;
  }

  /** action=updateline: cantidad, precio, descuento, IVA y descripción de una línea. */
  async editarLinea(
    actor: UsuarioAutenticado,
    id: number,
    idLinea: number,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<{ idLinea: number }> {
    this.exigirCrear(actor, tiene);
    const e = validar(esquemaEditarLinea, entrada);
    await this.facturaVisible(actor, id, tiene);
    const { cfg, margen } = await this.configuracionLineas();
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const f = await this.borradorParaLineas(tx, id, actor.entity, true);
      const l = await this.repositorio.lineaFactura(tx, id, idLinea);
      if (!l) throw new NotFoundException({ error: 'La línea no existe.' });
      const antes = await this.foto(tx, id, actor.entity);
      const precio = Decimal.desdeValorPhp(l.precio);
      const v = {
        cantidad: e.cantidad ?? Decimal.desdeValorPhp(l.cantidad).toString(),
        // En la nota crédito el precio guardado es negativo: se edita en positivo.
        precio: e.precio ?? (f.tipo === 2 ? precio.absoluto() : precio).toString(),
        descuento: e.descuento ?? Decimal.desdeValorPhp(l.descuento).toString(),
        iva: e.iva ?? Decimal.desdeValorPhp(l.iva).toString(),
        descripcion: e.descripcion !== undefined ? e.descripcion.trim() : l.descripcion,
      };
      await this.actualizarValoresLinea(
        tx,
        id,
        f.idProveedor,
        actor.entity,
        l,
        v,
        margen,
        f.tipo === 2,
      );
      await this.repositorio.recalcularTotales(tx, id, null);
      await this.topeSiNota(tx, f, actor.entity);
      await this.repositorio.sumarImpuestosAdicionales(tx, id);
      await this.retenciones.recalcular(tx, id, actor.entity, cfg);
      await this.auditar(tx, actor, id, antes, ahora, cfg);
      return { idLinea };
    });
  }

  /**
   * action=updateline sobre una línea ya leída (editarLinea y la grilla por línea): IVA cambiado
   * validado contra la plantilla, precio ajustado al peso entero, totales de la línea y el último
   * precio de compra. Los totales de la factura y las retenciones los recalcula quien llama.
   */
  private async actualizarValoresLinea(
    tx: LegacyTx,
    id: number,
    idProveedor: number,
    entidad: number,
    l: { id: number; idProducto: number | null; iva: string },
    v: { cantidad: string; precio: string; descuento: string; iva: string; descripcion: string },
    margen: number,
    nota = false,
  ): Promise<void> {
    const signo = (x: Decimal) => (nota ? Decimal.CERO.restar(x) : x).toString();
    if (!Decimal.desdeTexto(v.cantidad).mayorQue(Decimal.CERO)) {
      throw new BadRequestException({ error: 'La cantidad debe ser mayor que cero' });
    }
    // Corrige integros: el IVA cambiado se valida contra la plantilla como al agregar.
    const cambiaIva = Decimal.desdeTexto(v.iva)
      .restar(Decimal.desdeValorPhp(l.iva))
      .absoluto()
      .mayorQue(Decimal.CERO);
    if (l.idProducto && cambiaIva) await this.validarIva(tx, id, l.idProducto, v.iva);
    const precio = precioEditadoATtcEntero(v.precio, v.iva, v.descuento, margen);
    const t = calcularTotalesLinea({
      cantidad: Decimal.desdeTexto(v.cantidad),
      precio: Decimal.desdeTexto(precio),
      descuento: Decimal.desdeTexto(v.descuento),
      iva: Decimal.desdeTexto(v.iva),
      base: 'HT',
    });
    await this.repositorio.actualizarLinea(tx, l.id, {
      descripcion: v.descripcion,
      cantidad: Decimal.desdeTexto(v.cantidad).toString(),
      precio: signo(t.precioSinIva),
      // Corrige integros: pu_ttc con el precio nuevo (integros dejaba el anterior).
      precioConIva: signo(t.totalConIva.dividir(Decimal.desdeTexto(v.cantidad))),
      descuento: Decimal.desdeTexto(v.descuento).toString(),
      iva: Decimal.desdeTexto(v.iva).toString(),
      totalSinIva: signo(t.totalSinIva),
      totalIva: signo(t.totalIva),
      totalConIva: signo(t.totalConIva),
    });
    if (l.idProducto) {
      const p = await this.repositorio.productoFactura(tx, l.idProducto, idProveedor, entidad);
      if (p?.precioAnterior) {
        await this.repositorio.precioAnterior(
          tx,
          l.id,
          price2numAnterior(p.precioAnterior.precio, p.precioAnterior.iva),
        );
      }
    }
  }

  /**
   * Grilla por línea de la ficha (como la de la orden de compra): por producto, la cantidad (0 lo
   * quita) y el precio sin IVA. Una línea que ya estaba conserva su descuento y su IVA si el precio
   * neto no cambió; si cambió, queda con el precio nuevo y sin descuento. Un producto nuevo entra
   * con el IVA del producto y sin descuento. Todo en una transacción, con un solo recálculo de
   * totales, retenciones y auditoría. Solo toca la primera línea de cada producto que no sea
   * obsequio (lineasDeProductos).
   */
  async aplicarPedido(
    actor: UsuarioAutenticado,
    id: number,
    pedido: LineaPedidoFactura[],
    tiene: TienePermisoCompras,
  ): Promise<{ agregadas: number; cambiadas: number; quitadas: number }> {
    this.exigirCrear(actor, tiene);
    await this.facturaVisible(actor, id, tiene);
    const { cfg, margen, moneda } = await this.configuracionLineas();
    if (await this.alcances.comprasPorAlmacen()) {
      throw new ConflictException({
        error: 'Con precios de compra por almacén, los productos se agregan por ahora en Dolibarr.',
      });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const f = await this.borradorParaLineas(tx, id, actor.entity);
      const antes = await this.foto(tx, id, actor.entity);
      const actuales = new Map(
        (await this.repositorio.lineasDeProductos(tx, id)).map((l) => [l.idProducto, l]),
      );
      let { cantidad: total, rangMax } = await this.repositorio.contarLineas(tx, id);
      const r = { agregadas: 0, cambiadas: 0, quitadas: 0 };
      for (const p of pedido) {
        const l = actuales.get(p.idProducto);
        const cantidad = Decimal.desdeTexto(p.cantidad);
        if (!cantidad.mayorQue(Decimal.CERO)) {
          if (l && (await this.repositorio.borrarLinea(tx, id, l.id))) {
            r.quitadas++;
            total--;
          }
          continue;
        }
        if (p.precio === null) {
          throw new BadRequestException({
            error: `Producto ${p.idProducto}: ningún proveedor tiene precio; escriba el precio.`,
          });
        }
        if (l) {
          const mismoPrecio = !Decimal.desdeTexto(p.precio)
            .restar(Decimal.desdeTexto(l.precioNeto))
            .absoluto()
            .mayorQue(Decimal.desdeTexto('0.005'));
          await this.actualizarValoresLinea(
            tx,
            id,
            f.idProveedor,
            actor.entity,
            { id: l.id, idProducto: l.idProducto, iva: l.iva },
            {
              cantidad: cantidad.toString(),
              precio: mismoPrecio ? Decimal.desdeValorPhp(l.precio).toString() : p.precio,
              descuento: mismoPrecio ? Decimal.desdeValorPhp(l.descuento).toString() : '0',
              iva: Decimal.desdeValorPhp(l.iva).toString(),
              descripcion: l.descripcion,
            },
            margen,
          );
          r.cambiadas++;
          continue;
        }
        if (total >= MAX_LINEAS) {
          throw new ConflictException({
            error: `La factura no puede pasar de ${MAX_LINEAS} líneas.`,
          });
        }
        const producto = await this.repositorio.productoFactura(
          tx,
          p.idProducto,
          f.idProveedor,
          actor.entity,
        );
        if (!producto) throw new BadRequestException({ error: 'El producto no existe.' });
        await this.insertarLineaNueva(
          tx,
          id,
          f.idProveedor,
          actor.entity,
          {
            idProducto: p.idProducto,
            tipo: 0,
            cantidad: cantidad.toString(),
            precio: p.precio,
            descuento: '0',
            iva: p.iva,
            descripcion: '',
          },
          { margen, moneda, rang: ++rangMax },
        );
        total++;
        r.agregadas++;
      }
      await this.repositorio.recalcularTotales(tx, id, null);
      await this.repositorio.sumarImpuestosAdicionales(tx, id);
      await this.retenciones.recalcular(tx, id, actor.entity, cfg);
      await this.auditar(tx, actor, id, antes, ahora, cfg);
      return r;
    });
  }

  /** action=confirm_deleteline: quita la línea, renumera, recalcula totales y retenciones. */
  async quitarLinea(
    actor: UsuarioAutenticado,
    id: number,
    idLinea: number,
    tiene: TienePermisoCompras,
  ): Promise<{ ok: true }> {
    this.exigirCrear(actor, tiene);
    await this.facturaVisible(actor, id, tiene);
    const { cfg } = await this.configuracionLineas();
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      await this.borradorParaLineas(tx, id, actor.entity, true);
      const antes = await this.foto(tx, id, actor.entity);
      if (!(await this.repositorio.borrarLinea(tx, id, idLinea))) {
        throw new NotFoundException({ error: 'La línea no existe.' });
      }
      await this.repositorio.recalcularTotales(tx, id, null);
      await this.repositorio.sumarImpuestosAdicionales(tx, id);
      await this.retenciones.recalcular(tx, id, actor.entity, cfg);
      await this.auditar(tx, actor, id, antes, ahora, cfg);
      return { ok: true };
    });
  }

  /** action=recalcular_retenciones (botón junto a las retenciones de la ficha). */
  async recalcularRetenciones(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoCompras,
  ): Promise<{ ok: true }> {
    this.exigirCrear(actor, tiene);
    await this.facturaVisible(actor, id, tiene);
    const { cfg } = await this.configuracionLineas();
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      await this.borradorParaLineas(tx, id, actor.entity, true);
      const antes = await this.foto(tx, id, actor.entity);
      await this.retenciones.recalcular(tx, id, actor.entity, cfg);
      await this.auditar(tx, actor, id, antes, ahora, cfg);
      return { ok: true };
    });
  }

  /** Después de cambiar las líneas de una nota crédito con factura de origen: su tope. */
  private async topeSiNota(
    tx: LegacyTx,
    f: { id: number; tipo: number; idOrigen: number | null },
    entidad: number,
  ): Promise<void> {
    if (f.tipo !== 2 || f.idOrigen === null) return;
    const o = await this.repositorio.facturaOrigenNota(tx, f.idOrigen, entidad);
    if (o) await this.revisarTopeNota(tx, f.id, o.id, o.totalSinIva);
  }

  private async configuracionLineas() {
    const [empresa, otras] = await Promise.all([
      this.retenciones.constantesEmpresa(),
      this.constantes.valores([
        'MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_MODIFY',
        'MAIN_MODULE_AGENDA',
        'PRECIOS_REDONDEO_TTC_MARGEN',
        'MAIN_MONNAIE',
      ]),
    ]);
    const cfg = new Map([...empresa, ...otras]);
    return {
      cfg,
      margen: Number(cfg.get('PRECIOS_REDONDEO_TTC_MARGEN') ?? 0) || 0,
      moneda: (cfg.get('MAIN_MONNAIE') ?? '').trim() || 'COP',
    };
  }

  /**
   * La factura bloqueada, en borrador y estándar, o nota crédito si \`notas\` (la grilla por línea
   * es solo de facturas).
   */
  private async borradorParaLineas(tx: LegacyTx, id: number, entidad: number, notas = false) {
    const f = await this.repositorio.bloquear(tx, id, entidad);
    if (!f) throw new NotFoundException({ error: 'La factura de proveedor no existe.' });
    if (f.estado !== 0) {
      throw new ConflictException({
        error: `La factura ${f.ref} no está en borrador: sus líneas ya no se cambian.`,
      });
    }
    if (f.tipo !== 0 && !(notas && f.tipo === 2)) {
      throw new ConflictException({
        error:
          f.tipo === 2
            ? 'Las líneas de una nota crédito se cambian en su tabla, no en la grilla por línea.'
            : 'Las líneas de los anticipos y facturas de reemplazo se cambian por ahora en Dolibarr.',
      });
    }
    return f;
  }

  /** validarIvaProductoPlantilla con el tipo de documento y la clasificación del proveedor. */
  private async validarIva(tx: LegacyTx, id: number, idProducto: number, iva: string) {
    const f = await this.datosRetenciones.factura(tx, id);
    const p = f ? await this.datosRetenciones.proveedor(tx, f.idProveedor) : null;
    if (!p?.clasificacion) {
      throw new ConflictException({
        error:
          'El tercero del documento no cuenta con una clasificación tributaria asignada. Configúrela antes de agregar productos.',
      });
    }
    const plantilla = await this.repositorio.ivaPlantilla(
      tx,
      idProducto,
      f!.tipo === 2 ? 5 : f!.cuentaCobro ? 3 : 1,
      p.clasificacion,
    );
    if (!plantilla) {
      throw new BadRequestException({
        error: 'No se encontró el producto para validar el IVA de su plantilla contable.',
      });
    }
    const error = errorIvaPlantilla(plantilla, iva);
    if (error) throw new ConflictException({ error });
  }

  // ── Internos ────────────────────────────────────────────────────────────────────────────

  private puedeCrear(actor: UsuarioAutenticado, tiene: TienePermisoCompras): boolean {
    return actor.admin || tiene('fournisseur.facture.creer') || tiene('supplier_invoice.creer');
  }

  private exigirCrear(actor: UsuarioAutenticado, tiene: TienePermisoCompras) {
    if (!this.puedeCrear(actor, tiene)) {
      throw new ForbiddenException({
        error: 'No tiene permiso para crear o editar facturas de proveedor.',
      });
    }
  }

  private async ordenVisible(actor: UsuarioAutenticado, id: number, tiene: TienePermisoCompras) {
    const alcance = await this.alcances.alcance(actor, tiene);
    if (!(await this.ordenes.ficha(id, alcance))) {
      throw new NotFoundException({ error: 'La orden de compra no existe.' });
    }
  }

  private async facturaVisible(actor: UsuarioAutenticado, id: number, tiene: TienePermisoCompras) {
    const alcance = await this.alcances.alcance(actor, tiene);
    if (!(await this.consulta.ficha(id, alcance))) {
      throw new NotFoundException({ error: 'La factura de proveedor no existe.' });
    }
  }

  private async ordenFacturable(tx: LegacyTx, id: number, entidad: number) {
    const o = await this.repositorio.bloquearOrden(tx, id, entidad);
    if (!o) throw new NotFoundException({ error: 'La orden de compra no existe.' });
    if (!ESTADOS_FACTURABLES.includes(o.estado)) {
      throw new ConflictException({
        error: `La orden ${o.ref} debe estar aprobada, pedida o recibida para facturarla.`,
      });
    }
    if (o.facturada) {
      throw new ConflictException({ error: `La orden ${o.ref} ya está marcada como facturada.` });
    }
    return o;
  }

  /** Por línea: pedido, recibido, ya facturado y lo que se propone facturar. */
  private async lineasPropuestas(tx: LegacyTx, idOrden: number) {
    const [lineas, recibido, facturado] = await Promise.all([
      this.repositorio.lineasOrden(tx, idOrden),
      this.repositorio.recibidoPorLinea(tx, idOrden),
      this.repositorio.facturadoDeOrden(tx, idOrden),
    ]);
    const sinRecepciones = recibido.size === 0;
    // Lo facturado se reparte entre las líneas del mismo producto, en el orden de la orden.
    const restante = new Map(
      [...facturado].map(([k, v]) => [k, Decimal.desdeValorPhp(v)] as const),
    );
    const resultado: LineaPropuestaFactura[] = lineas.map((l) => {
      const clave = l.idProducto ? `p:${l.idProducto}` : `d:${l.descripcion ?? ''}`;
      const pedido = Decimal.desdeValorPhp(l.cantidad);
      const rec = Decimal.desdeValorPhp(recibido.get(l.id) ?? '0');
      const base = sinRecepciones ? pedido : rec;
      const disponible = restante.get(clave) ?? Decimal.CERO;
      const usado = base.mayorQue(disponible) ? disponible : base;
      restante.set(clave, disponible.restar(usado));
      return {
        idLinea: l.id,
        ref: l.refProducto,
        producto: l.nombreProducto ?? l.descripcion ?? '',
        pedido: pedido.toString(),
        recibido: rec.toString(),
        facturado: usado.toString(),
        propuesta: max0(base.restar(usado)).toString(),
        precio: Decimal.desdeValorPhp(l.precio).toString(),
        descuento: Decimal.desdeValorPhp(l.descuento).toString(),
        iva: Decimal.desdeValorPhp(l.iva).toString(),
      };
    });
    return { lineas: resultado, sinRecepciones };
  }

  /** FactureFournisseur::addline de una línea de la orden (precio HT, descuento e IVA de la orden). */
  private async insertarLinea(
    tx: LegacyTx,
    idFactura: number,
    l: LineaOrdenFacturar,
    cantidad: string,
    moneda: string,
  ) {
    const t = calcularTotalesLinea({
      cantidad: Decimal.desdeTexto(cantidad),
      precio: Decimal.desdeValorPhp(l.precio),
      descuento: Decimal.desdeValorPhp(l.descuento),
      iva: Decimal.desdeValorPhp(l.iva),
      base: 'HT',
    });
    // SupplierInvoiceLine::insert: pu_ttc = total con IVA / cantidad (DOUBLE con 8 decimales).
    const precioConIva = t.totalConIva.dividir(Decimal.desdeTexto(cantidad));
    await this.repositorio.insertarLinea(tx, idFactura, {
      descripcion: l.descripcion ?? l.nombreProducto ?? '',
      refProveedor: l.refProveedor,
      cantidad: Decimal.desdeTexto(cantidad).toString(),
      iva: Decimal.desdeValorPhp(l.iva).toString(),
      idProducto: l.idProducto,
      tipo: l.tipo,
      descuento: Decimal.desdeValorPhp(l.descuento).toString(),
      precio: Decimal.desdeValorPhp(l.precio).toString(),
      precioConIva: precioConIva.toString(),
      fechaInicio: l.fechaInicio,
      fechaFin: l.fechaFin,
      rang: l.rang,
      codigoEspecial: l.codigoEspecial,
      infoBits: l.infoBits,
      totalSinIva: t.totalSinIva.toString(),
      totalIva: t.totalIva.toString(),
      totalConIva: t.totalConIva.toString(),
      unidad: l.unidad,
      moneda,
    });
  }

  /** Condición, modo de pago y cuenta: existen y están activos (null = sin). */
  private async pagos(
    tx: LegacyTx,
    e: { condicionPago?: number | null; modoPago?: number | null; cuenta?: number | null },
    entidad: number,
  ) {
    const condicion = e.condicionPago ?? null;
    const modo = e.modoPago ?? null;
    const cuenta = e.cuenta ?? null;
    if (condicion !== null && !(await this.repositorio.condicionPago(tx, condicion))) {
      throw new BadRequestException({ error: 'La condición de pago no existe o no está activa.' });
    }
    if (modo !== null && !(await this.repositorio.modoPagoExiste(tx, modo))) {
      throw new BadRequestException({ error: 'La forma de pago no existe o no está activa.' });
    }
    if (cuenta !== null && !(await this.repositorio.cuentaExiste(tx, cuenta, entidad))) {
      throw new BadRequestException({ error: 'La cuenta bancaria no existe o está cerrada.' });
    }
    return { condicion, modo, cuenta };
  }

  /** El vencimiento elegido o, si no, el de la condición de pago (calculate_date_lim_reglement). */
  private async vencimiento(
    tx: LegacyTx,
    fecha: string,
    elegido: string | null,
    condicion: number | null,
  ): Promise<string> {
    let v = elegido;
    if (v === null) {
      const plazo = condicion === null ? null : await this.repositorio.condicionPago(tx, condicion);
      v = vencimientoPago(fecha, plazo);
      if (v === null) {
        throw new ConflictException({
          error: 'La condición de pago tiene un tipo que no se puede calcular.',
        });
      }
    }
    return v < fecha ? fecha : v;
  }

  /** getCiiuOpcionesTercero: los de llx_societe_ciiu o, si no tiene, el principal (societe.ape). */
  private async ciius(
    tx: LegacyTx,
    p: { id: number; ciiuPrincipal: string | null },
  ): Promise<string[]> {
    const lista = await this.repositorio.ciiuProveedor(tx, p.id);
    if (lista.length > 0) return [...new Set(lista)];
    const ape = (p.ciiuPrincipal ?? '').trim();
    return ape !== '' && ape !== '-1' ? [ape] : [];
  }

  /** integrosGetAlmacenUsuario con compras por almacén (PRECIOS_COMPRA_POR_ALMACEN). */
  private async almacenDelUsuario(actor: UsuarioAutenticado, tiene: TienePermisoCompras) {
    if (!(await this.alcances.comprasPorAlmacen())) {
      return { regla: false, cualquiera: false, asignado: null as string | null };
    }
    if (actor.admin || tiene('integros.almacenes.cualquiera')) {
      return { regla: true, cualquiera: true, asignado: null };
    }
    const permitidos = await this.almacenes.permitidosDeUsuario(actor.id);
    return {
      regla: true,
      cualquiera: false,
      asignado: permitidos[0] !== undefined ? String(permitidos[0]) : null,
    };
  }

  private async foto(tx: LegacyTx, id: number, entidad: number) {
    const defs = await this.repositorio.definicionesExtras(tx, entidad);
    return fotoFactura(await this.repositorio.datosFoto(tx, id, defs.listas), defs);
  }

  /** Foto de la factura para la auditoría de quien la cambia desde otro proceso (pagos). */
  fotoAuditoria(tx: LegacyTx, id: number, entidad: number): Promise<FotoFactura> {
    return this.foto(tx, id, entidad);
  }

  /**
   * La factura quedó pagada (FactureFournisseur::setPaid desde un egreso): evento
   * AC_BILL_SUPPLIER_PAYED "La factura X cambió a pagada" y la auditoría de la pestaña Factura
   * amarrada a él, como integros al validar el egreso.
   */
  async auditarPagada(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    f: { id: number; ref: string; idTercero: number },
    antes: FotoFactura,
    ahora: string,
  ): Promise<void> {
    const cfg = await this.constantes.valores([
      'MAIN_MODULE_AGENDA',
      'MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_PAYED',
    ]);
    let idEvento = 0;
    if (
      activa(cfg.get('MAIN_MODULE_AGENDA')) &&
      activa(cfg.get('MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_PAYED'))
    ) {
      const titulo = `La factura ${f.ref} cambió a pagada`;
      idEvento = await this.repositorio.registrarEvento(tx, {
        codigo: 'AC_BILL_SUPPLIER_PAYED',
        etiqueta: titulo,
        nota: titulo,
        idFactura: f.id,
        idTercero: f.idTercero,
        idUsuario: actor.id,
        entidad: actor.entity,
        ahora,
      });
    }
    const cambios = diferencias(antes, await this.foto(tx, f.id, actor.entity));
    if (cambios.length === 0) return;
    await this.repositorio.registrarAuditoria(tx, {
      idFactura: f.id,
      idEvento,
      idUsuario: actor.id,
      ahora,
      cambios: JSON.stringify(cambios),
    });
  }

  /**
   * Evento de agenda BILL_SUPPLIER_CANCELED ("Factura … cancelada") y auditoría de un documento
   * anulado (setCanceled).
   */
  async auditarAnulada(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    f: { id: number; ref: string; idTercero: number },
    antes: FotoFactura,
    ahora: string,
  ): Promise<void> {
    const cfg = await this.constantes.valores([
      'MAIN_MODULE_AGENDA',
      'MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_CANCELED',
    ]);
    let idEvento = 0;
    if (
      activa(cfg.get('MAIN_MODULE_AGENDA')) &&
      activa(cfg.get('MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_CANCELED'))
    ) {
      const titulo = `Factura ${f.ref} cancelada`;
      idEvento = await this.repositorio.registrarEvento(tx, {
        codigo: 'AC_BILL_SUPPLIER_CANCELED',
        etiqueta: titulo,
        nota: titulo,
        idFactura: f.id,
        idTercero: f.idTercero,
        idUsuario: actor.id,
        entidad: actor.entity,
        ahora,
      });
    }
    const cambios = diferencias(antes, await this.foto(tx, f.id, actor.entity));
    if (cambios.length === 0) return;
    await this.repositorio.registrarAuditoria(tx, {
      idFactura: f.id,
      idEvento,
      idUsuario: actor.id,
      ahora,
      cambios: JSON.stringify(cambios),
    });
  }

  /** Auditoría (foto de antes contra la de ahora) ligada a un evento ya registrado. */
  async auditarConEvento(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    id: number,
    antes: FotoFactura,
    ahora: string,
    idEvento: number,
  ): Promise<void> {
    const cambios = diferencias(antes, await this.foto(tx, id, actor.entity));
    if (cambios.length === 0) return;
    await this.repositorio.registrarAuditoria(tx, {
      idFactura: id,
      idEvento,
      idUsuario: actor.id,
      ahora,
      cambios: JSON.stringify(cambios),
    });
  }

  /**
   * Auditoría de una factura que vuelve a quedar pendiente porque se anuló el egreso que la pagaba
   * (evento "modificada (Factura)" con el cambio de estado).
   */
  async auditarReabierta(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    id: number,
    antes: FotoFactura,
    ahora: string,
  ): Promise<void> {
    const cfg = await this.constantes.valores([
      'MAIN_MODULE_AGENDA',
      'MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_MODIFY',
    ]);
    await this.auditar(tx, actor, id, antes, ahora, cfg);
  }

  /**
   * integrosAuditoriaTabsCerrar de la pestaña Factura: compara la foto de antes (null = factura
   * nueva) con la de ahora y deja el evento "creada / modificada (Factura)" con los cambios.
   */
  private async auditar(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    id: number,
    antes: FotoFactura | null,
    ahora: string,
    cfg: Map<string, string>,
  ) {
    const despues = await this.foto(tx, id, actor.entity);
    const cambios: CambioAuditoria[] = diferencias(antes ?? (new Map() as FotoFactura), despues);
    if (cambios.length === 0) return;
    let idEvento = 0;
    if (
      activa(cfg.get('MAIN_MODULE_AGENDA')) &&
      activa(cfg.get('MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_MODIFY'))
    ) {
      const ref = despues.get('ref')?.valor ?? '';
      const refProveedor = despues.get('ref_supplier')?.valor ?? null;
      const { etiqueta, nota } = textoEventoAuditoria(
        { ref, refProveedor },
        cambios,
        antes === null,
      );
      idEvento = await this.repositorio.registrarEvento(tx, {
        codigo: 'AC_BILL_SUPPLIER_MODIFY',
        etiqueta,
        nota,
        idFactura: id,
        idTercero: null,
        idUsuario: actor.id,
        entidad: actor.entity,
        ahora,
      });
    }
    await this.repositorio.registrarAuditoria(tx, {
      idFactura: id,
      idEvento,
      idUsuario: actor.id,
      ahora,
      cambios: JSON.stringify(cambios),
    });
  }
}
