import { BadRequestException, NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { dec } from '../prestaciones/redondeo.js';
import { NominaElectronicaService } from './nomina-electronica.service.js';

const fila = (rowid: number, fkUser: number, inicio: string, fin: string) => ({
  rowid,
  fk_user: fkUser,
  periodo_inicio: inicio,
  periodo_fin: fin,
  fecha_liquidacion: fin,
  dias_trabajados: 15,
  basico: '1759905',
  total_devengado: '1004500',
  total_deducido: '70396',
  total_neto: '934104',
  salario_devengado: '879953',
  auxilio_transporte: '124547',
  salud: '35198',
  pension: '35198',
});

function crear(nominas: Array<Record<string, unknown>>, contrato = 104) {
  const repo = {
    nominasMes: () => Promise.resolve(nominas),
    libranzas: () => Promise.resolve([]),
    novedades: () => Promise.resolve({ incapacidades: [], licencias: [] }),
    diasPrima: () => Promise.resolve([]),
    empleados: (ids: number[]) =>
      Promise.resolve(
        ids.map((id) => ({
          rowid: id,
          firstname: 'ANA',
          lastname: 'PEREZ',
          cedula: `10${id}`,
          tipo_documento: '13',
          tipo_contrato: contrato,
          departamento: '11',
          ciudad: '11001',
          fechaingreso: '2024-03-01',
          pais: 'CO',
        })),
      ),
  };
  const constantes = {
    valores: () =>
      Promise.resolve(
        new Map([
          ['MAIN_INFO_SOCIETE_NOM', 'EMPRESA S.A.S.'],
          ['MAIN_INFO_SIREN', '830075637-4'],
          ['MAIN_INFO_SOCIETE_ADDRESS', 'Calle 1'],
          ['DEPARTAMENTO', '11'],
          ['MUNICIPIO', '001'],
          ['dian_softwareId', '40'],
          ['dian_Code', '40'],
          ['TIPO_NOMINA', '2'],
          ['SALUD', '0.04'],
          ['PENSION', '0.04'],
        ]),
      ),
  };
  const parametros = { valoresAnio: () => Promise.resolve({ smmlv: dec('1750905') }) };
  return new NominaElectronicaService(
    repo as never,
    {} as never,
    parametros as never,
    constantes as never,
  );
}

describe('NominaElectronicaService', () => {
  it('junta las nóminas del mes por empleado y avisa que falta el software', async () => {
    const s = crear([
      fila(131, 78, '2026-02-01', '2026-02-15'),
      fila(278, 78, '2026-02-16', '2026-02-28'),
    ]);
    const r = await s.previa('2026', '2');
    expect(r.status).toBe(1);
    expect(r.resumen).toEqual({
      empleados: 1,
      listos: 1,
      devengados: '2009000.00',
      deducciones: '140792.00',
      neto: '1868208.00',
    });
    expect(r.avisos[0]).toContain('Falta el software de nómina electrónica');
    const x = await s.xml(2026, 2, 78);
    expect(x.nombre).toBe('nomina_electronica_202602_1078.xml');
    expect(x.contenido).toContain('NIT="830075637" DV="4"');
    expect(x.contenido).toContain('PeriodoNomina="4"');
  });

  it('Corrige Dolibarr: los contratos de servicios y honorarios no llevan documento', async () => {
    const r = await crear([fila(131, 78, '2026-02-01', '2026-02-15')], 106).previa(2026, 2);
    expect(r.status).toBe(0);
    expect(r.avisos[0]).toBe('No hay nóminas validadas en ese mes.');
  });

  it('400 sin año o mes y 404 sin nómina del empleado', async () => {
    const s = crear([fila(131, 78, '2026-02-01', '2026-02-15')]);
    await expect(s.previa('', '13')).rejects.toBeInstanceOf(BadRequestException);
    await expect(s.xml(2026, 2, 99)).rejects.toBeInstanceOf(NotFoundException);
  });
});
