import { Decimal } from '@erp/shared';
import { texto } from '../comun/valores.js';
import { CATEGORIAS, DEFINICIONES } from '../recargos/tipos.js';

/** Constantes y conversiones que comparten los servicios de datos del liquidador. */

export type Fila = Record<string, unknown>;

export type Objeto = Record<string, unknown>;

/** Constantes de nómina que el liquidador recibe al abrir (liquidador_list.php → Twig). */
export const CONSTANTES = [
  'SEMANA_HABIL',
  'TIPO_NOMINA',
  'HORAS_MES',
  'SALARIO_MINIMO',
  'AUXILIO_TRANSPORTE',
  'UVT',
  'UVT_RETENCION',
  'SM_TRANSPORTE',
  // Porcentajes de horas extra y recargos: las constantes del vocabulario de nomina/recargos
  ...CATEGORIAS.map((c) => DEFINICIONES[c].constante),
  'SALUD',
  'SALUD_EMPRESA',
  'PENSION',
  'PENSION_EMPRESA',
  'PORC_ARL',
  'SM_FS',
  'PORC_FS',
  'HORA_NOCTURNA_INICIO',
  'HORA_NOCTURNA_FIN',
  'JORNADA_MAXIMA_DIARIA',
  'JORNADA_MAXIMA_SEMANAL',
  'HORAS_EXTRA_MAX_DIARIA',
  'HORAS_EXTRA_MAX_SEMANAL',
  'RETENCION_MODO_QUINCENAL',
  'RETENCION_QUINCENA_COMPLETA',
  'MAIN_INFO_COSTCENTER',
  'MAIN_MODULE_INTEGROSAC',
  'NOMINA_GROUP_ID',
];

/** Tasa legal de salud del empleador (NominaContable::TASAS_LEGALES_EMPRESA). */
export const SALUD_EMPRESA_LEGAL = Decimal.desdeTexto('0.085');

/** Columnas de la grilla que el PHP convierte a entero (buildEmployeeGridRow). */
export const ENTEROS_GRILLA = ['id_contrato', 'pensionado', 'pensionado_descuenta_salud'];

export const d = (v: unknown) => Decimal.desdeValorPhp(texto(v) ?? 0);

export const s = (v: unknown) => d(v).toString();
