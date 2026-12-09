import type { TipoColumna } from './informes-def';

const numero = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 4 });
const entero = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 });
const pesosEnteros = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  maximumFractionDigits: 0,
});
const pesosCentavos = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const porcentaje = new Intl.NumberFormat('es-CO', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Fecha 'YYYY-MM-DD…' → 'DD/MM/YYYY' (sin pasar por Date: sin corrimientos de zona). */
export function fechaCorta(v: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : v;
}

/** Texto de una celda según el tipo de la columna. Vacío para null. */
export function formatear(tipo: TipoColumna, v: unknown): string {
  if (v === null || v === undefined || v === '') return '';
  switch (tipo) {
    case 'moneda': {
      // Sin centavos se omiten; con centavos, siempre dos cifras ($ 1.234,50, no $ 1.234,5).
      const n = Number(v);
      if (!Number.isFinite(n)) return String(v);
      return (Number.isInteger(Math.round(n * 100) / 100) ? pesosEnteros : pesosCentavos).format(n);
    }
    case 'anio':
      return String(v);
    case 'numero': {
      const n = Number(v);
      return Number.isFinite(n) ? numero.format(n) : String(v);
    }
    case 'entero': {
      const n = Number(v);
      return Number.isFinite(n) ? entero.format(n) : String(v);
    }
    case 'porcentaje': {
      const n = Number(v);
      return Number.isFinite(n) ? `${porcentaje.format(n)} %` : String(v);
    }
    case 'fecha':
      return fechaCorta(String(v));
    case 'siNo':
      return v === true || v === 1 || v === '1' ? 'Sí' : 'No';
    default:
      return String(v);
  }
}

/** Valor para exportar: números como número (Excel suma), lo demás como se ve. */
export function exportable(tipo: TipoColumna, v: unknown): unknown {
  if (v === null || v === undefined || v === '') return '';
  if (
    tipo === 'moneda' ||
    tipo === 'numero' ||
    tipo === 'entero' ||
    tipo === 'anio' ||
    tipo === 'porcentaje'
  ) {
    const n = Number(v);
    return Number.isFinite(n) ? n : v;
  }
  return formatear(tipo, v);
}

/** Columna alineada a la derecha. */
export function aLaDerecha(tipo: TipoColumna): boolean {
  return (
    tipo === 'moneda' ||
    tipo === 'numero' ||
    tipo === 'entero' ||
    tipo === 'anio' ||
    tipo === 'porcentaje' ||
    tipo === 'fecha'
  );
}

/** Negativo (para pintarlo en rojo). */
export function negativo(tipo: TipoColumna, v: unknown): boolean {
  return (tipo === 'moneda' || tipo === 'porcentaje' || tipo === 'numero') && Number(v) < 0;
}

/** Hoy en hora local 'YYYY-MM-DD'. */
export function hoy(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Primer día del mes actual 'YYYY-MM-01'. */
export function inicioMes(): string {
  return `${hoy().slice(0, 8)}01`;
}

/** 1 de enero del año actual. */
export function inicioAnio(): string {
  return `${hoy().slice(0, 4)}-01-01`;
}

export const MESES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];
