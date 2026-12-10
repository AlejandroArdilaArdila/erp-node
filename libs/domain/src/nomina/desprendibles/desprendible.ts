import { Decimal } from '@erp/shared';
import { diasEntre, fechaMayor, fechaMenor, masDias } from '../comun/fechas.js';
import { texto } from '../comun/valores.js';
import { CATEGORIAS, DEFINICIONES } from '../recargos/tipos.js';

/**
 * Desprendible de pago (colilla) de un empleado en una nómina: getPdfPayroll de
 * liquidador.class.php y writeFilePayroll de pdf_generator_liquidador.modules.php. Aquí solo lo que
 * dice; las posiciones están en ./desprendible-pdf.
 */

type Fila = Record<string, unknown>;

/** Empleado excluido de la liquidación (llx_nomina_liquidador.status). */
export const ESTADO_EXCLUIDO = 3;
/** Nómina liquidada (llx_liquidaciones_totales.status): la única que se envía por correo. */
export const NOMINA_LIQUIDADA = 2;

/** Novedad (incapacidad, licencia o inasistencia) que toca el período. */
export interface NovedadDesprendible {
  tipo: 'incapacidad' | 'licencia' | 'inasistencia';
  /** Incapacidad: 1 = origen común. */
  origen: number | null;
  /** Licencia: c_licencias.label; inasistencia: concepto. */
  nombre: string | null;
  /** Días registrados en la novedad (dias / dias_tomados). */
  dias: number;
  inicio: string;
  /** Día de REGRESO (fechaFin, fecha_vuelta, fecha_fin): el último día ausente es el anterior. */
  regreso: string;
}

export interface DatosDesprendible {
  /** llx_nomina_liquidador.* */
  fila: Fila;
  empleado: { nombres: string; apellidos: string; cedula: string; salarioActual: unknown };
  novedades: NovedadDesprendible[];
  /** SUM(llx_libranzas_pagos.value) de la fila. */
  libranzas: unknown;
  /** Último registro de llx_deducciones_nomina de la fila. */
  deduccionesNomina: {
    sancionPublica: unknown;
    sancionPrivada: unknown;
    anticipos: unknown;
  } | null;
}

/** Lo que dice el desprendible (lo que se compara con el PDF de Dolibarr). */
export interface ContenidoDesprendible {
  id: number;
  ref: string;
  idUsuario: number;
  empleado: string;
  cedula: string;
  /** "dd-mm-aaaa  A  dd-mm-aaaa". */
  periodo: string;
  devengado: Array<[string, string]>;
  deducciones: Array<[string, string]>;
  totalDeducciones: string;
  /** null: la fila no trae intereses de cesantías. */
  interesesCesantias: string | null;
  totalNeto: string;
  /** null: sin novedades en el período. */
  observaciones: string | null;
}

const dec = (v: unknown) => (v instanceof Decimal ? v : Decimal.desdeValorPhp(v ?? 0));
const positivo = (v: Decimal) => v.mayorQue(Decimal.CERO);
const fechaDolibarr = (f: string, sep: string) =>
  `${f.slice(8, 10)}${sep}${f.slice(5, 7)}${sep}${f.slice(0, 4)}`;

/**
 * price() de Dolibarr en es_CO: miles con punto y coma decimal, con al menos `minimo` decimales
 * (min(MAIN_MAX_DECIMALS_UNIT, MAIN_MAX_DECIMALS_TOT)) y los que traiga el valor, hasta 8.
 */
export function precio(v: unknown, minimo = 2): string {
  const d = dec(v);
  const significativos = (d.absoluto().toString().split('.')[1] ?? '').length;
  const n = Math.min(Math.max(minimo, significativos), 8);
  const r = d.redondear(n);
  const [ent = '0', fr = ''] = r.absoluto().toString().split('.');
  const miles = ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const signo = Decimal.CERO.mayorQue(r) ? '-' : '';
  return `${signo}${miles}${n > 0 ? `,${fr.padEnd(n, '0')}` : ''}`;
}

/** Cantidad de días sin ceros de sobra ('15.00' → '15', '14.50' → '14.5'). */
const cantidad = (v: unknown) => dec(v).toString();

/**
 * Días de la novedad dentro del período. Si cae entera en el período, los días registrados; si lo
 * cruza, los días calendario que caen dentro. Corrige Dolibarr: sumaba los días completos de toda
 * novedad que tocara el período (también los de antes o después) y contaba la que terminaba
 * (regresaba) el primer día.
 */
export function diasEnPeriodo(n: NovedadDesprendible, inicio: string, fin: string): number {
  const ultimo = n.regreso > n.inicio ? masDias(n.regreso, -1) : n.inicio;
  if (n.inicio >= inicio && ultimo <= fin) return Math.max(n.dias, 0);
  const desde = fechaMayor(n.inicio, inicio);
  const hasta = fechaMenor(ultimo, fin);
  return hasta < desde ? 0 : diasEntre(desde, hasta) + 1;
}

function etiquetaNovedad(n: NovedadDesprendible): string {
  if (n.tipo === 'incapacidad') {
    return `Incapacidad (${n.origen === 1 ? 'Origen Común' : 'Origen Laboral'})`;
  }
  return n.nombre || (n.tipo === 'licencia' ? 'Licencia' : 'Inasistencia');
}

/** Días por novedad y el texto de observaciones ("Novedades del periodo: … | ….") */
export function novedadesDelPeriodo(
  novedades: readonly NovedadDesprendible[],
  inicio: string,
  fin: string,
): { dias: number; observaciones: string | null } {
  const orden = { incapacidad: 0, licencia: 1, inasistencia: 2 };
  const lineas: string[] = [];
  let dias = 0;
  const ordenadas = [...novedades].sort(
    (a, b) => orden[a.tipo] - orden[b.tipo] || a.inicio.localeCompare(b.inicio),
  );
  for (const n of ordenadas) {
    const d = diasEnPeriodo(n, inicio, fin);
    if (d <= 0) continue;
    dias += d;
    lineas.push(
      `${etiquetaNovedad(n)}: ${d} ${d === 1 ? 'día' : 'días'} (${fechaDolibarr(n.inicio, '/')} - ${fechaDolibarr(n.regreso, '/')})`,
    );
  }
  return {
    dias,
    observaciones: lineas.length > 0 ? `Novedades del periodo: ${lineas.join(' | ')}.` : null,
  };
}

/** Columnas de valor de las 7 categorías de horas extra y recargos (horas_extras_total). */
const COLUMNAS_HORAS_EXTRA = CATEGORIAS.map((c) => DEFINICIONES[c].columnaValor);

/**
 * Lo que dice el desprendible, en el orden del PDF de Dolibarr.
 *
 * Corrige Dolibarr:
 * - Salario básico: el `basico` guardado en la fila (el del período), no el salario actual del
 *   usuario (`u.salary`), que cambia con los aumentos; si la fila no lo trae, el actual.
 * - Intereses de cesantías: los de la fila (`intereses_cesantias`, ya sumados al neto al liquidar).
 *   Dolibarr leía llx_cesantias solo si el período empezaba el 16 de enero, por un `if` que asignaba
 *   TIPO_NOMINA en vez de compararlo, y el `=+` cambiaba el neto por el interés.
 */
export function armarDesprendible(d: DatosDesprendible, decimales = 2): ContenidoDesprendible {
  const f = d.fila;
  const p = (v: unknown) => precio(v, decimales);
  const inicio = (texto(f.periodo_inicio) ?? '').slice(0, 10);
  const fin = (texto(f.periodo_fin) ?? '').slice(0, 10);
  const basico = dec(f.basico);
  const salario = positivo(basico) ? basico : dec(d.empleado.salarioActual);
  const horasExtra = COLUMNAS_HORAS_EXTRA.reduce((s, c) => s.sumar(dec(f[c])), Decimal.CERO);
  const novedades = novedadesDelPeriodo(d.novedades, inicio, fin);

  const devengado: Array<[string, string]> = [
    ['Salario Basico Mensual', p(salario)],
    ['Días Trabajados', cantidad(f.dias_trabajados)],
  ];
  if (Math.trunc(dec(f.dias_vacaciones_cal).aNumero()) > 0) {
    devengado.push([
      'Vacaciones',
      `${Math.trunc(dec(f.dias_vacaciones_cal).aNumero())} (${Math.trunc(dec(f.dias_vacaciones).aNumero())} hábiles)`,
    ]);
    const descanso = Math.trunc(dec(f.dias_descanso_vacaciones).aNumero());
    if (descanso > 0) devengado.push(['Descanso remunerado en vacaciones', String(descanso)]);
  }
  if (novedades.dias > 0) devengado.push(['Días por novedad', String(novedades.dias)]);
  devengado.push(
    ['Salario devengado', p(f.salario_devengado)],
    ['Horas Extras Total', p(horasExtra)],
    ['Bonificaciones', p(f.bono)],
    ['Bonificación ocasional', p(f.bono_ocasional)],
    ['Subsidio de transporte', p(f.auxilio_transporte)],
  );

  const pesos = (v: unknown) => `$ ${p(v)}`;
  const deducciones: Array<[string, string]> = [
    ['Salud', pesos(f.salud)],
    ['Pensión', pesos(f.pension)],
    ['Fondo de solidaridad pensional', pesos(f.fondo_solidaridad)],
    ['Retención en la fuente', pesos(f.retencion)],
    ['Otras deducciones', pesos(f.otras_deducciones)],
  ];
  const dn = d.deduccionesNomina;
  const extra: Array<[string, Decimal]> = [
    ['Libranzas', dec(d.libranzas)],
    ['Deducción ocasional', dec(f.deduccion_ocasional)],
    ['Sanciones', dn ? dec(dn.sancionPublica).sumar(dec(dn.sancionPrivada)) : Decimal.CERO],
    ['Anticipos descontados', dn ? dec(dn.anticipos) : Decimal.CERO],
  ];
  for (const [etiqueta, valor] of extra) {
    if (positivo(valor)) deducciones.push([etiqueta, pesos(valor)]);
  }

  const intereses = dec(f.intereses_cesantias);
  return {
    id: Number(f.rowid) || 0,
    ref: texto(f.ref) ?? '',
    idUsuario: Number(f.fk_user) || 0,
    empleado: `${d.empleado.nombres} ${d.empleado.apellidos}`.trim(),
    cedula: d.empleado.cedula,
    periodo: inicio && fin ? `${fechaDolibarr(inicio, '-')}  A  ${fechaDolibarr(fin, '-')}` : '',
    devengado,
    deducciones,
    totalDeducciones: pesos(f.total_deducido),
    interesesCesantias: positivo(intereses) ? p(intereses) : null,
    totalNeto: p(f.total_neto),
    observaciones: novedades.observaciones,
  };
}

// ─── Correo (NominaCorreo) ─────────────────────────────────────────────────

/** Tipo de plantilla de correo de nómina (llx_c_email_templates.type_template). */
export const TIPO_PLANTILLA = 'nomina_send';
export const ASUNTO_DEFECTO = 'Desprendible de pago __NOMINA_REF__';
export const MENSAJE_DEFECTO =
  '<p>Hola __EMPLEADO_NOMBRE__,</p>' +
  '<p>Adjunto encontrarás tu desprendible de pago del período __PERIODO_INICIO__ al __PERIODO_FIN__.</p>' +
  '<p>Cordialmente,<br>__EMPRESA__</p>';

/** Variables que se pueden usar en el asunto y el mensaje. */
export const VARIABLES_CORREO: Readonly<Record<string, string>> = {
  __EMPLEADO_NOMBRE__: 'Nombre del empleado',
  __EMPLEADO_CEDULA__: 'Cédula del empleado',
  __NOMINA_REF__: 'Referencia de la nómina',
  __PERIODO_INICIO__: 'Inicio del período',
  __PERIODO_FIN__: 'Fin del período',
  __FECHA_PAGO__: 'Fecha de pago',
  __EMPRESA__: 'Nombre de la empresa',
  __USER_FULLNAME__: 'Tu nombre',
  __USER_SIGNATURE__: 'Tu firma',
};

const CORREO =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
/** isValidEmail de Dolibarr (filter_var FILTER_VALIDATE_EMAIL, simplificado). */
export const correoValido = (c: string) => c.length <= 255 && CORREO.test(c);

export type MotivoCorreo =
  | ''
  | 'Sin correo registrado'
  | 'Correo con formato inválido'
  | 'El dominio del correo no recibe correos';

/** Empleado de la nómina con el correo al que se le enviaría el desprendible. */
export interface EmpleadoCorreo {
  fk_user: number;
  rowid: number;
  nombre: string;
  cedula: string;
  email: string;
  emailValido: boolean;
  motivo: MotivoCorreo;
}

/**
 * El correo del empleado: el primero de `email` y `personal_email` que sirva; si ninguno, el primero
 * que tenga (se muestra aunque no sirva) con el motivo. `dominioRecibe` dice si el dominio tiene MX.
 */
export function correoEmpleado(
  candidatos: ReadonlyArray<string | null>,
  dominioRecibe: (dominio: string) => boolean,
): { email: string; motivo: MotivoCorreo } {
  let email = '';
  let motivo: MotivoCorreo = 'Sin correo registrado';
  for (const c of candidatos) {
    const candidato = (c ?? '').trim();
    if (candidato === '') continue;
    motivo = !correoValido(candidato)
      ? 'Correo con formato inválido'
      : dominioRecibe(dominioDe(candidato))
        ? ''
        : 'El dominio del correo no recibe correos';
    if (motivo === '') return { email: candidato, motivo };
    if (email === '') email = candidato;
  }
  return { email, motivo };
}

export const dominioDe = (correo: string) =>
  correo.slice(correo.lastIndexOf('@') + 1).toLowerCase();

/** Remitente que se puede elegir ({id: 'user' | 'company' | '…_aliases_N' | 'senderprofile_N_1'}). */
export interface Remitente {
  id: string;
  texto: string;
}

/** NominaCorreo::remitentes con los datos ya leídos. */
export function remitentes(d: {
  usuario: { nombre: string; email: string; alias: string };
  empresa: { nombre: string; email: string; alias: string };
  perfiles: ReadonlyArray<{ id: number; nombre: string; email: string }>;
}): Remitente[] {
  const lista: Remitente[] = [];
  if (d.usuario.email)
    lista.push({ id: 'user', texto: `${d.usuario.nombre} <${d.usuario.email}>` });
  if (d.empresa.email) {
    lista.push({ id: 'company', texto: `${d.empresa.nombre} <${d.empresa.email}>` });
  }
  const alias: Array<[string, string]> = [
    ['user_aliases', d.usuario.alias],
    ['global_aliases', d.empresa.alias],
  ];
  for (const [tipo, valor] of alias) {
    valor.split(',').forEach((a, i) => {
      if (a.trim() !== '') lista.push({ id: `${tipo}_${i + 1}`, texto: a.trim() });
    });
  }
  for (const p of d.perfiles) {
    lista.push({ id: `senderprofile_${p.id}_1`, texto: `${p.nombre} <${p.email}>` });
  }
  return lista;
}

/** resolverRemitente: el "Nombre <correo>" del remitente elegido ('' si no está). */
export function resolverRemitente(lista: readonly Remitente[], tipo: string): string {
  const r = lista.find((x) => x.id === tipo);
  if (!r) return '';
  const m = /^(.*)<([^>]+)>\s*$/.exec(r.texto);
  // dol_string_nospecial(nombre, ' ', [',']): la coma partiría la dirección.
  return m ? `${m[1].trim().replace(/,/g, ' ')} <${m[2].trim()}>` : r.texto;
}

export interface PlantillaCorreo {
  id: number;
  nombre: string;
  asunto: string;
  mensaje: string;
  /** De tipo nomina_send (no 'all'). */
  propia: boolean;
}

/** Plantilla, asunto, mensaje y remitente por defecto (NominaCorreo::predeterminados). */
export function predeterminados(
  plantillas: readonly PlantillaCorreo[],
  lista: readonly Remitente[],
  remitentePorDefecto: string,
): {
  plantilla: number;
  plantillaNombre: string;
  subject: string;
  message: string;
  fromtype: string;
} {
  const p = plantillas[0]?.propia ? plantillas[0] : null;
  const ids = lista.map((r) => r.id);
  return {
    plantilla: p ? p.id : 0,
    plantillaNombre: p ? p.nombre : 'Mensaje predeterminado',
    subject: p ? p.asunto : ASUNTO_DEFECTO,
    message: p ? p.mensaje : MENSAJE_DEFECTO,
    fromtype: ids.includes(remitentePorDefecto) ? remitentePorDefecto : (ids[0] ?? ''),
  };
}

/** make_substitutions: cambia cada variable por su valor. */
export function sustituir(t: string, valores: Readonly<Record<string, string>>): string {
  return Object.entries(valores).reduce((s, [k, v]) => s.split(k).join(v), t);
}

/** Fecha 'aaaa-mm-dd…' como dol_print_date(…, 'day') en es_CO ('' si no hay). */
export const fechaCorreo = (f: string | null) =>
  f && /^\d{4}-\d{2}-\d{2}/.test(f) ? fechaDolibarr(f.slice(0, 10), '/') : '';

/** Las direcciones de "para" y "copia" separadas por coma, sin vacías. */
export const direcciones = (...listas: string[]) =>
  listas
    .join(',')
    .split(',')
    .map((x) => x.trim())
    .filter((x) => x !== '');
