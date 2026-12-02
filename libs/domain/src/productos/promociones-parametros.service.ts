import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { z } from 'zod';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { armarConsecutivo } from '@erp/domain/facturacion';
import { AlmacenesService } from '@erp/domain/inventario';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { nivelesDePromocion } from './promociones-auditoria.js';
import { PromocionesAuditoriaService } from './promociones-auditoria.service.js';
import {
  ACTIVA,
  agregarAuditoria,
  PromocionesEstadoService,
} from './promociones-estado.service.js';
import {
  type ColumnasPromocion,
  type PromocionGuardada,
  PromocionesParametrosRepositorio,
} from './promociones-parametros.repositorio.js';

/** Máscara por defecto del código (integrosSiguienteCodigoPromo). */
export const MASCARA_PROMOCIONES = 'PM{mm}{yy}-{0000000}';

/** Lo que necesita el formulario del paso 1. */
export interface OpcionesFormularioPromocion {
  /** Niveles de precio del sistema (1..N). */
  nivelesPrecio: number[];
  /** Promociones por almacén (módulo Precios con PRECIOS_VENTA_POR_ALMACEN). */
  almacenes: {
    activo: boolean;
    /** Permiso integros.almacenes.cualquiera: elige todos o una selección. */
    puedeElegir: boolean;
    sucursales: Array<{ id: number; nombre: string }>;
    /** Sin el permiso: la sucursal del usuario (null si no tiene: no puede crear). */
    propia: { id: number; nombre: string } | null;
  };
  /** Código que tendría una promoción creada ahora (puede cambiar si otra se crea antes). */
  siguienteCodigo: string | null;
}

export interface PromocionGuardadaWeb {
  id: number;
  /** Solo al editar: nada cambió y no se escribió nada. */
  sinCambios?: boolean;
  /** Renglones que quedaron en el historial. */
  cambios: number;
}

// ── Entrada ──────────────────────────────────────────────────────────────────────────────────

const FECHA = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;
const DECIMAL = /^\d{1,15}(\.\d{1,8})?$/;
const entero = (min: number, max: number, mensaje: string) =>
  z.number({ error: mensaje }).int(mensaje).min(min, mensaje).max(max, mensaje);
const decimalOpcional = (mensaje: string) =>
  z
    .string()
    .trim()
    .nullish()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || DECIMAL.test(v), mensaje);

const esquema = z
  .object({
    descripcion: z
      .string()
      .transform((v) => v.trim().replace(/\s+/gu, ' '))
      .refine((v) => v !== '', 'Escribe una breve descripción para identificar la promoción')
      .refine((v) => [...v].length <= 255, 'La descripción tiene máximo 255 caracteres'),
    tipo: entero(1, 4, 'Indica qué tipo de promoción aplicarás (porcentaje, monto fijo, etc.)'),
    prioridad: entero(1, 5, 'Asigna una prioridad entre 1 y 5, donde 1 es la más alta'),
    inicio: z
      .string()
      .regex(
        FECHA,
        'Selecciona la fecha desde la cual quieres que la promoción comience a aplicarse',
      ),
    fin: z.string().regex(FECHA, 'Selecciona la fecha en la que finalizará la promoción'),
    aplicaA: entero(1, 4, 'Selecciona a qué tipo de clientes se dirigirá esta promoción'),
    proveedores: entero(1, 3, 'Selecciona a qué proveedores aplica la promoción'),
    /** Tipo 1: 1 porcentaje, 3 monto fijo, 4 monto variable. Tipo 4: 1 porcentaje, 3 monto. */
    tipoDescuento: z.number().int().min(1).max(4).nullish(),
    /** Porcentaje (0–100) o monto en pesos, según el tipo de descuento. */
    descuento: decimalOpcional('El descuento debe ser un número mayor a cero'),
    cantidadCompra: z.number().int().nullish(),
    valorMinimoCompra: decimalOpcional('El valor mínimo de compra debe ser un número'),
    cantidadMinimaProductos: z.number().int().nullish(),
    cantidadMaximaProductos: z.number().int().nullish(),
    soloPromocion: z.boolean().default(false),
    descuentoNoSumaMinimo: z.boolean().default(false),
    validarCosto: z.boolean().default(true),
    descuentoConIva: z.boolean().default(true),
    nivelesPrecio: z.array(z.number().int()).max(100).default([]),
    mensajeTirilla: z.string().nullish(),
    /** Ids de sucursales; vacío o null = todos los almacenes. */
    almacenes: z.array(z.number().int().positive()).max(500).nullish(),
  })
  .strict();
export type DatosPromocion = z.input<typeof esquema>;

const esquemaDuplicar = z
  .object({ inicio: z.string().regex(FECHA), fin: z.string().regex(FECHA) })
  .strict();

function validar(entrada: unknown): z.output<typeof esquema> {
  const r = esquema.safeParse(entrada ?? {});
  if (r.success) return r.data;
  const p = r.error.issues[0];
  const campo = p?.path.join('.') || 'cuerpo';
  const propio = p && p.code !== 'invalid_type' && p.code !== 'unrecognized_keys';
  const mensaje =
    propio || (p?.code === 'invalid_type' && p.message && !p.message.startsWith('Invalid'))
      ? (p?.message ?? '')
      : `Dato inválido (${p?.code === 'unrecognized_keys' ? p.keys.join(', ') : campo})`;
  throw new BadRequestException({ error: `${mensaje}.` });
}

const D = (v: string) => Decimal.desdeTexto(v);
const CERO = Decimal.desdeTexto('0');
const CIEN = Decimal.desdeTexto('100');
const malo = (error: string) => new BadRequestException({ error });

/**
 * Valores de la promoción a partir del formulario (savePromotion de integros, mismas reglas):
 * el tipo de descuento y el descuento según el tipo de promoción, las condiciones del tipo 4, los
 * niveles de precio del sistema y lo que solo aplica a algunos tipos.
 */
export function columnasDesdeFormulario(
  e: z.output<typeof esquema>,
  nivelesSistema: number[],
): Omit<ColumnasPromocion, 'applies_to_almacenes'> {
  let tipoDescuento: number | null = null;
  let descuento = CERO;
  let cantidadCompra: number | null = null;
  const tipo4 = e.tipo === 4;
  if (e.tipo === 1) {
    tipoDescuento = e.tipoDescuento === 3 || e.tipoDescuento === 4 ? e.tipoDescuento : 1;
    if (tipoDescuento === 1) {
      const v = e.descuento ? D(e.descuento) : CERO;
      if (!v.mayorQue(CERO) || v.mayorQue(CIEN)) throw malo('Escribe el porcentaje de descuento.');
      descuento = v;
    } else if (tipoDescuento === 3) {
      const v = e.descuento ? D(e.descuento) : CERO;
      if (!v.mayorQue(CERO)) throw malo('Escribe el monto fijo de descuento.');
      descuento = v;
    }
  } else if (e.tipo === 2) {
    // Siguiente unidad: siempre en especie (la siguiente unidad gratis).
    tipoDescuento = 2;
    descuento = Decimal.desdeTexto('1');
    if (!e.cantidadCompra || e.cantidadCompra <= 0) {
      throw malo(
        'Escribe la cantidad de productos que se deberán comprar para aplicar la promoción.',
      );
    }
    cantidadCompra = e.cantidadCompra;
  } else if (tipo4) {
    // Tipo de descuento de los productos del paso 5: 1 porcentaje, 3 monto.
    tipoDescuento = e.tipoDescuento === 3 ? 3 : 1;
  }

  let valorMinimo: string | null = null;
  let cantidadMinima: number | null = null;
  let cantidadMaxima: number | null = null;
  if (tipo4) {
    const valor = e.valorMinimoCompra ? D(e.valorMinimoCompra).redondear(2) : CERO;
    const cantidad = e.cantidadMinimaProductos ?? 0;
    if (valor.mayorQue(CERO) && cantidad > 0) {
      throw malo(
        'Usa solo una condición: el valor mínimo de compra o la cantidad mínima de productos.',
      );
    }
    if (!valor.mayorQue(CERO) && cantidad < 1) {
      throw malo('Escribe el valor mínimo de compra o la cantidad mínima de productos.');
    }
    if (valor.mayorQue(CERO)) valorMinimo = valor.toString();
    else cantidadMinima = cantidad;
    if (e.cantidadMaximaProductos !== null && e.cantidadMaximaProductos !== undefined) {
      if (e.cantidadMaximaProductos < 1) {
        throw malo('La cantidad máxima de productos debe ser un número entero mayor a cero.');
      }
      cantidadMaxima = e.cantidadMaximaProductos;
    }
  }

  const niveles = [...new Set(e.nivelesPrecio)]
    .filter((n) => nivelesSistema.includes(n))
    .sort((a, b) => a - b);
  if (!niveles.length) niveles.push(1);
  const mensaje = tipo4
    ? [...(e.mensajeTirilla ?? '').replace(/\s+/gu, ' ').trim()].slice(0, 300).join('')
    : '';

  return {
    description: e.descripcion,
    discount_type: e.tipo,
    priority: e.prioridad,
    date_start: e.inicio,
    date_end: e.fin,
    applies_to: e.aplicaA,
    selected_suppliers: e.proveedores,
    buy_quantity: cantidadCompra,
    discount_type_promotion: tipoDescuento,
    discount: descuento.redondear(2).toString(),
    min_purchase_value: valorMinimo,
    min_product_qty: cantidadMinima,
    max_product_qty: cantidadMaxima,
    only_promotion: tipo4 && e.soloPromocion ? 1 : 0,
    all_price_levels: niveles.length >= nivelesSistema.length ? 1 : 0,
    price_levels: niveles.join(','),
    discount_not_in_min: tipo4 && e.descuentoNoSumaMinimo ? 1 : 0,
    validate_cost: e.validarCosto ? 1 : 0,
    discount_with_tax: [1, 2, 4].includes(e.tipo) && !e.descuentoConIva ? 0 : 1,
    receipt_message: mensaje === '' ? null : mensaje,
  };
}

// ── Historial (auditoría JSON de la promoción) ──────────────────────────────────────────────

/** etiquetaCampoPromo de integros. */
const ETIQUETAS: Record<string, string> = {
  description: 'Descripción',
  discount_type: 'Tipo de promoción',
  priority: 'Prioridad',
  date_start: 'Fecha de inicio',
  date_end: 'Fecha final',
  applies_to: 'Aplicar a',
  selected_suppliers: 'Proveedores',
  buy_quantity: 'Cantidad a comprar',
  discount_type_promotion: 'Tipo de descuento',
  discount: 'Descuento',
  applies_to_almacenes: 'Almacenes',
  min_purchase_value: 'Valor mínimo de compra',
  min_product_qty: 'Cantidad mínima de productos',
  max_product_qty: 'Cantidad máxima de productos',
  only_promotion: 'Solo promoción',
  all_price_levels: 'Todos los precios',
  price_levels: 'Precios',
  discount_not_in_min: 'Productos con descuento no suman al mínimo',
  validate_cost: 'Validar costo',
  discount_with_tax: 'Descuento con IVA',
  receipt_message: 'Mensaje para la tirilla',
};

const MAPAS: Record<string, Record<number, string>> = {
  discount_type: {
    1: 'Comercial',
    2: 'Siguiente unidad',
    3: 'Compra X lleva Y',
    4: 'Compra X lleva Y con descuento',
  },
  applies_to: {
    1: 'Todos los clientes',
    2: 'Categoría de clientes',
    3: 'Clientes seleccionados',
    4: 'Clientes con fidelización',
  },
  selected_suppliers: {
    1: 'Todos los proveedores',
    2: 'Categoría de proveedores',
    3: 'Proveedores seleccionados',
  },
  discount_type_promotion: {
    1: 'Porcentaje',
    2: 'En especie',
    3: 'Monto fijo',
    4: 'Monto variable',
  },
  applies_to_almacenes: { 1: 'Todos los almacenes', 2: 'Almacenes seleccionados' },
};
const SI_NO = new Set([
  'only_promotion',
  'all_price_levels',
  'discount_not_in_min',
  'validate_cost',
  'discount_with_tax',
]);

/** Número con 2 decimales sin ceros de sobra, con separadores dados (number_format + rtrim). */
function dosDecimales(v: string, miles: string, coma: string): string {
  const [ent = '0', dec = '00'] = D(v).redondear(2).toString().replace('-', '').split('.');
  const conMiles = miles ? ent.replace(/\B(?=(\d{3})+(?!\d))/g, miles) : ent;
  const signo = v.trim().startsWith('-') && D(v).redondear(2).toString() !== '0' ? '-' : '';
  const d = dec.padEnd(2, '0').replace(/0+$/, '');
  return `${signo}${conMiles}${d ? `${coma}${d}` : ''}`;
}

/** valorLegiblePromo de integros. */
export function valorLegible(campo: string, valor: string | number | null): string {
  if (valor === null || valor === '') return '—';
  const v = String(valor);
  const mapa = MAPAS[campo];
  if (mapa) return mapa[Number.parseInt(v, 10)] ?? v;
  if (campo === 'discount') return dosDecimales(v, '', '.');
  if (campo === 'min_purchase_value') return dosDecimales(v, '.', ',');
  if (campo === 'price_levels') {
    return v
      .split(',')
      .filter((x) => x !== '')
      .map((n) => `Precio ${Number.parseInt(n, 10) || 0}`)
      .join(', ');
  }
  if (SI_NO.has(campo)) return Number.parseInt(v, 10) ? 'Sí' : 'No';
  return v;
}

/** 'Y-m-d H:i:s' → 'Y-m-d H:i' (normalizarFechaPromo). */
const fechaCorta = (v: string | null) => (v ? v.slice(0, 16) : '');

const CAMPOS_CREACION = [
  'description',
  'code',
  'discount_type',
  'priority',
  'date_start',
  'date_end',
  'applies_to',
  'selected_suppliers',
  'applies_to_almacenes',
  'buy_quantity',
  'discount_type_promotion',
  'discount',
  'min_purchase_value',
  'min_product_qty',
  'max_product_qty',
  'only_promotion',
  'price_levels',
  'discount_not_in_min',
  'validate_cost',
  'discount_with_tax',
  'receipt_message',
] as const;

type Cambio = { campo: string; antes: string; despues: string };

/** cambiosCreacionPromo: cada campo con valor, de "—" al valor guardado. */
export function cambiosCreacion(c: ColumnasPromocion, codigo: string): Cambio[] {
  const valores: Record<string, string | number | null> = { ...c, code: codigo };
  return CAMPOS_CREACION.flatMap((campo) => {
    const legible = valorLegible(campo, valores[campo] ?? null);
    if (legible === '—') return [];
    return [
      {
        campo: campo === 'code' ? 'Código' : (ETIQUETAS[campo] ?? campo),
        antes: '—',
        despues: legible,
      },
    ];
  });
}

/** Valores guardados en la forma en que integros los compara al editar ($antVals). */
function valoresAnteriores(
  a: PromocionGuardada,
  nivelesSistema: number[],
): Record<string, string | number | null> {
  const n = (v: string | null) => (v === null ? null : Number.parseInt(v, 10));
  return {
    description: (a.description ?? '').trim().replace(/\s+/gu, ' '),
    discount_type: n(a.discount_type) ?? 0,
    priority: n(a.priority) ?? 0,
    date_start: fechaCorta(a.date_start),
    date_end: fechaCorta(a.date_end),
    applies_to: n(a.applies_to) ?? 0,
    selected_suppliers: n(a.selected_suppliers) ?? 0,
    buy_quantity: n(a.buy_quantity),
    discount_type_promotion: n(a.discount_type_promotion),
    discount: a.discount ?? '0',
    applies_to_almacenes: n(a.applies_to_almacenes) ?? 0,
    min_purchase_value: a.min_purchase_value,
    min_product_qty: n(a.min_product_qty),
    max_product_qty: n(a.max_product_qty),
    only_promotion: n(a.only_promotion) ?? 0,
    all_price_levels: n(a.all_price_levels) ?? 0,
    price_levels: nivelesDePromocion(
      a.price_levels,
      n(a.all_price_levels) ?? 0,
      n(a.discount_type) ?? 0,
      nivelesSistema,
    ).join(','),
    discount_not_in_min: n(a.discount_not_in_min) ?? 0,
    validate_cost: n(a.validate_cost) ?? 0,
    discount_with_tax: n(a.discount_with_tax) ?? 0,
    receipt_message: (a.receipt_message ?? '') === '' ? null : a.receipt_message,
  };
}

/** Diferencias campo a campo con los valores legibles (las que se ven igual no cuentan). */
export function cambiosEdicion(
  antes: Record<string, string | number | null>,
  nuevo: Record<string, string | number | null>,
): Cambio[] {
  const cambios: Cambio[] = [];
  for (const [campo, valor] of Object.entries(nuevo)) {
    const a = valorLegible(campo, antes[campo] ?? null);
    const d = valorLegible(campo, valor);
    if (a !== d) cambios.push({ campo: ETIQUETAS[campo] ?? campo, antes: a, despues: d });
  }
  return cambios;
}

/**
 * Crear y editar los parámetros de una promoción (paso 1 del asistente), como savePromotion de
 * custom/integros/class/api_promociones.class.php: mismas reglas, mismo código con la máscara
 * INTEGROS_PROMOCIONES_MASCARA, mismo historial ("Creación" / "Edición") y auditoría global, y el
 * mismo aviso a los POS. Ver docs/promociones.md (etapa 3).
 *
 * Corrige integros:
 *  - los textos van como parámetros (integros armaba el INSERT con la descripción y las fechas
 *    pegadas: una comilla rompía el guardado y permitía inyección SQL);
 *  - las validaciones del formulario (descripción, prioridad 1–5, fechas, porcentaje hasta 100,
 *    cantidad a comprar) las hace la API, no solo el navegador; al crear, las fechas tampoco pueden
 *    ser anteriores a hoy y la final debe ser posterior a la de inicio;
 *  - el consecutivo del código se toma bajo un candado: dos creaciones a la vez no chocan;
 *  - la promoción se bloquea al editarla (integros revisaba "activa" sin bloqueo);
 *  - valores escondidos del formulario que no aplican al tipo (cantidad a comprar fuera de
 *    "Siguiente unidad", un monto en "Compra X lleva Y") ya no quedan guardados;
 *  - una sucursal que no existe ya no se toma como la del usuario.
 */
@Injectable()
export class PromocionesParametrosService {
  constructor(
    private readonly repositorio: PromocionesParametrosRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly almacenes: AlmacenesService,
    private readonly auditoriaGlobal: PromocionesAuditoriaService,
    private readonly estado: PromocionesEstadoService,
    private readonly reloj: Reloj,
  ) {}

  private async reglasAlmacenes(actor: UsuarioAutenticado, puedeElegir: boolean) {
    const v = await this.constantes.valores(['MAIN_MODULE_PRECIOS', 'PRECIOS_VENTA_POR_ALMACEN']);
    const activo =
      !!Number.parseInt(v.get('MAIN_MODULE_PRECIOS') ?? '0', 10) &&
      !!Number.parseInt(v.get('PRECIOS_VENTA_POR_ALMACEN') ?? '0', 10);
    if (!activo) return { activo, puedeElegir, sucursales: new Map<number, string>(), propia: 0 };
    const sucursales = await this.almacenes.sucursales();
    const propia = puedeElegir ? 0 : await this.almacenes.sucursalDeUsuario(actor.id);
    return { activo, puedeElegir, sucursales, propia: sucursales.has(propia) ? propia : 0 };
  }

  private async mascara(): Promise<string> {
    const v = await this.constantes.valores(['INTEGROS_PROMOCIONES_MASCARA']);
    return (v.get('INTEGROS_PROMOCIONES_MASCARA') ?? '').trim() || MASCARA_PROMOCIONES;
  }

  async opciones(
    actor: UsuarioAutenticado,
    puedeElegirAlmacenes: boolean,
  ): Promise<OpcionesFormularioPromocion> {
    const lectura = this.repositorio.ejecutorLectura();
    const [niveles, reglas, mascara] = await Promise.all([
      this.auditoriaGlobal.nivelesSistema(lectura),
      this.reglasAlmacenes(actor, puedeElegirAlmacenes),
      this.mascara(),
    ]);
    const hoy = formatearFechaHora(this.reloj.ahora()).slice(0, 10);
    const prueba = armarConsecutivo(mascara, hoy, []);
    const siguiente = prueba
      ? armarConsecutivo(mascara, hoy, await this.repositorio.codigos(lectura, prueba.like))
      : null;
    return {
      nivelesPrecio: niveles,
      almacenes: {
        activo: reglas.activo,
        puedeElegir: reglas.puedeElegir,
        sucursales: [...reglas.sucursales].map(([id, nombre]) => ({ id, nombre })),
        propia: reglas.propia
          ? { id: reglas.propia, nombre: reglas.sucursales.get(reglas.propia) ?? '' }
          : null,
      },
      siguienteCodigo: siguiente?.ref ?? null,
    };
  }

  /** Almacenes que quedarán: [applies_to_almacenes, ids]. */
  private almacenesElegidos(
    reglas: Awaited<ReturnType<PromocionesParametrosService['reglasAlmacenes']>>,
    pedidos: number[] | null | undefined,
  ): [number, number[]] {
    if (!reglas.activo) return [1, []];
    if (!reglas.puedeElegir) {
      if (!reglas.propia) {
        throw new ConflictException({
          error: 'Configura un almacén para tu usuario antes de crear promociones.',
        });
      }
      return [2, [reglas.propia]];
    }
    const ids = [...new Set(pedidos ?? [])].filter((id) => reglas.sucursales.has(id));
    ids.sort((a, b) => a - b);
    // Ninguno válido: todos (no una promoción "seleccionados" vacía que no aplique en ninguna parte).
    return ids.length ? [2, ids] : [1, []];
  }

  private usuarioHistorial(actor: UsuarioAutenticado): string {
    return actor.nombre && actor.nombre !== actor.login
      ? `${actor.nombre} (${actor.login})`
      : actor.login;
  }

  private validarFechas(
    c: { date_start: string; date_end: string },
    hoy: string,
    cuales: string[],
  ) {
    for (const [campo, nombre] of [
      ['date_start', 'de inicio'],
      ['date_end', 'final'],
    ] as const) {
      if (cuales.includes(campo) && c[campo].slice(0, 10) < hoy) {
        throw malo(`La fecha ${nombre} no puede ser anterior a hoy.`);
      }
    }
    if (c.date_end <= c.date_start) {
      throw malo('La fecha final debe ser posterior a la fecha de inicio.');
    }
  }

  async crear(
    actor: UsuarioAutenticado,
    puedeElegirAlmacenes: boolean,
    entrada: unknown,
  ): Promise<PromocionGuardadaWeb> {
    const e = validar(entrada);
    const reglas = await this.reglasAlmacenes(actor, puedeElegirAlmacenes);
    const [aplicaAlmacenes, idsAlmacenes] = this.almacenesElegidos(reglas, e.almacenes);
    const mascara = await this.mascara();
    const ahora = formatearFechaHora(this.reloj.ahora());
    const hoy = ahora.slice(0, 10);
    const prueba = armarConsecutivo(mascara, hoy, []);
    if (!prueba) {
      throw new ConflictException({
        error: `La máscara del código de promociones no es válida. Revísala en Integros › Configuración (INTEGROS_PROMOCIONES_MASCARA), por ejemplo ${MASCARA_PROMOCIONES}.`,
      });
    }
    const r = await this.transacciones.ejecutarConBloqueo('erp_promociones_codigo', async (tx) => {
      const niveles = await this.auditoriaGlobal.nivelesSistema(tx);
      const columnas: ColumnasPromocion = {
        ...columnasDesdeFormulario(e, niveles),
        applies_to_almacenes: aplicaAlmacenes,
      };
      this.validarFechas(columnas, hoy, ['date_start', 'date_end']);
      const codigo =
        armarConsecutivo(mascara, hoy, await this.repositorio.codigos(tx, prueba.like))?.ref ??
        prueba.ref;
      const cambios = cambiosCreacion(columnas, codigo);
      const historial = agregarAuditoria(
        null,
        {
          fecha: ahora,
          fkUser: actor.id,
          usuario: this.usuarioHistorial(actor),
          accion: 'Creación',
        },
        cambios,
      );
      const fotos = await this.auditoriaGlobal.antes(
        tx,
        0,
        ['parametros', 'clientes', 'proveedores', 'productos'],
        true,
      );
      const id = await this.repositorio.crear(tx, columnas, codigo, actor.entity, historial);
      if (idsAlmacenes.length) await this.repositorio.reemplazarAlmacenes(tx, id, idsAlmacenes);
      await this.auditoriaGlobal.registrar(tx, fotos, actor.id, ahora, id);
      return { id, cambios: cambios.length };
    });
    await this.estado.avisarGuardada(r.id, 'create');
    return r;
  }

  /**
   * Duplicar (duplicarPromocion de integros): una promoción nueva en edición con las mismas
   * condiciones y contenido y otras fechas; historial "Creación (copia de la promoción #id)".
   * Corrige integros: copia también almacenes, cantidad mínima y pack del paso 5, tope de regalo,
   * regalo activo y la cantidad de cada regalo; no trunca un descuento decimal (12,5 → 12); valida
   * las fechas como al crear y toma el código bajo candado.
   */
  async duplicar(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
  ): Promise<PromocionGuardadaWeb & { codigo: string }> {
    const r0 = esquemaDuplicar.safeParse(entrada ?? {});
    if (!r0.success) throw malo('Indique las fechas de inicio y final (AAAA-MM-DD HH:MM).');
    const { inicio, fin } = r0.data;
    const mascara = await this.mascara();
    const ahora = formatearFechaHora(this.reloj.ahora());
    const hoy = ahora.slice(0, 10);
    const prueba = armarConsecutivo(mascara, hoy, []);
    if (!prueba) {
      throw new ConflictException({
        error: `La máscara del código de promociones no es válida. Revísala en Integros › Configuración (INTEGROS_PROMOCIONES_MASCARA), por ejemplo ${MASCARA_PROMOCIONES}.`,
      });
    }
    const r = await this.transacciones.ejecutarConBloqueo('erp_promociones_codigo', async (tx) => {
      const o = await this.repositorio.promocion(tx, id);
      if (!o) throw new NotFoundException({ error: 'La promoción no existe.' });
      const entero = (v: string | null) => (v === null ? null : Number.parseInt(v, 10));
      const columnas: ColumnasPromocion = {
        description: o.description ?? '',
        discount_type: entero(o.discount_type) ?? 1,
        priority: entero(o.priority) ?? 1,
        date_start: inicio,
        date_end: fin,
        applies_to: entero(o.applies_to) ?? 1,
        selected_suppliers: entero(o.selected_suppliers) ?? 1,
        buy_quantity: entero(o.buy_quantity),
        discount_type_promotion: entero(o.discount_type_promotion),
        discount: o.discount ?? '0',
        min_purchase_value: o.min_purchase_value,
        min_product_qty: entero(o.min_product_qty),
        max_product_qty: entero(o.max_product_qty),
        only_promotion: entero(o.only_promotion) ?? 0,
        all_price_levels: entero(o.all_price_levels) ?? 0,
        price_levels: o.price_levels ?? '',
        discount_not_in_min: entero(o.discount_not_in_min) ?? 0,
        validate_cost: entero(o.validate_cost) ?? 1,
        discount_with_tax: entero(o.discount_with_tax) ?? 1,
        receipt_message: o.receipt_message,
        applies_to_almacenes: entero(o.applies_to_almacenes) ?? 1,
      };
      this.validarFechas(columnas, hoy, ['date_start', 'date_end']);
      const codigo =
        armarConsecutivo(mascara, hoy, await this.repositorio.codigos(tx, prueba.like))?.ref ??
        prueba.ref;
      const cambios = cambiosCreacion(columnas, codigo);
      const historial = agregarAuditoria(
        null,
        {
          fecha: ahora,
          fkUser: actor.id,
          usuario: this.usuarioHistorial(actor),
          accion: `Creación (copia de la promoción #${id})`,
        },
        cambios,
      );
      const fotos = await this.auditoriaGlobal.antes(
        tx,
        0,
        ['parametros', 'clientes', 'proveedores', 'productos'],
        true,
      );
      const nueva = await this.repositorio.crear(tx, columnas, codigo, actor.entity, historial);
      await this.repositorio.copiarContenido(tx, id, nueva);
      await this.auditoriaGlobal.registrar(tx, fotos, actor.id, ahora, nueva);
      return { id: nueva, cambios: cambios.length, codigo };
    });
    await this.estado.avisarGuardada(r.id, 'create');
    return r;
  }

  async editar(
    actor: UsuarioAutenticado,
    puedeElegirAlmacenes: boolean,
    id: number,
    entrada: unknown,
  ): Promise<PromocionGuardadaWeb> {
    const e = validar(entrada);
    const reglas = await this.reglasAlmacenes(actor, puedeElegirAlmacenes);
    // Solo quien elige almacenes los cambia; un usuario normal conserva los que tiene.
    const cambiarAlmacenes = reglas.activo && reglas.puedeElegir;
    const ahora = formatearFechaHora(this.reloj.ahora());
    const r = await this.transacciones.ejecutar(async (tx) => {
      const ant = await this.repositorio.promocion(tx, id);
      if (!ant) throw new NotFoundException({ error: 'La promoción no existe.' });
      if (Number.parseInt(ant.status ?? '0', 10) === ACTIVA) {
        throw new ConflictException({
          error: 'No se puede editar una promoción activa. Suspéndala primero.',
        });
      }
      const niveles = await this.auditoriaGlobal.nivelesSistema(tx);
      const base = columnasDesdeFormulario(e, niveles);
      // Mismo orden de campos que integros (el historial sale en ese orden); almacenes al final.
      const nuevo: Record<string, string | number | null> = { ...base };
      const antes = valoresAnteriores(ant, niveles);
      const almacenesAntes = await this.repositorio.almacenes(tx, id);
      let idsAlmacenes = almacenesAntes;
      let aplicaAlmacenes: number | undefined;
      if (cambiarAlmacenes) {
        [aplicaAlmacenes, idsAlmacenes] = this.almacenesElegidos(reglas, e.almacenes);
        nuevo.applies_to_almacenes = aplicaAlmacenes;
      }
      const cambios = cambiosEdicion(antes, nuevo);
      const almacenesCambian =
        cambiarAlmacenes && almacenesAntes.join(',') !== idsAlmacenes.join(',');
      if (almacenesCambian) {
        const nombres = reglas.sucursales;
        const lista = (ids: number[]) =>
          ids.length ? ids.map((x) => nombres.get(x) ?? `#${x}`).join(', ') : 'Ninguno';
        cambios.push({
          campo: 'Almacenes seleccionados',
          antes: lista(almacenesAntes),
          despues: lista(idsAlmacenes),
        });
      }
      const hoy = ahora.slice(0, 10);
      this.validarFechas(
        base,
        hoy,
        (['date_start', 'date_end'] as const).filter((c) => base[c] !== antes[c]),
      );
      if (!cambios.length) return { id, sinCambios: true, cambios: 0 };

      const fotos = await this.auditoriaGlobal.antes(tx, id, [
        'parametros',
        'clientes',
        'proveedores',
      ]);
      // Tipo 4: si cambia porcentaje ↔ monto, los descuentos del paso 5 ya no sirven (20 % no es
      // $20): se borran (se conservan los productos y su cantidad máxima).
      if (Number.parseInt(ant.discount_type ?? '0', 10) === 4 && base.discount_type === 4) {
        const tipoAnterior =
          ant.discount_type_promotion !== null
            ? Number.parseInt(ant.discount_type_promotion, 10)
            : (await this.repositorio.paso5EnMonto(tx, id))
              ? 3
              : 1;
        if (base.discount_type_promotion !== tipoAnterior) {
          const n = await this.repositorio.limpiarDescuentosPaso5(tx, id);
          if (n > 0) {
            cambios.push({
              campo: 'Descuentos de productos (paso 5)',
              antes: `${n} producto(s) con descuento`,
              despues: 'Borrados por cambio de tipo de descuento',
            });
          }
        }
      }
      const historial = agregarAuditoria(
        ant.auditoria,
        {
          fecha: ahora,
          fkUser: actor.id,
          usuario: this.usuarioHistorial(actor),
          accion: 'Edición',
        },
        cambios,
      );
      await this.repositorio.actualizar(
        tx,
        id,
        { ...base, applies_to_almacenes: aplicaAlmacenes },
        historial,
      );
      if (almacenesCambian) await this.repositorio.reemplazarAlmacenes(tx, id, idsAlmacenes);
      await this.auditoriaGlobal.registrar(tx, fotos, actor.id, ahora);
      return { id, cambios: cambios.length };
    });
    if (!r.sinCambios) await this.estado.avisarGuardada(id, 'modify');
    return r;
  }
}
