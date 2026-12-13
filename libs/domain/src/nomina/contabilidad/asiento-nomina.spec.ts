import { describe, expect, it } from 'vitest';
import { Decimal } from '@erp/shared';
import {
  type ConceptoRol,
  type DatosAsientoNomina,
  descuadresPorEmpleado,
  errorPartidaDobleNomina,
  type FilaContable,
  type MovimientoNomina,
  ordenLibro,
  semestrePrimaAlValidar,
  totalesAsiento,
} from './asiento-nomina.js';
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

const movimientos = (f: FilaContable, conceptos = CONCEPTOS): MovimientoNomina[] => {
  const r = asientoNomina(datos([f], conceptos));
  if (!r.ok) throw new Error(JSON.stringify(r.errores));
  return r.movimientos;
};

describe('ordenLibro, totales y descuadres', () => {
  const mov = (cuenta: string, cc: number | null, valor: number, n: 'D' | 'C' = 'D') =>
    ({
      idUsuario: 1,
      ref: 'L1',
      idCentroCosto: cc,
      cuenta,
      nombreCuenta: '',
      valor: d(valor),
      naturaleza: n,
      label: `${cuenta}-${cc}-${valor}`,
      idTercero: null,
    }) satisfies MovimientoNomina;

  it('agrupa por cuenta (orden de aparición) y centro de costo, sin sumar', () => {
    const r = ordenLibro([mov('A', 1, 1), mov('B', null, 2), mov('A', 2, 3), mov('A', 1, 4)]);
    expect(r.map((x) => x.label)).toEqual(['A-1-1', 'A-1-4', 'A-2-3', 'B-null-2']);
  });

  it('partida doble con tolerancia de un centavo y mensaje con valores', () => {
    expect(errorPartidaDobleNomina([mov('A', null, 100), mov('B', null, 100, 'C')])).toBeNull();
    expect(errorPartidaDobleNomina([mov('A', null, 100), mov('B', null, 101, 'C')])).toBe(
      'Error. No hay partida doble en el registro del documento. [Debito: 100.00][Credito: 101.00]',
    );
    expect(errorPartidaDobleNomina([])).toBe(
      'Error. No hay partida doble en el registro del documento [Debito: 0.00][Credito: 0.00]',
    );
    expect(totalesAsiento([mov('A', null, 0)]).lineas).toBe(0);
  });

  it('dice qué empleado no cuadra cuando las deducciones superan lo devengado', () => {
    const f = fila({
      totalDeducido: d(1080000),
      totalNeto: C,
      deduccionesConCuenta: [{ label: 'Deducción: Moto', cuenta: '138099', valor: d(1000000) }],
    });
    const m = movimientos(f);
    expect(errorPartidaDobleNomina(m)).not.toBeNull();
    expect(descuadresPorEmpleado(m, [f])).toEqual([
      expect.objectContaining({
        empleado: 'Ana Pérez',
        tipo: 'Descuadre',
        detalle: expect.stringContaining('Las deducciones superan lo devengado') as unknown,
      }),
    ]);
  });
});

describe('semestrePrimaAlValidar', () => {
  it('la última de junio y todas las de diciembre', () => {
    expect(semestrePrimaAlValidar('2026-06-30')).toEqual({ anio: 2026, semestre: 1 });
    expect(semestrePrimaAlValidar('2026-06-15')).toBeNull();
    expect(semestrePrimaAlValidar('2026-12-15 00:00:00')).toEqual({ anio: 2026, semestre: 2 });
    expect(semestrePrimaAlValidar('2026-03-31')).toBeNull();
    expect(semestrePrimaAlValidar('')).toBeNull();
  });
});
