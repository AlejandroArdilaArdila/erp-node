import type { LegacyTx } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Decimal } from '@erp/shared';
import { z } from 'zod';

/**
 * Tipos y reglas puras del orquestador de pagos de nómina (docs/nomina-pagos.md). Todo egreso de
 * nómina pasa por `PagosNominaService`; cada origen (anticipo de vacaciones, cesantías al fondo…)
 * dice qué fila bloquea, cuánto se paga (recalculado en el servidor) y cómo queda vinculado.
 */

/** Orígenes de pago de nómina con orquestador (fase 1 y la prima creada en "Crear Primas"). */
export const ORIGENES_PAGO = ['anticipo-vacaciones', 'cesantias-fondo', 'prima'] as const;
export type OrigenPago = (typeof ORIGENES_PAGO)[number];

export const esOrigenPago = (v: string): v is OrigenPago =>
  (ORIGENES_PAGO as readonly string[]).includes(v);

const CERO = Decimal.CERO;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const VALOR = /^\d{1,15}(\.\d{1,2})?$/;

/** Medio de pago: cuenta bancaria (llx_bank_account) y lo que sale de ella. */
export interface MedioPago {
  idCuenta: number;
  valor: string;
}

/** Lo que manda el navegador para pagar: fecha, medios y datos del origen (p. ej. retención). */
export interface EntradaPago {
  fecha: string;
  medios: MedioPago[];
  /** Retención en la fuente digitada (anticipo de vacaciones, como en el liquidador). */
  retencion: string | null;
}

const esquemaEntrada = z
  .object({
    fecha: z.string().regex(FECHA, 'Fecha inválida').optional(),
    medios: z
      .array(
        z
          .object({
            idCuenta: z
              .number({ error: 'Elija la cuenta de donde sale el dinero' })
              .int()
              .positive(),
            valor: z
              .union([z.string(), z.number()])
              .transform((v) => String(v).trim().replace(',', '.'))
              .refine((v) => VALOR.test(v), 'Valor de medio de pago inválido')
              .refine(
                (v) => Number(v) > 0,
                'El valor de cada medio de pago debe ser mayor que cero',
              ),
          })
          .strict(),
      )
      .min(1, 'No hay métodos de pago asignados.')
      .max(10, 'Máximo 10 medios de pago'),
    retencion: z
      .union([z.string(), z.number()])
      .nullish()
      .transform((v) =>
        v === null || v === undefined || String(v).trim() === '' ? null : String(v).trim(),
      )
      .refine((v) => v === null || VALOR.test(v), 'Retención inválida.'),
    /**
     * Monto que calculó el navegador: se acepta y se IGNORA (Corrige Dolibarr: el PHP lo usaba como
     * total del egreso). El servidor recalcula y los medios deben sumar su neto.
     */
    totalNeto: z.unknown().optional(),
  })
  .strict();

/** Valida la entrada de un pago; `hoy` es la fecha por defecto. Error: mensaje para el usuario. */
export function leerEntradaPago(cuerpo: unknown, hoy: string): EntradaPago | { error: string } {
  const r = esquemaEntrada.safeParse(cuerpo ?? {});
  if (!r.success) return { error: r.error.issues[0]?.message ?? 'Datos inválidos.' };
  const ids = r.data.medios.map((m) => m.idCuenta);
  if (new Set(ids).size !== ids.length) {
    return { error: 'Una cuenta está repetida en los medios de pago.' };
  }
  return { fecha: r.data.fecha ?? hoy, medios: r.data.medios, retencion: r.data.retencion };
}

/** Los medios deben sumar EXACTAMENTE el neto calculado en el servidor (null: cuadran). */
export function errorMediosNeto(medios: readonly MedioPago[], neto: Decimal): string | null {
  const suma = medios.reduce((s, m) => s.sumar(Decimal.desdeTexto(m.valor)), CERO);
  if (suma.redondear(2).restar(neto.redondear(2)).absoluto().mayorQue(CERO)) {
    return `Los medios de pago suman ${pesos(suma)} y el neto a pagar es ${pesos(neto)}: deben sumar exactamente el neto.`;
  }
  return null;
}

/** $ 1.234.567 (con centavos solo si los hay). */
export function pesos(v: Decimal): string {
  const d = v.redondear(2);
  const negativo = CERO.mayorQue(d);
  const [ent = '0', dec = '00'] = d.absoluto().toString().split('.');
  const decimales = dec.padEnd(2, '0').slice(0, 2);
  return `$ ${negativo ? '-' : ''}${ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.')}${decimales === '00' ? '' : `,${decimales}`}`;
}

/** Tercero de una línea contable: 0 la empresa, 2 una sociedad, 3 un empleado (user). */
export interface TerceroLinea {
  tipo: 0 | 2 | 3;
  id: number;
}

/** Línea contable de la nota de causación o del egreso. */
export interface LineaPago {
  cuenta: string;
  detalle: string;
  descripcion: string;
  debito: Decimal;
  credito: Decimal;
  tercero: TerceroLinea;
  centroCostos: number | null;
}

/** Qué se paga: lo arma el origen dentro de la transacción, con su fila ya bloqueada. */
export interface PlanPago {
  /** Neto que sale de los bancos (recalculado en el servidor). */
  neto: Decimal;
  /** Tercero del encabezado del egreso: el empleado (3) o una sociedad, p. ej. el fondo (2). */
  tercero: { tipo: 2 | 3; id: number };
  observacion: string;
  /** Nota contable de causación previa al egreso (o null). */
  nota: { observacion: string; lineas: LineaPago[] } | null;
  /** Líneas del egreso (el banco lo pone el egreso con sus medios). */
  lineasEgreso: LineaPago[];
  /** Avisos para el usuario (p. ej. una nómina en borrador que debe volver a guardarse). */
  avisos: string[];
  /** Datos del origen para vincular (p. ej. los valores del anticipo). */
  detalle?: unknown;
}

/** Documentos que genera un pago. */
export interface DocumentosPago {
  idEgreso: number;
  refEgreso: string;
  idNota: number | null;
  refNota: string | null;
  fecha: string;
}

/** Egreso (y nota) vigentes de un origen, para anularlos. */
export interface PagoVigente {
  idEgreso: number;
  idNota: number | null;
  avisos: string[];
}

/**
 * Lo que cada origen le aporta al orquestador. Todo corre dentro de la transacción del
 * orquestador, que ya tiene los candados (egresos → notas).
 */
export interface OrigenPagoNomina {
  readonly origen: OrigenPago;
  /** ¿Genera nota contable de causación? (hace falta su numeración antes de la transacción). */
  readonly conNota: boolean;
  /** Mensaje al anular. */
  readonly mensajeAnulado: string;
  /**
   * Bloquea la fila origen (FOR UPDATE), revisa que no tenga un egreso vigente (estado 10) y
   * recalcula lo que se paga. Responde con HttpException {error} si no se puede pagar.
   */
  preparar(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    idOrigen: number,
    entrada: EntradaPago,
  ): Promise<PlanPago>;
  /** Vincula el egreso (y la nota) a la fila origen (fk_egreso, fk_nota en sus tablas). */
  vincular(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    idOrigen: number,
    plan: PlanPago,
    docs: DocumentosPago,
  ): Promise<void>;
  /**
   * Bloquea la fila origen y devuelve el egreso vigente (y su nota) que se anula; HttpException
   * {error} si no tiene o si el origen no deja anularlo.
   */
  vigente(tx: LegacyTx, actor: UsuarioAutenticado, idOrigen: number): Promise<PagoVigente>;
}

/** Suma de débitos menos créditos de unas líneas. */
export function saldoLineas(lineas: readonly LineaPago[]): Decimal {
  return lineas.reduce((s, l) => s.sumar(l.debito).restar(l.credito), CERO);
}

/**
 * Revisa el plan antes de escribir nada: nota cuadrada, egreso cuadrado contra el neto (débitos −
 * créditos = neto) y neto positivo. Error: mensaje (falla del origen, no del usuario).
 */
export function errorPlan(plan: PlanPago): string | null {
  if (!plan.neto.mayorQue(CERO)) return 'No hay valor a pagar.';
  if (plan.nota && saldoLineas(plan.nota.lineas).redondear(2).absoluto().mayorQue(CERO)) {
    return 'La nota de causación no cuadra (débitos distintos de créditos).';
  }
  if (
    saldoLineas(plan.lineasEgreso)
      .redondear(2)
      .restar(plan.neto.redondear(2))
      .absoluto()
      .mayorQue(CERO)
  ) {
    return 'Las líneas del egreso no cuadran con el neto a pagar.';
  }
  return null;
}
