import { type FiltroColumna, OPERADORES } from '../../nucleo/grilla/filtros';
import type { OpcionFiltro } from '../../nucleo/grilla/filtro-columna';
import { fechaCorta, formatear } from './formato-informe';
import type { ColumnaInforme, OpcionParametro, ParametroInforme } from './informes-def';

/**
 * "Etiqueta: valor" de cada parámetro con valor, como se ve en pantalla (fechas dd/mm/aaaa, el
 * texto de la opción elegida, las opciones de una lista separadas por coma).
 */
export function condicionesParametros(
  parametros: ParametroInforme[],
  valores: Record<string, unknown>,
  opciones: (p: ParametroInforme) => OpcionParametro[],
  textoBusqueda: Record<string, string>,
): string[] {
  const salida: string[] = [];
  for (const p of parametros) {
    const v = valores[p.clave];
    if (v === null || v === undefined || v === '' || v === false) continue;
    if (Array.isArray(v) && v.length === 0) continue;
    const texto = (x: unknown) => opciones(p).find((o) => o.valor === x)?.texto ?? String(x);
    let valor: string;
    switch (p.tipo) {
      case 'fecha':
        valor = fechaCorta(String(v));
        break;
      case 'opcion':
        valor = texto(v);
        break;
      case 'varias':
        valor = (v as unknown[]).map(texto).join(', ');
        break;
      case 'busqueda':
        valor = textoBusqueda[p.clave] || (Array.isArray(v) ? v.join(', ') : String(v));
        break;
      case 'siNo':
        valor = 'Sí';
        break;
      default:
        valor = String(v);
    }
    salida.push(p.tipo === 'siNo' ? p.etiqueta : `${p.etiqueta}: ${valor}`);
  }
  return salida;
}

/** Un filtro de columna en palabras: «Producto contiene "arroz"», «Fecha del 01/12 al 08/12». */
export function describirFiltro(
  col: ColumnaInforme,
  f: FiltroColumna,
  opciones: OpcionFiltro[] = [],
): string {
  const t = col.titulo;
  switch (f.tipo) {
    case 'texto': {
      const op = OPERADORES.texto.find((o) => o.id === f.operador)?.texto.toLowerCase() ?? '';
      return `${t} ${op} "${f.valor}"`;
    }
    case 'numero': {
      const v = (n: number) => formatear(col.tipo, n);
      if (f.operador === 'entre')
        return f.hasta === undefined ? `${t} ≥ ${v(f.valor)}` : `${t} entre ${v(f.valor)} y ${v(f.hasta)}`;
      const op = OPERADORES.numero.find((o) => o.id === f.operador)?.simbolo ?? '=';
      return `${t} ${op} ${v(f.valor)}`;
    }
    case 'fecha':
      if (f.desde && f.hasta) return `${t} del ${fechaCorta(f.desde)} al ${fechaCorta(f.hasta)}`;
      return f.desde ? `${t} desde ${fechaCorta(f.desde)}` : `${t} hasta ${fechaCorta(f.hasta ?? '')}`;
    case 'lista': {
      const texto = (x: string) => opciones.find((o) => String(o.valor) === x)?.texto ?? x;
      return `${t}: ${f.valores.map(texto).join(', ')}`;
    }
  }
}

/** El texto hasta `max` caracteres (con «…» si se corta): los límites del PDF en el servidor. */
export function corto(texto: string, max: number): string {
  return texto.length <= max ? texto : `${texto.slice(0, max - 1)}…`;
}
