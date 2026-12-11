import { describe, expect, it } from 'vitest';
import { Decimal } from '@erp/shared';
import {
  asientoNomina,
  type ConceptoRol,
  type DatosAsientoNomina,
  descuadresPorEmpleado,
  errorPartidaDobleNomina,
  type FilaContable,
  type MovimientoNomina,
  ordenLibro,
  otrasDeducciones,
  semestrePrimaAlValidar,
  totalesAsiento,
} from './asiento-nomina.js';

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
const resumen = (m: MovimientoNomina[]) =>
  m.map((x) => `${x.naturaleza} ${x.cuenta} ${x.valor.toString()} ${x.label}`);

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

describe('asientoNomina: movimientos', () => {
  it('nómina básica: débitos y créditos en el orden de procesar, con los terceros', () => {
    const m = movimientos(fila());
    expect(resumen(m)).toEqual([
      'D 510506 1000000 Sueldos',
      'D 510530 83300 Cesantías',
      'D 510533 9996 Intereses',
      'D 510536 83300 Prima',
      'D 510539 41700 Vacaciones',
      'D 510568 5220 Gasto ARL: Sura',
      'D 510570 120000 Gasto Pensión Pat.: Protección',
      'D 510572 40000 Gasto Caja Comp.: Compensar',
      'C 237005 40000 Aportes EPS: Nueva EPS',
      'C 238030 40000 Aportes Pensión: Protección',
      'C 237006 5220 ARL por pagar: Sura',
      'C 238030 120000 Pensión Pat. por pagar: Protección',
      'C 237010 40000 Caja por pagar: Compensar',
      'C 261005 83300 Cesantías',
      'C 261010 9996 Intereses',
      'C 261020 83300 Prima',
      'C 261015 41700 Vacaciones',
      'C 250505 920000 Salarios por pagar',
    ]);
    expect(m.find((x) => x.label.startsWith('Aportes EPS'))?.idTercero).toBe(100);
    expect(m.find((x) => x.label === 'Sueldos')?.idTercero).toBeNull();
    expect(errorPartidaDobleNomina(m)).toBeNull();
  });

  it('prima pagada: cancela la provisión acumulada y el resto va al gasto', () => {
    const m = movimientos(
      fila({
        valorPrimaPeriodo: d('500000.4'),
        saldoPrima: 450000,
        provisiones: { ...fila().provisiones, prima: C },
      }),
    );
    expect(resumen(m).slice(0, 2)).toEqual([
      'D 261020 450000 Prima de Servicios - cancela provisión acumulada',
      'D 510536 50000 Prima de Servicios - gasto adicional no provisionado',
    ]);
  });

  it('prima pagada menor que lo provisionado: reversa el exceso al gasto', () => {
    const m = movimientos(
      fila({
        valorPrimaPeriodo: d(400000),
        saldoPrima: 450000,
        provisiones: { ...fila().provisiones, prima: C },
      }),
    );
    expect(resumen(m)).toContain(
      'D 261020 450000 Prima de Servicios - cancela provisión acumulada',
    );
    expect(resumen(m).at(-1)).toBe(
      'C 510536 50000 Prima de Servicios - reversión exceso de provisión',
    );
  });

  it('vacaciones pagadas: consumen la provisión hasta su saldo y el resto es gasto', () => {
    const m = movimientos(fila({ valorVacacionesPeriodo: d(300000), saldoVacaciones: 200000 }));
    const r = resumen(m);
    expect(r).toContain('D 261015 200000 Vacaciones - consume provisión');
    expect(r).toContain('D 510539 100000 Vacaciones - gasto no provisionado');
    // Ya no van a "Vacaciones consolidadas"
    expect(r.some((x) => x.includes('510540'))).toBe(false);
  });

  it('intereses de cesantías pagados: reversa la provisión y ajusta la diferencia', () => {
    const m = movimientos(
      fila({
        interesesCesantias: d('120000.9'),
        saldoIntereses: 100000,
        provisiones: { ...fila().provisiones, intereses: C },
      }),
    );
    const r = resumen(m);
    expect(r).toContain('D 261010 100000 Reversa provisión intereses cesantías');
    expect(r).toContain('D 510533 20000 Gasto intereses cesantías (ajuste)');
  });

  it('deducciones con cuenta y libranzas salen en su línea y se restan de otras deducciones', () => {
    const f = fila({
      totalDeducido: d(380000),
      totalNeto: d(620000),
      deduccionesConCuenta: [{ label: 'Deducción: Préstamo', cuenta: '138099', valor: d(100000) }],
      libranzas: [{ label: 'Libranza: Banco', idTercero: 900, valor: d(150000) }],
    });
    expect(otrasDeducciones(f).toString()).toBe('300000');
    const r = resumen(movimientos(f));
    expect(r).toContain('C 238030 50000 Otras deducciones');
    expect(r).toContain('C 138099 100000 Deducción: Préstamo');
    expect(r).toContain('C 238095 150000 Libranza: Banco');
  });

  it('bonos con cuenta salen en su línea y se restan de bonificaciones', () => {
    const r = resumen(
      movimientos(
        fila({
          bono: d(200000),
          totalNeto: d(1120000),
          bonosConCuenta: [{ label: 'Bono: Rodamiento', cuenta: '138099', valor: d(150000) }],
        }),
      ),
    );
    expect(r).toContain('D 510548 50000 Bonificaciones');
    expect(r).toContain('D 138099 150000 Bono: Rodamiento');
  });

  it('incapacidad EPS: la entidad es el tercero en cuentas de clase 1 y 4', () => {
    const m = movimientos(fila({ incapacidadEps: d(60000), totalNeto: d(920000) }));
    const inc = m.filter((x) => x.label.startsWith('Anticipo incapacidad EPS'));
    expect(inc.map((x) => `${x.naturaleza} ${x.cuenta} ${x.idTercero}`)).toEqual([
      'D 138020 100',
      'C 425050 100',
    ]);
  });

  it('incapacidad EPS con crédito clase 5: asiento en bruto contra el gasto de incapacidades', () => {
    // Vector del PHP (NominaContable, 4e6f3d5): devengado 1.000.000 con 66.667 de los días 1-2 y
    // 177.778 de la EPS → Sueldos max(0, 1000000 - 177778 - 66667) = 755.555; gasto de
    // incapacidades 244.445 (empleado); CxC 177.778 (EPS); crédito al gasto 177.778 (empleado).
    const gasto = new Map(CONCEPTOS);
    gasto.set('incapacidad_eps', concepto('Incapacidad EPS', 'DC', '138020', '519545'));
    const m = movimientos(fila({ incapacidadEps: d(177778), incapacidadEmpresa: d(66667) }), gasto);
    const r = m.map(
      (x) => `${x.naturaleza} ${x.cuenta} ${x.valor.toString()} ${x.idTercero} ${x.label}`,
    );
    expect(r).toContain('D 510506 755555 null Sueldos');
    expect(r).toContain('D 138020 177778 100 Anticipo incapacidad EPS: Nueva EPS');
    expect(r).toContain('D 519545 244445 null Incapacidad EPS: Nueva EPS');
    expect(r).toContain(
      'C 519545 177778 null Incapacidad EPS - menor valor del gasto por reconocimiento de la EPS',
    );
    expect(r.filter((x) => x.includes('Anticipo incapacidad EPS'))).toHaveLength(1);
    const deb = m.filter((x) => x.naturaleza === 'D').reduce((a, x) => a.sumar(x.valor), C);
    const cre = m.filter((x) => x.naturaleza === 'C').reduce((a, x) => a.sumar(x.valor), C);
    expect(deb.toString()).toBe(cre.toString());
  });

  it('devengos (dotación, viáticos...) al gasto de su concepto', () => {
    const con = new Map(CONCEPTOS);
    con.set('dotacion', concepto('Dotación', 'D', '510551', null));
    const m = movimientos(fila({ devengos: { dotacion: d(50000) }, totalNeto: d(970000) }), con);
    expect(resumen(m)).toContain('D 510551 50000 Dotación');
    const deb = m.filter((x) => x.naturaleza === 'D').reduce((a, x) => a.sumar(x.valor), C);
    const cre = m.filter((x) => x.naturaleza === 'C').reduce((a, x) => a.sumar(x.valor), C);
    expect(deb.toString()).toBe(cre.toString());
  });

  it('devengo con valor y sin cuenta de su concepto: error con empleado y concepto', () => {
    const r = asientoNomina(
      datos([fila({ devengos: { viaticos_ns: d(1234567.5) }, totalNeto: d(2154567.5) })]),
    );
    if (r.ok) throw new Error('debía fallar');
    expect(r.errores.map((e) => `${e.entidad}|${e.detalle}`)).toEqual([
      "Viáticos no salariales|La liquidación tiene Viáticos no salariales por $1.234.568 pero el concepto no tiene cuenta de Débito para el rol 'Operativo'.",
    ]);
  });

  it('incapacidad EPS con crédito clase 4: Sueldos completo, igual que antes', () => {
    const m = movimientos(fila({ incapacidadEps: d(177778), incapacidadEmpresa: d(66667) }));
    const r = resumen(m);
    expect(r).toContain('D 510506 1000000 Sueldos');
    expect(r.some((x) => x.includes('menor valor'))).toBe(false);
  });
});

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
