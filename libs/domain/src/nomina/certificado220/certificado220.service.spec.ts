import { describe, expect, it } from 'vitest';
import { CERO, dec } from '../prestaciones/redondeo.js';
import type { LiquidacionAnio } from './certificado220.js';
import type { EmpleadoCertificado } from './certificado220.repositorio.js';
import { Certificado220Service } from './certificado220.service.js';

const actor = { id: 1, entity: 1, admin: true } as never;

const liquidacionGuardada: LiquidacionAnio = {
  fechaRetiro: '2026-02-20',
  sueldo: dec('900000'),
  auxilio: CERO,
  prima: CERO,
  vacaciones: CERO,
  cesantias: dec('100000'),
  intereses: CERO,
  bono: CERO,
  salud: CERO,
  pension: CERO,
};

function crear(
  opciones: {
    empleado?: Partial<EmpleadoCertificado> | null;
    guardada?: LiquidacionAnio | null;
    sinFila?: string | null;
    siren?: string;
  } = {},
) {
  const llamadas: number[] = [];
  const repo = {
    empleado: () =>
      Promise.resolve(
        opciones.empleado === null
          ? null
          : {
              nombres: 'ANA MARIA',
              apellidos: 'PEREZ GOMEZ',
              cedula: '1032456789',
              tipoDocumento: '13',
              tipoContrato: 104,
              ...opciones.empleado,
            },
      ),
    anios: () => Promise.resolve([2026]),
    nominaAnio: () => Promise.resolve(null),
    pagadoPorEgreso: () => Promise.resolve(CERO),
    anticiposVacaciones: () =>
      Promise.resolve({ descanso: CERO, salud: CERO, pension: CERO, retencion: CERO }),
    anticiposPrima: () => Promise.resolve({ valor: CERO, retencion: CERO }),
    liquidacionGuardada: () => Promise.resolve(opciones.guardada ?? null),
    liquidacionSinFila: () => Promise.resolve(opciones.sinFila ?? null),
    devengadoSeisMeses: () => Promise.resolve({ total: dec('6000000'), meses: 3 }),
  };
  const constantes = {
    valores: () =>
      Promise.resolve(
        new Map([
          ['MAIN_INFO_SIREN', opciones.siren ?? '830075637'],
          ['MAIN_INFO_SOCIETE_NOM', 'JOSE MARIA S.A.S.'],
        ]),
      ),
  };
  const liquidacionContrato = {
    liquidacion: (_a: unknown, id: number) => {
      llamadas.push(id);
      return Promise.resolve({ liquidacion_base: '500000.4', valor_cesantias: '80000', bono: 3 });
    },
  };
  const servicio = new Certificado220Service(
    repo as never,
    constantes as never,
    liquidacionContrato as never,
  );
  return { servicio, llamadas };
}

describe('Certificado220Service', () => {
  it('usa la liquidación de contrato guardada al pagarla, sin recalcularla (corrige Dolibarr)', async () => {
    const { servicio, llamadas } = crear({ guardada: liquidacionGuardada, sinFila: '2026-02-20' });
    const r = await servicio.consultar(actor, 80, 2026);
    expect(r.status).toBe(1);
    if (r.status !== 1) return;
    expect(llamadas).toEqual([]);
    expect(r.datos.casillas[36]).toBe(900000);
    expect(r.datos.casillas[47]).toBe(100000);
    expect(r.datos.periodo.hasta).toBe('2026-02-20');
    expect(r.datos.tiene_liquidacion_contrato).toBe(true);
  });

  it('sin fila guardada recalcula la liquidación como Dolibarr', async () => {
    const { servicio, llamadas } = crear({ sinFila: '2026-03-01' });
    const r = await servicio.consultar(actor, 82, 2026);
    if (r.status !== 1) throw new Error('debía aplicar');
    expect(llamadas).toEqual([82]);
    expect(r.datos.casillas[36]).toBe(500000);
    expect(r.datos.casillas[47]).toBe(80000);
    expect(r.datos.casillas[46]).toBe(0);
    expect(r.datos.periodo.hasta).toBe('2026-03-01');
  });

  it('quita el DV del NIT guardado como "830075637-4" (Dolibarr lo pegaba al número)', async () => {
    const r = await crear({ siren: '830075637-4' }).servicio.consultar(actor, 79, 2026);
    if (r.status !== 1) throw new Error('debía aplicar');
    expect(r.datos.retenedor).toEqual({
      nit: '830075637',
      dv: '4',
      razon_social: 'JOSE MARIA S.A.S.',
    });
  });

  it('nombres partidos en dos y tipo de documento 0 → 13', async () => {
    const r = await crear({ empleado: { tipoDocumento: '0' } }).servicio.consultar(actor, 79, 0);
    if (r.status !== 1) throw new Error('debía aplicar');
    expect(r.datos.anio).toBe(2026);
    expect(r.datos.trabajador).toMatchObject({
      tipo_documento: '13',
      primer_apellido: 'PEREZ',
      segundo_apellido: 'GOMEZ',
      primer_nombre: 'ANA',
      otros_nombres: 'MARIA',
    });
  });

  it('no aplica a contratos de servicios u honorarios ni a usuarios que no existen', async () => {
    const no = { status: 0, msg: 'El certificado 220 no aplica para este empleado.', anios: [] };
    expect(
      await crear({ empleado: { tipoContrato: 106 } }).servicio.consultar(actor, 1, 2026),
    ).toEqual(no);
    expect(await crear({ empleado: null }).servicio.consultar(actor, 1, 2026)).toEqual(no);
  });

  it('PDF: 400 sin año o con casillas inválidas, 404 sin nómina del año', async () => {
    const { servicio } = crear();
    await expect(servicio.pdf(actor, 79, {})).rejects.toMatchObject({
      response: { error: 'Empleado y año son requeridos' },
    });
    await expect(servicio.pdf(actor, 79, { anio: 2025 })).rejects.toMatchObject({
      response: { error: 'No hay nómina del año 2025 para este empleado' },
    });
    await expect(
      servicio.pdf(actor, 79, { anio: 2026, casillas: { '37': -1 } }),
    ).rejects.toMatchObject({ status: 400 });
    const a = await servicio.pdf(actor, 79, { anio: 2026, numeroFormulario: ' 9 ' });
    expect(a.nombre).toBe('certificado_220_2026.pdf');
    expect(a.contenido.subarray(0, 5).toString()).toBe('%PDF-');
  });
});
