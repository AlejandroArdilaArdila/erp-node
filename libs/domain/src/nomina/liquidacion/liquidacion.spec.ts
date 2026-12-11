import { Decimal } from '@erp/shared';
import {
  enteroPhp,
  esNumericoPhp,
  fechaPeriodo,
  leerEmpleado,
  leerPayroll,
  mesDe,
  mesesLiquidacion,
  periodoVigencia,
  porcentajeArl,
  refBorrador,
  refEmpleado,
  refLiquidacion,
  sumaArl,
} from './liquidacion.js';
import {
  armarSnapshot,
  descripcionHistorial,
  diferencias,
  miles,
  resumenEmpleadosNeto,
  textoHistorial,
  textoLogAccion,
} from './liquidacion-historial.reglas.js';
import {
  conceptosLiquidacion,
  deduccionesNomina,
  deduccionesRecurrentes,
  devengos,
  filasRetencionLista,
  horasExtrasPorDia,
  horasPorDia,
  pagosLibranza,
  pagosVacaciones,
  retencionSemestral,
} from './liquidacion-detalle.reglas.js';

const D = (t: string) => Decimal.desdeTexto(t);

const empleado = {
  rowid: 3,
  nombre: 'Ana Pérez',
  username: 'ana',
  salary: 1750905,
  totalDevengado: 1000000,
  salarioDevengado: 875453,
  auxTransporte: 100000,
  salud: 35018,
  pension: 35018,
  pagoNeto: 805417.5,
  diasTrabajados: 15,
  deduccionesRecurrentes: 0,
  bonosRecurrentes: '0',
  valorPrimaPeriodo: 50000,
  sueldoIncapacidadEPS: '12345.5',
  diurna: 2,
  diurnaTotal: '18237.5',
  interesesCesantias: 1500.5,
};

describe('Liquidación: reglas (setNewPayroll / totalPayroll)', () => {
  it('fechas del liquidador dd/mm/aaaa, con el 30 de febrero al cierre real', () => {
    expect(fechaPeriodo('01/12/2026')).toBe('2026-12-01');
    expect(fechaPeriodo('30/02/2026')).toBe('2026-02-28');
    expect(fechaPeriodo('30/02/2028')).toBe('2028-02-29');
    expect(fechaPeriodo('31/04/2026')).toBeNull();
    expect(fechaPeriodo('2026-12-01')).toBeNull();
    expect(periodoVigencia('01/12/2026', '')).toEqual(['2026-12-01', '2026-12-01']);
    expect(periodoVigencia(null, undefined)).toEqual([null, null]);
  });

  it('referencias de la fila, la liquidación y el borrador', () => {
    expect(refEmpleado(3, '2026-12-01', 2)).toBe('LIQ3-2026-12-I');
    expect(refEmpleado(3, '2026-12-16', 2)).toBe('LIQ3-2026-12-II');
    expect(refEmpleado(3, '2026-12-01', 3)).toBe('LIQ3-2026-12-01');
    expect(refLiquidacion('01/02/2026', 2, 0)).toBe('NOM-2026-2-I');
    expect(refLiquidacion('16/12/2026', 2, 4)).toBe('NOM-2026-12-II-CC4');
    expect(refLiquidacion('01/12/2026', 3, 0)).toBe('NOM-2026-12-01');
    expect(refBorrador('01/12/2026')).toBe('NOM-2026-12-01');
  });

  it('aPayroll en base64 UTF-8, Latin-1 (btoa) o como arreglo', () => {
    const datos = [{ rowid: 1, nombre: 'Peña' }];
    expect(leerPayroll(Buffer.from(JSON.stringify(datos), 'utf8').toString('base64'))).toEqual(
      datos,
    );
    expect(leerPayroll(Buffer.from(JSON.stringify(datos), 'latin1').toString('base64'))).toEqual(
      datos,
    );
    expect(leerPayroll(datos)).toEqual(datos);
    expect(() => leerPayroll('no-es-json')).toThrow();
    expect(() => leerPayroll([1, 2])).toThrow();
  });

  it('números como los toma PHP', () => {
    expect(esNumericoPhp(' 12.5 ')).toBe(true);
    expect(esNumericoPhp('1e3')).toBe(true);
    expect(esNumericoPhp('12abc')).toBe(false);
    expect(enteroPhp('12.9')).toBe(12);
    expect(enteroPhp(-3.7)).toBe(-3);
    expect(enteroPhp('x')).toBe(0);
  });

  it('empleado: columnas, ARL sobre el IBC de los días normales y totales', () => {
    const e = leerEmpleado(empleado, D('0.522'));
    // base = 1.000.000 − 100.000 − 50.000 − 12.345,5 = 837.654,5 × 0,522 % = 4.372,556… → 4.373
    expect(e.arl.toString()).toBe('4373');
    expect(e.columnas).toMatchObject({
      total_devengado: '1000000',
      total_neto: '805417.5',
      bono: '0',
      basico: '1750905',
      arl: '4373',
      no_horas_extras_diurnas: '2',
      horas_extras_diurnas: '18237.5',
      no_horas_nocturnas: '0',
      sueldo_incapacidad_eps: '12345.5',
      intereses_cesantias: '1501',
      dias_vacaciones: 0,
    });
    expect(e.totales.salarioDevengado?.toString()).toBe('1000000');
    expect(e.totales.diurnaTotal?.toString()).toBe('18237.5');
    expect(e.usuario).toBe('ana');
  });

  it('empleado: faltan valores o no son números → 400', () => {
    const error = (f: () => unknown) => {
      try {
        f();
        return null;
      } catch (e) {
        return (e as { getResponse(): { error: string } }).getResponse().error;
      }
    };
    expect(error(() => leerEmpleado({ ...empleado, pagoNeto: undefined }, D('1')))).toBe(
      'Falta pagoNeto de Ana Pérez.',
    );
    expect(error(() => leerEmpleado({ ...empleado, salud: 'abc' }, D('1')))).toBe(
      'salud de Ana Pérez no es un número.',
    );
    expect(error(() => leerEmpleado({ ...empleado, rowid: 'x' }, D('1')))).toMatch(/rowid/);
    // Opcionales vacíos valen 0
    expect(leerEmpleado({ ...empleado, pension: '' }, D('1')).columnas.pension).toBe('0');
  });

  it('ARL: la base no baja de cero; el riesgo vacío cae al mínimo', () => {
    expect(leerEmpleado({ ...empleado, totalDevengado: 1000 }, D('1')).arl.toString()).toBe('0');
    expect(porcentajeArl(null, '0.522').toString()).toBe('0.522');
    expect(porcentajeArl('0', '0.522').toString()).toBe('0.522');
    expect(porcentajeArl('2.436', '0.522').toString()).toBe('2.436');
    expect(sumaArl(106)).toBe(false);
    expect(sumaArl(1)).toBe(true);
  });

  it('retenciones "id-valor", libranzas, devengos y sanciones', () => {
    expect(filasRetencionLista(['4-1000', '-5', '0-3', '7-2.5'])).toEqual([
      { idConcepto: '4', valor: '1000' },
      { idConcepto: '7', valor: '2.5' },
    ]);
    expect(() => filasRetencionLista(['4-x'])).toThrow();
    expect(pagosLibranza({ suma: 0, a: { rowid: 1, valor: 5 } })).toEqual([]);
    expect(
      pagosLibranza({ suma: 30, a: { rowid: 1, valor: 10 }, b: { rowid: '2', valor: '20' } }),
    ).toEqual([
      { idLibranza: 1, valor: '10' },
      { idLibranza: 2, valor: '20' },
    ]);
    expect(devengos({ helpPay: 5000, interesesCesantias: 10.5 }, 'Ana')).toMatchObject({
      auxilios_s: '5000',
      auxilios_ns: '0',
      intereses_cesantias: '11',
    });
    expect(deduccionesNomina({}, 'Ana')).toBeNull();
    expect(
      deduccionesNomina({ anticiposNegativos: 2000, descuentoVacaciones: 1.5 }, 'Ana'),
    ).toEqual({
      sancion_publica: '0',
      sancion_privada: '0',
      anticipos: '2000',
      descuento_vacaciones: '2',
    });
    expect(deduccionesRecurrentes({ 5: { valueSet: '1500.9' }, x: {} })).toEqual([
      { idConcepto: 5, valor: 1500 },
    ]);
    expect(deduccionesRecurrentes('{"2":{"valueSet":30}}')).toEqual([{ idConcepto: 2, valor: 30 }]);
  });

  it('conceptos: ocasionales, bonos recurrentes agrupados y días quitados', () => {
    const c = conceptosLiquidacion(
      {
        deduccionesOcasionalesJson: [
          { concepto: 'Pr%C3%A9stamo', valor: 1000, cuenta: ' 2505 ' },
          { concepto: '', valor: 0 },
        ],
        bonosOcasionalesJson: [{ concepto: '', valor: '500' }],
        bonosRecurrentesDetalle: [
          { id: 2, valor: 100 },
          { id: 2, valor: 50 },
          { id: 9, valor: 10 },
        ],
        ajusteDias: { dias: 1, motivo: '' },
      },
      new Map([[2, 'Rodamiento']]),
    );
    expect(c).toEqual([
      { tipo: 'deduccion', idConcepto: null, concepto: 'Préstamo', valor: '1000', cuenta: '2505' },
      { tipo: 'bono', idConcepto: null, concepto: 'Bono ocasional', valor: '500', cuenta: null },
      { tipo: 'bono', idConcepto: 2, concepto: 'Rodamiento', valor: '150', cuenta: null },
      { tipo: 'bono', idConcepto: 9, concepto: 'Bono recurrente', valor: '10', cuenta: null },
      {
        tipo: 'ajuste_dia',
        idConcepto: null,
        concepto: 'Ajuste manual de días',
        valor: '1',
        cuenta: null,
      },
    ]);
  });

  it('horas por día y horas extra por día de la pantalla vieja', () => {
    expect(
      horasPorDia({
        heDetalle: [
          { fecha: '2026-12-05', horas: 1.255, tipo: 'diurna' },
          { fecha: '2026-12-05', horas: 1, tipo: 'otra' },
          { fecha: '05/12/2026', horas: 1, tipo: 'diurna' },
        ],
      }),
    ).toEqual([{ fecha: '2026-12-05', horas: '1.26', tipo: 'diurna' }]);
    expect(
      horasExtrasPorDia(
        {
          nocturna: [{ dia: 2, horas: 4, percent: 35, valor: 1234.5 }],
          diurna: [{ dia: 15, horas: 8, percent: 25, valor: 1 }, { dia: 1 }],
        },
        '2026-12-01',
        '2026-12-15',
      ),
    ).toEqual([
      // La diurna del día 15 termina el 16: fuera del período
      {
        tipo: 2,
        inicio: '2026-12-02 21:00:00',
        fin: '2026-12-03 01:00:00',
        horas: 4,
        porcentaje: 35,
        valor: '1235',
      },
    ]);
  });

  it('vacaciones que paga la nómina (sin las anticipadas)', () => {
    expect(
      pagosVacaciones(
        [
          {
            fk_vacacion: 4,
            dias_habiles_periodo: 3,
            desde: '2026-12-01 00:00:00',
            hasta: '2026-12-03',
          },
          { fk_vacacion: 5, anticipada: 1, dias_habiles_periodo: 3 },
          { fk_vacacion: 6, trabajadas: 1, dias_vacacion: 2, valor_trabajadas: 99 },
          { fk_vacacion: 0, dias_habiles_periodo: 3 },
        ],
        D('1000000'),
      ),
    ).toEqual([
      { idVacacion: 4, desde: '2026-12-01', hasta: '2026-12-03', dias: '3', valor: '100000' },
      { idVacacion: 6, desde: null, hasta: null, dias: '2', valor: '99' },
    ]);
  });

  it('retención semestral: se lee aunque venga con el nombre que no leía el PHP', () => {
    expect(retencionSemestral({})).toBeNull();
    expect(
      retencionSemestral({ retfntsconfiguration: { withholdingPercentage: '3.9', maxAllow: 10 } }),
    ).toMatchObject({ base_retencion_porcentaje: 3, valor_maximo_retencion: 10 });
  });

  it('foto e historial de cambios campo a campo', () => {
    const antes = armarSnapshot({
      fila: {
        rowid: '9',
        total_neto: '1000.00',
        dias_trabajados: '15',
        ref: 'LIQ',
        nueva_columna: 'x',
      },
      deducciones: [
        { label: 'Fondo', valor: '10' },
        { label: 'Fondo', valor: '5' },
      ],
      conceptos: [
        { tipo: 'bono', idConcepto: null, concepto: 'Extra', valor: '20', cuenta: '4105' },
      ],
      devengos: { anticipos: '0', dotacion: '50', otra: '1' },
      deduccionesNomina: null,
      horasDia: [{ fecha: '2026-12-05', tipo: 'diurna', horas: '2.00' }],
    });
    expect([...antes]).toEqual([
      ['Total neto', '1000.00'],
      ['Días trabajados', '15'],
      ['Nueva columna', 'x'],
      ['Deducción recurrente «Fondo»', '15'],
      ['Bono ocasional «Extra»', '20'],
      ['Bono ocasional «Extra» (cuenta)', '4105'],
      ['Anticipo', '0'],
      ['Dotación', '50'],
      ['Horas del 05/12/2026 (diurna)', '2'],
    ]);
    const despues = new Map(antes);
    despues.set('Total neto', '1000.0004');
    despues.set('Días trabajados', '14');
    despues.delete('Dotación');
    despues.set('Nueva columna', 'y');
    expect(diferencias(antes, despues)).toEqual({
      detalle: ['Días trabajados: 15 → 14', 'Nueva columna: x → y', 'Dotación: 50 → (vacío)'],
      etiquetas: ['Días trabajados', 'Nueva columna', 'Dotación'],
    });
    expect(textoHistorial('1234.567')).toBe('1234.57');
    expect(textoHistorial('')).toBe('(vacío)');
  });

  it('textos del historial', () => {
    expect(miles(D('1234567.5'))).toBe('1.234.568');
    expect(miles(D('-999'))).toBe('-999');
    expect(resumenEmpleadosNeto(2, D('1500000'))).toBe('2 empleado(s), neto $1.500.000');
    expect(descripcionHistorial('a'.repeat(300))).toHaveLength(255);
    expect(descripcionHistorial('')).toBeNull();
    expect(textoLogAccion('crear', 'NOM-2026-12-I', 4, 'x')).toBe(
      'Creó la liquidación de nómina NOM-2026-12-I - x',
    );
    expect(textoLogAccion('otra', null, 4, null)).toBe('Otra la liquidación de nómina #4');
  });

  it('meses de la liquidación', () => {
    expect(mesDe('2028-02-16')).toEqual({
      desde: '2028-02-01',
      hasta: '2028-02-29',
      anio: 2028,
      mes: 2,
    });
    expect(mesesLiquidacion('2026-12-16', '2027-01-15')).toEqual([
      [2026, 12],
      [2027, 1],
    ]);
    expect(mesesLiquidacion('2026-12-01', '2026-12-31')).toEqual([[2026, 12]]);
  });
});
