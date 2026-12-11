import { Decimal, mbSubstr, phpString, phpTrim } from '@erp/shared';
import { type ConfigDotacion, type ContratoDotacion } from './dotacion-config.reglas.js';
import {
  type Aplica,
  APLICA,
  en,
  falla,
  fechaCorta,
  type Forma,
  FORMAS,
  largo,
  mesesAntes,
  normalizarCargo,
  normalizarMedida,
  numeroCol,
  type Resultado,
  TIPOS_MEDIDA,
} from './dotacion.js';

/** Derecho de cada empleado a la dotación (criterios), grupos de elementos y ficha de medidas. */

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
