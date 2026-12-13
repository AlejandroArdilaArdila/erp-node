/**
 * Reglas de consumir y producir en una orden de fabricación (fase 4b), sin base de datos: port de
 * las acciones confirm_consumeorproduce / confirm_consumeandproduceall / deleteline de
 * mrp/mo_production.php y de Mo::deleteLine, con las protecciones de
 * custom/integros/class/integros_mrp_proteccion.class.php. Cantidades y costos en Decimal.
 *
 * Contabilidad: el ERP clásico no contabiliza la orden (decisión pendiente 1 de
 * docs/product-manager.md). Cada `OperacionProduccion` es el punto donde se podría generar un
 * asiento más adelante (consumo contra inventario, producción contra producto terminado); hoy no
 * se construye.
 */

import { Decimal } from '@erp/shared';
import { EN_CURSO, PRODUCIDA } from './orden-fabricacion-reglas.js';

/** 'datos': la petición está mal (400). 'conflicto': el estado de la orden o del stock lo impide (409). */
export class ErrorProduccion extends Error {
  constructor(
    mensaje: string,
    readonly tipo: 'datos' | 'conflicto' = 'conflicto',
  ) {
    super(mensaje);
  }
}

const CERO = Decimal.CERO;

/**
 * Candado con nombre (GET_LOCK) de una orden: serializa todo lo que mueve su stock o le agrega
 * líneas desde la producción (docs/product-manager.md, "Fase 4b: decisiones").
 */
export const candadoOrden = (id: number) => `orden-fabricacion:${id}`;
/** Cantidad con signo: hasta 15 enteros y 8 decimales. */
const CANTIDAD = /^-?\d{1,15}([.,]\d{1,8})?$/;
const PRECIO = /^\d{1,15}([.,]\d{1,8})?$/;

export interface LineaPlaneadaProduccion {
  id: number;
  rol: 'toconsume' | 'toproduce';
  idProducto: number;
  /** Texto decimal. */
  cantidad: string;
  /** disable_stock_change: la línea no mueve stock. */
  sinStock: boolean;
}

export interface LineaRegistradaProduccion {
  id: number;
  rol: 'consumed' | 'produced';
  idProducto: number;
  cantidad: string;
  idLineaPlaneada: number | null;
  idBodega: number | null;
  idMovimiento: number | null;
}

export interface ProductoProduccion {
  id: number;
  ref: string;
  /** fk_product_type: 0 producto, 1 servicio. */
  tipo: number;
  /** tobatch > 0. */
  porLotes: boolean;
  /** Tiene subproductos (llx_product_association). */
  esKit: boolean;
  /** stockable_product (por defecto 1). */
  inventariable: boolean;
}

export interface OpcionesProduccion {
  /** MAIN_MODULE_PRODUCTBATCH activo: sin él el clásico ignora los lotes. */
  moduloLotes: boolean;
  /** PRODUIT_SOUSPRODUITS: mover un kit mueve a sus hijos (no replicado). */
  kitsMueven: boolean;
  /** STOCK_SUPPORTS_SERVICES: los servicios mueven stock (no replicado). */
  serviciosConStock: boolean;
  /** MRP_NEVER_CONSUME_MORE_THAN_EXPECTED. */
  nuncaMasDeLoPrevisto: boolean;
  /** MAIN_MAX_DECIMALS_UNIT: decimales del precio del movimiento y del PMP (price2num 'MU'). */
  decimalesUnitario: number;
  /** El usuario puede definir el costo (bom.read): sin eso el clásico no manda precio (0). */
  puedeFijarCosto: boolean;
}

/** Lo que el usuario pide registrar en una línea planeada. */
export interface ItemProduccion {
  idLinea: number;
  /** Texto decimal; 0 se ignora como el clásico. */
  cantidad: string;
  idBodega: number | null;
  /** Solo producción: costo unitario (texto decimal); omitido = 0. */
  precio: string | null;
}

export interface EntradaProduccion {
  consumos: ItemProduccion[];
  producciones: ItemProduccion[];
}

/** Un consumo o producción por registrar: la fila 'consumed' / 'produced' y, si mueve stock, su movimiento. */
export interface OperacionProduccion {
  rol: 'consumed' | 'produced';
  idLinea: number;
  idProducto: number;
  refProducto: string;
  /** Con signo: consumo negativo = devuelve material a la bodega. */
  cantidad: Decimal;
  /** Bodega del movimiento; null si no mueve stock. */
  idBodega: number | null;
  moverStock: boolean;
  /** Costo unitario del movimiento (producción), ya redondeado a 'MU'. */
  precio: Decimal;
}

export function cantidadProduccion(texto: string, campo: string): Decimal {
  const s = String(texto).trim();
  if (!CANTIDAD.test(s)) {
    throw new ErrorProduccion(`${campo}: número con hasta 8 decimales.`, 'datos');
  }
  return Decimal.desdeTexto(s.replace(',', '.'));
}

function precioProduccion(texto: string | null, decimales: number, campo: string): Decimal {
  if (texto === null || String(texto).trim() === '') return CERO;
  const s = String(texto).trim();
  // Corrige Dolibarr: el clásico acepta un costo negativo (price2num sin validar).
  if (!PRECIO.test(s)) throw new ErrorProduccion(`${campo}: costo válido, 0 o más.`, 'datos');
  return Decimal.desdeTexto(s.replace(',', '.')).redondear(decimales);
}

/** Suma de lo ya registrado (consumido o producido) en una línea planeada. */
export function sumaHecha(registradas: LineaRegistradaProduccion[], idLinea: number): Decimal {
  return registradas
    .filter((r) => r.idLineaPlaneada === idLinea)
    .reduce((s, r) => s.sumar(Decimal.desdeTexto(r.cantidad)), CERO);
}

/** max(0, cantidad − hecho): lo que propone el formulario del clásico. */
export function pendiente(cantidad: string, hecho: Decimal): Decimal {
  const d = Decimal.desdeTexto(cantidad).restar(hecho);
  return d.mayorQue(CERO) ? d : CERO;
}

/**
 * Convierte lo pedido en operaciones (consumos primero, luego producciones; cada grupo en el orden
 * de las líneas de la orden), con las validaciones del clásico: línea y producto existentes,
 * bodega obligatoria si mueve stock, y sin cantidades en 0. Servicios y líneas "sin movimiento de
 * stock" solo registran la fila (sin movimiento ni bodega), como el clásico. Lanza ErrorProduccion.
 *
 * Corrige Dolibarr: producción en negativo (el clásico hace una "recepción" negativa que baja el
 * stock con tipo entrada): se rechaza, para deshacer una producción está la papelera con su
 * salida. Costo negativo rechazado. Producto por lotes: el clásico pide el lote; aquí se rechaza
 * con un 409 porque en la web no se maneja (en mercavil ningún producto va por lotes).
 */
export function planificarOperaciones(
  entrada: EntradaProduccion,
  planeadas: LineaPlaneadaProduccion[],
  registradas: LineaRegistradaProduccion[],
  productos: Map<number, ProductoProduccion>,
  o: OpcionesProduccion,
): OperacionProduccion[] {
  const operaciones: OperacionProduccion[] = [];
  const grupos: Array<['consumed' | 'produced', ItemProduccion[]]> = [
    ['consumed', entrada.consumos],
    ['produced', entrada.producciones],
  ];
  for (const [rolHecho, items] of grupos) {
    const rolPlan = rolHecho === 'consumed' ? 'toconsume' : 'toproduce';
    const vistos = new Set<number>();
    for (const item of items) {
      const linea = planeadas.find((l) => l.id === item.idLinea && l.rol === rolPlan);
      if (!linea) {
        throw new ErrorProduccion(
          `La línea ${item.idLinea} no es una línea ${rolHecho === 'consumed' ? 'a consumir' : 'a producir'} de esta orden.`,
          'datos',
        );
      }
      if (vistos.has(item.idLinea)) {
        throw new ErrorProduccion(
          'Una línea llegó dos veces: sume las cantidades en una sola.',
          'datos',
        );
      }
      vistos.add(item.idLinea);
    }
    for (const linea of planeadas.filter((l) => l.rol === rolPlan)) {
      const item = items.find((i) => i.idLinea === linea.id);
      if (!item) continue;
      const cantidad = cantidadProduccion(item.cantidad, 'Cantidad');
      // El clásico ignora las cantidades en 0.
      if (!cantidad.mayorQue(CERO) && !CERO.mayorQue(cantidad)) continue;
      const producto = productos.get(linea.idProducto);
      if (!producto) {
        throw new ErrorProduccion('El producto de una de las líneas ya no existe.', 'conflicto');
      }
      if (rolHecho === 'produced' && CERO.mayorQue(cantidad)) {
        throw new ErrorProduccion(
          `Producción de ${producto.ref}: la cantidad debe ser mayor que 0. Para deshacer una producción use la papelera de esa producción.`,
          'datos',
        );
      }
      if (
        rolHecho === 'consumed' &&
        o.nuncaMasDeLoPrevisto &&
        cantidad.mayorQue(CERO) &&
        !pendiente(linea.cantidad, sumaHecha(registradas, linea.id)).mayorQue(CERO)
      ) {
        throw new ErrorProduccion(
          `${producto.ref} ya se consumió completo y el ERP clásico no deja consumir más de lo previsto.`,
          'conflicto',
        );
      }
      const esServicio = producto.tipo !== 0;
      if (esServicio && o.serviciosConStock) {
        throw new ErrorProduccion(
          `${producto.ref}: el ERP clásico mueve stock de servicios y la aplicación web aún no lo soporta. Registre esta línea en el ERP clásico.`,
          'conflicto',
        );
      }
      const moverStock = !esServicio && !linea.sinStock;
      if (moverStock && o.moduloLotes && producto.porLotes) {
        throw new ErrorProduccion(
          `${producto.ref} se maneja por lotes o series y la aplicación web aún no los soporta. Regístrelo en el ERP clásico.`,
          'conflicto',
        );
      }
      if (moverStock && o.kitsMueven && producto.esKit) {
        throw new ErrorProduccion(
          `${producto.ref} es un kit (mover su stock mueve el de sus componentes) y la aplicación web aún no lo soporta. Regístrelo en el ERP clásico.`,
          'conflicto',
        );
      }
      let idBodega: number | null = null;
      if (moverStock) {
        if (!item.idBodega || item.idBodega <= 0) {
          throw new ErrorProduccion(`Falta la bodega de ${producto.ref}.`, 'datos');
        }
        idBodega = item.idBodega;
      }
      const precio =
        rolHecho === 'produced' && o.puedeFijarCosto
          ? precioProduccion(item.precio, o.decimalesUnitario, `Costo de ${producto.ref}`)
          : CERO;
      operaciones.push({
        rol: rolHecho,
        idLinea: linea.id,
        idProducto: producto.id,
        refProducto: producto.ref,
        cantidad,
        idBodega,
        moverStock,
        precio,
      });
    }
  }
  return operaciones;
}

/**
 * Estado tras consumir o producir. Sin "cerrar automáticamente" queda en curso. Con él: producida
 * si todas las líneas a consumir y a producir alcanzaron su cantidad (hecho ≥ cantidad), como el
 * bloque `autoclose` de mo_production.php, que no mira los productos con stockable_product = 0.
 */
export function estadoTrasProducir(
  planeadas: LineaPlaneadaProduccion[],
  registradas: LineaRegistradaProduccion[],
  cerrarAuto: boolean,
  /** Productos con stockable_product = 0 (no cuentan para cerrar). */
  noInventariables: ReadonlySet<number> = new Set(),
): number {
  if (!cerrarAuto) return EN_CURSO;
  for (const l of planeadas) {
    if (noInventariables.has(l.idProducto)) continue;
    const hecho = sumaHecha(registradas, l.id);
    if (Decimal.desdeTexto(l.cantidad).restar(hecho).mayorQue(CERO)) return EN_CURSO;
  }
  return PRODUCIDA;
}

// ── Protecciones de integros (IntegrosMrpProteccion) ──────────────────────────────────────────

/** doActions 3a (IntegrosMoErrorBorrarLineaProducida): una línea a producir con producción no se borra. */
export const ERROR_BORRAR_LINEA_PRODUCIDA =
  'No se puede eliminar una línea a producir que ya tiene producción. Anule primero cada producción con la papelera (devuelve el stock).';

/** Mo::deleteLine: una línea planeada con algo registrado solo se borra anulando antes lo registrado. */
export const ERROR_BORRAR_LINEA_CON_REGISTROS =
  'No se puede eliminar una línea que ya tiene consumos o producción: anúlelos primero (devuelven el stock).';

/**
 * Revierte un consumo o producción registrado (deleteLine de Mo + revertirProduccion de integros):
 * la reversa de un consumo (entrada de la cantidad, tipo 3) y la de una producción (SALIDA, tipo 2,
 * como revertirProduccion de integros: el núcleo sin integros la revertía con otra entrada y
 * duplicaba el stock). Precio 0: el PMP no cambia. Textos como el clásico (es_CO).
 */
export interface ReversaProduccion {
  /** Cantidad del movimiento de reversa (con signo): consumo +cantidad, producción −cantidad. */
  cantidad: Decimal;
  tipo: 2 | 3;
  etiqueta: string;
  codigo: string;
}

export function reversaDe(
  rol: 'consumed' | 'produced',
  cantidadRegistrada: Decimal,
  refProducto: string,
): ReversaProduccion {
  const etiqueta = `Cancelación de decremento de stock de producto para producto ${refProducto}`;
  const aumenta = rol === 'consumed' ? cantidadRegistrada : CERO.restar(cantidadRegistrada);
  return {
    cantidad: aumenta,
    tipo: aumenta.mayorQue(CERO) ? 3 : 2,
    etiqueta,
    // StockIncrease / StockDecrease de es_CO: el clásico las guarda como inventorycode.
    codigo: aumenta.mayorQue(CERO) ? 'Aumento de stock' : 'Disminución de stock',
  };
}

/** Textos por defecto de la pantalla (mo_production.php: ProductionForRef y dayhourlog). */
export const etiquetaPorDefecto = (ref: string) => `Producción de ${ref}`;
export function codigoPorDefecto(ahora: string): string {
  // dol_print_date(dol_now(), 'dayhourlog'): AAAAMMDD-HHMMSS.
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(ahora);
  return m ? `${m[1]}${m[2]}${m[3]}-${m[4]}${m[5]}${m[6]}` : ahora.replace(/\D/g, '');
}

/**
 * Costo unitario sugerido de lo que se produce (el valor que mo_production.php pone en el campo
 * de costo): para fabricación, la suma de (cantidad × costo / cantidad de la orden) de las líneas a
 * consumir (costo = cost_price, o el PMP si no tiene); si da 0, el costo de la lista de materiales;
 * si no, cost_price del producto y, al final, su PMP. Desmontaje: 0. Redondeado a 'MU'. Solo
 * sugiere: el usuario lo puede cambiar. No busca precios de proveedor ni convierte unidades de
 * tiempo de servicios (el clásico sí): para eso queda el costo de la lista.
 */
export function costoSugerido(d: {
  desmontaje: boolean;
  cantidadOrden: string;
  /** Líneas a consumir: cantidad y costo unitario (cost_price o PMP; texto decimal o null). */
  aConsumir: Array<{ cantidad: string; costo: string | null }>;
  costoLista: string | null;
  costoProducto: string | null;
  pmpProducto: string | null;
  decimalesUnitario: number;
}): Decimal {
  if (d.desmontaje) return CERO;
  const cantidadOrden = Decimal.desdeTexto(d.cantidadOrden);
  let real = CERO;
  if (cantidadOrden.mayorQue(CERO)) {
    for (const l of d.aConsumir) {
      if (l.costo === null) continue;
      real = real.sumar(
        Decimal.desdeTexto(l.cantidad)
          .multiplicar(Decimal.desdeTexto(l.costo))
          .dividir(cantidadOrden)
          .redondear(d.decimalesUnitario),
      );
    }
  }
  const candidatos = [real.toString(), d.costoLista, d.costoProducto, d.pmpProducto];
  for (const c of candidatos) {
    if (c === null) continue;
    const v = Decimal.desdeTexto(c);
    if (v.mayorQue(CERO)) return v.redondear(d.decimalesUnitario);
  }
  return CERO;
}
