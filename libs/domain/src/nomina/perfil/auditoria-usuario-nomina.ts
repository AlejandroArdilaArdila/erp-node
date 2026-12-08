/**
 * Auditoría de las pestañas "Perfil de Nómina" y "RRHH y Banco" del usuario, como la de integros
 * (custom/integros/lib/usuario_tabs_cambios.lib.php, casos 'nomina' y 'banco', con el motor de
 * auditoria_tabs.lib.php): una foto de la pestaña antes y otra después, y lo que cambió en
 * llx_integros_auditoria_cambios (módulo 'usuarios') ligado a un evento AC_USER_MODIFY de la agenda
 * ("Usuario <login> modificado (<pestaña>)"). Aquí solo lo que no toca la base.
 */

import { dolStringNoHtmlTag } from '@erp/dolibarr';

export type FotoPestana = Map<string, { etiqueta: string; valor: string }>;

export interface CambioAuditoria {
  campo: string;
  etiqueta: string;
  antes: string;
  despues: string;
}

/** Pestaña auditada: código de integros, página (card) y nombre que ve el usuario. */
export type PestanaNomina = 'nomina' | 'banco';
export const PESTANAS: Record<PestanaNomina, { card: string; etiqueta: string }> = {
  nomina: { card: '/custom/nomina/admin/perfil_nomina.php', etiqueta: 'Perfil de Nómina' },
  banco: { card: '/custom/nomina/admin/user_bank.php', etiqueta: 'RRHH y Banco' },
};

/** Definición de un campo adicional (llx_extrafields), en el orden de `pos`. */
export interface DefinicionExtra {
  nombre: string;
  etiqueta: string;
  tipo: string;
  /** list = 0: Dolibarr no lo muestra (showOutputField devuelve '') y queda el valor guardado. */
  visible: boolean;
  calculado: boolean;
  /** Opciones de los campos 'select' (clave → texto). */
  opciones: Record<string, string>;
  /** "tabla:etiqueta:clave[::filtro]" de los campos 'sellist'. */
  lista: string | null;
}

/** Fila de *_extrafields: columna → valor guardado, y el texto de las listas sellist visibles. */
export interface FilaExtra {
  valores: Record<string, string | null>;
  etiquetas: Record<string, string>;
}

export interface DatosFotoNomina {
  salario: string | null;
  fechaIngreso: string | null;
  fechaRetiro: string | null;
  estadoNomina: string | null;
  extras: FilaExtra | null;
  /** null = la tabla no existe en esta instalación. */
  libranzas: Array<{
    id: number;
    valor: string | null;
    cuotas: string | null;
    cuotasPagadas: string | null;
    descripcion: string | null;
    status: string | null;
    tercero: string | null;
  }> | null;
  liquidaciones: Array<{
    id: number;
    ref: string | null;
    periodoInicio: string | null;
    periodoFin: string | null;
    totalNeto: string | null;
  }> | null;
  jornada: Array<{
    activa: string | null;
    idSegmento: number | null;
    dia: string | null;
    inicio: string | null;
    fin: string | null;
  }> | null;
}

export interface DatosFotoBanco {
  cuentas: Array<{
    id: number;
    banco: string | null;
    numero: string | null;
    etiqueta: string | null;
    predeterminada: boolean;
    titular: string | null;
    iban: string | null;
    bic: string | null;
    extras: FilaExtra | null;
  }>;
}

const esNumerico = (v: string) => /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?\s*$/.test(v);

/** integrosAuditoriaNumero: (string) (float) $v de PHP (precisión 14, sin ceros de sobra). */
export function numeroAuditoria(v: string | null | undefined): string {
  if (v === null || v === undefined || v === '') return '';
  const x = Number(v);
  if (!Number.isFinite(x)) return String(v);
  if (x === 0) return '0';
  const [m = '', e = '0'] = x.toExponential(13).split('e');
  const exp = Number(e);
  if (exp < -4 || exp >= 14) {
    const mant = m.replace(/0+$/, '').replace(/\.$/, '.0');
    return `${mant}E${exp < 0 ? '-' : '+'}${Math.abs(exp)}`;
  }
  const s = x.toPrecision(14);
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}

/** Miles con punto y decimales con coma; `minimo` decimales, sin ceros de sobra más allá. */
function formatoPeso(v: string, minimo: number): string {
  const x = Number(v);
  if (!Number.isFinite(x)) return v;
  const [e = '0', d = ''] = Math.abs(x).toFixed(8).split('.');
  const dec = d.replace(/0+$/, '').padEnd(minimo, '0');
  return `${x < 0 ? '-' : ''}${e.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}${dec ? `,${dec}` : ''}`;
}

/** integrosAuditoriaDinero (price con es_CO): 1.500.000,00 ('' si no hay). */
export function dineroAuditoria(v: string | null | undefined): string {
  if (v === null || v === undefined || v === '') return '';
  return formatoPeso(v, 2);
}

/** El $fecha de integrosUsuarioTabsFoto: los 10 primeros caracteres ('' si vacía o 0000-…). */
const fechaCorta = (v: string | null) =>
  v === null || v === '' || v.startsWith('0000') ? '' : v.slice(0, 10);

/** dol_print_date(…, 'day') de una fecha AAAA-MM-DD: DD/MM/AAAA. */
function fechaDia(v: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/** dol_trunc($s, $n): los primeros n caracteres y "…" si sobran más de uno. */
const recortar = (s: string, n: number) =>
  [...s].length > n + 1 ? `${[...s].slice(0, n).join('')}…` : s;

const ETIQUETAS_COLUMNA: Record<string, string> = {
  alias: 'Alias',
  dni: 'Documento',
  address2: 'Dirección 2',
  vat_number: 'NIT / IVA',
  company: 'Empresa',
  other: 'Otros datos',
  prestashop_address_id: 'ID dirección PrestaShop',
  prestashop_customer_id: 'ID cliente PrestaShop',
};
/** integrosAuditoriaEtiquetaColumna: columnas sin campo adicional registrado. */
const etiquetaColumna = (c: string) =>
  ETIQUETAS_COLUMNA[c] ?? c.charAt(0).toUpperCase() + c.slice(1).replace(/_/g, ' ');

/** ExtraFields::showOutputField como lo deja integrosAuditoriaFotoExtras. */
function valorExtra(d: DefinicionExtra, v: string, etiquetaLista: string | undefined): string {
  let texto = '';
  if (d.visible) {
    switch (d.tipo) {
      case 'date':
        texto = fechaDia(v);
        break;
      case 'double':
        // !empty('0.00') es cierto en PHP: solo '0' se salta price().
        texto = v !== '0' ? formatoPeso(v, 0) : v;
        break;
      case 'boolean':
        texto = ''; // una casilla de verificación: sin texto
        break;
      case 'select': {
        const o = d.opciones[v] ?? '';
        texto = o.includes('|') ? o.slice(0, o.indexOf('|')) : o;
        break;
      }
      case 'sellist':
        texto = etiquetaLista ?? '';
        break;
      default:
        texto = v;
    }
  }
  texto = dolStringNoHtmlTag(texto);
  if (texto === '') texto = v;
  if (esNumerico(texto)) texto = Number(texto) === 0 ? '' : numeroAuditoria(texto);
  return texto;
}

function poner(f: FotoPestana, campo: string, etiqueta: string, valor: string | null | undefined) {
  f.set(campo, { etiqueta, valor: (valor ?? '').trim() });
}

/** integrosAuditoriaFotoExtras. */
function fotoExtras(
  f: FotoPestana,
  definiciones: DefinicionExtra[],
  fila: FilaExtra | null,
  prefijoCampo: string,
  prefijoEtiqueta = '',
) {
  const definidas = new Set<string>();
  for (const d of definiciones) {
    definidas.add(d.nombre);
    if (d.tipo === 'separate' || d.calculado) continue;
    const v = fila?.valores[d.nombre] ?? null;
    const texto = v === null || v === '' ? '' : valorExtra(d, v, fila?.etiquetas[d.nombre]);
    poner(f, `${prefijoCampo}${d.nombre}`, `${prefijoEtiqueta}${d.etiqueta}`, texto);
  }
  for (const [campo, v] of Object.entries(fila?.valores ?? {})) {
    if (definidas.has(campo) || ['rowid', 'tms', 'fk_object', 'import_key'].includes(campo))
      continue;
    poner(f, `${prefijoCampo}${campo}`, `${prefijoEtiqueta}${etiquetaColumna(campo)}`, v ?? '');
  }
}

const DIAS: Record<string, string> = {
  '1': 'lunes',
  '2': 'martes',
  '3': 'miércoles',
  '4': 'jueves',
  '5': 'viernes',
  '6': 'sábado',
  '0': 'domingo',
  '7': 'domingo',
};
const siNo = (v: string | null) => (Number(v ?? 0) ? 'Sí' : 'No');
/** Verdad de PHP para un texto: ni null, ni '', ni '0'. */
const lleno = (v: string | null | undefined): v is string => !!v && v !== '0';

/** integrosUsuarioTabsFoto($id, 'nomina'): vacía si el usuario no existe. */
export function fotoNomina(d: DatosFotoNomina | null, extras: DefinicionExtra[]): FotoPestana {
  const f: FotoPestana = new Map();
  if (!d) return f;
  poner(f, 'salary', 'Salario', dineroAuditoria(d.salario));
  poner(f, 'dateemployment', 'Fecha de ingreso', fechaCorta(d.fechaIngreso));
  poner(f, 'dateemploymentend', 'Fecha de retiro', fechaCorta(d.fechaRetiro));
  poner(f, 'estado_nomina', 'Estado de nómina', d.estadoNomina);
  fotoExtras(f, extras, d.extras, 'options_');
  for (const l of d.libranzas ?? []) {
    poner(
      f,
      `libranza_${l.id}`,
      `Libranza #${l.id}`,
      `${dineroAuditoria(l.valor)} en ${l.cuotas ?? ''} cuotas (${l.cuotasPagadas ?? ''} pagadas)` +
        `${lleno(l.tercero) ? ` - ${l.tercero}` : ''}${lleno(l.descripcion) ? ` - ${l.descripcion}` : ''}` +
        `${Number(l.status ?? 0) ? '' : ' - anulada'}`,
    );
  }
  for (const o of d.liquidaciones ?? []) {
    poner(
      f,
      `liquidacion_${o.id}`,
      `Liquidación de nómina #${o.id}`,
      `${`${o.ref ?? ''} ${fechaCorta(o.periodoInicio)} a ${fechaCorta(o.periodoFin)}`.trim()} - neto ${dineroAuditoria(o.totalNeto)}`,
    );
  }
  for (const j of d.jornada ?? []) {
    poner(f, 'jornada_activa', 'Jornada laboral activa', siNo(j.activa));
    if (j.idSegmento) {
      poner(
        f,
        `jornada_seg_${j.idSegmento}`,
        `Jornada: ${DIAS[j.dia ?? ''] ?? j.dia ?? ''}`,
        `${(j.inicio ?? '').slice(0, 5)} a ${(j.fin ?? '').slice(0, 5)}`,
      );
    }
  }
  return f;
}

/** integrosUsuarioTabsFoto($id, 'banco'). */
export function fotoBanco(d: DatosFotoBanco | null, extras: DefinicionExtra[]): FotoPestana {
  const f: FotoPestana = new Map();
  if (!d) return f;
  for (const c of d.cuentas) {
    const pre = `Cuenta bancaria #${c.id} - `;
    poner(
      f,
      `rib_${c.id}`,
      `Cuenta bancaria #${c.id}`,
      `${`${c.banco ?? ''} ${c.numero ?? ''} ${c.etiqueta ?? ''}`.trim()}${c.predeterminada ? ' (principal)' : ''}`,
    );
    poner(f, `rib_${c.id}_proprio`, `${pre}Titular`, c.titular);
    poner(f, `rib_${c.id}_iban`, `${pre}IBAN`, c.iban);
    poner(f, `rib_${c.id}_bic`, `${pre}BIC`, c.bic);
    fotoExtras(f, extras, c.extras, `rib_${c.id}_options_`, pre);
  }
  return f;
}

/** integrosAuditoriaDiff: los campos con valor distinto, en el orden de las fotos. */
export function diferencias(antes: FotoPestana, despues: FotoPestana): CambioAuditoria[] {
  const cambios: CambioAuditoria[] = [];
  for (const campo of new Set([...antes.keys(), ...despues.keys()])) {
    const a = antes.get(campo)?.valor ?? '';
    const d = despues.get(campo)?.valor ?? '';
    if (a === d) continue;
    cambios.push({
      campo,
      etiqueta: despues.get(campo)?.etiqueta ?? antes.get(campo)?.etiqueta ?? campo,
      antes: a,
      despues: d,
    });
  }
  return cambios;
}

/**
 * Título y nota del evento "Usuario <login> modificado (<pestaña>)" (integrosAuditoriaTabsEvento).
 * Si la foto de antes estaba vacía (p. ej. la primera cuenta bancaria del usuario), integros dice
 * "creado".
 */
export function eventoAuditoria(
  usuario: { login: string; nombre: string },
  pestana: PestanaNomina,
  cambios: CambioAuditoria[],
  antesVacia = false,
): { titulo: string; nota: string } {
  const etiqueta = PESTANAS[pestana].etiqueta;
  const detalle = [
    `Usuario ${usuario.login}${lleno(usuario.nombre) ? ` - ${usuario.nombre}` : ''}`,
    `Pestaña: ${etiqueta}`,
    ...cambios.map(
      (c) =>
        `${c.etiqueta}: ${recortar(c.antes === '' ? '(vacío)' : c.antes, 80)} -> ${recortar(c.despues === '' ? '(vacío)' : c.despues, 80)}`,
    ),
  ];
  return {
    titulo: recortar(
      `Usuario ${usuario.login} ${antesVacia ? 'creado' : 'modificado'} (${etiqueta})`,
      250,
    ),
    nota: detalle.join('\n'),
  };
}
