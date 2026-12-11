import { HttpErrorResponse } from '@angular/common/http';
import type { EntregaDotacion, PeriodoDotacion } from './dotacion/dotacion-api';

/**
 * Textos y conversiones de las pantallas de dotación (configuración, ficha del empleado y
 * entregas). Sin Angular: se prueban en dotacion.spec.ts.
 */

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

/** Días de cada mes para validar las fechas límite (febrero con 28: el servidor no acepta el 29). */
const DIAS_MES = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * ¿El servidor respondió que faltan las tablas de dotación? (503: Dolibarr aún no actualizó el
 * módulo Nómina). La pantalla muestra el mensaje del servidor como aviso, no como falla.
 */
export const esSinTablas = (e: unknown): boolean =>
  e instanceof HttpErrorResponse && e.status === 503;

/** Fecha límite configurada 'MM-DD' → 'DD/MM'. */
export const mesDiaATexto = (md: string): string => {
  const m = /^(\d{2})-(\d{2})$/.exec(md);
  return m ? `${m[2]}/${m[1]}` : md;
};

/** 'D/M' o 'DD/MM' escrito → 'MM-DD'; null si no es una fecha del año (29 de febrero no). */
export function textoAMesDia(texto: string): string | null {
  const m = /^\s*(\d{1,2})\s*[/-]\s*(\d{1,2})\s*$/.exec(texto);
  if (!m) return null;
  const dia = Number(m[1]);
  const mes = Number(m[2]);
  if (mes < 1 || mes > 12 || dia < 1 || dia > DIAS_MES[mes - 1]) return null;
  return `${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

/** AAAA-MM-DD → DD/MM/AAAA ('—' sin fecha). */
export const fechaCorta = (f: string | null | undefined): string => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(f ?? '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '—';
};

/** '$ 1.234.567' sin decimales. */
export const pesos = (v: string | number | null | undefined): string =>
  '$ ' + Math.round(Number(v ?? 0) || 0).toLocaleString('es-CO', { maximumFractionDigits: 0 });

/** Nombre que propone el servidor para un periodo: 'Entrega de abril 2026'. */
export const nombrePeriodo = (fecha: string): string =>
  /^\d{4}-\d{2}-\d{2}$/.test(fecha)
    ? `Entrega de ${MESES[Number(fecha.slice(5, 7)) - 1]} ${fecha.slice(0, 4)}`
    : '';

/** Texto del periodo en la lista: 'Entrega de abril 2026 — abierto (3 de 10)'. */
export const textoPeriodo = (p: PeriodoDotacion): string =>
  `${p.label} — ${p.estado === 'ABIERTO' ? 'abierto' : 'cerrado'} (${p.entregadas} de ${p.total})`;

/**
 * Fecha que se propone al abrir un periodo: la primera sugerida que no haya pasado o, si todas
 * pasaron (entregas atrasadas), la última.
 */
export function fechaPropuesta(
  sugeridas: ReadonlyArray<{ fecha: string; label: string }>,
  hoy: string,
): { fecha: string; label: string } | null {
  return sugeridas.find((s) => s.fecha >= hoy) ?? sugeridas[sugeridas.length - 1] ?? null;
}

/** Qué se entrega (columna de la grilla): elementos y devoluciones, o emisor, número y valor. */
export function detalleEntrega(e: EntregaDotacion): string {
  if (e.forma_entrega === 'FISICA') {
    if (e.estado === 'NO_ENTREGADO') return e.motivo ?? '';
    const base = e.elementos || (e.grupo ? '' : 'Sin grupo de dotación');
    return base + (e.devoluciones ? ` · Devolvió: ${e.devoluciones}` : '');
  }
  const partes = [
    e.emisor ?? '',
    e.referencia ? `No. ${e.referencia}` : '',
    Number(e.valor) > 0 ? pesos(e.valor) : '',
  ].filter((x) => x);
  return partes.join(' · ') || 'Falta el emisor';
}

/** Estado de las actas: 'Generada · Firmada'. */
export const textoActas = (e: Pick<EntregaDotacion, 'tiene_acta' | 'acta_firmada'>): string =>
  (e.tiene_acta ? 'Generada' : 'Sin generar') + (e.acta_firmada ? ' · Firmada' : '');

/** Porcentaje entregado del periodo (0 sin personas). */
export const avancePeriodo = (p: Pick<PeriodoDotacion, 'total' | 'entregadas'>): number =>
  p.total ? Math.round((p.entregadas * 100) / p.total) : 0;

/** Clase del estado para la grilla (estilos de ESTILOS_GRILLA). */
export const claseEstado = (estado: string): string =>
  estado === 'ENTREGADO' ? 'activo' : estado === 'NO_ENTREGADO' ? 'peligro' : 'alerta';

/** Texto de un cargo en la lista del grupo: 'AUXILIAR (2 empleados) — en Operativos'. */
export function textoCargo(
  c: { cargo: string; empleados: number; fk_grupo: number | null; grupo: string | null },
  grupoEditado: number | null,
): string {
  const otro = c.fk_grupo !== null && c.fk_grupo !== grupoEditado;
  return (
    `${c.cargo} (${c.empleados} empleado${c.empleados === 1 ? '' : 's'})` +
    (otro ? ` — en ${c.grupo ?? 'otro grupo'}` : '')
  );
}

/** Aviso de los cargos con empleados que no tienen grupo (null si no hay). */
export function avisoCargosSinGrupo(
  cargos: ReadonlyArray<{ cargo: string; empleados: number; fk_grupo: number | null }>,
): string | null {
  const sin = cargos.filter((c) => c.fk_grupo === null && c.empleados > 0);
  if (!sin.length) return null;
  const lista = sin.map((c) => `${c.cargo === '' ? '(Sin cargo)' : c.cargo} (${c.empleados})`);
  return (
    `${sin.length}` +
    (sin.length === 1 ? ' cargo con empleados no tiene' : ' cargos con empleados no tienen') +
    ` grupo de dotación: ${lista.join(', ')}`
  );
}

/** Lee un archivo como base64 (sin el prefijo data:…;base64,). */
export function leerBase64(archivo: Blob): Promise<string> {
  return new Promise((resolver, fallar) => {
    const lector = new FileReader();
    lector.onload = () => resolver(String(lector.result).split(',')[1] ?? '');
    lector.onerror = () => fallar(new Error('No se pudo leer el archivo.'));
    lector.readAsDataURL(archivo);
  });
}
