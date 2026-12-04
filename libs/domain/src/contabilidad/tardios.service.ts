import { BadRequestException, Injectable } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { diaSiguiente, formatearFecha, Reloj } from '@erp/shared';
import { BloqueosPeriodosRepositorio } from './bloqueos-periodos.repositorio.js';
import {
  esGrupoBloqueo,
  GRUPOS_BLOQUEO,
  type GrupoBloqueo,
  mayusculaInicial,
  nombreTipo,
} from './bloqueos-periodos.reglas.js';
import { InformesCierreRepositorio } from './informes-cierre.repositorio.js';

const ENTIDAD = 1;
const ORIGEN = 'confBloqueos';
/** Meses del historial con que se calcula el promedio (INTEGROS_TARDIOS_MESES_HISTORIAL). */
const MESES_HISTORIAL = 3;
const MAX_DETALLE = 500;
const C = {
  umbral: 'INTEGROS_BLOQUEO_TARDIOS_UMBRAL',
  responsables: 'INTEGROS_BLOQUEO_TARDIOS_RESPONSABLES',
} as const;

export interface AreaTardios {
  clave: GrupoBloqueo;
  etiqueta: string;
  /** Documentos tardíos de cada mes del historial (del más antiguo al más reciente). */
  historial: number[];
  promedio: number;
  /** El doble del promedio, mínimo 2. */
  sugerido: number;
  umbral: number;
  umbralConfigurado: boolean;
  actual: number;
  responsables: number[];
}

export interface ResumenTardios {
  meses: string[];
  mesActual: string;
  areas: AreaTardios[];
}

export interface DocumentoTardioDetalle {
  area: string;
  tipo: string;
  ref: string;
  fecha: string;
  registrado: string;
  diasDespues: number;
}

/** 'AAAA-MM' válido (mes 01 a 12). */
export function esMes(mes: string): boolean {
  const m = /^(\d{4})-(\d{2})$/.exec(mes);
  return !!m && Number(m[2]) >= 1 && Number(m[2]) <= 12;
}

/** Primer y último día de un mes 'AAAA-MM'. */
export function limitesMes(mes: string): { desde: string; hasta: string } {
  const a = Number(mes.slice(0, 4));
  const m = Number(mes.slice(5, 7));
  const ultimo = new Date(a, m, 0).getDate();
  return { desde: `${mes}-01`, hasta: `${mes}-${String(ultimo).padStart(2, '0')}` };
}

/** Mes 'AAAA-MM' corrido n meses (negativo = hacia atrás). */
export function correrMes(mes: string, n: number): string {
  const total = Number(mes.slice(0, 4)) * 12 + Number(mes.slice(5, 7)) - 1 + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

/**
 * Días después del fin del mes en que se registró: floor((registrado − fin del mes 23:59:59) /
 * 1 día) + 1, con las dos horas en hora local (integrosTardiosDetalle).
 */
export function diasDespues(registrado: string, hasta: string): number {
  const ts = (texto: string) => {
    const [f = '', h = '00:00:00'] = texto.split(' ');
    const [a, m, d] = f.split('-').map(Number);
    const [hh, mi, ss] = h.split(':').map(Number);
    return Date.UTC(a ?? 0, (m ?? 1) - 1, d ?? 1, hh ?? 0, mi ?? 0, ss ?? 0);
  };
  return Math.floor((ts(registrado) - ts(`${hasta} 23:59:59`)) / 86_400_000) + 1;
}

/** Documentos tardíos de una área por doc_type del libro. */
function areaDeTipo(docType: string): GrupoBloqueo | null {
  for (const [clave, g] of Object.entries(GRUPOS_BLOQUEO)) {
    if ((g.tipos as readonly string[]).includes(docType)) return clave as GrupoBloqueo;
  }
  return null;
}

/**
 * Documentos registrados tarde (custom/integros/lib/periodo_bloqueo_tardios.lib.php). Las áreas
 * tienen hasta el día de cierre para dejar el mes listo; algunos documentos después de terminado
 * el mes son normales, muchos encienden la alarma y se avisa al jefe del área. Un documento del
 * mes es tardío si su asiento se registró después del último día del mes. "Muchos" se mide
 * contra el historial de cada área: umbral configurable, con uno sugerido (el doble del promedio
 * de los últimos 3 meses, mínimo 2).
 */
@Injectable()
export class TardiosService {
  constructor(
    private readonly repositorio: InformesCierreRepositorio,
    private readonly bloqueos: BloqueosPeriodosRepositorio,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  /**
   * Mes anterior al de hoy. Corrige integros: el PHP de este servidor no tiene date.timezone y
   * tomaba "hoy" en UTC (desde las 7 p. m. del último día ya era el mes siguiente); ahora local.
   */
  mesAnterior(): string {
    return correrMes(formatearFecha(this.reloj.ahora()).slice(0, 7), -1);
  }

  /** integrosTardiosConteoMes: documentos tardíos del mes por área. */
  private async conteoMes(mes: string): Promise<Record<GrupoBloqueo, number>> {
    const { desde, hasta } = limitesMes(mes);
    const conteo = Object.fromEntries(Object.keys(GRUPOS_BLOQUEO).map((g) => [g, 0])) as Record<
      GrupoBloqueo,
      number
    >;
    const porTipo = await this.repositorio.tardiosPorTipo(
      ENTIDAD,
      desde,
      hasta,
      diaSiguiente(hasta),
    );
    for (const [docType, n] of porTipo) {
      const area = areaDeTipo(docType);
      if (area) conteo[area] += n;
    }
    return conteo;
  }

  /** Umbrales configurados por área (números de 0 en adelante). */
  private umbrales(valor: string | undefined): Partial<Record<string, number>> {
    const out: Partial<Record<string, number>> = {};
    for (const [area, n] of Object.entries(leerObjeto(valor))) {
      const v =
        typeof n === 'number' ? n : typeof n === 'string' && n.trim() !== '' ? Number(n) : NaN;
      if (Number.isFinite(v) && Math.trunc(v) >= 0) out[area] = Math.trunc(v);
    }
    return out;
  }

  /** Usuarios que reciben el aviso de cada área. */
  private responsables(valor: string | undefined): Partial<Record<string, number[]>> {
    const out: Partial<Record<string, number[]>> = {};
    for (const [area, ids] of Object.entries(leerObjeto(valor))) {
      out[area] = (Array.isArray(ids) ? ids : [ids])
        .map((x) => Math.trunc(Number(x)))
        .filter((x) => Number.isFinite(x) && x !== 0);
    }
    return out;
  }

  /** integrosTardiosResumen: historial, promedio, sugerido y umbral por área. */
  async resumen(mes: string | null = null): Promise<ResumenTardios> {
    const mesActual = mes && esMes(mes) ? mes : this.mesAnterior();
    const meses: string[] = [];
    for (let i = MESES_HISTORIAL; i >= 1; i--) meses.push(correrMes(mesActual, -i));
    const [conteos, actual, valores] = await Promise.all([
      Promise.all(meses.map((m) => this.conteoMes(m))),
      this.conteoMes(mesActual),
      this.constantes.valores(Object.values(C)),
    ]);
    const umbrales = this.umbrales(valores.get(C.umbral));
    const responsables = this.responsables(valores.get(C.responsables));
    const areas = (Object.keys(GRUPOS_BLOQUEO) as GrupoBloqueo[]).map((clave) => {
      const historial = conteos.map((c) => c[clave]);
      const promedio = historial.reduce((a, b) => a + b, 0) / historial.length;
      const sugerido = Math.max(2, Math.ceil(promedio * 2));
      const configurado = umbrales[clave];
      return {
        clave,
        etiqueta: GRUPOS_BLOQUEO[clave].etiqueta,
        historial,
        promedio: Math.round(promedio * 10) / 10,
        sugerido,
        umbral: configurado ?? sugerido,
        umbralConfigurado: configurado !== undefined,
        actual: actual[clave],
        responsables: responsables[clave] ?? [],
      };
    });
    return { meses, mesActual, areas };
  }

  /** integrosTardiosExcedidos: áreas cuyo mes superó el umbral. */
  async excedidos(mes: string): Promise<AreaTardios[]> {
    return (await this.resumen(mes)).areas.filter((a) => a.actual > a.umbral);
  }

  /** ¿Algún área tiene a quién avisar? */
  async hayResponsables(): Promise<boolean> {
    const valores = await this.constantes.valores([C.responsables]);
    return Object.values(this.responsables(valores.get(C.responsables))).some(
      (ids) => !!ids?.length,
    );
  }

  /**
   * integrosTardiosDetalle: documentos tardíos del mes, opcionalmente de una sola área (un área
   * que no existe = todas), los registrados más recientemente primero. Mes inválido: ninguno.
   */
  async detalle(mes: string, area: string | null): Promise<DocumentoTardioDetalle[]> {
    if (!esMes(mes)) return [];
    const { desde, hasta } = limitesMes(mes);
    const docTypes = area && esGrupoBloqueo(area) ? GRUPOS_BLOQUEO[area].tipos : null;
    const filas = await this.repositorio.tardiosDetalle(
      ENTIDAD,
      desde,
      hasta,
      diaSiguiente(hasta),
      docTypes,
      MAX_DETALLE,
    );
    return filas.map((f) => {
      const a = areaDeTipo(f.docType);
      return {
        area: a ? GRUPOS_BLOQUEO[a].etiqueta : '',
        tipo: mayusculaInicial(nombreTipo(f.docType)),
        ref: f.ref,
        fecha: f.fecha,
        registrado: f.registrado,
        diasDespues: diasDespues(f.registrado, hasta),
      };
    });
  }

  /**
   * postTardios: umbral (vacío = el sugerido) y responsables por área. Corrige integros: un umbral
   * que no es número se guardaba como 0 (avisar siempre); ahora se rechaza.
   */
  async guardar(actor: UsuarioAutenticado, cuerpo: unknown): Promise<ResumenTardios> {
    const c = cuerpo && typeof cuerpo === 'object' ? (cuerpo as Record<string, unknown>) : {};
    const pedidosUmbral = objeto(c.umbrales);
    const pedidosResp = objeto(c.responsables);
    const umbrales: Record<string, number> = {};
    const responsables: Record<string, number[]> = {};
    for (const area of Object.keys(GRUPOS_BLOQUEO) as GrupoBloqueo[]) {
      const v = pedidosUmbral[area];
      if (v !== undefined && v !== null && v !== '') {
        const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.trim()) : NaN;
        if (!Number.isInteger(n) || n < 0 || n > 100_000) {
          throw new BadRequestException({
            error: `Revisa el umbral de ${GRUPOS_BLOQUEO[area].etiqueta}: debe ser un número de 0 en adelante.`,
          });
        }
        umbrales[area] = n;
      }
      const ids = pedidosResp[area];
      responsables[area] = [
        ...new Set(
          (Array.isArray(ids) ? ids : [])
            .map((x) => Math.trunc(Number(x)))
            .filter((x) => Number.isInteger(x) && x > 0),
        ),
      ];
    }
    // json_encode de PHP: un arreglo vacío es "[]"
    const jsonUmbrales = Object.keys(umbrales).length ? JSON.stringify(umbrales) : '[]';
    await this.transacciones.ejecutar(async (tx) => {
      await this.constantes.guardar(tx, C.umbral, jsonUmbrales, ENTIDAD);
      await this.constantes.guardar(tx, C.responsables, JSON.stringify(responsables), ENTIDAD);
      await this.bloqueos.registrar(tx, {
        entidad: ENTIDAD,
        idBloqueo: null,
        accion: 'config_tardios',
        idUsuario: actor.id,
        origen: ORIGEN,
        detalle: `Umbrales: ${jsonUmbrales}`,
      });
    });
    return this.resumen();
  }
}

function objeto(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

/** JSON de una constante como objeto ('{}' si no es un objeto). */
function leerObjeto(valor: string | undefined): Record<string, unknown> {
  try {
    return objeto(JSON.parse(valor ?? '{}'));
  } catch {
    return {};
  }
}
