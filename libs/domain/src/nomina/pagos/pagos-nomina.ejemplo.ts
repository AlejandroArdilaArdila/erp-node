import { Decimal } from '@erp/shared';
import type { CalculoAnticipoVacaciones } from '../vacaciones/vacaciones.service.js';

/** Datos de ejemplo de las pruebas del orquestador de pagos (no se usa en producción). */
const d = (v: string) => Decimal.desdeTexto(v);

/** Anticipo de 1.000.000 + 2 días de descanso (100.000), provisión 800.000 y gasto 200.000. */
export function calculoAnticipoEjemplo(sobre: Partial<CalculoAnticipoVacaciones> = {}) {
  return {
    anticipo: {} as never,
    vacacion: {
      id: 12,
      idUsuario: 3,
      inicio: '2026-12-14',
      fin: '2026-12-29',
      dias: 10,
      valor: '1000000',
      fkEgreso: 0,
      egresoEstado: null,
    },
    empleado: {
      nombre: 'Ana Pérez',
      salario: '1500000',
      tipoContrato: 104,
      tipoContratoTexto: 'indefinido',
      pensionado: false,
      pensionadoDescuentaSalud: false,
      rol: 2,
      eps: { id: 10, nombre: 'EPS A', soc: 501 },
      afp: { id: 11, nombre: 'AFP B', soc: 502 },
      caja: { id: 12, nombre: 'Caja C', soc: null },
      centroCostos: 7,
    },
    liquidacion: {
      valor: d('1000000'),
      diasDescanso: 2,
      valorDescanso: d('100000'),
      total: d('1100000'),
      salud: d('44000'),
      pension: d('44000'),
      fondoSolidaridad: d('0'),
      retencion: d('0'),
      neto: d('1012000'),
      aportePensionEmpresa: d('132000'),
      aporteCaja: d('44000'),
    },
    provisionUsada: d('800000'),
    gasto: d('200000'),
    cuentas: {
      provision: '261005',
      gasto: '510506',
      sueldo: '510503',
      retencion: null,
      porPagar: '250505',
      eps: { debito: '510569', credito: '237005' },
      afp: { debito: '510570', credito: '238030' },
      caja: { debito: '510572', credito: '237010' },
    },
    ...sobre,
  } satisfies CalculoAnticipoVacaciones;
}
