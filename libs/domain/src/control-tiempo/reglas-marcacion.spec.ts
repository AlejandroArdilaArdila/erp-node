import { describe, expect, it } from 'vitest';
import {
  diaAnterior,
  errorSecuencia,
  errorSubCiclo,
  estadoCiclo,
  evaluarCumplimiento,
  type HorarioTipo,
  horarioDesdeConcepto,
  rechazoPorIntervalo,
  rechazoPorTemprano,
  siguienteDelCiclo,
  type TipoMarcacionReglas,
} from './reglas-marcacion.js';

const tipo = (id: number, codigo: string, descripcion: string): TipoMarcacionReglas => ({
  id,
  codigo,
  descripcion,
  orden: id,
  visible: true,
  hora: null,
  toleranciaMin: 15,
  toleranciaOperador: '>=',
  esSalida: codigo === 'salida',
  toleranciaMarcacionMin: 0,
  color: '#000',
  icono: '',
});
const ENTRADA = tipo(1, 'entrada', 'Entrada');
const SALIDA = tipo(4, 'salida', 'Salida jornada');
const CICLO = [ENTRADA, SALIDA];

const horario = (h: Partial<HorarioTipo>): HorarioTipo => ({
  hora: '08:00:00',
  toleranciaMin: 15,
  toleranciaOperador: '>=',
  esSalida: false,
  toleranciaMarcacionMin: 0,
  ...h,
});

describe('ciclo principal', () => {
  it('alterna entrada y salida, y abre otro turno después de la salida', () => {
    expect(siguienteDelCiclo(CICLO, null)).toBe(1);
    expect(siguienteDelCiclo(CICLO, 'entrada')).toBe(4);
    expect(siguienteDelCiclo(CICLO, 'salida')).toBe(1);
    expect(errorSecuencia(CICLO, 'entrada', 1)).toBe(
      'Marcación no permitida. Se esperaba: Salida jornada.',
    );
    expect(errorSecuencia(CICLO, 'entrada', 4)).toBeNull();
  });

  it('continúa la entrada de ayer sin salida (turno que cruza la medianoche)', () => {
    expect(estadoCiclo(null, 'entrada')).toEqual({
      ultimo: 'entrada',
      deAyer: true,
      abierto: true,
    });
    expect(estadoCiclo(null, 'salida')).toEqual({ ultimo: null, deAyer: false, abierto: false });
    expect(estadoCiclo('salida', 'entrada')).toEqual({
      ultimo: 'salida',
      deAyer: false,
      abierto: false,
    });
    expect(diaAnterior('2026-03-01')).toBe('2026-02-28');
  });

  it('el almuerzo exige jornada abierta y alternar inicio y fin', () => {
    const base = {
      par: ['sal_almuerzo', 'ret_almuerzo'] as const,
      nombre: 'almuerzo' as const,
      etiquetaInicio: 'Salida a almuerzo',
      etiquetaFin: 'Retorno de almuerzo',
    };
    expect(
      errorSubCiclo({
        ...base,
        abierto: false,
        codigoSolicitado: 'sal_almuerzo',
        ultimoCodigo: null,
      }),
    ).toBe('No hay una jornada abierta ahora mismo — marca Entrada antes de marcar almuerzo.');
    expect(
      errorSubCiclo({
        ...base,
        abierto: true,
        codigoSolicitado: 'ret_almuerzo',
        ultimoCodigo: null,
      }),
    ).toBe('No hay ningún(a) almuerzo en curso — marca Salida a almuerzo primero.');
    expect(
      errorSubCiclo({
        ...base,
        abierto: true,
        codigoSolicitado: 'sal_almuerzo',
        ultimoCodigo: 'sal_almuerzo',
      }),
    ).toBe('Ya hay un(a) almuerzo en curso — marca Retorno de almuerzo antes de iniciar otro.');
    expect(
      errorSubCiclo({
        ...base,
        abierto: true,
        codigoSolicitado: 'sal_almuerzo',
        ultimoCodigo: 'ret_almuerzo',
      }),
    ).toBeNull();
  });
});

describe('cumplimiento del horario', () => {
  it('llegada tarde y a tiempo con operador >=', () => {
    expect(evaluarCumplimiento(horario({}), '2026-12-10 08:20:00')).toEqual({
      alerta: true,
      motivo: 'Llegada tarde: 20 min después de la hora pactada (08:00)',
    });
    expect(evaluarCumplimiento(horario({}), '2026-12-10 08:10:00')).toEqual({
      alerta: false,
      motivo: 'Gracias por llegar a tiempo.',
    });
    expect(evaluarCumplimiento(horario({}), '2026-12-10 07:50:00')).toEqual({
      alerta: false,
      motivo: 'Gracias por llegar 10 minutos antes de su hora laboral.',
    });
  });

  it('salida temprano con operador <= y tolerancia cero en las dos direcciones', () => {
    const salida = horario({ hora: '17:00:00', toleranciaOperador: '<=', esSalida: true });
    expect(evaluarCumplimiento(salida, '2026-12-10 16:30:00')).toEqual({
      alerta: true,
      motivo: 'Salió temprano: 30 min antes de la hora pactada (17:00)',
    });
    expect(evaluarCumplimiento(salida, '2026-12-10 17:30:00').alerta).toBe(false);
    const exacta = horario({ toleranciaMin: 0 });
    expect(evaluarCumplimiento(exacta, '2026-12-10 07:58:30')).toEqual({
      alerta: true,
      motivo: 'Llegó temprano: 2 min antes de la hora pactada (08:00)',
    });
    expect(evaluarCumplimiento(exacta, '2026-12-10 08:00:20')).toEqual({
      alerta: false,
      motivo: 'Gracias por llegar a tiempo.',
    });
    expect(evaluarCumplimiento(null, '2026-12-10 08:00:00')).toEqual({ alerta: false, motivo: '' });
  });

  it('rechaza marcar antes de la ventana y por el anti-rebote', () => {
    const conVentana = horario({ toleranciaMarcacionMin: 30 });
    expect(rechazoPorTemprano(conVentana, '2026-12-10 07:00:10', 'Entrada')).toBe(
      'Muy temprano para marcar Entrada: faltan 30 min para la ventana permitida (desde las 07:30).',
    );
    expect(rechazoPorTemprano(conVentana, '2026-12-10 07:30:00', 'Entrada')).toBeNull();
    expect(
      rechazoPorIntervalo({
        minutosIntervalo: 5,
        ultimaFechaHora: '2026-12-10 08:00:00',
        ahora: '2026-12-10 08:02:30',
        etiquetaAnterior: 'Entrada',
        etiquetaSolicitada: 'Salida jornada',
      }),
    ).toBe(
      'Evento chequeado (Entrada, 08:00). No puede chequear evento (Salida jornada) todavía: espera 3 min más.',
    );
  });

  it('horario del rotativo desde el concepto de Turnos', () => {
    const concepto = {
      id: 9,
      codigo: 'MZ',
      descripcion: 'Mañana',
      horaInicio: '06:00:00',
      horaFin: '14:30:00',
      color: null,
      aplicaAlmuerzo: true,
      horaInicioAlmuerzo: '10:00:00',
      duracionAlmuerzoMin: 30,
      aplicaBreak: false,
      horaInicioBreak: null,
      duracionBreakMin: 0,
    };
    expect(horarioDesdeConcepto(ENTRADA, concepto)?.hora).toBe('06:00:00');
    expect(horarioDesdeConcepto(SALIDA, concepto)?.hora).toBe('14:30:00');
    expect(horarioDesdeConcepto(tipo(3, 'ret_almuerzo', 'Retorno'), concepto)?.hora).toBe(
      '10:30:00',
    );
    expect(horarioDesdeConcepto(tipo(5, 'ent_break', 'Break'), concepto)).toBeNull();
  });
});
