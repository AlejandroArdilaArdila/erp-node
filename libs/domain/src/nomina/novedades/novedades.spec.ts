import { Festivos } from '../comun/calendario.js';
import { reglaDiaLaborable } from '../comun/jornada-laboral.js';
import {
  ajustesLiquidaciones,
  ausenciasEnPeriodo,
  correrVacaciones,
  diasNovedadEnPeriodo,
  fechaRegreso,
  licenciasEnPeriodo,
  seSolapa,
  siguienteLaborable,
} from './novedades.js';

// 2026-12-08 (martes) es festivo: Inmaculada Concepción
const FESTIVOS = new Festivos(
  new Map([
    ['2026-12-08', 'Inmaculada Concepción'],
    ['2026-12-25', 'Navidad'],
  ]),
);
const DEFECTO = reglaDiaLaborable(null, FESTIVOS);
const DIC = { inicio: '2026-12-01', fin: '2026-12-15' };

describe('Novedades: fecha de regreso', () => {
  // Diciembre de 2026: el 5 es sábado, el 6 domingo y el 8 (martes) festivo
  it('siguiente día laborable (getNextBusinessDay)', () => {
    expect(siguienteLaborable('2026-12-04', DEFECTO)).toBe('2026-12-05');
    expect(siguienteLaborable('2026-12-05', DEFECTO)).toBe('2026-12-07');
    expect(siguienteLaborable('2026-12-07', DEFECTO)).toBe('2026-12-09');
  });

  it('regreso contando días laborables o calendario (calculateReturnDate)', () => {
    expect(fechaRegreso('2026-12-03', 0, true, DEFECTO)).toBe('2026-12-03');
    // 3, 4 y 5 → vuelve el lunes 7
    expect(fechaRegreso('2026-12-03', 3, true, DEFECTO)).toBe('2026-12-07');
    // 4, 5 y 7 (el domingo no cuenta) → el 8 es festivo, vuelve el 9
    expect(fechaRegreso('2026-12-04', 3, true, DEFECTO)).toBe('2026-12-09');
    // calendario: 4, 5 y 6 → vuelve el 7
    expect(fechaRegreso('2026-12-04', 3, false, DEFECTO)).toBe('2026-12-07');
  });
});

describe('Novedades: días en la nómina', () => {
  it('incapacidad: días registrados en proporción al cruce', () => {
    // 25/11 a 04/12 (10 días), 4 en el período → 4
    expect(
      diasNovedadEnPeriodo('incapacitar', DIC, '2026-11-25', '2026-12-05', 10, false, FESTIVOS),
    ).toBe(4);
    // 2 días de 3 → round(2)
    expect(
      diasNovedadEnPeriodo('incapacitar', DIC, '2026-11-30', '2026-12-03', 3, false, FESTIVOS),
    ).toBe(2);
    // 1 día registrado, 1 de 2 en el período → round(0.5) = 1
    expect(
      diasNovedadEnPeriodo('incapacitar', DIC, '2026-11-30', '2026-12-02', 1, false, FESTIVOS),
    ).toBe(1);
    expect(
      diasNovedadEnPeriodo('incapacitar', DIC, '2026-11-20', '2026-11-25', 5, false, FESTIVOS),
    ).toBe(0);
  });

  it('licencia e inasistencia remunerada: días hábiles; no remunerada: calendario', () => {
    // 04 a 08/12: vie, sáb, lun (domingo y festivo no) → 3
    expect(
      diasNovedadEnPeriodo('licencia', DIC, '2026-12-04', '2026-12-09', 3, false, FESTIVOS),
    ).toBe(3);
    expect(
      diasNovedadEnPeriodo('inasistencia', DIC, '2026-12-04', '2026-12-09', 3, true, FESTIVOS),
    ).toBe(3);
    expect(
      diasNovedadEnPeriodo('inasistencia', DIC, '2026-12-04', '2026-12-07', 3, false, FESTIVOS),
    ).toBe(3);
    // Cruza el fin del período: solo el cruce
    expect(
      diasNovedadEnPeriodo('inasistencia', DIC, '2026-12-14', '2026-12-20', 6, false, FESTIVOS),
    ).toBe(2);
    // Regreso igual al inicio: nada
    expect(
      diasNovedadEnPeriodo('licencia', DIC, '2026-12-04', '2026-12-04', 3, false, FESTIVOS),
    ).toBe(0);
  });

  it('ajuste de días y auxilio de las liquidaciones (_ajustarNominaPorNovedad)', () => {
    const liq = (id: number, basico: string, aux: string) => ({
      id,
      periodo: DIC,
      diasTrabajados: 15,
      auxilioTransporte: aux,
      basico,
    });
    const r = ajustesLiquidaciones(
      [liq(1, '1423500', '100000'), liq(2, '9000000', '0'), liq(3, '1423500', '5000')],
      { tipo: 'licencia', inicio: '2026-12-04', regreso: '2026-12-09', dias: 3, remunerada: false },
      -1,
      { smmlv: '1423500', auxilioTransporte: '200000' },
      FESTIVOS,
    );
    expect(r).toEqual([
      { id: 1, diasTrabajados: 12, auxilioTransporte: '80000' },
      // más de 2 SMMLV: no tiene auxilio
      { id: 2, diasTrabajados: 12, auxilioTransporte: null },
      // el auxilio nunca queda negativo
      { id: 3, diasTrabajados: 12, auxilioTransporte: '0' },
    ]);
    // Devolver un día con auxilio que no divide exacto: se redondea al final
    const [d] = ajustesLiquidaciones(
      [liq(1, '1423500', '100000')],
      {
        tipo: 'inasistencia',
        inicio: '2026-12-04',
        regreso: '2026-12-05',
        dias: 1,
        remunerada: false,
      },
      1,
      { smmlv: '1423500', auxilioTransporte: '249095' },
      FESTIVOS,
    );
    expect(d).toEqual({ id: 1, diasTrabajados: 16, auxilioTransporte: '108303.17' });
  });

  it('solape con nóminas liquidadas (solo la fecha)', () => {
    const p = [{ inicio: '2026-11-16', fin: '2026-11-30' }];
    expect(seSolapa(p, '2026-11-30 00:00:00', '2026-12-03')).toBe(true);
    expect(seSolapa(p, '2026-12-01', '2026-12-03')).toBe(false);
  });

  it('una licencia dentro de vacaciones las corre al final', () => {
    // Vacaciones mar 01 a sáb 05; licencia jue 03 y vie 04 (regreso sáb 05): 2 días hábiles
    expect(
      correrVacaciones(
        { id: 7, inicio: '2026-12-01', fin: '2026-12-05' },
        '2026-12-03',
        '2026-12-05',
        DEFECTO,
      ),
    ).toEqual({ fin: '2026-12-09', dias: 2 });
    // Licencia en domingo y festivo: no cubre días hábiles
    expect(
      correrVacaciones(
        { id: 7, inicio: '2026-12-01', fin: '2026-12-10' },
        '2026-12-06',
        '2026-12-07',
        DEFECTO,
      ),
    ).toBeNull();
  });
});

describe('Novedades en el período (lo que lee el liquidador)', () => {
  it('ausencias por empleado (getAbsensesbetweenDates)', () => {
    const r = ausenciasEnPeriodo(
      DIC,
      [
        // no remunerada 3 días calendario
        {
          idUsuario: 3,
          inicio: '2026-12-02',
          regreso: '2026-12-05',
          dias: 3,
          remunerada: false,
          suspendida: false,
        },
        // remunerada que cruza el período: hábiles del cruce (14 y 15) sin pasar de 5
        {
          idUsuario: 3,
          inicio: '2026-12-14',
          regreso: '2026-12-19',
          dias: 5,
          remunerada: true,
          suspendida: false,
        },
      ],
      [
        // común pagada al 100 %: 2 (1 y 2 de diciembre) de 6 días calendario, 6 registrados
        {
          idUsuario: 4,
          inicio: '2026-11-27',
          regreso: '2026-12-03',
          dias: 6,
          origen: 1,
          pagoCompleto: true,
        },
        // 2 de 3 días calendario con 2 registrados → 1.33
        {
          idUsuario: 3,
          inicio: '2026-12-14',
          regreso: '2026-12-17',
          dias: 2,
          origen: 2,
          pagoCompleto: false,
        },
      ],
      FESTIVOS,
    );
    expect(r[3]).toEqual({
      dias: '4.33',
      diasInasistencia: '3',
      diasIncapacidad: '1.33',
      diasInasistenciaRem: '2',
      diasIncapacidadEmpresa: '0',
      origenIncapacidad: 2,
      user: 3,
    });
    expect(r[4]).toEqual({
      dias: '2',
      diasInasistencia: '0',
      diasIncapacidad: '2',
      diasInasistenciaRem: '0',
      diasIncapacidad100: '2',
      // Prórroga: empezó en el período anterior, los días 1-2 ya se cobraron allá.
      diasIncapacidadEmpresa: '0',
      origenIncapacidad: 1,
      user: 4,
    });
  });

  it('incapacidad común que empieza en el período: los días 1-2 son de la empresa', () => {
    const r = ausenciasEnPeriodo(
      DIC,
      [],
      [
        // 10 al 14 de diciembre, 5 días, pagada al 100 %: 2 de la empresa y 3 al 100 %
        {
          idUsuario: 5,
          inicio: '2026-12-10',
          regreso: '2026-12-15',
          dias: 5,
          origen: 1,
          pagoCompleto: true,
        },
      ],
      FESTIVOS,
    );
    expect(r[5]).toMatchObject({
      diasIncapacidad: '5',
      diasIncapacidadEmpresa: '2',
      diasIncapacidad100: '3',
    });
  });

  it('licencias por empleado (getLicenses)', () => {
    const r = licenciasEnPeriodo(DIC, [
      { idUsuario: 3, inicio: '2026-12-02', regreso: '2026-12-05', dias: 3, tipo: 100 },
      { idUsuario: 3, inicio: '2026-12-13', regreso: '2026-12-20', dias: 7, tipo: 2 },
    ]);
    expect(r[3]).toMatchObject({
      dias: 6,
      dias_remunerados: 3,
      tipo: 100,
      fechas: { fecha_inicio: '2026-12-13 00:00:00', fecha_fin: '2026-12-15 00:00:00', tipo: 2 },
    });
    expect(r[3]?.detalles).toHaveLength(2);
  });
});
