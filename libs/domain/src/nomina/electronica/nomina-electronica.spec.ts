import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CERO, dec } from '../prestaciones/redondeo.js';
import {
  armarDocumento,
  cune,
  dosDecimales,
  type EmisorNe,
  type EmpleadoNe,
  escaparXml,
  type NominaNe,
  type LiquidacionNe,
  type NovedadNe,
  type PagosEgresoNe,
  SIN_PAGOS,
  porcentajeFsp,
  xmlNominaIndividual,
} from './nomina-electronica.js';
import { generacion, periodoNominaDian } from './nomina-electronica.service.js';

const horas = (): NominaNe['horas'] => ({
  HED: { cantidad: CERO, pago: CERO },
  HEN: { cantidad: CERO, pago: CERO },
  HRN: { cantidad: CERO, pago: CERO },
  HEDDF: { cantidad: CERO, pago: CERO },
  HRDDF: { cantidad: CERO, pago: CERO },
  HENDF: { cantidad: CERO, pago: CERO },
  HRNDF: { cantidad: CERO, pago: CERO },
});

/** Quincena de un salario de 1.759.905 con auxilio, como la guarda la liquidación. */
function nomina(o: Partial<NominaNe> = {}): NominaNe {
  const n: NominaNe = {
    id: 131,
    periodoInicio: '2026-02-01',
    periodoFin: '2026-02-15',
    fechaLiquidacion: '2026-02-14',
    diasTrabajados: 15,
    diasDescansoVacaciones: 0,
    basico: dec('1759905'),
    totalDevengado: dec('1004500'),
    totalDeducido: dec('70396'),
    totalNeto: dec('934104'),
    salarioDevengado: dec('879953'),
    auxilioTransporte: dec('124547'),
    bono: CERO,
    bonoOcasional: CERO,
    comision: CERO,
    horas: horas(),
    incapacidadComun: CERO,
    incapacidadLaboral: CERO,
    vacaciones: CERO,
    vacacionesCompensadas: CERO,
    diasVacaciones: 0,
    licencias: CERO,
    prima: CERO,
    diasPrima: 0,
    interesesCesantias: CERO,
    anticipos: CERO,
    auxiliosS: CERO,
    auxiliosNs: CERO,
    dotacion: CERO,
    apoyoSostenimiento: CERO,
    teletrabajo: CERO,
    bonifRetiro: CERO,
    indemnizacion: CERO,
    reintegro: CERO,
    viaticos: CERO,
    viaticosNs: CERO,
    salud: dec('35198'),
    pension: dec('35198'),
    fondoSolidaridad: CERO,
    retencion: CERO,
    retencionIca: CERO,
    otrasDeducciones: CERO,
    deduccionOcasional: CERO,
    sancionPublica: CERO,
    sancionPrivada: CERO,
    anticiposDescontados: CERO,
    libranzas: [],
  };
  return { ...n, ...o };
}
const segunda = (o: Partial<NominaNe> = {}) =>
  nomina({
    id: 278,
    periodoInicio: '2026-02-16',
    periodoFin: '2026-02-28',
    fechaLiquidacion: '2026-02-27',
    ...o,
  });

const empleado: EmpleadoNe = {
  id: 78,
  nombres: 'Ana María',
  apellidos: "Pérez O'Neil",
  cedula: '1032456789',
  tipoDocumento: '13',
  idContrato: 104,
  fechaIngreso: '2024-03-01',
  fechaRetiro: '',
  departamento: '11',
  ciudad: '11001',
  pais: 'CO',
};
const emisor: EmisorNe = {
  razonSocial: 'JOSE MARIA S.A.S.',
  nit: '830075637',
  dv: '4',
  departamento: '11',
  municipio: '11001',
  direccion: 'Carrera 8 # 1 & 2',
  softwareId: 'soft-123',
  pin: '12345',
  ambiente: 2,
  periodoNomina: '4',
  metodoPago: '1',
  tasaSalud: dec('0.04'),
  tasaPension: dec('0.04'),
  smmlv: dec('1750905'),
};
const armar = (
  nominas: NominaNe[],
  novedades: NovedadNe[] = [],
  e = empleado,
  pagos: PagosEgresoNe = SIN_PAGOS,
) => armarDocumento({ anio: 2026, mes: 2, empleado: e, nominas, novedades, emisor, pagos });
const valor = (d: ReturnType<typeof armar>, elemento: string) =>
  d.conceptos.filter((c) => c.elemento === elemento).map((c) => dosDecimales(c.valor));
const g = { fecha: '2026-03-02', hora: '10:15:00-05:00' };

describe('armarDocumento', () => {
  it('Corrige Dolibarr: el básico va sin auxilio y el período cubre las dos quincenas', () => {
    const d = armar([segunda(), nomina()]);
    expect(valor(d, 'Basico')).toEqual(['1759906.00']);
    expect(valor(d, 'Transporte')).toEqual(['249094.00']);
    expect(d.periodoInicio).toBe('2026-02-01');
    expect(d.periodoFin).toBe('2026-02-28');
    expect(d.fechasPago).toEqual(['2026-02-14', '2026-02-27']);
    expect(d.consecutivo).toBe(278);
    expect(d.diasTrabajados).toBe(30);
    expect(dosDecimales(d.devengados)).toBe('2009000.00');
    expect(dosDecimales(d.deducciones)).toBe('140792.00');
    expect(dosDecimales(d.comprobante)).toBe('1868208.00');
    expect(d.listo).toBe(true);
    expect(d.avisos).toEqual([]);
  });

  it('Corrige Dolibarr: el bono ocasional y los intereses de cesantías suman al devengado', () => {
    const d = armar([
      nomina({
        bonoOcasional: dec('100000'),
        interesesCesantias: dec('120000'),
        totalNeto: dec('1154104'),
      }),
    ]);
    expect(valor(d, 'Bonificacion')).toEqual(['100000.00']);
    expect(d.conceptos.find((c) => c.elemento === 'Cesantias')?.atributos).toContainEqual([
      'PagoIntereses',
      '120000.00',
    ]);
    expect(dosDecimales(d.devengados)).toBe('1224500.00');
    expect(dosDecimales(d.comprobante)).toBe('1154104.00');
    expect(d.listo).toBe(true);
  });

  it('Corrige Dolibarr: suma la deducción ocasional, el ICA, las sanciones y las libranzas', () => {
    const d = armar([
      nomina({
        deduccionOcasional: dec('20000'),
        retencionIca: dec('5000'),
        retencion: dec('30000'),
        sancionPublica: dec('1000'),
        libranzas: [{ descripcion: 'Banco & Cía', valor: dec('50000') }],
        totalDeducido: dec('176396'),
        totalNeto: dec('828104'),
      }),
    ]);
    expect(dosDecimales(d.deducciones)).toBe('176396.00');
    expect(d.listo).toBe(true);
    const xml = xmlNominaIndividual(d, emisor, g);
    expect(xml).toContain(
      '<Libranzas><Libranza Descripcion="Banco &amp; Cía" Deduccion="50000.00"/></Libranzas>',
    );
    expect(xml).toContain(
      '<OtrasDeducciones><OtraDeduccion>20000.00</OtraDeduccion><OtraDeduccion>5000.00</OtraDeduccion></OtrasDeducciones>',
    );
    expect(xml).toContain('<RetencionFuente>30000.00</RetencionFuente>');
  });

  it('Corrige Dolibarr: cada tipo de hora extra sale una vez con lo pagado', () => {
    const h = horas();
    h.HED = { cantidad: dec('3.5'), pago: dec('31427') };
    h.HRN = { cantidad: dec('4'), pago: dec('11733') };
    const d = armar([
      nomina({ horas: h, totalDevengado: dec('1047660'), totalNeto: dec('977264') }),
    ]);
    const xml = xmlNominaIndividual(d, emisor, g);
    expect(xml).toContain('<HEDs><HED Cantidad="3.50" Porcentaje="25.00" Pago="31427.00"/></HEDs>');
    expect(xml).toContain('<HRNs><HRN Cantidad="4" Porcentaje="35.00" Pago="11733.00"/></HRNs>');
    expect(xml).not.toContain('<HENs>');
    expect(d.listo).toBe(true);
  });

  it('Corrige Dolibarr: la incapacidad lleva lo pagado, repartido entre los registros por días', () => {
    const n = nomina({ incapacidadComun: dec('195548') });
    const d = armar(
      [n],
      [
        { idUsuario: 78, clase: 'incapacidad', desde: '2026-02-03', hasta: '2026-02-04', tipo: 1 },
        { idUsuario: 78, clase: 'incapacidad', desde: '2026-02-09', hasta: '2026-02-12', tipo: 1 },
      ],
    );
    expect(valor(d, 'Incapacidad')).toEqual(['65182.67', '130365.33']);
    expect(valor(d, 'Basico')).toEqual(['684405.00']);
    expect(d.listo).toBe(true);
  });

  it('incapacidad pagada sin registro: estima los días y avisa sin bloquear', () => {
    const d = armar([nomina({ incapacidadLaboral: dec('117327') })]);
    const inc = d.conceptos.find((c) => c.elemento === 'Incapacidad');
    expect(inc?.atributos).toContainEqual(['Cantidad', '2']);
    expect(inc?.atributos).toContainEqual(['Tipo', '3']);
    expect(d.listo).toBe(true);
    expect(d.avisos[0]).toContain('sin un registro de incapacidad');
  });

  it('licencias en el orden del esquema: maternidad, remunerada y no remunerada sin pago', () => {
    const d = armar(
      [nomina({ licencias: dec('293318'), salarioDevengado: dec('586635') })],
      [
        { idUsuario: 78, clase: 'licencia', desde: '2026-02-12', hasta: '2026-02-12', tipo: 100 },
        { idUsuario: 78, clase: 'licencia', desde: '2026-02-02', hasta: '2026-02-06', tipo: 103 },
      ],
    );
    const xml = xmlNominaIndividual(d, emisor, g);
    expect(xml).toContain(
      '<Licencias><LicenciaR FechaInicio="2026-02-02" FechaFin="2026-02-06" Cantidad="5" Pago="293318.00"/><LicenciaNR FechaInicio="2026-02-12" FechaFin="2026-02-12" Cantidad="1"/></Licencias>',
    );
    expect(d.listo).toBe(true);
  });

  it('bloquea el documento que no cuadra con lo pagado y el empleado sin datos', () => {
    const d = armar([nomina({ totalDevengado: dec('1004000') })], [], {
      ...empleado,
      fechaIngreso: '',
      idContrato: 110,
      ciudad: '',
    });
    expect(d.listo).toBe(false);
    expect(d.avisos).toEqual([
      'Los devengados suman 1004500.00 y se pagaron 1004000.00.',
      'Falta la fecha de ingreso del empleado.',
      'El tipo de contrato del empleado no tiene equivalente en la DIAN.',
      'Falta el departamento o la ciudad donde trabaja el empleado.',
    ]);
  });

  it('bloquea la fecha de ingreso posterior al período', () => {
    const d = armar([nomina()], [], { ...empleado, fechaIngreso: '2026-03-16' });
    expect(d.listo).toBe(false);
    expect(d.tiempoLaborado).toBe(0);
  });

  it('Corrige Dolibarr: el aprendiz es contrato 4 de la DIAN y trabajador 12', () => {
    const d = armar([nomina()], [], { ...empleado, idContrato: 107 });
    const xml = xmlNominaIndividual(d, emisor, g);
    expect(xml).toContain('TipoTrabajador="12"');
    expect(xml).toContain('TipoContrato="4"');
  });
});

describe('pagos por egreso del mes', () => {
  const liquidacion: LiquidacionNe = {
    id: 7,
    fecha: '2026-02-27',
    fechaRetiro: '2026-02-28',
    diasSueldo: 5,
    sueldo: dec('293318'),
    auxilio: dec('41516'),
    horasExtras: dec('20000'),
    incapacidades: CERO,
    licencias: CERO,
    prima: dec('244431'),
    diasPrima: 50,
    cesantias: dec('244431'),
    intereses: dec('4074'),
    vacaciones: dec('122180'),
    diasVacaciones: 2,
    indemnizacion: CERO,
    bono: dec('10000'),
    salud: dec('12533'),
    pension: dec('12533'),
    prestamos: dec('30000'),
  };

  it('anticipo de vacaciones: con sus fechas, el descanso al básico y sus descuentos', () => {
    const d = armar([nomina()], [], empleado, {
      ...SIN_PAGOS,
      vacaciones: [
        {
          fecha: '2026-02-20',
          desde: '2026-03-02',
          hasta: '2026-03-13',
          dias: 10,
          valor: dec('586635'),
          compensada: false,
          descanso: dec('117327'),
          salud: dec('28158'),
          pension: dec('28158'),
          fondoSolidaridad: CERO,
          retencion: dec('1000'),
          neto: dec('646646'),
        },
      ],
    });
    expect(valor(d, 'Basico')).toEqual(['997280.00']);
    expect(d.conceptos.find((c) => c.elemento === 'VacacionesComunes')?.atributos).toEqual([
      ['FechaInicio', '2026-03-02'],
      ['FechaFin', '2026-03-13'],
      ['Cantidad', '10'],
      ['Pago', '586635.00'],
    ]);
    expect(dosDecimales(d.deducciones)).toBe('127712.00');
    expect(d.fechasPago).toEqual(['2026-02-14', '2026-02-20']);
    expect(d.listo).toBe(true);
  });

  it('liquidación de contrato: suma sus conceptos al documento del mes y lleva la fecha de retiro', () => {
    const d = armar([nomina(), segunda()], [], empleado, { ...SIN_PAGOS, liquidacion });
    expect(d.fechaRetiro).toBe('2026-02-28');
    expect(d.diasTrabajados).toBe(35);
    expect(valor(d, 'Basico')).toEqual(['2053224.00']);
    expect(valor(d, 'Transporte')).toEqual(['290610.00']);
    expect(valor(d, 'Primas')).toEqual(['244431.00']);
    expect(valor(d, 'Cesantias')).toEqual(['248505.00']);
    expect(valor(d, 'VacacionesCompensadas')).toEqual(['122180.00']);
    expect(valor(d, 'OtroConcepto')).toEqual(['20000.00']);
    expect(valor(d, 'Bonificacion')).toEqual(['10000.00']);
    expect(dosDecimales(d.devengados)).toBe('2988950.00');
    expect(dosDecimales(d.deducciones)).toBe('195858.00');
    expect(d.listo).toBe(true);
    const xml = xmlNominaIndividual(d, emisor, g);
    expect(xml).toContain('FechaRetiro="2026-02-28"');
    expect(xml).toContain(
      '<OtrosConceptos><OtroConcepto DescripcionConcepto="Horas extras liquidación de contrato" ConceptoS="20000.00"/></OtrosConceptos>',
    );
    expect(xml).toContain(
      '<Cesantias Pago="244431.00" Porcentaje="12.00" PagoIntereses="4074.00"/>',
    );
  });

  it('Corrige Dolibarr: cesantías y prima pagadas con egreso suman al total y al neto', () => {
    const d = armar(
      [nomina({ interesesCesantias: dec('1000'), totalNeto: dec('935104') })],
      [],
      empleado,
      {
        ...SIN_PAGOS,
        cesantias: [{ fecha: '2026-02-10', valor: dec('1759905'), intereses: dec('211189') }],
        primas: [{ fecha: '2026-02-10', dias: 180, valor: dec('679953') }],
      },
    );
    expect(d.conceptos.find((c) => c.elemento === 'Cesantias')?.atributos).toEqual([
      ['Pago', '1759905.00'],
      ['Porcentaje', '12.00'],
      ['PagoIntereses', '212189.00'],
    ]);
    expect(dosDecimales(d.devengados)).toBe('3656547.00');
    expect(dosDecimales(d.comprobante)).toBe('3586151.00');
    expect(d.listo).toBe(true);
  });
});

describe('XML', () => {
  it('escapa los textos y calcula el CUNE con PIN y ambiente', () => {
    const d = armar([nomina()]);
    const xml = xmlNominaIndividual(d, emisor, g);
    expect(xml).toContain('Direccion="Carrera 8 # 1 &amp; 2"');
    expect(xml).toContain(
      'PrimerApellido="Pérez" SegundoApellido="O&apos;Neil" PrimerNombre="Ana" OtrosNombres="María"',
    );
    const esperado = createHash('sha384')
      .update('1312026-03-0210:15:00-05:001004500.0070396.00934104.008300756371032456789102123452')
      .digest('hex');
    expect(cune(d, emisor, g)).toBe(esperado);
    expect(xml).toContain(`CUNE="${esperado}"`);
    expect(xml).toContain('catalogo-vpfe-hab.dian.gov.co');
    expect(xml).toContain('<DevengadosTotal>1004500.00</DevengadosTotal>');
    expect(xml).toContain('<ComprobanteTotal>934104.00</ComprobanteTotal>');
  });

  it('escaparXml', () => {
    expect(escaparXml(`a&b<c>"d'`)).toBe('a&amp;b&lt;c&gt;&quot;d&apos;');
  });
});

describe('reglas', () => {
  it('Corrige Dolibarr: período de la DIAN (quincenal 4, mensual 5)', () => {
    expect(periodoNominaDian('1')).toBe('1');
    expect(periodoNominaDian('2')).toBe('4');
    expect(periodoNominaDian('3')).toBe('5');
    expect(periodoNominaDian(undefined)).toBe('5');
  });

  it('porcentaje del fondo de solidaridad por tramos', () => {
    const sm = dec('1000000');
    expect(porcentajeFsp(dec('4000000'), sm)).toBe('1.00');
    expect(porcentajeFsp(dec('16500000'), sm)).toBe('1.20');
    expect(porcentajeFsp(dec('25000000'), sm)).toBe('2.00');
    expect(porcentajeFsp(dec('4000000'), null)).toBe('1.00');
  });

  it('fecha y hora de generación en hora de Colombia', () => {
    expect(generacion(new Date('2026-03-02T15:15:00Z'))).toEqual({
      fecha: '2026-03-02',
      hora: '10:15:00-05:00',
    });
  });
});
