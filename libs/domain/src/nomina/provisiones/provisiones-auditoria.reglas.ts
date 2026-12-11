import { type Decimal } from '@erp/shared';
import { type ConceptoProvisionMes, CONCEPTOS_PROVISION_MES } from '../prestaciones/provisiones.js';
import { CERO, dec } from '../prestaciones/redondeo.js';
import { CONCEPTOS, type ConfigProvisiones, fmtPct, fmtPesos, MOTIVOS } from './provisiones.js';
import { type EmpleadoEsperado, type EsperadoMes, type Totales } from './provisiones.tipos.js';

/** Auditoría de provisiones contra lo contabilizado y lo guardado, y el detalle por concepto. */

// ─── Auditoría ───────────────────────────────────────────────────────────────
/** Lo contabilizado por concepto; null = no se contabiliza en la nómina (no se compara). */
export type Contabilizado = Record<ConceptoProvisionMes, Decimal | null>;

/** Fila guardada del mes, ya leída como decimales. */
export type Guardado = Partial<Record<ConceptoProvisionMes, Decimal>> & { id: number };

export interface ConceptoAuditoria {
  concepto: ConceptoProvisionMes;
  label: string;
  guardado: Decimal;
  esperado: Decimal;
  contabilizado: Decimal | null;
  dif_guardado: Decimal;
  dif_contable: Decimal | null;
}

const supera = (d: Decimal, tol: Decimal) => d.absoluto().mayorQue(tol);

/** ¿La fila guardada difiere de lo esperado en algún concepto (más que la tolerancia)? */
export function difiereGuardado(
  guardado: Guardado | null,
  totales: Totales,
  tol: Decimal,
): boolean {
  return CONCEPTOS_PROVISION_MES.some((k) =>
    supera((guardado?.[k] ?? CERO).restar(totales[k]), tol),
  );
}

/** Comparación Guardado / Esperado / Contabilizado del mes (ProvisionesNomina::auditoria). */
export function auditoriaConceptos(
  guardado: Guardado | null,
  totales: Totales,
  contabilizado: Contabilizado,
  tol: Decimal,
): { conceptos: ConceptoAuditoria[]; alertaGuardado: boolean; alertaContable: boolean } {
  let alertaGuardado = false;
  let alertaContable = false;
  const conceptos = CONCEPTOS_PROVISION_MES.map((k): ConceptoAuditoria => {
    const vg = guardado?.[k] ?? CERO;
    const ve = totales[k];
    const vc = contabilizado[k];
    const d1 = vg.restar(ve);
    const d2 = vc === null ? null : ve.restar(vc);
    if (supera(d1, tol)) alertaGuardado = true;
    if (d2 !== null && supera(d2, tol)) alertaContable = true;
    return {
      concepto: k,
      label: CONCEPTOS[k],
      guardado: vg,
      esperado: ve,
      contabilizado: vc,
      dif_guardado: d1,
      dif_contable: d2,
    };
  });
  return { conceptos, alertaGuardado, alertaContable };
}

// ─── Detalle de la pantalla ─────────────────────────────────────────────────
/** Valor de un concepto del detalle con su fórmula y motivo agregado. */
export interface ConceptoDetalle {
  valor: Decimal;
  formula: string;
  nota: string | null;
  motivo_codigo: string | null;
  motivo_texto: string | null;
  desglose?: { nomina: Decimal; liquidaciones: Decimal };
}

const CLAVES_DETALLE = [
  ...CONCEPTOS_PROVISION_MES,
  'salud_empleado',
  'pension_empleado',
  'fsp_empleado',
] as const;

const BLOQUES: Record<string, Array<[string, string]>> = {
  total_seguridad_social: [
    ['salud', 'Salud'],
    ['pension', 'Pensión'],
    ['riesgos_laborales', 'ARL'],
  ],
  total_parafiscales: [
    ['caja_compensacion', 'Caja'],
    ['icbf', 'ICBF'],
    ['sena', 'SENA'],
  ],
  total_empleado: [
    ['salud_empleado', 'Salud'],
    ['pension_empleado', 'Pensión'],
    ['fsp_empleado', 'Solidaridad'],
  ],
};

function valorDetalle(e: EmpleadoEsperado, k: string): Decimal {
  if (k === 'total_neto') return e.valores.total_neto;
  return e.explicacion?.[k]?.valor ?? (e.valores as Partial<Record<string, Decimal>>)[k] ?? CERO;
}

/**
 * Conceptos del detalle de un mes o de una liquidación (ProvisionesNomina::detalle): totales con
 * su fórmula (por liquidación, por clase de riesgo o por empleados), el motivo más frecuente y los
 * bloques (seguridad social, parafiscales, a cargo del empleado). Las liquidaciones de contrato se
 * suman solo en el mes completo.
 */
export function conceptosDetalle(
  esp: EsperadoMes,
  filas: readonly EmpleadoEsperado[],
  liquidacion: number | null,
  cfg: ConfigProvisiones,
): Record<string, ConceptoDetalle> {
  const P = fmtPesos;
  const refs = new Map(esp.liquidaciones.map((l) => [l.id, l.ref]));
  const totales = new Map<string, Decimal>(CLAVES_DETALLE.map((k) => [k, CERO]));
  const porLiq = new Map<number, Map<string, Decimal>>();
  for (const f of filas) {
    let tl = porLiq.get(f.fk_liquidacion);
    if (!tl) porLiq.set(f.fk_liquidacion, (tl = new Map<string, Decimal>()));
    for (const k of CLAVES_DETALLE) {
      const v = valorDetalle(f, k);
      totales.set(k, (totales.get(k) ?? CERO).sumar(v));
      tl.set(k, (tl.get(k) ?? CERO).sumar(v));
    }
  }

  const conceptos: Record<string, ConceptoDetalle> = {};
  for (const k of CLAVES_DETALLE) {
    const valor = totales.get(k) ?? CERO;
    if (filas.length === 0) {
      conceptos[k] = {
        valor: CERO,
        formula: 'Sin nóminas = $0',
        nota: null,
        motivo_codigo: 'SIN_NOMINAS',
        motivo_texto: 'No hay nóminas validadas en este período.',
      };
      continue;
    }
    // ARL: siempre el desglose por clase de riesgo y tarifa
    const porClase = new Map<string, { v: Decimal; n: number }>();
    if (k === 'riesgos_laborales') {
      for (const f of filas) {
        const x = f.explicacion?.riesgos_laborales;
        const clase = x?.clase ?? '';
        const prev = porClase.get(clase) ?? { v: CERO, n: 0 };
        porClase.set(clase, { v: prev.v.sumar(x?.valor ?? CERO), n: prev.n + 1 });
      }
    }
    let nota: string | null = null;
    if (porClase.size > 0) {
      nota = [...porClase].map(([c, d]) => `${c}: ${P(d.v)} (${d.n} empl.)`).join(' · ');
    } else if (k === 'caja_compensacion') {
      nota = '4 %: no tiene exoneración.';
    }
    let formula: string;
    if (!liquidacion && porLiq.size > 1) {
      formula = `${[...porLiq]
        .map(([id, tl]) => `${refs.get(id) ?? id} ${P(tl.get(k) ?? CERO)}`)
        .join(' + ')} = ${P(valor)}`;
    } else if (porClase.size > 0) {
      formula = `${[...porClase].map(([c, d]) => `${c}: ${P(d.v)}`).join(' + ')} = ${P(valor)}`;
    } else {
      formula = `Suma de ${filas.length} fila(s) de empleados = ${P(valor)}`;
    }
    // Motivo agregado: el más frecuente (empate: el primero que aparece)
    const codigos = new Map<string, EmpleadoEsperado[]>();
    for (const f of filas) {
      const cod = f.explicacion?.[k]?.motivo_codigo;
      if (cod) codigos.set(cod, [...(codigos.get(cod) ?? []), f]);
    }
    let codigo: string | null = null;
    let textoMotivo: string | null = null;
    if (codigos.size > 0) {
      let mejor: [string, EmpleadoEsperado[]] | null = null;
      for (const par of codigos) if (!mejor || par[1].length > mejor[1].length) mejor = par;
      const [cod, lista] = mejor as [string, EmpleadoEsperado[]];
      codigo = cod;
      const n = lista.length;
      if (cod === 'EXONERADO_114_1') {
        let sin = CERO;
        let ibc = CERO;
        for (const f of lista) {
          sin = sin.sumar(f.explicacion?.[k]?.sin_exoneracion ?? CERO);
          ibc = ibc.sumar(f.base_aportes);
        }
        const tasa = filas[0]?.explicacion?.[k]?.tasa ?? CERO;
        textoMotivo = `${
          n === filas.length
            ? `Exonerada (Art. 114-1 E.T.): los ${n} empleado(s) ganan menos de 10 SMMLV (`
            : `Exonerada para ${n} de ${filas.length} empleado(s), que ganan menos de 10 SMMLV (`
        }${P(cfg.aportes.smmlv.multiplicar(dec(10)))}). Sin exoneración sería ${P(sin)} (${fmtPct(tasa)} del IBC del período ${P(ibc)}).`;
      } else {
        textoMotivo = `${n} fila(s) de empleados ${MOTIVOS[cod] ?? ''}.`;
      }
    }
    conceptos[k] = { valor, formula, nota, motivo_codigo: codigo, motivo_texto: textoMotivo };
  }

  // Aportes del empleador de las liquidaciones de contrato del mes: se suman al concepto
  if (!liquidacion) {
    for (const [k, vLiq] of Object.entries(esp.aportesLiquidaciones)) {
      if (!vLiq.mayorQue(CERO)) continue;
      const c = conceptos[k];
      if (!c) continue;
      const vNom = c.valor;
      const suma = vNom.sumar(vLiq);
      c.valor = suma;
      c.nota =
        `${c.nota ?? ''} Nómina ${P(vNom)} + liquidaciones de contrato ${P(vLiq)} = ${P(suma)}.`.trim();
      c.formula = `Nómina ${P(vNom)} + liquidaciones de contrato ${P(vLiq)} = ${P(suma)}`;
      c.desglose = { nomina: vNom, liquidaciones: vLiq };
    }
  }

  // Totales de cada bloque de la pantalla
  for (const [kb, partes] of Object.entries(BLOQUES)) {
    let v = CERO;
    const txt: string[] = [];
    for (const [kp, lbl] of partes) {
      const vp = conceptos[kp]?.valor ?? CERO;
      v = v.sumar(vp);
      txt.push(`${lbl} ${P(vp)}`);
    }
    conceptos[kb] = {
      valor: v,
      formula: `${txt.join(' + ')} = ${P(v)}`,
      nota: null,
      motivo_codigo: null,
      motivo_texto: null,
    };
  }
  return conceptos;
}
