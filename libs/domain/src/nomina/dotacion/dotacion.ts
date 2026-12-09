import { Decimal, mbSubstr, phpString, phpTrim } from '@erp/shared';
import { esFecha, ultimoDiaMes } from '../comun/fechas.js';

/**
 * Dotación de ley (CST arts. 230-234), custom/nomina: nomina_dotacion*.class.php y
 * docs/PLAN_DOTACIONES.md. Reglas puras (sin base de datos): catálogos, configuración, quién
 * tiene derecho, periodos, inventario por talla, paz y salvo, datos del acta y avisos.
 */

export const FORMAS = { FISICA: 'Física', VALE: 'Vale', TARJETA: 'Tarjeta' } as const;
export type Forma = keyof typeof FORMAS;
export const TIPOS_ELEMENTO = { LEY: 'Dotación de ley', EPP: 'Elemento de protección' } as const;
export const TIPOS_MEDIDA = {
  SUPERIOR: 'Camisa / blusa / chaqueta',
  INFERIOR: 'Pantalón / falda',
  CALZADO: 'Calzado',
  GUANTES: 'Guantes',
  CABEZA: 'Casco / gorra',
  NINGUNA: 'Talla única (sin medida)',
} as const;
export type TipoMedida = keyof typeof TIPOS_MEDIDA;
export const TIPOS_EMISOR = { TARJETA: 'Tarjeta recargable', VALE: 'Vale de un solo uso' } as const;
export const FORMATOS_CARGA = {
  GENERICO: 'Excel genérico (documento y monto)',
  PLUXEE: 'Plantilla Pluxee',
  EDENRED: 'Plantilla Edenred',
} as const;
export const APLICA = ['AUTO', 'SI', 'NO'] as const;
export type Aplica = (typeof APLICA)[number];
export const FECHAS_DEFECTO = '04-30,08-31,12-20';
export const CANALES_AVISO = {
  no: 'No avisar',
  app: 'En el sistema',
  email: 'Por correo',
  'app,email': 'En el sistema y por correo',
} as const;
export type CanalAviso = keyof typeof CANALES_AVISO;
export const ESTADOS_ENTREGA = {
  PENDIENTE: 'Pendiente',
  ENTREGADO: 'Entregado',
  NO_ENTREGADO: 'No entregado',
} as const;
export type EstadoEntrega = keyof typeof ESTADOS_ENTREGA;
export const MOTIVOS_DEVOLUCION = {
  TALLA: 'Cambio de talla',
  RETIRO: 'Retiro del empleado',
  DEFECTO: 'Defecto o daño',
  OTRO: 'Otro motivo',
} as const;
export type MotivoDevolucion = keyof typeof MOTIVOS_DEVOLUCION;
export const SUGERENCIAS_MEDIDA: Record<Exclude<TipoMedida, 'NINGUNA'>, readonly string[]> = {
  SUPERIOR: ['XS', 'S', 'M', 'L', 'XL', 'XXL', '6', '8', '10', '12', '14', '16'],
  INFERIOR: ['26', '28', '30', '32', '34', '36', '38', '40', '6', '8', '10', '12', '14', '16'],
  CALZADO: ['34', '35', '36', '37', '38', '39', '40', '41', '42', '43', '44', '45'],
  GUANTES: ['S', 'M', 'L', 'XL'],
  CABEZA: ['S', 'M', 'L', 'Única'],
};
/** Acta firmada: hasta 10 MB. */
export const MAX_ACTA_FIRMADA = 10 * 1024 * 1024;

/** Constantes de llx_const que usa la dotación. */
export const CONSTANTES_DOTACION = [
  'NOMINA_DOTACION_ACTIVA',
  'NOMINA_DOTACION_FORMA',
  'NOMINA_DOTACION_TOPE_SMMLV',
  'NOMINA_DOTACION_MESES_MINIMOS',
  'NOMINA_DOTACION_FECHAS',
  'NOMINA_DOTACION_CONTRATOS',
  'NOMINA_DOTACION_EMISOR',
  'NOMINA_DOTACION_ACTA_TIPO',
  'NOMINA_DOTACION_AVISO_EMPLEADO',
  'NOMINA_DOTACION_AVISO_ENTREGADORES',
  'NOMINA_DOTACION_ENTREGADORES',
  'NOMINA_DOTACION_DIAS_RECORDATORIO',
  'NOMINA_DOTACION_STOCK',
  'NOMINA_DOTACION_BODEGA',
  'NOMINA_DOTACION_CAUSA_STOCK',
  'MAIN_MODULE_STOCK',
  'INTEGROS_STOCK_CONTABILIZAR_AUTO',
] as const;

export interface Opcion<T = string> {
  id: T;
  label: string;
}

/** NominaDotacion::lista. */
export const lista = (m: Record<string, string>): Opcion[] =>
  Object.entries(m).map(([id, label]) => ({ id, label }));

export const en = <T extends Record<string, string>>(m: T, k: unknown): k is keyof T & string =>
  typeof k === 'string' && Object.hasOwn(m, k);

/** Catálogos de la configuración (NominaDotacion::catalogos). */
export function catalogos() {
  return {
    formas: lista(FORMAS),
    tipos_elemento: lista(TIPOS_ELEMENTO),
    tipos_medida: lista(TIPOS_MEDIDA),
    tipos_emisor: lista(TIPOS_EMISOR),
    formatos_carga: lista(FORMATOS_CARGA),
  };
}

/* ─────────────────────────── Formatos ─────────────────────────── */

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

/** Miles con punto de un entero en texto ('1234567' → '1.234.567'). */
const miles = (entero: string) => entero.replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/** NominaDocumentos::pesos: '$ 1.234.567' (sin decimales, redondeado). */
export function pesos(v: Decimal): string {
  const t = v.redondear(0).toString();
  return `$ ${t.startsWith('-') ? `-${miles(t.slice(1))}` : miles(t)}`;
}

/** number_format($v, 0, ',', '.') de un Decimal. */
export const numeroCol = (v: Decimal): string => pesos(v).slice(2);

/** AAAA-MM-DD → DD/MM/AAAA ('' sin fecha). */
export const fechaCorta = (f: string | null): string =>
  f && esFecha(f.slice(0, 10)) ? `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}` : '';

/** NominaDocumentos::fechaLarga: '4 de diciembre de 2026'. */
export const fechaLarga = (f: string | null): string =>
  f && esFecha(f.slice(0, 10))
    ? `${Number(f.slice(8, 10))} de ${MESES[Number(f.slice(5, 7)) - 1]} de ${f.slice(0, 4)}`
    : '';

/** NominaDotacionEntregas::nombrePeriodo: 'Entrega de abril 2026'. */
export const nombrePeriodo = (fecha: string): string =>
  `Entrega de ${MESES[Number(fecha.slice(5, 7)) - 1]} ${fecha.slice(0, 4)}`;

/** Cargo normalizado: espacios simples y mayúsculas (NominaDotacion::normalizarCargo). */
export const normalizarCargo = (c: unknown): string =>
  phpTrim(phpString(c)).replace(/\s+/gu, ' ').toUpperCase();

/** Talla normalizada: sin espacios alrededor y en mayúsculas. */
export const normalizarMedida = (v: unknown): string => phpTrim(phpString(v)).toUpperCase();

const largo = (s: string) => [...s].length;

/** Fecha AAAA-MM-DD menos N meses, ajustada al último día del mes (no se desborda). */
export function mesesAntes(fecha: string, meses: number): string {
  const total = Number(fecha.slice(0, 4)) * 12 + Number(fecha.slice(5, 7)) - 1 - meses;
  const anio = Math.floor(total / 12);
  const mes = (total % 12) + 1;
  const dia = Math.min(Number(fecha.slice(8, 10)), ultimoDiaMes(anio, mes));
  return `${anio}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`;
}

/* ─────────────────────────── Configuración ─────────────────────────── */

export interface ConfigAvisos {
  aviso_empleado: CanalAviso;
  aviso_entregadores: CanalAviso;
  entregadores: number[];
  dias_recordatorio: number;
}

export interface ConfigInventario {
  activo: 0 | 1;
  fk_entrepot: number | null;
  causa: string;
}

/** Configuración general leída de llx_const (getConfig sin las listas). */
export interface ConfigDotacion {
  activa: 0 | 1;
  forma: Forma;
  /** Tope en salarios mínimos (texto decimal). */
  tope_smmlv: string;
  meses_minimos: number;
  fechas: string[];
  emisor_predeterminado: number | null;
  acta_tipo: number | null;
  avisos: ConfigAvisos;
  inventario: ConfigInventario;
  /** Ids guardados de contratos con derecho; null = los de por defecto. */
  contratos: number[] | null;
  /** Módulo de inventario de Dolibarr activo (isModEnabled('stock')). */
  moduloStock: boolean;
  /** Contabilización automática del inventario de integros encendida. */
  contabilizarAuto: boolean;
}

const entero = (v: string | undefined): number => Math.trunc(Number.parseFloat(v ?? '')) || 0;
const si = (v: string | undefined): boolean => !['', '0'].includes(phpTrim(v ?? ''));

/** Lee la configuración de las constantes (getDolGlobalString con los mismos valores por defecto). */
export function leerConfig(c: ReadonlyMap<string, string>): ConfigDotacion {
  const g = (k: string, def = '') => c.get(k) ?? def;
  const forma = g('NOMINA_DOTACION_FORMA', 'TARJETA');
  const canal = (k: string, def: CanalAviso): CanalAviso => {
    const v = g(k, def);
    return en(CANALES_AVISO, v) ? v : def;
  };
  const contratos = phpTrim(g('NOMINA_DOTACION_CONTRATOS'));
  let tope: Decimal;
  try {
    tope = Decimal.desdeValorPhp(g('NOMINA_DOTACION_TOPE_SMMLV', '2'));
  } catch {
    tope = Decimal.CERO;
  }
  return {
    activa: entero(g('NOMINA_DOTACION_ACTIVA')) ? 1 : 0,
    forma: en(FORMAS, forma) ? forma : 'TARJETA',
    tope_smmlv: tope.toString(),
    meses_minimos: entero(g('NOMINA_DOTACION_MESES_MINIMOS', '3')),
    fechas: g('NOMINA_DOTACION_FECHAS', FECHAS_DEFECTO)
      .split(',')
      .map((f) => phpTrim(f))
      .filter((f) => f !== '' && f !== '0'),
    emisor_predeterminado: entero(g('NOMINA_DOTACION_EMISOR')) || null,
    acta_tipo: entero(g('NOMINA_DOTACION_ACTA_TIPO')) || null,
    avisos: {
      aviso_empleado: canal('NOMINA_DOTACION_AVISO_EMPLEADO', 'app'),
      aviso_entregadores: canal('NOMINA_DOTACION_AVISO_ENTREGADORES', 'app'),
      entregadores: g('NOMINA_DOTACION_ENTREGADORES')
        .split(',')
        .map((x) => entero(x))
        .filter((x) => x > 0),
      dias_recordatorio: entero(g('NOMINA_DOTACION_DIAS_RECORDATORIO', '15')),
    },
    inventario: {
      activo: entero(g('NOMINA_DOTACION_STOCK')) ? 1 : 0,
      fk_entrepot: entero(g('NOMINA_DOTACION_BODEGA')) || null,
      causa: g('NOMINA_DOTACION_CAUSA_STOCK'),
    },
    contratos:
      contratos === ''
        ? null
        : contratos
            .split(',')
            .filter((x) => x !== '')
            .map((x) => entero(x)),
    moduloStock: si(c.get('MAIN_MODULE_STOCK')),
    contabilizarAuto: si(c.get('INTEGROS_STOCK_CONTABILIZAR_AUTO')),
  };
}

/** ¿Se descuenta la dotación física del inventario? (NominaDotacionStock::activo). */
export const inventarioActivo = (c: ConfigDotacion): boolean =>
  c.moduloStock && c.inventario.activo === 1;

/** Tipo de contrato del diccionario CONTRATO con su marca de derecho a dotación. */
export interface ContratoDotacion {
  id: number;
  label: string;
  por_defecto: boolean;
  aplica: boolean;
}

/**
 * Contratos con la marca de derecho (NominaDotacion::getContratos). Sin configuración guardada:
 * todos menos prestación de servicios, honorarios y aprendizaje (por la descripción).
 */
export function contratosConDerecho(
  filas: ReadonlyArray<{ id: number; descripcion: string }>,
  guardados: number[] | null,
): ContratoDotacion[] {
  return filas.map((f) => {
    const porDefecto = !/prestaci|honorario|aprendiz/i.test(f.descripcion);
    return {
      id: f.id,
      label: phpTrim(f.descripcion),
      por_defecto: porDefecto,
      aplica: guardados === null ? porDefecto : guardados.includes(f.id),
    };
  });
}

export type Resultado<T> = { ok: true; valor: T } | { ok: false; error: string };
const falla = <T>(error: string): Resultado<T> => ({ ok: false, error });

/** Lo que se escribe en llx_const al guardar la configuración (nombre → valor; '' borra). */
export type CambiosConstantes = Array<[string, string]>;

/**
 * Valida la configuración general (saveConfig). Devuelve las constantes a escribir; las
 * referencias (emisor, acta, bodega, causa) las revisa el servicio con las listas reales.
 */
export function validarConfig(d: Record<string, unknown>): Resultado<{
  cambios: CambiosConstantes;
  emisor: number;
  acta: number;
  inventario: { activo: boolean; bodega: number; causa: string } | null;
}> {
  const forma = d.forma === undefined ? 'TARJETA' : phpString(d.forma);
  if (!en(FORMAS, forma)) return falla('Forma de entrega no válida.');
  let tope: Decimal;
  try {
    tope = Decimal.desdeValorPhp(d.tope_smmlv ?? 2);
  } catch {
    tope = Decimal.CERO;
  }
  if (!tope.mayorQue(Decimal.CERO) || tope.mayorQue(Decimal.desdeTexto('20'))) {
    return falla('El tope debe estar entre 0 y 20 salarios mínimos.');
  }
  const meses = Math.trunc(Number(d.meses_minimos ?? 3));
  if (!Number.isFinite(meses) || meses < 0 || meses > 24) {
    return falla('Los meses mínimos deben estar entre 0 y 24.');
  }
  const fechas = new Set<string>();
  for (const x of Array.isArray(d.fechas) ? d.fechas : []) {
    const f = phpTrim(phpString(x));
    const m = /^(\d{2})-(\d{2})$/.exec(f);
    if (!m || !esFecha(`2023-${f}`)) return falla(`La fecha límite '${f}' no es válida (mes-día).`);
    fechas.add(f);
  }
  if (fechas.size === 0) return falla('Debe haber al menos una fecha límite de entrega.');
  const contratos = [
    ...new Set((Array.isArray(d.contratos) ? d.contratos : []).map((x) => Math.trunc(Number(x)))),
  ].filter((x) => Number.isSafeInteger(x));
  const emisor = Math.trunc(Number(d.emisor_predeterminado ?? 0)) || 0;
  const acta = Math.trunc(Number(d.acta_tipo ?? 0)) || 0;
  const cambios: CambiosConstantes = [
    ['NOMINA_DOTACION_ACTIVA', d.activa && d.activa !== '0' ? '1' : '0'],
    ['NOMINA_DOTACION_FORMA', forma],
    ['NOMINA_DOTACION_TOPE_SMMLV', tope.toString()],
    ['NOMINA_DOTACION_MESES_MINIMOS', String(meses)],
    ['NOMINA_DOTACION_FECHAS', [...fechas].sort().join(',')],
    ['NOMINA_DOTACION_CONTRATOS', contratos.join(',')],
    ['NOMINA_DOTACION_EMISOR', emisor ? String(emisor) : ''],
    ['NOMINA_DOTACION_ACTA_TIPO', acta ? String(acta) : ''],
  ];
  const av =
    d.avisos !== null && typeof d.avisos === 'object'
      ? (d.avisos as Record<string, unknown>)
      : null;
  if (av && Object.keys(av).length > 0) {
    const canal = (v: unknown) => (en(CANALES_AVISO, phpString(v)) ? phpString(v) : 'no');
    const dias = Math.max(0, Math.min(90, Math.trunc(Number(av.dias_recordatorio ?? 15)) || 0));
    const ents = [
      ...new Set(
        (Array.isArray(av.entregadores) ? av.entregadores : [])
          .map((x) => Math.trunc(Number(x)))
          .filter((x) => x > 0),
      ),
    ];
    cambios.push(
      ['NOMINA_DOTACION_AVISO_EMPLEADO', canal(av.aviso_empleado)],
      ['NOMINA_DOTACION_AVISO_ENTREGADORES', canal(av.aviso_entregadores)],
      ['NOMINA_DOTACION_ENTREGADORES', ents.join(',')],
      ['NOMINA_DOTACION_DIAS_RECORDATORIO', String(dias)],
    );
  }
  let inventario: { activo: boolean; bodega: number; causa: string } | null = null;
  if (d.inventario !== undefined && d.inventario !== null && typeof d.inventario === 'object') {
    const i = d.inventario as Record<string, unknown>;
    inventario = {
      activo: !!i.activo && i.activo !== '0',
      bodega: Math.trunc(Number(i.fk_entrepot ?? 0)) || 0,
      causa: phpTrim(phpString(i.causa)),
    };
  }
  return { ok: true, valor: { cambios, emisor, acta, inventario } };
}

/**
 * Próxima fecha límite desde `desde` (AAAA-MM-DD): la primera del año que no haya pasado, o la
 * primera del año siguiente (proximaFechaLimite).
 */
export function proximaFechaLimite(fechas: readonly string[], desde: string): string {
  const lista = [...(fechas.length > 0 ? fechas : FECHAS_DEFECTO.split(','))].sort();
  const anio = Number(desde.slice(0, 4));
  for (const md of lista) if (`${anio}-${md}` >= desde) return `${anio}-${md}`;
  return `${anio + 1}-${lista[0]}`;
}

/**
 * Fechas límite configuradas del año pasado, este y el siguiente sin periodo; las ya pasadas solo
 * si fueron hace menos de 4 meses (entregas atrasadas). fechasSugeridas.
 */
export function fechasSugeridas(
  fechas: readonly string[],
  abiertas: readonly string[],
  hoy: string,
): Array<{ fecha: string; label: string }> {
  const anio = Number(hoy.slice(0, 4));
  const limite = mesesAntes(hoy, 4);
  const out: Array<{ fecha: string; label: string }> = [];
  for (const a of [anio - 1, anio, anio + 1]) {
    for (const md of fechas) {
      const f = `${a}-${md}`;
      if (abiertas.includes(f) || f < limite) continue;
      out.push({ fecha: f, label: nombrePeriodo(f) });
    }
  }
  return out;
}

/* ─────────────────────────── Empleados ─────────────────────────── */

/** Datos base de un empleado para evaluar su derecho (llx_user + extrafields + excepción). */
export interface EmpleadoBase {
  fk_user: number;
  nombre: string;
  cedula: string | null;
  job: string | null;
  activo: boolean;
  salario: Decimal;
  fechaIngreso: string | null;
  tipoContrato: number;
  aplicaManual: string | null;
  motivo: string | null;
  /** Grupo elegido a mano (solo si está activo). */
  grupoManual: number | null;
  formaManual: string | null;
}

export interface Criterio {
  clave: 'contrato' | 'salario' | 'antiguedad';
  ok: boolean;
  texto: string;
  detalle: string;
}

export interface EmpleadoEvaluado {
  fk_user: number;
  nombre: string;
  cedula: string | null;
  cargo: string;
  activo: boolean;
  salario: string;
  fechaingreso: string | null;
  criterios: Criterio[];
  aplica_automatico: boolean;
  aplica_manual: Aplica;
  motivo: string | null;
  aplica: boolean;
  fk_grupo_manual: number | null;
  fk_grupo_cargo: number | null;
  fk_grupo: number | null;
  forma_manual: Forma | null;
}

/** Lo que se necesita para evaluar a todos a una fecha. */
export interface ContextoEvaluacion {
  config: ConfigDotacion;
  contratos: ContratoDotacion[];
  smmlv: { valor: Decimal; anio: number | null };
  /** Cargo normalizado → grupo activo. */
  gruposCargo: ReadonlyMap<string, number>;
  /** Fecha límite a la que se evalúa. */
  fecha: string;
}

/** Evalúa el derecho a dotación de un empleado (cargarEmpleados). */
export function evaluarEmpleado(e: EmpleadoBase, cx: ContextoEvaluacion): EmpleadoEvaluado {
  const cfg = cx.config;
  const tope = Decimal.desdeTexto(cfg.tope_smmlv).multiplicar(cx.smmlv.valor);
  const ok = new Map(cx.contratos.map((c) => [c.id, c]));
  const limiteIngreso = mesesAntes(cx.fecha, cfg.meses_minimos);
  const contrato = ok.get(e.tipoContrato);
  const contratoOk = !!contrato?.aplica;
  const cargo = normalizarCargo(e.job);
  const criterios: Criterio[] = [
    {
      clave: 'contrato',
      ok: contratoOk,
      texto: e.tipoContrato
        ? (contrato?.label ?? 'Tipo de contrato sin configurar')
        : 'Sin tipo de contrato',
      detalle: contratoOk
        ? 'Tipo de contrato con derecho a dotación'
        : 'Este tipo de contrato no tiene derecho a dotación',
    },
    {
      clave: 'salario',
      ok:
        e.salario.mayorQue(Decimal.CERO) &&
        tope.mayorQue(Decimal.CERO) &&
        !e.salario.mayorQue(tope),
      texto: `Salario $${numeroCol(e.salario)} — tope $${numeroCol(tope)}`,
      detalle: `Hasta ${Decimal.desdeTexto(cfg.tope_smmlv).redondear(2).toString().replace('.', ',')} salarios mínimos de ${cx.smmlv.anio ?? '—'}`,
    },
    {
      clave: 'antiguedad',
      ok: e.fechaIngreso !== null && e.fechaIngreso <= limiteIngreso,
      texto: e.fechaIngreso ? `Ingresó el ${fechaCorta(e.fechaIngreso)}` : 'Sin fecha de ingreso',
      detalle: `Debe haber ingresado a más tardar el ${fechaCorta(limiteIngreso)} (${cfg.meses_minimos} meses antes de la fecha límite)`,
    },
  ];
  const automatico = criterios.every((c) => c.ok);
  const manual: Aplica = (APLICA as readonly string[]).includes(e.aplicaManual ?? '')
    ? (e.aplicaManual as Aplica)
    : 'AUTO';
  const grupoCargo = cx.gruposCargo.get(cargo) ?? null;
  return {
    fk_user: e.fk_user,
    nombre: e.nombre,
    cedula: e.cedula,
    cargo,
    activo: e.activo,
    salario: e.salario.toString(),
    fechaingreso: e.fechaIngreso,
    criterios,
    aplica_automatico: automatico,
    aplica_manual: manual,
    motivo: e.motivo,
    aplica: manual === 'SI' ? true : manual === 'NO' ? false : automatico,
    fk_grupo_manual: e.grupoManual,
    fk_grupo_cargo: grupoCargo,
    fk_grupo: e.grupoManual ?? grupoCargo,
    forma_manual: en(FORMAS, e.formaManual) ? e.formaManual : null,
  };
}

/** Elemento de un grupo. */
export interface ElementoGrupo {
  fk_elemento: number;
  label: string;
  cantidad: number;
  tipo: string;
  tipo_medida: string;
}

export interface Grupo {
  rowid: number;
  label: string;
  forma_entrega: string | null;
  forma_label: string;
  note: string | null;
  elementos: ElementoGrupo[];
  cargos: string[];
  empleados: number;
}

/** Forma con que se entrega: la del empleado, la del grupo o la general. */
export function formaDe(
  emp: Pick<EmpleadoEvaluado, 'forma_manual'>,
  grupo: Pick<Grupo, 'forma_entrega'> | null,
  general: Forma,
): { forma: Forma; origen: 'empleado' | 'grupo' | 'general' } {
  if (emp.forma_manual) return { forma: emp.forma_manual, origen: 'empleado' };
  if (grupo?.forma_entrega && en(FORMAS, grupo.forma_entrega)) {
    return { forma: grupo.forma_entrega, origen: 'grupo' };
  }
  return { forma: general, origen: 'general' };
}

/**
 * Medidas de la ficha: las que pide su grupo (orden del catálogo) más las que ya tenga guardadas.
 */
export function medidasFicha(grupo: Grupo | null, guardadas: ReadonlyMap<string, string>) {
  const requeridas = new Map<string, string[]>();
  for (const el of grupo?.elementos ?? []) {
    if (el.tipo_medida === 'NINGUNA') continue;
    requeridas.set(el.tipo_medida, [...(requeridas.get(el.tipo_medida) ?? []), el.label]);
  }
  const out: Array<{
    tipo: string;
    label: string;
    valor: string;
    requerida: boolean;
    elementos: string[];
  }> = [];
  for (const [k, label] of Object.entries(TIPOS_MEDIDA)) {
    if (k === 'NINGUNA') continue;
    if (requeridas.has(k) || guardadas.has(k)) {
      out.push({
        tipo: k,
        label,
        valor: guardadas.get(k) ?? '',
        requerida: requeridas.has(k),
        elementos: requeridas.get(k) ?? [],
      });
    }
  }
  return out;
}

/** Datos de la ficha de dotación del empleado que se guardan (saveEmpleado). */
export interface DatosFichaEmpleado {
  fkUser: number;
  fkGrupo: number | null;
  forma: Forma | null;
  aplica: Aplica;
  motivo: string | null;
  /** Tipo → talla ('' borra). */
  medidas: Array<[string, string]>;
}

export function validarFichaEmpleado(d: Record<string, unknown>): Resultado<DatosFichaEmpleado> {
  const fkUser = Math.trunc(Number(d.fk_user ?? 0)) || 0;
  if (fkUser <= 0) return falla('El empleado no existe.');
  const fkGrupo = Math.trunc(Number(d.fk_grupo ?? 0)) || null;
  const formaTxt = phpString(d.forma_entrega);
  const aplica = d.aplica === undefined ? 'AUTO' : phpString(d.aplica);
  let motivo = phpTrim(phpString(d.motivo));
  if (formaTxt !== '' && !en(FORMAS, formaTxt)) return falla('Forma de entrega no válida.');
  if (!(APLICA as readonly string[]).includes(aplica)) {
    return falla('Valor de "tiene derecho" no válido.');
  }
  if (aplica !== 'AUTO' && largo(motivo) < 5) {
    return falla('Escribe el motivo de la decisión manual.');
  }
  if (aplica === 'AUTO') motivo = '';
  const medidas: Array<[string, string]> = [];
  const m = d.medidas !== null && typeof d.medidas === 'object' ? d.medidas : {};
  for (const [tipo, valor] of Object.entries(m as Record<string, unknown>)) {
    if (!en(TIPOS_MEDIDA, tipo) || tipo === 'NINGUNA') return falla('Tipo de medida no válido.');
    const v = normalizarMedida(valor);
    if (largo(v) > 20) return falla('Cada medida puede tener máximo 20 caracteres.');
    medidas.push([tipo, v]);
  }
  return {
    ok: true,
    valor: {
      fkUser,
      fkGrupo,
      forma: formaTxt === '' ? null : formaTxt,
      aplica: aplica as Aplica,
      motivo: motivo === '' ? null : mbSubstr(motivo, 255),
      medidas,
    },
  };
}

/* ─────────────────────────── Inventario ─────────────────────────── */

export interface ProductoElemento {
  medida: string;
  fk_product: number;
  ref: string;
  label: string;
}

/**
 * Producto que sale para un elemento y talla: el de esa talla o el de "cualquier talla"; 0 si el
 * elemento no tiene productos (no descuenta) y -1 si tiene pero no para esa talla (productoPara).
 */
export function productoPara(
  productos: readonly ProductoElemento[] | undefined,
  medida: string,
): number {
  if (!productos || productos.length === 0) return 0;
  const m = normalizarMedida(medida);
  let general = 0;
  for (const p of productos) {
    if (m !== '' && p.medida === m) return p.fk_product;
    if (p.medida === '') general = p.fk_product;
  }
  return general || -1;
}

/** Texto de los productos de un elemento para la grilla de elementos. */
export function productosTexto(prods: readonly ProductoElemento[]): string {
  if (prods.length === 1 && prods[0]?.medida === '') return prods[0].ref;
  return prods.map((p) => `${p.medida === '' ? 'Otras' : p.medida}: ${p.ref}`).join(', ');
}

/** Clave producto|bodega de los movimientos. */
export const claveStock = (producto: number, bodega: number) => `${producto}|${bodega}`;

/**
 * Lo que falta mover para que lo movido con un código quede igual a lo deseado (cantidades por
 * producto|bodega; negativo = salió). Solo las diferencias distintas de cero, ordenadas por
 * producto (así se bloquean en orden).
 */
export function diferenciasStock(
  actual: ReadonlyMap<string, Decimal>,
  deseado: ReadonlyMap<string, Decimal>,
): Array<{ producto: number; bodega: number; cantidad: Decimal }> {
  const out: Array<{ producto: number; bodega: number; cantidad: Decimal }> = [];
  for (const k of new Set([...actual.keys(), ...deseado.keys()])) {
    const dif = (deseado.get(k) ?? Decimal.CERO).restar(actual.get(k) ?? Decimal.CERO);
    if (dif.toString() === '0') continue;
    const [p, b] = k.split('|').map(Number);
    out.push({ producto: p ?? 0, bodega: b ?? 0, cantidad: dif });
  }
  return out.sort((a, b) => a.producto - b.producto || a.bodega - b.bodega);
}

/* ─────────────────────────── Entregas ─────────────────────────── */

export interface DetalleEntrega {
  rowid: number;
  label: string;
  tipo: string | null;
  tipo_medida: string | null;
  tipo_medida_label: string;
  medida: string;
  cantidad: number;
  entregado: number;
  fk_elemento: number | null;
  fk_product: number | null;
  producto_ref: string;
  devuelto: number;
}

export interface Entrega {
  rowid: number;
  fk_periodo: number;
  fk_user: number;
  nombre: string;
  cedula: string;
  cargo: string | null;
  fk_grupo: number | null;
  grupo: string | null;
  forma_entrega: string;
  forma_label: string;
  estado: string;
  estado_label: string;
  fecha_entrega: string | null;
  entregado_por: string;
  fk_emisor: number | null;
  emisor: string | null;
  referencia: string | null;
  /** Texto decimal. */
  valor: string;
  motivo: string | null;
  observaciones: string | null;
  elementos: string;
  sin_medida: number;
  tiene_acta: number;
  acta_firmada: number;
  devoluciones: string;
  fk_entrepot: number | null;
  bodega: string;
}

export interface Periodo {
  rowid: number;
  fecha_limite: string;
  label: string;
  estado: string;
  valor_defecto: string;
  note: string | null;
  total: number;
  entregadas: number;
  pendientes: number;
  no_entregadas: number;
}

/** Variables y filas del acta de una entrega (datosActa). */
export function datosActa(
  e: Entrega,
  detalle: readonly DetalleEntrega[],
  periodo: { label: string; fecha_limite: string | null } | null,
) {
  const valor = Decimal.desdeTexto(e.valor);
  const conValor = valor.mayorQue(Decimal.CERO);
  const detalleTxt =
    e.forma_entrega === 'FISICA'
      ? 'Física (elementos de la tabla)'
      : e.forma_label +
        (e.emisor ? ` ${e.emisor}` : '') +
        (e.referencia ? ` No. ${e.referencia}` : '') +
        (conValor ? ` por ${pesos(valor)}` : '');
  const vars: Record<string, string> = {
    '[PERIODO]': periodo?.label ?? '',
    '[FECHA_LIMITE]': fechaCorta(periodo?.fecha_limite ?? null),
    '[FECHA_ENTREGA]': fechaCorta(e.fecha_entrega),
    '[FECHA_ENTREGA_LARGA]': fechaLarga(e.fecha_entrega),
    '[FORMA_ENTREGA]': e.forma_label,
    '[DETALLE_ENTREGA]': detalleTxt,
    '[GRUPO_DOTACION]': e.grupo ?? '',
    '[EMISOR]': e.emisor ?? '',
    '[REFERENCIA]': e.referencia ?? '',
    '[VALOR]': conValor ? pesos(valor) : '',
    '[ENTREGADO_POR]': e.entregado_por,
    '[OBSERVACIONES]': e.observaciones ?? '',
  };
  const filas = detalle
    .filter((d) => e.forma_entrega !== 'FISICA' || d.entregado)
    .map((d) => ({
      '[EL_ELEMENTO]': d.label,
      '[EL_CANTIDAD]': String(d.cantidad),
      '[EL_MEDIDA]': d.medida || '—',
      '[EL_TIPO]': en(TIPOS_ELEMENTO, d.tipo) ? TIPOS_ELEMENTO[d.tipo] : '',
    }));
  return {
    vars,
    listas: [{ claves: ['[EL_ELEMENTO]', '[EL_CANTIDAD]', '[EL_MEDIDA]', '[EL_TIPO]'], filas }],
    datos: { entrega: e.rowid, periodo: periodo?.label ?? '' },
  };
}

const CLAVES_PAZ_Y_SALVO = [
  '[DT_PERIODO]',
  '[DT_FORMA]',
  '[DT_FECHA]',
  '[DT_ESTADO]',
  '[DT_DETALLE]',
];

/**
 * Estado de la dotación del empleado para el paz y salvo (resumenEmpleado): un resumen en texto y
 * una fila por periodo (ordenadas por fecha límite). Con la dotación apagada, todo vacío.
 */
export function resumenPazYSalvo(
  activa: boolean,
  entregas: ReadonlyArray<{ periodo: string; entrega: Entrega }>,
) {
  const vacio = {
    vars: {
      '[DOTACION_RESUMEN]': '',
      '[DOTACION_ESTADO]': '',
      '[DOTACION_PENDIENTES]': '',
      '[DOTACION_RECIBIDAS]': '',
    },
    listas: [{ claves: CLAVES_PAZ_Y_SALVO, filas: [] as Array<Record<string, string>> }],
  };
  if (!activa) return vacio;
  const recibidas: string[] = [];
  const pendientes: string[] = [];
  const noEntregadas: string[] = [];
  const filas: Array<Record<string, string>> = [];
  for (const { periodo, entrega: e } of entregas) {
    const valor = Decimal.desdeTexto(e.valor);
    const detalle =
      e.forma_entrega === 'FISICA'
        ? e.elementos
        : phpTrim(
            `${e.forma_label} ${e.emisor ?? ''}${valor.mayorQue(Decimal.CERO) ? ` por ${pesos(valor)}` : ''}`,
          );
    if (e.estado === 'ENTREGADO') {
      recibidas.push(`${periodo} (${e.forma_label.toLowerCase()}, ${fechaCorta(e.fecha_entrega)})`);
    } else if (e.estado === 'PENDIENTE') pendientes.push(periodo);
    else noEntregadas.push(periodo + (e.motivo ? ` (${e.motivo})` : ''));
    const etiqueta = en(ESTADOS_ENTREGA, e.estado) ? ESTADOS_ENTREGA[e.estado] : e.estado;
    filas.push({
      '[DT_PERIODO]': periodo,
      '[DT_FORMA]': e.forma_label,
      '[DT_FECHA]': e.fecha_entrega ? fechaCorta(e.fecha_entrega) : '—',
      '[DT_ESTADO]':
        e.estado === 'NO_ENTREGADO' && e.motivo ? `${etiqueta}: ${e.motivo}` : etiqueta,
      '[DT_DETALLE]': e.estado === 'ENTREGADO' ? detalle : '',
    });
  }
  let resumen: string;
  if (filas.length === 0) {
    resumen = 'Dotación: no tiene entregas de dotación registradas en el sistema.';
  } else {
    const partes: string[] = [];
    if (recibidas.length) partes.push(`recibió la dotación de ${recibidas.join('; ')}`);
    if (pendientes.length) partes.push(`queda pendiente la de ${pendientes.join(', ')}`);
    if (noEntregadas.length) partes.push(`no se entregó la de ${noEntregadas.join('; ')}`);
    resumen = `Dotación: ${partes.join('; ')}.`;
  }
  return {
    vars: {
      '[DOTACION_RESUMEN]': resumen,
      '[DOTACION_RECIBIDAS]': String(recibidas.length),
      '[DOTACION_PENDIENTES]': pendientes.length ? pendientes.join(', ') : 'Ninguna',
      '[DOTACION_ESTADO]': pendientes.length
        ? 'Tiene dotación pendiente'
        : 'A paz y salvo en dotación',
    },
    listas: [{ claves: CLAVES_PAZ_Y_SALVO, filas }],
  };
}

/* ─────────────────────────── Avisos ─────────────────────────── */

export interface MensajeAviso {
  titulo: string;
  mensaje: string;
}

/** Periodo recién abierto: a quienes entregan. */
export function avisoPeriodoAbierto(
  periodo: { label: string; fecha_limite: string },
  cuantos: number,
): MensajeAviso {
  return {
    titulo: `Dotación: se abrió ${periodo.label}`,
    mensaje: `Hay ${cuantos} ${cuantos === 1 ? 'persona' : 'personas'} con derecho a dotación. La fecha límite de entrega es el ${fechaCorta(periodo.fecha_limite)}.`,
  };
}

/** Entrega registrada: al empleado. */
export function avisoEntregaRegistrada(e: Entrega, periodo: string): MensajeAviso {
  const valor = Decimal.desdeTexto(e.valor);
  const v = valor.mayorQue(Decimal.CERO) ? pesos(valor) : '';
  const num = e.referencia ? ` No. ${e.referencia}` : '';
  const uso = ' Solo sirve para comprar tu dotación de trabajo y no se cambia por dinero.';
  const tarjeta = phpTrim((e.emisor ?? '') + num);
  if (e.forma_entrega === 'TARJETA') {
    return {
      titulo: 'Se recargó tu tarjeta de dotación',
      mensaje: `Se cargaron ${v} en tu tarjeta ${tarjeta} (${periodo}).${uso}`,
    };
  }
  if (e.forma_entrega === 'VALE') {
    return {
      titulo: 'Recibiste tu vale de dotación',
      mensaje: `Se te entregó un vale ${tarjeta} por ${v} (${periodo}).${uso}`,
    };
  }
  return {
    titulo: 'Se registró la entrega de tu dotación',
    mensaje: `${periodo}: ${e.elementos}. Si falta algo o una talla no es la correcta, avísale a quien te la entregó.`,
  };
}

/** Tipo de archivo del acta firmada por sus primeros bytes (PDF, JPG o PNG); null si otro. */
export function extensionActa(b: Buffer): 'pdf' | 'jpg' | 'png' | null {
  if (b.subarray(0, 4).toString('latin1') === '%PDF') return 'pdf';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b[0] === 0x89 && b.subarray(1, 4).toString('latin1') === 'PNG') return 'png';
  return null;
}

/* ─────────────────────────── Registro de una entrega ─────────────────────────── */

/** Cambios de una entrega al registrarla (solo las claves presentes se escriben). */
export interface CambiosEntrega {
  estado: string;
  fechaEntrega?: string | null;
  fkUserEntrega?: number | null;
  motivo?: string | null;
  forma?: string;
  fkEmisor?: number | null;
  referencia?: string | null;
  valor?: string;
  fkEntrepot?: number | null;
  observaciones?: string | null;
}

export interface CambioDetalle {
  det: number;
  entregado: boolean;
  cantidad: number;
  medida: string;
  /** Producto que sale (solo si se recalculó el inventario). */
  producto?: number | null;
}

export interface PlanRegistro {
  cambios: CambiosEntrega;
  detalle: CambioDetalle[];
  /** Tallas que quedan en la ficha del empleado (tipo de medida → talla). */
  medidas: Array<[string, string]>;
  /** Lo que debe quedar movido con DOTE-<id>; null = no tocar el inventario. */
  deseado: Map<string, Decimal> | null;
  /** Inventario devuelto del todo sin cambios de detalle: limpiar fk_product. */
  limpiarProductos: boolean;
}

export interface ContextoRegistro {
  entrega: Entrega;
  detalle: readonly DetalleEntrega[];
  hoy: string;
  idAutor: number;
  /** ¿Ya hay movimientos con DOTE-<id>? */
  yaMovida: boolean;
  inventario: {
    activo: boolean;
    bodegaDefecto: number | null;
    bodegas: readonly number[];
    productos: ReadonlyMap<number, ProductoElemento[]>;
  };
  /** Emisores activos. */
  emisores: readonly number[];
}

const entrada = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const vacio = (v: unknown) =>
  v === undefined || v === null || v === false || v === 0 || v === '' || v === '0';

/**
 * Valida y arma lo que se escribe al registrar una entrega (NominaDotacionEntregas::registrar):
 * pendiente, no entregada con motivo, o entregada física (elementos, cantidades y tallas, con el
 * producto que sale por talla si el inventario está activo) o en vale / tarjeta (emisor, valor y
 * número).
 */
export function planRegistro(
  d: Record<string, unknown>,
  cx: ContextoRegistro,
): Resultado<PlanRegistro> {
  const en_ = cx.entrega;
  const estado = d.estado === undefined ? 'ENTREGADO' : phpString(d.estado);
  if (!en(ESTADOS_ENTREGA, estado)) return falla('Estado no válido.');
  if (en_.devoluciones !== '') {
    return falla('Esta entrega tiene devoluciones registradas; anúlalas antes de cambiarla.');
  }
  let deseado: Map<string, Decimal> | null = cx.yaMovida ? new Map() : null;
  const cambios: CambiosEntrega = { estado };
  const detalle: CambioDetalle[] = [];
  const medidas = new Map<string, string>();
  if (estado === 'PENDIENTE') {
    Object.assign(cambios, { fechaEntrega: null, fkUserEntrega: null, motivo: null });
  } else if (estado === 'NO_ENTREGADO') {
    const motivo = phpTrim(phpString(d.motivo));
    if (largo(motivo) < 5) return falla('Escribe por qué no se entregó.');
    Object.assign(cambios, {
      fechaEntrega: null,
      fkUserEntrega: cx.idAutor,
      motivo: mbSubstr(motivo, 255),
    });
  } else {
    const fecha = phpString(d.fecha_entrega);
    if (!esFecha(fecha)) return falla('Escribe la fecha de entrega.');
    if (fecha > cx.hoy) return falla('La fecha de entrega no puede ser futura.');
    const forma = d.forma_entrega === undefined ? en_.forma_entrega : phpString(d.forma_entrega);
    if (!en(FORMAS, forma)) return falla('Forma de entrega no válida.');
    Object.assign(cambios, { fechaEntrega: fecha, fkUserEntrega: cx.idAutor, motivo: null, forma });
    if (forma === 'FISICA') {
      const porId = new Map<number, Record<string, unknown>>();
      for (const x of Array.isArray(d.detalle) ? d.detalle : []) {
        const o = entrada(x);
        porId.set(Math.trunc(Number(o.rowid ?? 0)) || 0, o);
      }
      let alguno = false;
      for (const det of cx.detalle) {
        const x = porId.get(det.rowid) ?? {
          entregado: det.entregado,
          cantidad: det.cantidad,
          medida: det.medida,
        };
        const ent = !vacio(x.entregado);
        const cant = Math.trunc(Number(x.cantidad ?? det.cantidad)) || 0;
        const med = normalizarMedida(x.medida);
        if (ent && (cant < 1 || cant > 99)) {
          return falla(`La cantidad de ${det.label} debe estar entre 1 y 99.`);
        }
        if (largo(med) > 20) return falla(`La talla de ${det.label} es muy larga.`);
        if (ent && det.tipo_medida !== 'NINGUNA' && med === '') {
          return falla(`Falta la talla de ${det.label}.`);
        }
        alguno ||= ent;
        detalle.push({ det: det.rowid, entregado: ent, cantidad: Math.max(1, cant), medida: med });
        if (ent && med !== '' && det.tipo_medida && det.tipo_medida !== 'NINGUNA') {
          medidas.set(det.tipo_medida, med);
        }
      }
      if (cx.detalle.length === 0) {
        return falla(
          'El empleado no tiene elementos para entregar: asígnale un grupo de dotación o cambia la forma de entrega.',
        );
      }
      if (!alguno) return falla('Marca al menos un elemento entregado.');
      Object.assign(cambios, { fkEmisor: null, referencia: null, valor: '0' });
      if (!cx.inventario.activo) deseado = null;
      else if (cx.yaMovida || en_.estado !== 'ENTREGADO') {
        deseado = new Map();
        const bodega =
          Math.trunc(Number(d.fk_entrepot ?? 0)) ||
          0 ||
          en_.fk_entrepot ||
          cx.inventario.bodegaDefecto ||
          0;
        const porDet = new Map(cx.detalle.map((x) => [x.rowid, x]));
        for (const x of detalle) {
          x.producto = null;
          if (!x.entregado) continue;
          const det = porDet.get(x.det);
          const prod = productoPara(cx.inventario.productos.get(det?.fk_elemento ?? 0), x.medida);
          if (prod === -1) {
            return falla(
              `No hay producto del inventario para ${det?.label ?? ''} talla ${x.medida}: agrégalo en Configuración › Dotación › Elementos.`,
            );
          }
          if (!prod) continue;
          if (!bodega) return falla('Elige la bodega de donde sale la dotación.');
          x.producto = prod;
          const k = claveStock(prod, bodega);
          deseado.set(
            k,
            (deseado.get(k) ?? Decimal.CERO).restar(Decimal.desdeTexto(String(x.cantidad))),
          );
        }
        if (bodega && !cx.inventario.bodegas.includes(bodega)) {
          return falla('La bodega elegida no existe o está cerrada.');
        }
        cambios.fkEntrepot = deseado.size > 0 ? bodega : null;
      }
    } else {
      const emisor = Math.trunc(Number(d.fk_emisor ?? 0)) || 0;
      let valor: Decimal;
      try {
        valor = Decimal.desdeValorPhp(d.valor ?? 0).redondear(2);
      } catch {
        valor = Decimal.CERO;
      }
      const ref = phpTrim(phpString(d.referencia));
      if (!cx.emisores.includes(emisor)) {
        return falla(`Elige el emisor ${forma === 'VALE' ? 'del vale.' : 'de la tarjeta.'}`);
      }
      if (!valor.mayorQue(Decimal.CERO)) {
        return falla(
          `Escribe el valor ${forma === 'VALE' ? 'del vale.' : 'cargado en la tarjeta.'}`,
        );
      }
      if (largo(ref) > 50) return falla('El número es muy largo.');
      Object.assign(cambios, {
        fkEmisor: emisor,
        valor: valor.toString(),
        referencia: ref === '' ? null : ref,
      });
    }
  }
  if (deseado !== null && deseado.size === 0) cambios.fkEntrepot = null;
  if (Object.hasOwn(d, 'observaciones')) {
    const obs = phpTrim(phpString(d.observaciones));
    cambios.observaciones = obs === '' ? null : mbSubstr(obs, 255);
  }
  return {
    ok: true,
    valor: {
      cambios,
      detalle,
      medidas: [...medidas],
      deseado,
      limpiarProductos:
        deseado !== null && deseado.size === 0 && cx.yaMovida && detalle.length === 0,
    },
  };
}
