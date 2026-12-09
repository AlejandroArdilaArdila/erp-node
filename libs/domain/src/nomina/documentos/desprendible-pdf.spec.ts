import { describe, expect, it } from 'vitest';
import { desprendiblePdf, observacionesNovedades, pesos } from './desprendible-pdf.js';
import type { FilaDesprendible } from './documentos-nomina.repositorio.js';

const fila: FilaDesprendible = {
  id: 1,
  idUsuario: 7,
  nombres: 'Ana',
  apellidos: 'Pérez',
  cedula: '123',
  email: '',
  inicio: '2026-04-01',
  fin: '2026-04-15',
  basico: '2400000',
  diasTrabajados: '15',
  diasVacaciones: 0,
  diasVacacionesCal: 0,
  diasDescansoVacaciones: 0,
  salarioDevengado: '1200000',
  horasExtras: '0',
  bono: '0',
  bonoOcasional: '0',
  auxilioTransporte: '124548',
  totalDevengado: '1324548',
  salud: '48000',
  pension: '48000',
  fondoSolidaridad: '0',
  retencion: '0',
  otrasDeducciones: '0',
  deduccionOcasional: '0',
  libranzas: '50000',
  sanciones: '0',
  anticipos: '0',
  totalDeducido: '146000',
  interesesCesantias: '0',
  totalNeto: '1178548',
};

describe('desprendible de pago', () => {
  it('pesos como price() de Dolibarr', () => {
    expect(pesos('1234567')).toBe('1.234.567');
    expect(pesos('1500.5')).toBe('1.500,50');
  });
  it('observaciones de las novedades del período', () => {
    expect(
      observacionesNovedades([
        {
          idUsuario: 7,
          tipo: 'incapacidad',
          detalle: '1',
          dias: 3,
          desde: '2026-04-01',
          hasta: '2026-04-03',
        },
        {
          idUsuario: 7,
          tipo: 'licencia',
          detalle: 'Luto',
          dias: 1,
          desde: '2026-04-10',
          hasta: '2026-04-10',
        },
      ]),
    ).toBe(
      'Novedades del periodo: Incapacidad (Origen Común): 3 días (01/04/2026 - 03/04/2026) | Luto: 1 día (10/04/2026 - 10/04/2026).',
    );
    expect(observacionesNovedades([])).toBe('');
  });
  it('genera un PDF', async () => {
    const pdf = await desprendiblePdf(
      fila,
      { nombre: 'Empresa', nit: '900', logo: null },
      'Novedades',
    );
    expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
  });
});
