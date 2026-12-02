/**
 * Auditoría global de las promociones (llx_integros_auditoria_cambios), como la escribe integros
 * (lib/promocion_tabs_cambios.lib.php + lib/auditoria_tabs.lib.php): antes de guardar se toma una
 * "foto" de cada paso del asistente (parámetros, clientes, proveedores, productos), después otra, y
 * las diferencias van en una sola fila por operación, con la tarjeta (card) del primer paso que
 * cambió. Sin evento de agenda (integros no lo crea para promociones).
 *
 * Aquí solo lo puro: armar la foto con los datos ya leídos y calcular las diferencias.
 */

export const PASOS_PROMOCION = ['parametros', 'clientes', 'proveedores', 'productos'] as const;
export type PasoPromocion = (typeof PASOS_PROMOCION)[number];

/** card de cada paso (integrosAuditoriaTabsModulos()['promociones']['tabs']). */
export const CARD_PASO: Record<PasoPromocion, string> = {
  parametros: '/custom/integros/src/promociones/list_promociones.php#paso1',
  clientes: '/custom/integros/src/promociones/list_promociones.php#paso2',
  proveedores: '/custom/integros/src/promociones/list_promociones.php#paso3',
  productos: '/custom/integros/src/promociones/list_promociones.php#paso4',
};

export interface CambioAuditoria {
  campo: string;
  etiqueta: string;
  antes: string;
  despues: string;
}

/** Campo → etiqueta y valor, en orden de inserción (un campo repetido conserva su lugar). */
export type Foto = Map<string, { etiqueta: string; valor: string }>;

/** Lo que se lee de la base para armar la foto (columnas como texto, tal cual vienen). */
export interface DatosFotoPromocion {
  promo: Record<string, string | null>;
  /** ref de los almacenes elegidos. */
  almacenes: string[];
  clientes: Array<{ id: number; nombre: string; documento: string | null }>;
  categoriasClientes: Array<{ id: number; nombre: string }>;
  proveedores: Array<{ id: number; nombre: string; documento: string | null }>;
  categoriasProveedores: Array<{ id: number; nombre: string }>;
  productos: Array<{
    idProducto: number;
    ref: string;
    nombre: string;
    descuento: string | null;
    cantidadCompra: string | null;
    cantidadRegalo: string | null;
    cantidadMaximaRegalo: string | null;
    regaloActivo: string | null;
    refRegalo: string | null;
    /** "REF (xN)" de cada regalo elegible. */
    regalos: Array<{ ref: string; cantidad: string | null }>;
  }>;
}

const OPCIONES: Record<string, Record<number, string>> = {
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

const ESTADOS: Record<number, string> = {
  1: 'En edición',
  2: 'Activa',
  3: 'Suspendida',
  4: 'Expirada',
};

/** (int) de PHP sobre un texto: los dígitos del principio. */
const entero = (v: string | null | undefined): number => {
  const m = /^\s*[+-]?\d+/.exec(v ?? '');
  return m ? Number(m[0]) : 0;
};

/** integrosAuditoriaNumero: (string)(float), sin ceros de sobra ("10.50000000" → "10.5"). */
export function numeroAuditoria(v: string | null | undefined): string {
  if (v === null || v === undefined || v === '') return '';
  const m = /^\s*(-?)(\d*)(?:\.(\d*))?\s*$/.exec(v);
  if (!m) return String(Number(v));
  const enteros = (m[2] ?? '').replace(/^0+(?=\d)/, '') || '0';
  const dec = (m[3] ?? '').replace(/0+$/, '');
  const texto = dec ? `${enteros}.${dec}` : enteros;
  return texto === '0' ? '0' : `${m[1]}${texto}`;
}

/** dol_print_date(…, 'dayhour') en es_CO (FormatDateHourShort "%d/%m/%Y %I:%M %p"). */
export function fechaAuditoria(v: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(v ?? '');
  if (!m) return '';
  const h = Number(m[4]);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${m[3]}/${m[2]}/${m[1]} ${String(h12).padStart(2, '0')}:${m[5]} ${h < 12 ? 'AM' : 'PM'}`;
}

/** Orden natural sin distinguir mayúsculas (sort SORT_NATURAL | SORT_FLAG_CASE). */
const natural = (a: string, b: string) =>
  a.localeCompare(b, 'es', { numeric: true, sensitivity: 'base' });

/**
 * Niveles de precio de una promoción (integrosNivelesPrecioPromo): los guardados en price_levels
 * ("1,2,3"); vacío: los del sistema, salvo tipo 4 sin "todos los precios" (solo el 1).
 */
export function nivelesDePromocion(
  priceLevels: string | null,
  todos: number,
  tipo: number,
  nivelesSistema: number[],
): number[] {
  const lista = [
    ...new Set(
      (priceLevels ?? '')
        .split(',')
        .map(entero)
        .filter((v) => v > 0),
    ),
  ].sort((a, b) => a - b);
  if (lista.length) return lista;
  if (tipo !== 4) return nivelesSistema;
  return todos === 1 ? nivelesSistema : [1];
}

/** integrosPromocionTabsFoto: la foto de un paso. Promoción inexistente → foto vacía. */
export function fotoPaso(
  paso: PasoPromocion,
  d: DatosFotoPromocion | null,
  nivelesSistema: number[],
): Foto {
  const f: Foto = new Map();
  if (!d) return f;
  const p = d.promo;
  const poner = (campo: string, etiqueta: string, valor: string | null | undefined) =>
    f.set(campo, { etiqueta, valor: (valor ?? '').trim() });
  const opcion = (campo: string) => {
    const v = p[campo];
    if (v === null || v === undefined || v === '') return '';
    return OPCIONES[campo]?.[entero(v)] ?? v;
  };
  const siNo = (v: string | null | undefined, siNulo: number) =>
    (v === null || v === undefined ? siNulo : entero(v)) === 1 ? 'Sí' : 'No';
  const marcado = (v: string | null | undefined) =>
    v !== null && v !== undefined && v !== '' && v !== '0' ? 'Sí' : 'No';
  const tipo = entero(p.discount_type);

  switch (paso) {
    case 'parametros': {
      poner('code', 'Código', p.code);
      poner('description', 'Descripción', p.description);
      const st = p.status;
      poner(
        'status',
        'Estado',
        st === null || st === undefined || st === '' ? '' : (ESTADOS[entero(st)] ?? st),
      );
      poner('discount_type', 'Tipo de promoción', opcion('discount_type'));
      poner('priority', 'Prioridad', p.priority);
      poner('date_start', 'Fecha de inicio', fechaAuditoria(p.date_start));
      poner('date_end', 'Fecha final', fechaAuditoria(p.date_end));
      poner('buy_quantity', 'Cantidad a comprar', numeroAuditoria(p.buy_quantity));
      poner('discount_type_promotion', 'Tipo de descuento', opcion('discount_type_promotion'));
      poner('discount', 'Descuento', numeroAuditoria(p.discount));
      poner('validate_cost', 'Validar costo', siNo(p.validate_cost, 1));
      poner(
        'price_levels',
        'Precios',
        nivelesDePromocion(p.price_levels, entero(p.all_price_levels), tipo, nivelesSistema)
          .map((n) => `Precio ${n}`)
          .join(', '),
      );
      if (tipo === 1 || tipo === 2 || tipo === 4) {
        poner('discount_with_tax', 'Descuento con IVA', siNo(p.discount_with_tax, 1));
      }
      if (tipo === 4) {
        poner(
          'min_purchase_value',
          'Valor mínimo de compra',
          numeroAuditoria(p.min_purchase_value),
        );
        poner(
          'min_product_qty',
          'Cantidad mínima de productos',
          numeroAuditoria(p.min_product_qty),
        );
        poner(
          'max_product_qty',
          'Cantidad máxima de productos',
          numeroAuditoria(p.max_product_qty),
        );
        poner('only_promotion', 'Solo promoción', marcado(p.only_promotion));
        poner(
          'discount_not_in_min',
          'Productos con descuento no suman al mínimo',
          marcado(p.discount_not_in_min),
        );
        poner('receipt_message', 'Mensaje para la tirilla', p.receipt_message ?? '');
      }
      poner('applies_to_almacenes', 'Almacenes', opcion('applies_to_almacenes'));
      poner('almacenes', 'Almacenes seleccionados', [...d.almacenes].sort(natural).join(', '));
      break;
    }
    case 'clientes':
    case 'proveedores': {
      const cliente = paso === 'clientes';
      poner(
        cliente ? 'applies_to' : 'selected_suppliers',
        cliente ? 'Aplicar a' : 'Proveedores',
        opcion(cliente ? 'applies_to' : 'selected_suppliers'),
      );
      for (const s of cliente ? d.clientes : d.proveedores) {
        poner(
          `soc_${s.id}`,
          cliente ? 'Cliente' : 'Proveedor',
          `${s.nombre}${s.documento ? ` (${s.documento})` : ''}`,
        );
      }
      for (const c of cliente ? d.categoriasClientes : d.categoriasProveedores) {
        poner(`cat_${c.id}`, cliente ? 'Categoría de cliente' : 'Categoría de proveedor', c.nombre);
      }
      break;
    }
    case 'productos': {
      for (const o of d.productos) {
        const k = `prod_${o.idProducto}_`;
        const pre = `Producto ${o.ref} - `;
        poner(`${k}producto`, 'Producto', `${o.ref} - ${o.nombre}`);
        poner(`${k}descuento`, `${pre}Descuento`, numeroAuditoria(o.descuento));
        poner(`${k}cantidad_compra`, `${pre}Cantidad a comprar`, numeroAuditoria(o.cantidadCompra));
        poner(`${k}cantidad_regalo`, `${pre}Cantidad de regalo`, numeroAuditoria(o.cantidadRegalo));
        poner(
          `${k}cantidad_maxima_regalo`,
          `${pre}Máximo de regalo`,
          numeroAuditoria(o.cantidadMaximaRegalo),
        );
        poner(
          `${k}regalo_activo`,
          `${pre}Regalo activo`,
          o.regaloActivo === null ? '' : entero(o.regaloActivo) ? 'Sí' : 'No',
        );
        poner(`${k}producto_regalo`, `${pre}Producto de regalo`, o.refRegalo);
        const regalos = o.regalos
          .map((r) => `${r.ref}${entero(r.cantidad) ? ` (x${entero(r.cantidad)})` : ''}`)
          .sort(natural);
        poner(`${k}regalos`, `${pre}Regalos`, regalos.join(', '));
      }
      break;
    }
  }
  return f;
}

/** integrosAuditoriaDiff: los campos de las dos fotos con valor distinto. */
export function diferencias(antes: Foto, despues: Foto): CambioAuditoria[] {
  const cambios: CambioAuditoria[] = [];
  for (const campo of new Set([...antes.keys(), ...despues.keys()])) {
    const a = (antes.get(campo)?.valor ?? '').trim();
    const d = (despues.get(campo)?.valor ?? '').trim();
    if (a === d) continue;
    const etiqueta = despues.get(campo)?.etiqueta ?? antes.get(campo)?.etiqueta ?? campo;
    cambios.push({ campo, etiqueta, antes: a, despues: d });
  }
  return cambios;
}

/**
 * La fila que deja integros al cerrar la petición: los pasos en orden; el primero con cambios da la
 * card y los siguientes se suman a la misma fila sin repetir (campo, antes, después).
 * null si nada cambió.
 */
export function filaAuditoria(
  porPaso: Array<{ paso: PasoPromocion; cambios: CambioAuditoria[] }>,
): { card: string; cambios: CambioAuditoria[] } | null {
  let card: string | null = null;
  const todos: CambioAuditoria[] = [];
  const ya = new Set<string>();
  for (const { paso, cambios } of porPaso) {
    const nuevos = cambios.filter((c) => !ya.has(`${c.campo}\n${c.antes}\n${c.despues}`));
    if (!nuevos.length) continue;
    card ??= CARD_PASO[paso];
    for (const c of nuevos) {
      ya.add(`${c.campo}\n${c.antes}\n${c.despues}`);
      todos.push(c);
    }
  }
  return card ? { card, cambios: todos } : null;
}
