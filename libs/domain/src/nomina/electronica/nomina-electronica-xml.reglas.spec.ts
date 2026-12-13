import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CERO, dec } from '../prestaciones/redondeo.js';
import { armarDocumento, SIN_PAGOS } from './nomina-electronica.js';
import { cune, escaparXml, xmlNominaIndividual } from './nomina-electronica-xml.reglas.js';
import {
  type PagosEgresoNe,
  type EmisorNe,
  type EmpleadoNe,
  type NominaNe,
  type NovedadNe,
} from './nomina-electronica.tipos.js';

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

const g = { fecha: '2026-03-02', hora: '10:15:00-05:00' };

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
