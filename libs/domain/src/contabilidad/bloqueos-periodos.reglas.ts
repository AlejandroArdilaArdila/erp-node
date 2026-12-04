/**
 * Reglas puras de los bloqueos de periodos contables (libsIntegros/php/periodo_bloqueo.lib.php y
 * custom/integros/lib/periodo_bloqueo_gestion.lib.php de integros), sin base de datos.
 */

/** Grupos de bloqueo y los doc_type del libro que cubre cada uno (integrosPeriodoGrupos). */
export const GRUPOS_BLOQUEO = {
  ventas: { etiqueta: 'Ventas', tipos: ['customer_invoice', 'credit_note_customer'] },
  compras: { etiqueta: 'Compras', tipos: ['supplier_invoice', 'credit_note_supplier'] },
  tesoreria: {
    etiqueta: 'Tesorería',
    tipos: ['recibo_caja', 'certificado_egreso', 'comprobante_egreso', 'conciliacion_banco'],
  },
  nomina: { etiqueta: 'Nómina', tipos: ['nomina'] },
  ajustes: {
    etiqueta: 'Ajustes y otros',
    tipos: ['nota_contable', 'gastos_viaticos', 'depreciacion_activo', 'saldo_inicial'],
  },
} as const satisfies Record<string, { etiqueta: string; tipos: readonly string[] }>;
export type GrupoBloqueo = keyof typeof GRUPOS_BLOQUEO;

/** Estados de llx_integros_periodo_bloqueo.estado. */
export const ESTADO_BLOQUEO = {
  reabierto: 0,
  bloqueado: 1,
  programado: 2,
  cancelado: 3,
} as const;

/** Nombre legible de una acción de la bitácora (accionLegible de api_bloqueosconf). */
const ACCIONES: Record<string, string> = {
  bloqueo: 'Bloqueo',
  reapertura: 'Reapertura',
  rebloqueo: 'Rebloqueo',
  intento_rechazado: 'Intento rechazado',
  verificacion_ok: 'Verificación correcta',
  verificacion_diferencias: 'Verificación con diferencias',
  contabilizado_mes_abierto: 'Contabilizado en mes abierto',
  anulado_por_reversa: 'Anulado con asiento contrario',
  programado: 'Bloqueo programado',
  programado_cancelado: 'Programación cancelada',
  programado_fallido: 'Bloqueo programado no ejecutado',
  config_sin_contabilizar: 'Cambio de regla para documentos sin contabilizar',
  config_reapertura: 'Cambio de duración máxima de reapertura',
  config_revision: 'Cambio en la revisión del cierre',
  config_tardios: 'Cambio en documentos tardíos',
  config_excepcion: 'Cambio en cuentas con saldo contrario permitido',
  radian_carga: 'Listado de la DIAN cargado',
  radian_revision: 'Documento de la DIAN revisado',
};

export function accionLegible(accion: string): string {
  return ACCIONES[accion] ?? accion;
}

const MESES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

/** 'YYYY-MM-DD' → 'DD/MM/YYYY' (dol_print_date(..., 'day') en es_CO). */
function diaCorto(fecha: string): string {
  const [a, m, d] = fecha.slice(0, 10).split('-');
  return `${d}/${m}/${a}`;
}

/** Último día del mes de la fecha 'YYYY-MM-DD'. */
function finDeMes(fecha: string): string {
  const a = Number(fecha.slice(0, 4));
  const m = Number(fecha.slice(5, 7));
  const ultimo = new Date(a, m, 0).getDate();
  return `${fecha.slice(0, 7)}-${String(ultimo).padStart(2, '0')}`;
}

/**
 * "septiembre de 2026", "agosto a septiembre de 2026", "el periodo hasta el 30/09/2026" o "el
 * periodo del 05/09/2026 al 20/09/2026" (integrosPeriodoDescribirRango).
 */
export function describirRango(desde: string, hasta: string): string {
  const d = desde.slice(0, 10);
  const h = hasta.slice(0, 10);
  if (d <= '1900-01-01') return `el periodo hasta el ${diaCorto(h)}`;
  if (d.endsWith('-01') && h === finDeMes(h)) {
    const mesD = MESES[Number(d.slice(5, 7)) - 1] ?? '';
    const mesH = MESES[Number(h.slice(5, 7)) - 1] ?? '';
    if (d.slice(0, 7) === h.slice(0, 7)) return `${mesD} de ${d.slice(0, 4)}`;
    const anioD = d.slice(0, 4) !== h.slice(0, 4) ? ` de ${d.slice(0, 4)}` : '';
    return `${mesD}${anioD} a ${mesH} de ${h.slice(0, 4)}`;
  }
  return `el periodo del ${diaCorto(d)} al ${diaCorto(h)}`;
}

/** integrosPeriodoDescribirBloqueo: el periodo 13 se describe como cierre anual. */
export function describirBloqueo(b: { modo: string; desde: string; hasta: string }): string {
  if (b.modo === 'periodo13') return `periodo 13 (cierre anual) de ${b.hasta.slice(0, 4)}`;
  return describirRango(b.desde, b.hasta);
}

/** Prefijos de cuenta separados por coma, sin espacios ("13,22,23,2805"). */
export const PREFIJOS_CUENTA = /^\d{1,10}(,\d{1,10})*$/;

/** integrosPeriodoCuentasRevisionTercero: los prefijos válidos de la constante (por defecto 13,22,23,2805). */
export function cuentasRevisionTercero(valor: string | undefined): string[] {
  return (valor ?? '13,22,23,2805')
    .split(',')
    .map((x) => x.trim())
    .filter((x) => /^\d{1,10}$/.test(x));
}

/** integrosPeriodoMaxHorasReapertura: entre 1 y 24 (5 por defecto). */
export function maxHorasReapertura(valor: string | undefined): number {
  const h = Math.trunc(Number.parseInt(valor ?? '5', 10));
  return h >= 1 && h <= 24 ? h : 5;
}

/** Día del cierre automático (1 a 28; 8 por defecto) y días de aviso (0 a 10; 3 por defecto). */
export function diaCierreAutomatico(valor: string | undefined): number {
  const d = Number.parseInt(valor ?? '8', 10);
  return d >= 1 && d <= 28 ? d : 8;
}
export function diasAvisoCierre(valor: string | undefined): number {
  const d = Number.parseInt(valor ?? '3', 10);
  return d >= 0 && d <= 10 ? d : 3;
}
