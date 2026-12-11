import { describe, expect, it } from 'vitest';
import { Decimal } from '@erp/shared';
import { type ConceptoRol, type DatosAsientoNomina, type FilaContable } from './asiento-nomina.js';
import { asientoNomina } from './asiento-nomina-movimientos.reglas.js';

const d = (t: string | number) => Decimal.desdeTexto(String(t));

const C = Decimal.CERO;

/** Concepto D, C o DC con cuentas de ejemplo. */
const concepto = (
  label: string,
  tipo: string,
  debito: string | null,
  credito: string | null,
  extra: Partial<ConceptoRol> = {},
): ConceptoRol => ({ debito, credito, debito100: null, credito100: null, label, tipo, ...extra });

const CONCEPTOS = new Map<string, ConceptoRol>([
  ['sueldo', concepto('Sueldos', 'D', '510506', null)],
  ['horas_extras', concepto('Horas extras', 'D', '510515', null)],
  ['auxilio_transporte', concepto('Auxilio', 'D', '510527', null)],
  ['bonificaciones', concepto('Bonificaciones', 'D', '510548', null)],
  ['cesantias', concepto('Cesantías', 'DC', '510530', '261005')],
  ['intereses_cesantias', concepto('Intereses', 'DC', '510533', '261010')],
  ['prima', concepto('Prima', 'DC', '510536', '261020')],
  ['vacaciones', concepto('Vacaciones', 'DC', '510539', '261015')],
  ['retencion', concepto('Retención', 'C', null, '236505')],
  ['otras_deducciones', concepto('Otras deducciones', 'C', null, '238030')],
  ['salarios_por_pagar', concepto('Salarios por pagar', 'C', null, '250505')],
  ['libranzas', concepto('Libranzas', 'C', null, '238095')],
  ['vacaciones_consolidadas', concepto('Vacaciones consolidadas', 'D', '510540', null)],
  ['licencias_remuneradas', concepto('Licencias', 'D', '510541', null)],
  ['incapacidad_eps', concepto('Incapacidad EPS', 'DC', '138020', '425050')],
]);

const entidad = (idConfig: number, idTercero: number, nombre: string, code: string) => ({
  idConfig,
  idTercero,
  nombre,
  code,
});

function datos(filas: FilaContable[], conceptos = CONCEPTOS): DatosAsientoNomina {
  const cuentas = new Map<string, string>();
  for (const c of conceptos.values()) {
    for (const x of [c.debito, c.credito]) if (x) cuentas.set(x, `Cuenta ${x}`);
  }
  for (const x of [
    '237005',
    '237006',
    '238030',
    '237010',
    '510568',
    '510570',
    '510572',
    '138099',
  ]) {
    cuentas.set(x, `Cuenta ${x}`);
  }
  return {
    roles: new Map([[1, 'Operativo']]),
    conceptos: new Map([[1, conceptos]]),
    entidades: new Map([
      [
        1,
        new Map([
          [10, { debito: null, credito: '237005' }],
          [20, { debito: '510568', credito: '237006' }],
          [30, { debito: '510570', credito: '238030' }],
          [40, { debito: '510572', credito: '237010' }],
        ]),
      ],
    ]),
    cuentas,
    filas,
  };
}

/** Un empleado de 1.000.000 de devengado, salud y pensión 40.000, neto 920.000. */
function fila(extra: Partial<FilaContable> = {}): FilaContable {
  return {
    idUsuario: 7,
    nombre: 'Ana Pérez',
    ref: 'LIQ7-2026-03-I',
    idRol: 1,
    idCentroCosto: null,
    pensionado: false,
    eps: entidad(10, 100, 'Nueva EPS', 'EPS'),
    arl: entidad(20, 200, 'Sura', 'ARL'),
    afp: entidad(30, 300, 'Protección', 'AFP'),
    caja: entidad(40, 400, 'Compensar', 'CAJA'),
    cesantias: entidad(50, 500, 'Porvenir', 'CESANTIAS'),
    salarioDevengado: d(1000000),
    horasExtras: C,
    auxilioTransporte: C,
    bono: C,
    bonoOcasional: C,
    incapacidadEps: C,
    incapacidadArl: C,
    incapacidad100: C,
    incapacidadEmpresa: C,
    devengos: {},
    salud: d(40000),
    pension: d(40000),
    fondoSolidaridad: C,
    retencion: C,
    retencionIca: C,
    totalDeducido: d(80000),
    totalNeto: d(920000),
    aporteArl: d(5220),
    anticipos: C,
    sancionPublica: C,
    sancionPrivada: C,
    valorVacacionesPeriodo: C,
    valorLicenciaPeriodo: C,
    valorPrimaPeriodo: C,
    interesesCesantias: C,
    provisiones: {
      cesantias: d(83300),
      intereses: d(9996),
      prima: d(83300),
      vacaciones: d(41700),
      pensionPatronal: d(120000),
      caja: d(40000),
    },
    deduccionesConCuenta: [],
    libranzas: [],
    bonosConCuenta: [],
    vacacionesDobles: [],
    saldoPrima: 0,
    saldoVacaciones: 0,
    saldoIntereses: 0,
    ...extra,
  };
}

describe('asientoNomina: validación de la configuración', () => {
  it('sin rol: un solo error y no sigue validando al empleado', () => {
    const r = asientoNomina(datos([fila({ idRol: null })]));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.errores).toEqual([
      expect.objectContaining({ tipo: 'Rol', solucion: 'asignar_rol', id_empleado: 7 }),
    ]);
  });

  it('entidad sin tercero, de otro tipo y concepto faltante', () => {
    const sinLibranzas = new Map(CONCEPTOS);
    sinLibranzas.delete('libranzas');
    const r = asientoNomina(
      datos(
        [fila({ eps: entidad(10, 0, 'Nueva EPS', 'EPS'), arl: entidad(20, 200, 'Sura', 'AFP') })],
        sinLibranzas,
      ),
    );
    if (r.ok) throw new Error('debía fallar');
    expect(r.errores.map((e) => `${e.tipo}|${e.detalle}`)).toEqual([
      "EPS|La entidad de EPS (Salud) 'Nueva EPS' no tiene un tercero relacionado.",
      "ARL|La entidad 'Sura' está configurada como tipo 'AFP' pero se esperaba 'ARL'.",
      "Concepto|El concepto 'Libranzas' no está configurado para el rol 'Operativo'.",
    ]);
  });

  it('pensionado: no exige AFP', () => {
    const r = asientoNomina(datos([fila({ pensionado: true, afp: entidad(0, 0, '', '') })]));
    expect(r.ok).toBe(true);
  });

  it('incapacidad EPS con cuentas de clase equivocada', () => {
    const mal = new Map(CONCEPTOS);
    mal.set('incapacidad_eps', concepto('Incapacidad EPS', 'DC', '510506', '250505'));
    const r = asientoNomina(datos([fila({ incapacidadEps: d(50000) })], mal));
    if (r.ok) throw new Error('debía fallar');
    expect(r.errores.map((e) => e.detalle)).toEqual([
      "La cuenta de débito de 'Incapacidad EPS' (510506) debe ser una cuenta por cobrar (clase 1) para que la EPS quede como tercero y el recobro cruce bien. Rol 'Operativo'.",
      "La cuenta de crédito de 'Incapacidad EPS' (250505) debe ser de ingreso por recuperación (clase 4) o de gasto de incapacidades (clase 5). Rol 'Operativo'.",
    ]);
  });

  it('incapacidad EPS con las cuentas al revés (débito gasto, crédito CxC)', () => {
    const mal = new Map(CONCEPTOS);
    mal.set('incapacidad_eps', concepto('Incapacidad EPS', 'DC', '519545', '138020'));
    const r = asientoNomina(datos([fila({ incapacidadEps: d(50000) })], mal));
    if (r.ok) throw new Error('debía fallar');
    expect(r.errores.map((e) => e.detalle)).toEqual([
      "Las cuentas de 'Incapacidad EPS' están al revés: débito 519545 (gasto) y crédito 138020 (cuenta por cobrar). En DÉBITO va la cuenta por cobrar a la EPS (clase 1) y en CRÉDITO el gasto de incapacidades (clase 5) o el ingreso por recuperación (clase 4). Rol 'Operativo'.",
    ]);
  });

  it('deducción con cuenta que no existe y vacaciones pagadas dos veces', () => {
    const r = asientoNomina(
      datos([
        fila({
          deduccionesConCuenta: [{ label: 'Deducción: Préstamo', cuenta: '999999', valor: d(5) }],
          vacacionesDobles: ['VAC-00012'],
        }),
      ]),
    );
    if (r.ok) throw new Error('debía fallar');
    expect(r.errores.map((e) => e.tipo)).toEqual(['Deducción', 'Deducción', 'Vacaciones']);
    // 5 supera en más de un peso lo que la liquidación tiene en otras deducciones (0).
    expect(r.errores[1].detalle).toContain('superan el total de otras deducciones');
  });
});
