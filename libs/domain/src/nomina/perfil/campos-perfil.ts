import { BadRequestException } from '@nestjs/common';
import { Decimal, esDiaValido, formatearFecha } from '@erp/shared';
import type { ColumnaUsuario } from './perfil-nomina.repositorio.js';

/**
 * Campos del perfil de nómina que se guardan uno a uno (api_perfil::actualizar). Lista cerrada.
 * Corrige Dolibarr: el original ponía en el SQL el nombre de columna que llegaba en la petición
 * (`SET $elemento = …`): cualquier columna de llx_user_extrafields, o inyección SQL.
 */
export type TipoCampo = 'dinero' | 'si-no' | 'fecha' | 'entero' | 'opcion' | 'tercero';

export interface DefinicionCampo {
  /** Dónde se guarda. */
  tabla: 'user' | 'user_extrafields';
  columna: string;
  tipo: TipoCampo;
  /** Tipo del historial llx_nomina_operaciones (api_perfil: salario 6, ARL y AFP 2, caja 3, EPS 4). */
  operacion?: number;
}

const extra = (columna: string, tipo: TipoCampo, operacion?: number): DefinicionCampo => ({
  tabla: 'user_extrafields',
  columna,
  tipo,
  operacion,
});

export const CAMPOS_PERFIL: Record<string, DefinicionCampo> = {
  salary: { tabla: 'user', columna: 'salary', tipo: 'dinero', operacion: 6 },
  is_assistant: { tabla: 'user', columna: 'is_assistant', tipo: 'si-no' },
  fechaingreso: extra('fechaingreso', 'fecha'),
  // fk_soc se guarda en user_extrafields.fk_societe (como api_perfil).
  fk_soc: extra('fk_societe', 'tercero'),
  withholdingaply: extra('withholdingaply', 'si-no'),
  notlivefar: extra('notlivefar', 'si-no'),
  libranza: extra('libranza', 'si-no'),
  es_rotativo: extra('es_rotativo', 'si-no'),
  pensionado: extra('pensionado', 'si-no'),
  pensionado_descuenta_salud: extra('pensionado_descuenta_salud', 'si-no'),
  withholdingmethod: extra('withholdingmethod', 'entero'),
  semana_habil: extra('semana_habil', 'entero'),
  dia_descanso: extra('dia_descanso', 'entero'),
  dias_parcial: extra('dias_parcial', 'entero'),
  tipo_contrato: extra('tipo_contrato', 'opcion'),
  contrato_concepto: extra('contrato_concepto', 'opcion'),
  // Igual que api_perfil: ARL va con tipo 2, el mismo de AFP (el comentario de la tabla dice 1 o 5);
  // nadie lee aún ese historial. Decisión pendiente en docs/pendientes-equipo.md.
  arl: extra('arl', 'opcion', 2),
  afp: extra('afp', 'opcion', 2),
  caja: extra('caja', 'opcion', 3),
  eps: extra('eps', 'opcion', 4),
  riesgo_arl: extra('riesgo_arl', 'opcion'),
  cesantias: extra('cesantias', 'opcion'),
  rol_nomina: extra('rol_nomina', 'opcion'),
  fk_centro_costo: extra('fk_centro_costo', 'opcion'),
  ica_percent: extra('ica_percent', 'opcion'),
  // Corrige Dolibarr: perfil.js guarda la tarifa de ICA como "ica", columna que no existe (el
  // UPDATE fallaba y la API respondía éxito); el liquidador lee ica_percent.
  ica: extra('ica_percent', 'opcion'),
};

export const esColumnaUsuario = (c: string): c is ColumnaUsuario =>
  c === 'salary' || c === 'is_assistant';

const invalido = (campo: string): never => {
  throw new BadRequestException({ error: `Valor inválido para ${campo}.` });
};

/**
 * El valor a guardar (texto o NULL) según el tipo del campo, como lo convertía api_perfil:
 * casillas 1/0, fecha de ingreso desde marca de tiempo o dd/mm/aaaa.
 */
export function valorCampo(campo: string, def: DefinicionCampo, valor: unknown): string | null {
  const vacio = valor === null || valor === undefined || valor === '';
  switch (def.tipo) {
    case 'si-no':
      if (valor === true || valor === 1 || valor === '1' || valor === 'true') return '1';
      if (vacio || valor === false || valor === 0 || valor === '0' || valor === 'false') return '0';
      return invalido(campo);
    case 'dinero': {
      if (vacio) return null;
      if (typeof valor !== 'string' && typeof valor !== 'number') return invalido(campo);
      let d: Decimal;
      try {
        d = Decimal.desdeTexto(String(valor));
      } catch {
        return invalido(campo);
      }
      if (Decimal.CERO.mayorQue(d)) return invalido(campo);
      return d.toString();
    }
    case 'entero':
    case 'tercero': {
      // Corrige Dolibarr: un vacío iba como '' a una columna INT (falla en modo estricto y la API
      // respondía éxito sin guardar): se guarda NULL.
      if (vacio) return null;
      if (typeof valor !== 'string' && typeof valor !== 'number') return invalido(campo);
      const s = String(valor);
      if (!/^\d{1,9}$/.test(s)) return invalido(campo);
      return String(Number(s));
    }
    case 'fecha':
      return fechaIngreso(campo, valor);
    default: {
      // Opciones de listas (ids de diccionarios): texto; vacío como lo guardaba api_perfil ('').
      if (vacio) return '';
      if (typeof valor !== 'string' && typeof valor !== 'number') return invalido(campo);
      const s = String(valor).trim();
      if (s.length > 255) return invalido(campo);
      return s;
    }
  }
}

/**
 * Fecha de ingreso: marca de tiempo (segundos, como la envía perfil.js), dd/mm/aaaa o aaaa-mm-dd.
 * Corrige Dolibarr: vacía o inválida armaba '--' o '2026-13-40' (el UPDATE fallaba en silencio);
 * vacía se guarda NULL e inválida responde 400.
 */
function fechaIngreso(campo: string, valor: unknown): string | null {
  if (valor === null || valor === undefined || valor === '') return null;
  if (typeof valor === 'number' || (typeof valor === 'string' && /^-?\d+$/.test(valor))) {
    const segundos = Number(valor);
    if (!Number.isSafeInteger(segundos)) return invalido(campo);
    return formatearFecha(new Date(segundos * 1000));
  }
  if (typeof valor !== 'string') return invalido(campo);
  let dia = valor.trim();
  const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(dia);
  if (dmy) dia = `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  if (!esDiaValido(dia)) return invalido(campo);
  return dia;
}
