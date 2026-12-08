import { signal } from '@angular/core';

/** Tipo de dato de una columna: define el control de su filtro. */
export type TipoFiltro = 'texto' | 'numero' | 'fecha' | 'lista';

export type OperadorFiltro =
  | 'contiene'
  | 'empiezaCon'
  | 'terminaCon'
  | 'igual'
  | 'distinto'
  | 'mayor'
  | 'mayorIgual'
  | 'menor'
  | 'menorIgual'
  | 'entre';

/** Filtro de una columna. Fechas como 'YYYY-MM-DD'. */
export type FiltroColumna =
  | { tipo: 'texto'; operador: OperadorFiltro; valor: string }
  | { tipo: 'numero'; operador: OperadorFiltro; valor: number; hasta?: number }
  | { tipo: 'fecha'; desde: string | null; hasta: string | null }
  | { tipo: 'lista'; valores: string[] };

/** Operador que ofrece un tipo: ícono de Material Symbols (o símbolo) y texto. */
export interface OpcionOperador {
  id: OperadorFiltro;
  /** Ícono de Material Symbols; si no hay, se muestra `simbolo`. */
  icono?: string;
  simbolo: string;
  texto: string;
}

/** Operadores que ofrece cada tipo (como la grilla de integros). */
export const OPERADORES: Record<'texto' | 'numero', OpcionOperador[]> = {
  texto: [
    { id: 'contiene', icono: 'search', simbolo: '∗', texto: 'Contiene' },
    { id: 'empiezaCon', icono: 'format_indent_increase', simbolo: 'a…', texto: 'Empieza con' },
    { id: 'terminaCon', icono: 'format_indent_decrease', simbolo: '…a', texto: 'Termina con' },
    { id: 'igual', simbolo: '=', texto: 'Igual' },
    { id: 'distinto', simbolo: '≠', texto: 'No igual' },
  ],
  numero: [
    { id: 'igual', simbolo: '=', texto: 'Igual' },
    { id: 'distinto', simbolo: '≠', texto: 'Diferente de' },
    { id: 'mayor', simbolo: '>', texto: 'Mayor que' },
    { id: 'menor', simbolo: '<', texto: 'Menor que' },
    { id: 'mayorIgual', simbolo: '≥', texto: 'Mayor o igual' },
    { id: 'menorIgual', simbolo: '≤', texto: 'Menor o igual' },
    { id: 'entre', simbolo: '↔', texto: 'Entre' },
  ],
};

/** Filtro en el formato de las API de listados (operador de la API, valores unidos con O). */
export interface FiltroApi {
  campo: string;
  operador: Exclude<OperadorFiltro, 'entre'>;
  valores: Array<string | number>;
}

/**
 * Separadores del "contiene" de texto, como en Dolibarr (`where_syncfusion.lib.php`): `y`
 * (SEPARADOR_BUSQUEDA, por defecto "/") exige todas las partes en cualquier orden y `o`
 * (SEPARADOR_BUSQUEDA_O, por defecto ";") acepta cualquiera de las opciones. Primero se parte por
 * O y cada opción por Y: "arroz ; pasta/500" = los arroces y las pastas de 500. Vacío = apagado.
 * Los pone la apariencia al cargar (constantes de la empresa).
 */
let separadores = { y: '/', o: ';' };

export function ponerSeparadoresBusqueda(s: { y: string; o: string }): void {
  separadores = { y: s.y, o: s.o };
}

/** Parte por `sep` (sin espacios alrededor ni partes vacías). Sin separador, el valor entero. */
function partir(valor: string, sep: string): string[] {
  if (sep === '' || !valor.includes(sep)) return [valor];
  const partes = valor
    .split(sep)
    .map((p) => p.trim())
    .filter((p) => p !== '');
  return partes.length ? partes : [valor];
}

/** Las opciones (O) de un "contiene", cada una con sus partes (Y). */
export function opcionesBusqueda(valor: string): string[][] {
  return partir(valor, separadores.o).map((o) => partir(o, separadores.y));
}

/** Filtros de la API (O dentro de cada uno, Y entre ellos) como máximo por "contiene". */
const MAX_FILTROS_CONTIENE = 20;

/**
 * "contiene" con separadores → filtros de la API, que unen valores con O y filtros con Y. Una O de
 * Y se reparte: (a) O (b Y c) = (a O b) Y (a O c), un filtro por cada forma de tomar una parte de
 * cada opción. Si salieran demasiados, se busca el texto tal cual.
 */
function contieneAApi(campo: string, valor: string): FiltroApi[] {
  const opciones = opcionesBusqueda(valor);
  let combinaciones: string[][] = [[]];
  for (const partes of opciones) {
    combinaciones = combinaciones.flatMap((c) => partes.map((p) => [...c, p]));
    if (combinaciones.length > MAX_FILTROS_CONTIENE)
      return [{ campo, operador: 'contiene', valores: [valor] }];
  }
  return combinaciones.map((c) => ({
    campo,
    operador: 'contiene' as const,
    valores: [...new Set(c)],
  }));
}

/**
 * Filtros de las columnas de una grilla. Cada columna tiene a lo sumo uno; se cumplen todos (Y).
 * La pantalla lee `filtros()` para pedir los datos (grillas del servidor) o filtrar en el
 * navegador (`cumple`).
 */
export class FiltrosGrilla {
  readonly filtros = signal<ReadonlyMap<string, FiltroColumna>>(new Map());

  de(campo: string): FiltroColumna | undefined {
    return this.filtros().get(campo);
  }

  poner(campo: string, filtro: FiltroColumna | null): void {
    const nuevo = new Map(this.filtros());
    if (filtro && !esVacio(filtro)) nuevo.set(campo, filtro);
    else nuevo.delete(campo);
    this.filtros.set(nuevo);
  }

  limpiar(): void {
    if (this.filtros().size > 0) this.filtros.set(new Map());
  }

  /**
   * Para las API de listados: "entre" y los rangos de fecha son dos filtros (≥ y ≤); "contiene"
   * con separadores, los filtros que exige (ver `contieneAApi`).
   */
  aApi(): FiltroApi[] {
    const r: FiltroApi[] = [];
    for (const [campo, f] of this.filtros()) {
      switch (f.tipo) {
        case 'texto':
          if (f.operador === 'contiene') r.push(...contieneAApi(campo, f.valor));
          else
            r.push({
              campo,
              operador: f.operador === 'entre' ? 'igual' : f.operador,
              valores: [f.valor],
            });
          break;
        case 'numero':
          if (f.operador === 'entre') {
            r.push({ campo, operador: 'mayorIgual', valores: [f.valor] });
            if (f.hasta !== undefined)
              r.push({ campo, operador: 'menorIgual', valores: [f.hasta] });
          } else {
            r.push({ campo, operador: f.operador, valores: [f.valor] });
          }
          break;
        case 'fecha':
          if (f.desde) r.push({ campo, operador: 'mayorIgual', valores: [f.desde] });
          if (f.hasta) r.push({ campo, operador: 'menorIgual', valores: [f.hasta] });
          break;
        case 'lista':
          r.push({ campo, operador: 'igual', valores: f.valores });
          break;
      }
    }
    return r;
  }

  /** ¿La fila cumple todos los filtros? (grillas que filtran en el navegador). */
  cumple(fila: Record<string, unknown>): boolean {
    for (const [campo, f] of this.filtros()) {
      if (!cumple(fila[campo], f)) return false;
    }
    return true;
  }
}

export function esVacio(f: FiltroColumna): boolean {
  switch (f.tipo) {
    case 'texto':
      return f.valor.trim() === '';
    case 'numero':
      return !Number.isFinite(f.valor) || (f.operador === 'entre' && !Number.isFinite(f.hasta));
    case 'fecha':
      return !f.desde && !f.hasta;
    case 'lista':
      return f.valores.length === 0;
  }
}

const normalizar = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** Comparación de un valor con un filtro (texto sin tildes ni mayúsculas; fechas por día). */
export function cumple(valor: unknown, f: FiltroColumna): boolean {
  switch (f.tipo) {
    case 'texto': {
      const v = normalizar(valor === null || valor === undefined ? '' : String(valor as string));
      const b = normalizar(f.valor);
      switch (f.operador) {
        case 'contiene':
          // Con separadores: alguna opción con todas sus partes.
          return opcionesBusqueda(f.valor).some((partes) =>
            partes.every((p) => v.includes(normalizar(p))),
          );
        case 'empiezaCon':
          return v.startsWith(b);
        case 'terminaCon':
          return v.endsWith(b);
        case 'igual':
          return v === b;
        case 'distinto':
          return v !== b;
        default:
          return true;
      }
    }
    case 'numero': {
      if (valor === null || valor === undefined || valor === '') return false;
      const v = Number(valor);
      switch (f.operador) {
        case 'igual':
          return v === f.valor;
        case 'distinto':
          return v !== f.valor;
        case 'mayor':
          return v > f.valor;
        case 'mayorIgual':
          return v >= f.valor;
        case 'menor':
          return v < f.valor;
        case 'menorIgual':
          return v <= f.valor;
        case 'entre':
          return v >= f.valor && (f.hasta === undefined || v <= f.hasta);
        default:
          return true;
      }
    }
    case 'fecha': {
      const dia = typeof valor === 'string' ? valor.slice(0, 10) : '';
      if (!dia) return false;
      return (!f.desde || dia >= f.desde) && (!f.hasta || dia <= f.hasta);
    }
    case 'lista':
      return f.valores.includes(String(valor as string));
  }
}
