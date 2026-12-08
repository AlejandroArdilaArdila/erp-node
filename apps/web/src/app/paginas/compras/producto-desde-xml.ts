import type { InicialProducto } from '../productos/productos-api';
import type { LineaXmlCompra } from './compras-api';

/** Referencia válida para un producto (la misma regla de la ficha y del servidor). */
const REF = /^[^\s,;'"`<>\\]+$/;
/** Código del XML que parece un EAN/GTIN (8 a 14 dígitos): también va como código de barras. */
const EAN = /^\d{8,14}$/;

/**
 * Datos iniciales de un producto nuevo desde una línea del XML (integros: crear producto en el
 * cargue): la referencia es el código del proveedor si sirve como referencia, el nombre es la
 * descripción y un código EAN queda además como código de barras. La plantilla contable la sugiere
 * la ficha por el IVA de la línea; el precio de venta lo escribe el usuario.
 */
export function inicialProductoXml(l: Pick<LineaXmlCompra, 'codigo' | 'descripcion'>, servicio: boolean): InicialProducto {
  const codigo = l.codigo.trim();
  return {
    tipo: servicio ? 1 : 0,
    ref: codigo.length <= 128 && REF.test(codigo) ? codigo : '',
    nombre: l.descripcion.trim().slice(0, 255),
    codigosBarras: !servicio && EAN.test(codigo) ? [codigo] : [],
    enCompra: true,
  };
}
