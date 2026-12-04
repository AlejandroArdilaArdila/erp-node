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
export function diaCorto(fecha: string): string {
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

/* ---------- Etapa 2: operación ---------- */

/** doc_type del asiento de cierre anual en los rangos (INTEGROS_PERIODO_TIPO_CIERRE_ANUAL). */
export const TIPO_CIERRE_ANUAL = 'cierre_anual';

export const MODOS_BLOQUEO = ['mes', 'rango', 'hasta_fecha', 'periodo13'] as const;
export type ModoBloqueo = (typeof MODOS_BLOQUEO)[number];

export function esGrupoBloqueo(clave: string): clave is GrupoBloqueo {
  return Object.hasOwn(GRUPOS_BLOQUEO, clave);
}

/** integrosPeriodoDocTypes: doc_type del libro que cubren unos grupos, sin repetir. */
export function docTypesDeGrupos(grupos: readonly string[]): string[] {
  return [...new Set(grupos.flatMap((g) => (esGrupoBloqueo(g) ? GRUPOS_BLOQUEO[g].tipos : [])))];
}

/** integrosPeriodoNombreTipo: nombre legible de un doc_type del libro. */
const NOMBRES_TIPO: Record<string, string> = {
  customer_invoice: 'factura de venta',
  credit_note_customer: 'nota crédito de cliente',
  supplier_invoice: 'factura de compra',
  credit_note_supplier: 'nota crédito de proveedor',
  recibo_caja: 'recibo de caja',
  certificado_egreso: 'egreso',
  comprobante_egreso: 'egreso',
  conciliacion_banco: 'conciliación bancaria',
  nomina: 'nómina',
  nota_contable: 'nota contable',
  gastos_viaticos: 'gastos y viáticos',
  depreciacion_activo: 'depreciación',
  saldo_inicial: 'saldo inicial',
};
export function nombreTipo(docType: string): string {
  return NOMBRES_TIPO[docType] ?? 'documento';
}

/** ucfirst de PHP sobre texto UTF-8 de una sola palabra inicial en minúscula. */
export function mayusculaInicial(texto: string): string {
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

/** integrosPeriodoFechaValida: 'YYYY-MM-DD' que existe en el calendario. */
export function fechaValida(f: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(f);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === f;
}

/** Primer día del mes de 'YYYY-MM' o 'YYYY-MM-DD' (date('Y-m-01', strtotime(...))); '' si no es fecha. */
function inicioDeMes(f: string): string {
  const m = /^(\d{4})-(\d{2})(-\d{2})?$/.exec(f.trim().slice(0, 10));
  if (!m) return '';
  const mes = Number(m[2]);
  return mes >= 1 && mes <= 12 ? `${m[1]}-${m[2]}-01` : '';
}

function mesSiguiente(inicio: string): string {
  const a = Number(inicio.slice(0, 4));
  const m = Number(inicio.slice(5, 7));
  return m === 12 ? `${a + 1}-01-01` : `${a}-${String(m + 1).padStart(2, '0')}-01`;
}

/**
 * Normaliza el periodo pedido como lo hacen postPreview e integrosPeriodoCrearBloqueo: en modo mes
 * va del primer día del mes inicial al último del final; "hasta una fecha" empieza en 1900-01-01.
 * null si las fechas no sirven ("Revisa las fechas...").
 */
export function normalizarPeriodo(
  modo: Exclude<ModoBloqueo, 'periodo13'>,
  desde: string,
  hasta: string,
): { desde: string; hasta: string } | null {
  let d = desde.trim().slice(0, 10);
  let h = hasta.trim().slice(0, 10);
  if (modo === 'hasta_fecha') d = '1900-01-01';
  if (modo === 'mes') {
    const i = inicioDeMes(d);
    const f = inicioDeMes(h);
    if (i === '' || f === '') return null;
    d = i;
    h = finDeMes(f);
  }
  if (!fechaValida(d) || !fechaValida(h) || d > h) return null;
  return { desde: d, hasta: h };
}

/** Tramos que se bloquean: uno por mes en modo mes (cada mes con su foto), si no el rango entero. */
export function tramosBloqueo(
  modo: ModoBloqueo,
  desde: string,
  hasta: string,
): Array<[string, string]> {
  if (modo !== 'mes') return [[desde, hasta]];
  const tramos: Array<[string, string]> = [];
  for (let m = desde; m <= hasta; m = mesSiguiente(m)) tramos.push([m, finDeMes(m)]);
  return tramos;
}

/** Meses ('enero de 2026') del rango que no cubren del todo los rangos del libro completo. */
export function mesesSinCerrar(
  desde: string,
  hasta: string,
  rangos: ReadonlyArray<{ desde: string; hasta: string }>,
): string[] {
  const meses: string[] = [];
  const masUnDia = (f: string) => {
    const [a, m, d] = f.split('-').map(Number);
    return new Date(Date.UTC(a, m - 1, d + 1)).toISOString().slice(0, 10);
  };
  for (let m = inicioDeMes(desde); m !== '' && m <= hasta; m = mesSiguiente(m)) {
    const fin = finDeMes(m);
    let dia = m;
    // Avanza mientras algún rango cubra el día (varios rangos pueden encadenarse dentro del mes)
    for (let i = 0; i < 62 && dia <= fin; i++) {
      const cubre = rangos.find((r) => dia >= r.desde && dia <= r.hasta);
      if (!cubre) break;
      dia = masUnDia(cubre.hasta);
    }
    if (dia <= fin) meses.push(describirRango(m, fin));
  }
  return meses;
}

/** Saldos menores a esto (en valor absoluto) son ruido de redondeo (INTEGROS_REVISION_TOLERANCIA). */
export const TOLERANCIA_REVISION = 1;
/** Filas de detalle por hallazgo (INTEGROS_REVISION_MAX_FILAS). */
export const MAX_FILAS_REVISION = 200;

/**
 * integrosRevisionNaturaleza: naturaleza esperada de una cuenta. Manda la excepción de prefijo más
 * largo; sin excepción, la clase (1, 5, 6, 7 débito; 2, 3, 4 crédito; las demás no se revisan).
 */
export function naturalezaCuenta(
  cuenta: string,
  excepciones: ReadonlyArray<{ prefijo: string; naturaleza: string }>,
): string | null {
  const c = cuenta.trim();
  const ordenadas = [...excepciones]
    .map((e) => ({ prefijo: e.prefijo.trim(), naturaleza: e.naturaleza }))
    .filter((e) => e.prefijo !== '')
    .sort((a, b) => b.prefijo.length - a.prefijo.length);
  const e = ordenadas.find((x) => c.startsWith(x.prefijo));
  if (e) return e.naturaleza;
  const clase = c.charAt(0);
  if (['1', '5', '6', '7'].includes(clase)) return 'debito';
  if (['2', '3', '4'].includes(clase)) return 'credito';
  return null;
}

/** integrosRevisionSaldoContrario: saldo (débito − crédito) contrario a la naturaleza. */
export function saldoContrario(naturaleza: string | null, saldo: number): boolean {
  return (
    (naturaleza === 'debito' && saldo <= -TOLERANCIA_REVISION) ||
    (naturaleza === 'credito' && saldo >= TOLERANCIA_REVISION)
  );
}

export interface Hallazgo {
  codigo: string;
  titulo: string;
  descripcion: string;
  cantidad: number;
  columnas: Record<string, string>;
  filas: Array<Record<string, unknown>>;
}

export interface Revision {
  puede_cerrar: boolean;
  bloqueantes: Hallazgo[];
  alertas: Hallazgo[];
}

/** integrosPeriodoResumenRevision: texto corto de la revisión. */
export function resumenRevision(r: Revision): string {
  const partes = r.bloqueantes.map((h) => `${h.titulo}: ${h.cantidad}`);
  let texto = partes.length
    ? `No se puede cerrar todavía. ${partes.join('; ')}.`
    : 'No hay pendientes que impidan el cierre.';
  if (r.alertas.length) {
    texto += ` Avisos: ${r.alertas.map((h) => `${h.titulo}: ${h.cantidad}`).join('; ')}.`;
  }
  return texto;
}

export interface Diferencias<T> {
  cambiados: T[];
  nuevos: T[];
  eliminados: T[];
}

/** integrosPeriodoResumenDiferencias. */
export function resumenDiferencias(d: Diferencias<unknown>): string {
  const n = d.cambiados.length + d.nuevos.length + d.eliminados.length;
  if (!n) return 'Sin cambios frente a la foto anterior.';
  return `${n} documento(s) distintos a la foto: ${d.cambiados.length} cambiados, ${d.nuevos.length} nuevos, ${d.eliminados.length} eliminados.`;
}

/**
 * Las tablas de bloqueos guardan la hora con el reloj de la base (NOW()), como integros y su cron.
 * `desfase` = segundos del reloj de la base frente a UTC. Convierte a hora local para mostrar.
 */
export function horaBaseALocal(texto: string, desfase: number): string;
export function horaBaseALocal(texto: string | null, desfase: number): string | null;
export function horaBaseALocal(texto: string | null, desfase: number): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(texto ?? '');
  if (!m) return texto;
  const [a, mes, d, h, mi, s] = m.slice(1).map(Number);
  const local = new Date(Date.UTC(a, mes - 1, d, h, mi, s) - desfase * 1000);
  const dos = (x: number) => String(x).padStart(2, '0');
  return (
    `${local.getFullYear()}-${dos(local.getMonth() + 1)}-${dos(local.getDate())} ` +
    `${dos(local.getHours())}:${dos(local.getMinutes())}:${dos(local.getSeconds())}`
  );
}

/** Un instante (Date) en el reloj de la base: 'YYYY-MM-DD HH:MM:SS'. */
export function instanteAHoraBase(instante: Date, desfase: number): string {
  return new Date(instante.getTime() + desfase * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

/** 'YYYY-MM-DD HH:MM' o 'YYYY-MM-DDTHH:MM' en hora local → Date; null si no es válida. */
export function leerHoraLocal(texto: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(texto.trim());
  if (!m || !fechaValida(`${m[1]}-${m[2]}-${m[3]}`)) return null;
  const [h, mi, s] = [Number(m[4]), Number(m[5]), Number(m[6] ?? 0)];
  if (h > 23 || mi > 59 || s > 59) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), h, mi, s);
}

/** 'dd/mm/YYYY HH:MM' de una hora local 'YYYY-MM-DD HH:MM:SS'. */
export function fechaHoraCorta(local: string): string {
  return `${diaCorto(local)} ${local.slice(11, 16)}`;
}

/** Valor de una fila de hallazgo como texto (null y undefined = ''). */
export function textoCelda(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v);
  return JSON.stringify(v);
}
