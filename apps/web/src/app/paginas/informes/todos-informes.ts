import { INFORMES_CARTERA } from './definiciones-cartera';
import { INFORMES_COMPRAS } from './definiciones-compras';
import { INFORMES_INVENTARIO } from './definiciones-inventario';
import { INFORMES_RENTABILIDAD } from './definiciones-rentabilidad';
import { INFORMES_VENTAS } from './definiciones-ventas';
import type { DefInforme } from './informes-def';

/** Todos los informes web, en el orden del menú. */
export const TODOS_INFORMES: DefInforme[] = [
  ...INFORMES_VENTAS,
  ...INFORMES_INVENTARIO,
  ...INFORMES_COMPRAS,
  ...INFORMES_RENTABILIDAD,
  ...INFORMES_CARTERA,
];

/** Áreas de los informes: las secciones del grupo Informes del menú. */
export const GRUPOS_INFORMES: DefInforme['grupo'][] = [
  'Ventas',
  'Inventario',
  'Compras',
  'Rentabilidad',
  'Cartera',
];
