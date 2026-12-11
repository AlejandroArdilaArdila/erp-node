import { Decimal, phpString, phpTrim } from '@erp/shared';
import { esFecha } from '../comun/fechas.js';
import {
  type CanalAviso,
  CANALES_AVISO,
  en,
  falla,
  FECHAS_DEFECTO,
  type Forma,
  FORMAS,
  mesesAntes,
  nombrePeriodo,
  type Resultado,
} from './dotacion.js';

/**
 * Configuración de dotación: lectura y validación de las constantes, contratos con derecho y
 * fechas límite de cada período.
 */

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
