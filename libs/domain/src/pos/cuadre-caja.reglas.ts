import { Decimal, phpNumberFormat } from '@erp/shared';

/**
 * Cuadre de caja de una sesión del POS (guardarCuadre, cerrarCuadre y abrirCuadre de CierresApi en
 * integrospos): lo que el cajero entregó por cada medio de pago, guardado en
 * integrospos_terminal_aperturacierre.cuadre (JSON [{id, label, valor}]) con su total en
 * monto_contado_cajero y el efectivo en efectivo_entregado. Aquí solo lo puro: validar lo que llega,
 * armar el JSON, el estado para el historial (integrospos_cuadre_log) y la foto de la auditoría
 * global (integrosPosVariosFotoSesion + integrosAuditoriaDiff).
 */

/** Un medio del cuadre: id de la cuenta bancaria (llx_bank_account), su nombre y el valor. */
export interface ItemCuadre {
  id: number;
  label: string;
  /** Texto decimal exacto ('12000000', '15000.5'). */
  valor: string;
}

/** Estado del cuadre de la sesión como está en la base (montos como texto decimal). */
export interface EstadoCuadre {
  /** Texto de la columna JSON cuadre (null si no tiene). */
  cuadreJson: string | null;
  contado: string | null;
  efectivo: string | null;
  /** cuadre_estado: 1 cerrado, 0 abierto. */
  cerrado: boolean;
}

/** Lo que se escribe al guardar: JSON (null si no hay medios), total y efectivo. */
export interface CuadreNuevo {
  cuadreJson: string | null;
  total: string;
  efectivo: string | null;
}

export interface CambioAuditoriaCuadre {
  campo: string;
  etiqueta: string;
  antes: string;
  despues: string;
}

/** Una cuenta bancaria (medio de pago) que puede ir en el cuadre. */
export interface MedioCuadre {
  id: number;
  nombre: string;
}

/** El cuadre lo lee integros como JSON: el valor va como número JSON, escrito desde el decimal. */
const MAX_MEDIOS = 60;
/** DECIMAL(15,2) de monto_contado_cajero: 13 dígitos enteros. */
const MAXIMO = Decimal.desdeTexto('9999999999999.99');
const VALOR = /^\d{1,13}(\.\d{1,2})?$/;

export class ErrorCuadre extends Error {}

/**
 * Valida el cuerpo { cuadre: [{ id, valor }] } de la pantalla y arma los medios con el nombre de la
 * cuenta en la base.
 *
 * Corrige integros: el nombre (que decide cuál es el efectivo) lo mandaba la pantalla; aquí sale
 * de la cuenta. Rechaza cuentas que no existen, medios repetidos (la foto de la auditoría los
 * pisaba), valores negativos, con más de dos decimales o fuera de la columna. Los valores en cero
 * no se guardan, como hacía la pantalla de integros.
 */
export function validarCuadre(cuerpo: unknown, medios: MedioCuadre[]): ItemCuadre[] {
  const lista = (cuerpo as { cuadre?: unknown } | null)?.cuadre;
  if (!Array.isArray(lista)) throw new ErrorCuadre('Envíe el cuadre como una lista de medios.');
  if (lista.length > MAX_MEDIOS) throw new ErrorCuadre('El cuadre tiene demasiados medios.');
  const nombres = new Map(medios.map((m) => [m.id, m.nombre]));
  const vistos = new Set<number>();
  const items: ItemCuadre[] = [];
  let total = Decimal.CERO;
  for (const x of lista as unknown[]) {
    const o = (x ?? {}) as { id?: unknown; valor?: unknown };
    const id = typeof o.id === 'string' && /^\d+$/.test(o.id) ? Number(o.id) : o.id;
    if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) {
      throw new ErrorCuadre('Cada medio del cuadre necesita su cuenta.');
    }
    const nombre = nombres.get(id);
    if (nombre === undefined) throw new ErrorCuadre(`La cuenta ${id} no existe.`);
    const texto =
      typeof o.valor === 'number' && Number.isFinite(o.valor)
        ? String(o.valor)
        : typeof o.valor === 'string'
          ? o.valor.trim()
          : '';
    if (!VALOR.test(texto)) {
      throw new ErrorCuadre(
        `El valor de ${nombre} no es válido: use un número positivo con hasta dos decimales.`,
      );
    }
    const valor = Decimal.desdeTexto(texto);
    if (valor.toString() === '0') continue;
    if (vistos.has(id)) throw new ErrorCuadre(`${nombre} está dos veces en el cuadre.`);
    vistos.add(id);
    total = total.sumar(valor);
    items.push({ id, label: nombre, valor: valor.toString() });
  }
  if (total.mayorQue(MAXIMO)) throw new ErrorCuadre('El total del cuadre es demasiado grande.');
  return items;
}

/** stripos($label, 'efec') de integros: el primer medio con «efec» en el nombre es el efectivo. */
const esEfectivo = (label: string) => label.toLowerCase().includes('efec');

/** JSON, total y efectivo a guardar (guardarCuadre: sin medios, cuadre NULL y total 0). */
export function cuadreNuevo(items: ItemCuadre[]): CuadreNuevo {
  let total = Decimal.CERO;
  let efectivo: string | null = null;
  for (const i of items) {
    total = total.sumar(Decimal.desdeTexto(i.valor));
    if (efectivo === null && esEfectivo(i.label)) efectivo = i.valor;
  }
  return {
    cuadreJson: items.length === 0 ? null : jsonItems(items),
    total: total.toString(),
    efectivo,
  };
}

const jsonItems = (items: ItemCuadre[]) =>
  `[${items.map((i) => `{"id":${i.id},"label":${JSON.stringify(i.label)},"valor":${i.valor}}`).join(',')}]`;

/** Lista del JSON guardado (json_decode(...) ?: []); lo que no es lista, vacía. */
function decodificar(json: string | null): unknown[] {
  if (!json) return [];
  try {
    const v = JSON.parse(json) as unknown;
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/** Medios del cuadre guardado, para la pantalla (lo que no tiene forma de medio se omite). */
export function itemsGuardados(json: string | null): ItemCuadre[] {
  const r: ItemCuadre[] = [];
  for (const x of decodificar(json)) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    r.push({
      id: Number(o.id ?? 0),
      label: typeof o.label === 'string' ? o.label : '',
      valor: Decimal.desdeValorPhp(o.valor ?? 0).toString(),
    });
  }
  return r;
}

/** Número JSON desde un decimal de la base ('27000000.00' → 27000000), o null. */
const numeroJson = (v: string | null) => (v === null ? 'null' : Decimal.desdeTexto(v).toString());

/**
 * El estado del cuadre como lo guarda integros en integrospos_cuadre_log (_snapshotCuadre): el
 * cuadre, el contado y el efectivo, y cuadre_estado solo en cerrar y abrir.
 */
export function estadoParaHistorial(e: EstadoCuadre, conEstado: boolean): string {
  const cuadre = decodificar(e.cuadreJson).length === 0 ? '[]' : (e.cuadreJson as string);
  return (
    `{"cuadre":${cuadre},"monto_contado_cajero":${numeroJson(e.contado)},` +
    `"efectivo_entregado":${numeroJson(e.efectivo)}` +
    `${conEstado ? `,"cuadre_estado":${e.cerrado ? 1 : 0}` : ''}}`
  );
}

/** Forma comparable del cuadre (sin el estado): guardar sin cambios no deja historial. */
export function mismoCuadre(a: EstadoCuadre, b: EstadoCuadre): boolean {
  const clave = (e: EstadoCuadre) =>
    JSON.stringify([
      itemsGuardados(e.cuadreJson).map((i) => [i.id, i.label, i.valor]),
      e.contado === null ? null : Decimal.desdeTexto(e.contado).toString(),
      e.efectivo === null ? null : Decimal.desdeTexto(e.efectivo).toString(),
    ]);
  return clave(a) === clave(b);
}

/** integrosPosVariosDinero: «$ 1.234.567», con dos decimales solo si los tiene. */
export function dineroAuditoria(v: string | number | null): string {
  if (v === null || v === '') return '';
  const n = typeof v === 'number' ? v : Decimal.desdeValorPhp(v).aNumero();
  const dec = Math.abs(n - Math.round(n)) > 0.0001 ? 2 : 0;
  return `$ ${phpNumberFormat(n, dec, ',', '.')}`;
}

type Foto = Map<string, { etiqueta: string; valor: string }>;

/**
 * Lo que cambia el cuadre en la foto de la caja de integros (integrosPosVariosFotoSesion), en su
 * mismo orden: el contado, el efectivo, un campo por medio del cuadre y su estado. El resto de la
 * foto (fechas, cajero, observaciones…) no cambia al cuadrar y no sale en el diff.
 */
export function fotoCuadre(e: EstadoCuadre): Foto {
  const f: Foto = new Map();
  const poner = (campo: string, etiqueta: string, valor: string) =>
    f.set(campo, { etiqueta, valor: valor.trim() });
  poner('monto_contado_cajero', 'Monto contado por el cajero', dineroAuditoria(e.contado));
  poner('efectivo_entregado', 'Efectivo entregado', dineroAuditoria(e.efectivo));
  decodificar(e.cuadreJson).forEach((x, i) => {
    if (!x || typeof x !== 'object' || Array.isArray(x)) return;
    const o = x as Record<string, unknown>;
    // PHP: $item['id'] (número o texto) o el índice si no tiene.
    const id = typeof o.id === 'number' || typeof o.id === 'string' ? `${o.id}` : `${i}`;
    const clave = `cuadre_${id}`;
    const etiqueta = `Cuadre: ${typeof o.label === 'string' ? o.label : clave}`;
    poner(clave, etiqueta, dineroAuditoria(o.valor === undefined ? 0 : textoValor(o.valor)));
  });
  poner('cuadre_estado', 'Cuadre', e.cerrado ? 'Cerrado' : 'Abierto');
  return f;
}

const textoValor = (v: unknown): string | number =>
  typeof v === 'number' || typeof v === 'string' ? v : Decimal.desdeValorPhp(v).toString();

/** integrosAuditoriaDiff: los campos de antes (en su orden) y luego los nuevos de después. */
export function diffAuditoria(antes: Foto, despues: Foto): CambioAuditoriaCuadre[] {
  const cambios: CambioAuditoriaCuadre[] = [];
  for (const campo of new Set([...antes.keys(), ...despues.keys()])) {
    const a = antes.get(campo)?.valor ?? '';
    const d = despues.get(campo)?.valor ?? '';
    if (a === d) continue;
    const etiqueta = (despues.get(campo) ?? antes.get(campo))!.etiqueta;
    cambios.push({ campo, etiqueta, antes: a, despues: d });
  }
  return cambios;
}
