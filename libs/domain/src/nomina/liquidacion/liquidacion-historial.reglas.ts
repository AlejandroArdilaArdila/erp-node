import { Decimal } from '@erp/shared';
import { flotante, esNumericoPhp, str, aPesos } from './liquidacion.js';

/**
 * Reglas puras del historial de la nómina: foto de la fila (snapshot), diferencias entre fotos y
 * textos del historial y del log de acciones.
 */

// ─── Historial ───────────────────────────────────────────────────────────────
/** Etiquetas legibles de las columnas de llx_nomina_liquidador (_etiquetasColumnasLiquidador). */
export const ETIQUETAS_COLUMNAS: Record<string, string> = {
  basico: 'Salario básico',
  total_devengado: 'Total devengado',
  salud: 'Salud',
  arl: 'ARL',
  bono: 'Bonificación recurrente',
  bono_ocasional: 'Bonificación ocasional',
  pension: 'Pensión',
  fondo_solidaridad: 'Fondo de solidaridad',
  otras_deducciones: 'Deducciones recurrentes',
  total_deducido: 'Total deducido',
  total_neto: 'Total neto',
  dias_trabajados: 'Días trabajados',
  auxilio_transporte: 'Auxilio de transporte',
  retencion: 'Retención en la fuente',
  salario_devengado: 'Salario devengado',
  comision: 'Comisión',
  retencion_ica: 'Retención ICA',
  no_horas_extras_diurnas: 'N° horas extras diurnas',
  horas_extras_diurnas: 'Horas extras diurnas (valor)',
  no_horas_extras_nocturnas: 'N° horas extras nocturnas',
  horas_extras_nocturnas: 'Horas extras nocturnas (valor)',
  no_horas_extras_festivas: 'N° horas extras festivas',
  horas_extras_festivas: 'Horas extras festivas (valor)',
  no_horas_extras_festivas_nocturnas: 'N° horas extras festivas nocturnas',
  horas_extras_festivas_nocturnas: 'Horas extras festivas nocturnas (valor)',
  no_horas_nocturnas: 'N° horas nocturnas',
  horas_nocturnas: 'Horas nocturnas (valor)',
  no_horas_festivas: 'N° horas festivas',
  horas_festivas: 'Horas festivas (valor)',
  no_horas_festivas_nocturnas: 'N° horas festivas nocturnas',
  horas_festivas_nocturnas: 'Horas festivas nocturnas (valor)',
  sueldo_incapacidad_empresa: 'Sueldo incapacidad (empresa)',
  sueldo_incapacidad_eps: 'Sueldo incapacidad (EPS)',
  sueldo_incapacidad_arl: 'Sueldo incapacidad (ARL)',
  sueldo_incapacidad_100: 'Sueldo incapacidad (empresa al 100 %)',
  origen_incapacidad: 'Origen incapacidad',
  incapacidad_cobrada: 'Incapacidad cobrada',
  intereses_cesantias: 'Intereses de cesantías',
  valor_vacaciones_periodo: 'Valor vacaciones del período',
  valor_licencia_periodo: 'Valor licencia del período',
  valor_prima_periodo: 'Valor prima del período',
  deduccion_ocasional: 'Deducción ocasional',
  dias_descanso_vacaciones: 'Domingos/festivos en vacaciones',
  dias_vacaciones: 'Días hábiles de vacaciones',
  dias_vacaciones_cal: 'Días calendario de vacaciones',
};

const EXCLUIDAS_SNAPSHOT = new Set([
  'rowid',
  'tms',
  'fk_user_creat',
  'fk_user_modif',
  'fk_liquidaciones_totales',
  'fk_user',
  'model_pdf',
  'status',
  'fecha',
  'periodo_inicio',
  'periodo_fin',
  'fecha_liquidacion',
  'ref',
  'fk_egreso',
  'fk_recibo_caja',
]);

const DEVENGOS_SNAPSHOT: Array<[string, string]> = [
  ['anticipos', 'Anticipo'],
  ['auxilios_s', 'Auxilio salarial'],
  ['auxilios_ns', 'Auxilio no salarial'],
  ['dotacion', 'Dotación'],
  ['apoyo_sostenimiento', 'Apoyo de sostenimiento'],
  ['teletrabajo', 'Teletrabajo'],
  ['bonificacion', 'Bonificación'],
  ['indemnizacion', 'Indemnización'],
  ['reintegro', 'Reintegro'],
  ['viaticos', 'Viáticos salariales'],
  ['viaticos_ns', 'Viáticos no salariales'],
];

const DEDUCCIONES_SNAPSHOT: Array<[string, string]> = [
  ['sancion_publica', 'Sanción pública'],
  ['sancion_privada', 'Sanción privada'],
  ['anticipos', 'Descontar anticipo'],
];

/** Lo que el repositorio lee de una fila de empleado para la foto del historial. */
export interface DatosSnapshot {
  fila: Record<string, string | null> | null;
  deducciones: Array<{ label: string; valor: string | null }>;
  conceptos: Array<{
    tipo: string;
    idConcepto: number | null;
    concepto: string;
    valor: string | null;
    cuenta: string | null;
  }>;
  devengos: Record<string, string | null> | null;
  deduccionesNomina: Record<string, string | null> | null;
  horasDia: Array<{ fecha: string; tipo: string; horas: string | null }>;
}

export type Snapshot = Map<string, string | null>;

/** _snapshotLiquidacionEmpleado: [etiqueta → valor] de la fila y sus detalles. */
export function armarSnapshot(d: DatosSnapshot): Snapshot {
  const snap: Snapshot = new Map();
  const sumar = (clave: string, valor: string | null) =>
    snap.set(
      clave,
      flotante(snap.get(clave) ?? 0)
        .sumar(flotante(valor))
        .toString(),
    );
  for (const [col, val] of Object.entries(d.fila ?? {})) {
    if (EXCLUIDAS_SNAPSHOT.has(col)) continue;
    snap.set(
      ETIQUETAS_COLUMNAS[col] ?? col.charAt(0).toUpperCase() + col.slice(1).replace(/_/g, ' '),
      val,
    );
  }
  for (const o of d.deducciones) sumar(`Deducción recurrente «${o.label}»`, o.valor);
  for (const o of d.conceptos) {
    const tipo =
      o.tipo === 'ajuste_dia'
        ? 'Días quitados'
        : o.tipo === 'deduccion'
          ? 'Deducción ocasional'
          : o.idConcepto
            ? 'Bono recurrente'
            : 'Bono ocasional';
    sumar(`${tipo} «${o.concepto}»`, o.valor);
    if (o.cuenta) snap.set(`${tipo} «${o.concepto}» (cuenta)`, o.cuenta);
  }
  for (const [grupo, cols] of [
    [d.devengos, DEVENGOS_SNAPSHOT],
    [d.deduccionesNomina, DEDUCCIONES_SNAPSHOT],
  ] as const) {
    if (!grupo) continue;
    for (const [col, label] of cols) if (col in grupo) snap.set(label, grupo[col] ?? null);
  }
  for (const o of d.horasDia) {
    const [a, m, dia] = o.fecha.slice(0, 10).split('-');
    sumar(`Horas del ${dia}/${m}/${a} (${o.tipo})`, o.horas);
  }
  return snap;
}

/** Texto de un valor del historial: vacío, número con hasta 2 decimales, o el texto. */
export function textoHistorial(v: unknown): string {
  if (v === null || v === undefined || v === '') return '(vacío)';
  if (esNumericoPhp(v)) return flotante(v).redondear(2).toString();
  return str(v);
}

/** _diffSnapshots: "Etiqueta: antes → después" de lo que cambió (lo que falta cuenta como vacío). */
export function diferencias(
  antes: Snapshot,
  despues: Snapshot,
): { detalle: string[]; etiquetas: string[] } {
  const detalle: string[] = [];
  const etiquetas: string[] = [];
  const claves = [...new Set([...antes.keys(), ...despues.keys()])];
  const umbral = Decimal.desdeTexto('0.001');
  for (const clave of claves) {
    const a = antes.get(clave) ?? null;
    const d = despues.get(clave) ?? null;
    const numA = a === null || a === '' || esNumericoPhp(a);
    const numD = d === null || d === '' || esNumericoPhp(d);
    const cambio =
      numA && numD
        ? flotante(a).restar(flotante(d)).absoluto().mayorQue(umbral)
        : (a ?? '') !== (d ?? '');
    if (!cambio) continue;
    detalle.push(`${clave}: ${textoHistorial(a)} → ${textoHistorial(d)}`);
    etiquetas.push(clave);
  }
  return { detalle, etiquetas };
}

/** number_format($n, 0, ',', '.'): pesos con puntos de miles. */
export function miles(d: Decimal): string {
  const t = aPesos(d).toString();
  const neg = t.startsWith('-');
  const abs = neg ? t.slice(1) : t;
  return `${neg ? '-' : ''}${abs.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

/** "N empleado(s), neto $X" (_resumenEmpleadosNeto). */
export const resumenEmpleadosNeto = (n: number, neto: Decimal) =>
  `${n} empleado(s), neto $${miles(neto)}`;

/** La descripción del historial es varchar(255): se corta en 254 + '…'. */
export function descripcionHistorial(t: string | null): string | null {
  if (!t) return null;
  const c = [...t];
  return c.length > 255 ? `${c.slice(0, 254).join('')}…` : t;
}

/** Texto que el historial espeja en llx_user_historial (varchar 195). */
export const ETIQUETAS_ACCION: Record<string, string> = {
  crear: 'Creó',
  editar: 'Editó',
  eliminar: 'Eliminó',
  validar: 'Validó',
  pago: 'Registró pago de',
  pantalla: 'Cambió sin guardar',
  recargar: 'Recargó empleado en',
  excluir: 'Quitó empleado de',
  incluir: 'Agregó empleado a',
  plantilla_bajar: 'Descargó plantilla de',
  plantilla_subir: 'Subió plantilla a',
  separar: 'Separó por centro de costo',
  correo: 'Envió por correo el desprendible de',
  revertir: 'Revirtió la contabilización de',
};

export const corto = (t: string, n: number) => [...t].slice(0, n).join('');

export function textoLogAccion(
  accion: string,
  ref: string | null,
  idLiquidacion: number | null,
  descripcion: string | null,
): string {
  const etiqueta = ETIQUETAS_ACCION[accion] ?? accion.charAt(0).toUpperCase() + accion.slice(1);
  return corto(
    `${etiqueta} la liquidación de nómina ${ref || `#${idLiquidacion ?? ''}`}${descripcion ? ` - ${descripcion}` : ''}`.trim(),
    195,
  );
}

/** Acciones de pantalla que se pueden auditar sin guardar (registrarAuditoriaLiquidador). */
export const ACCIONES_AUDITORIA = [
  'pantalla',
  'recargar',
  'excluir',
  'incluir',
  'plantilla_subir',
] as const;
