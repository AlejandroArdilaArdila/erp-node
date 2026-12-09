import { Injectable } from '@nestjs/common';
import type { LegacyEjecutor } from '@erp/database';
import { ConstantesService } from '@erp/domain/configuracion';
import { Decimal, phpEntero } from '@erp/shared';
import { BaseNominaRepositorio } from './base-nomina.repositorio.js';
import { type Festivos, tipoNomina } from './calendario.js';
import { aniosEntre } from './fechas.js';

/** Ventana de horas nocturnas (HORA_NOCTURNA_INICIO / FIN), HH:00. */
export interface VentanaNocturna {
  inicio: string;
  fin: string;
}

/** Ventana nocturna de HORA_NOCTURNA_INICIO/FIN (21 a 6 si no están o valen 0). */
export function ventanaNocturna(
  inicio: string | undefined,
  fin: string | undefined,
): VentanaNocturna {
  const h = (v: string | undefined, def: number) => {
    const n = /^\s*[+-]?\d+/.exec(v ?? '');
    return `${String((n ? Number(n[0]) : 0) || def).padStart(2, '0')}:00`;
  };
  return { inicio: h(inicio, 21), fin: h(fin, 6) };
}

/** Parámetros de nómina (constantes de Dolibarr, llx_const) ya interpretados. */
export interface ParametrosNomina {
  /** TIPO_NOMINA: 1 semanal, 2 quincenal, 3 mensual (mensual si no está). */
  tipoNomina: number;
  /** HORAS_MES (240 si no está). */
  horasMes: number;
  /** HORAS_MES / 30 en minutos (jornada diaria). */
  jornadaDiariaMin: number;
  noche: VentanaNocturna;
  /** Módulo integrostime activo (MAIN_MODULE_INTEGROSTIME). */
  integrostimeActivo: boolean;
  /** NOMINA_TURNOS_EXIGIR_CONFIRMACION_FICHAJE. */
  exigirConfirmacionFichaje: boolean;
  /** NOMINA_GROUP_ID (0 si no está). */
  idGrupoConstante: number;
  /** SALARIO_MINIMO y RIESGO_ARL_MINIMO tal como están guardados ('' si no). */
  salarioMinimo: string;
  riesgoArlMinimo: string;
}

const NOMBRES = [
  'TIPO_NOMINA',
  'HORAS_MES',
  'HORA_NOCTURNA_INICIO',
  'HORA_NOCTURNA_FIN',
  'MAIN_MODULE_INTEGROSTIME',
  'NOMINA_TURNOS_EXIGIR_CONFIRMACION_FICHAJE',
  'NOMINA_GROUP_ID',
  'SALARIO_MINIMO',
  'RIESGO_ARL_MINIMO',
];

/** Salario mínimo y auxilio de transporte mensual de un año. */
export interface ValoresDelAnio {
  smmlv: Decimal;
  auxilio: Decimal;
}

/** Texto numérico positivo a Decimal; null si no lo es. */
const positivo = (v: string | undefined): Decimal | null => {
  const t = (v ?? '').trim();
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const d = Decimal.desdeTexto(t);
  return d.mayorQue(Decimal.desdeTexto('0')) ? d : null;
};

/** Interpreta las constantes de nómina (los valores por omisión son los del PHP). */
export function parametrosDe(v: ReadonlyMap<string, string>): ParametrosNomina {
  const horasMes = phpEntero(v.get('HORAS_MES')) || 240;
  const modulo = v.get('MAIN_MODULE_INTEGROSTIME');
  return {
    tipoNomina: tipoNomina(v.get('TIPO_NOMINA')),
    horasMes,
    jornadaDiariaMin: Math.round((horasMes / 30) * 60),
    noche: ventanaNocturna(v.get('HORA_NOCTURNA_INICIO'), v.get('HORA_NOCTURNA_FIN')),
    integrostimeActivo: !!modulo && modulo !== '0',
    exigirConfirmacionFichaje: phpEntero(v.get('NOMINA_TURNOS_EXIGIR_CONFIRMACION_FICHAJE')) !== 0,
    idGrupoConstante: phpEntero(v.get('NOMINA_GROUP_ID')),
    salarioMinimo: v.get('SALARIO_MINIMO') ?? '',
    riesgoArlMinimo: v.get('RIESGO_ARL_MINIMO') ?? '',
  };
}

/**
 * Punto único para lo que todos los bloques de nómina leen de la configuración y del calendario:
 * parámetros (TIPO_NOMINA, HORAS_MES, horario nocturno…), el grupo de empleados de nómina y los
 * festivos. Así cada bloque no lee las constantes con sus propios valores por omisión.
 */
@Injectable()
export class ParametrosNominaService {
  constructor(
    private readonly constantes: ConstantesService,
    private readonly base: BaseNominaRepositorio,
  ) {}

  async parametros(): Promise<ParametrosNomina> {
    return parametrosDe(await this.constantes.valores(NOMBRES));
  }

  /** rowid del grupo de empleados de nómina en la entidad; null si no hay. */
  async idGrupoNomina(entidad: number, ej?: LegacyEjecutor): Promise<number | null> {
    const { idGrupoConstante } = await this.parametros();
    return this.base.grupoNomina(idGrupoConstante, entidad, ej);
  }

  /**
   * Salario mínimo y auxilio de transporte del año, con la regla del liquidador
   * (getDatosLiquidador): la fila de ese año en "Nomina Año Fiscal" (llx_c_nomina_configuracion) y,
   * si no está, las constantes SALARIO_MINIMO y AUXILIO_TRANSPORTE. null si no hay ninguno.
   *
   * Corrige Dolibarr: primas y cesantías tomaban el último año configurado anterior (en mercaboy,
   * 2020): con el mínimo de 2020 un salario de 1.759.905 superaba dos mínimos y la base quedaba sin
   * auxilio de transporte, aunque la nómina sí lo pagaba.
   */
  async valoresAnio(anio: number, ej?: LegacyEjecutor): Promise<ValoresDelAnio | null> {
    const f = await this.base.valoresAnioFiscal(anio, ej);
    if (f) return { smmlv: Decimal.desdeTexto(f.smmlv), auxilio: Decimal.desdeTexto(f.auxilio) };
    const c = await this.constantes.valores(['SALARIO_MINIMO', 'AUXILIO_TRANSPORTE']);
    const smmlv = positivo(c.get('SALARIO_MINIMO'));
    const auxilio = positivo(c.get('AUXILIO_TRANSPORTE'));
    return smmlv && auxilio ? { smmlv, auxilio } : null;
  }

  /** Festivos de los años que toca el rango. */
  festivosEntre(inicio: string, fin: string, ej?: LegacyEjecutor): Promise<Festivos> {
    return this.base.festivos(aniosEntre(inicio, fin), ej);
  }
}
