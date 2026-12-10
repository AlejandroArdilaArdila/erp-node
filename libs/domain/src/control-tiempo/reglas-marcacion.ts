/**
 * Reglas de "Mi jornada" (integrostime: IntegrosTime::registrarMarcacion y sus ayudantes),
 * sin base de datos. Las fechas y horas son texto local 'Y-m-d H:i:s' y se comparan como tal.
 */

/** Ciclo principal: lo único que abre y cierra el día. */
export const CODIGOS_CICLO = ['entrada', 'salida'] as const;
/** Sub-ciclos opcionales, dentro de una jornada abierta. */
export const CODIGOS_ALMUERZO = ['sal_almuerzo', 'ret_almuerzo'] as const;
export const CODIGOS_BREAK = ['ent_break', 'sal_break'] as const;

/** Fila de llx_integrostime_tipo_marcacion (activa). */
export interface TipoMarcacionReglas {
  id: number;
  codigo: string;
  descripcion: string;
  orden: number;
  visible: boolean;
  /** Hora por defecto ('HH:MM:SS') o null. */
  hora: string | null;
  toleranciaMin: number;
  /** '>=' alerta si es más tarde; '<=' si es más temprano. */
  toleranciaOperador: string;
  esSalida: boolean;
  toleranciaMarcacionMin: number;
  color: string;
  icono: string;
}

/** Horario esperado de un tipo de marcación en un día. */
export interface HorarioTipo {
  hora: string;
  toleranciaMin: number;
  toleranciaOperador: string;
  esSalida: boolean;
  toleranciaMarcacionMin: number;
}

/** Concepto de Turnos (llx_nomina_turnos_tipo) de un rotativo. */
export interface ConceptoTurnoDia {
  id: number;
  codigo: string;
  descripcion: string;
  horaInicio: string | null;
  horaFin: string | null;
  color: string | null;
  aplicaAlmuerzo: boolean;
  horaInicioAlmuerzo: string | null;
  duracionAlmuerzoMin: number;
  aplicaBreak: boolean;
  horaInicioBreak: string | null;
  duracionBreakMin: number;
}

const segundos = (fechaHora: string) => Date.parse(`${fechaHora.replace(' ', 'T')}Z`) / 1000;
const dosDigitos = (v: number) => String(v).padStart(2, '0');

/** round() de PHP: la mitad se aleja del cero (Math.round la sube siempre). */
export const redondearPhp = (v: number) => Math.sign(v) * Math.round(Math.abs(v));

/** 'Y-m-d' del día anterior. */
export function diaAnterior(fecha: string): string {
  return new Date(Date.parse(`${fecha}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}

/** "13:00:00" + 60 → "14:00:00" (almuerzo y break nunca cruzan la medianoche). */
export function sumarMinutosAHora(hora: string, minutos: number): string {
  const [h = 0, m = 0, s = 0] = hora.split(':').map(Number);
  const total = (((h * 3600 + m * 60 + s + minutos * 60) % 86_400) + 86_400) % 86_400;
  return `${dosDigitos(Math.floor(total / 3600))}:${dosDigitos(Math.floor((total % 3600) / 60))}:${dosDigitos(total % 60)}`;
}

/** Hora con segundos ('08:00' → '08:00:00'). */
const conSegundos = (hora: string) => (hora.length === 5 ? `${hora}:00` : hora);

/** Valores por defecto del propio tipo (sin horario del empleado ese día). */
export function horarioPorDefecto(tipo: TipoMarcacionReglas): HorarioTipo | null {
  if (!tipo.hora) return null;
  return {
    hora: conSegundos(tipo.hora),
    toleranciaMin: tipo.toleranciaMin,
    toleranciaOperador: tipo.toleranciaOperador,
    esSalida: tipo.esSalida,
    toleranciaMarcacionMin: tipo.toleranciaMarcacionMin,
  };
}

/**
 * Horario de un rotativo a partir del concepto de Turnos del día
 * (_horarioTipoDesdeConceptoTurno): entrada y salida con el inicio y el fin del turno;
 * almuerzo y break desde su hora de inicio y su duración. Usa las tolerancias del tipo.
 */
export function horarioDesdeConcepto(
  tipo: TipoMarcacionReglas,
  c: ConceptoTurnoDia,
): HorarioTipo | null {
  let hora: string | null;
  switch (tipo.codigo) {
    case 'entrada':
      hora = c.horaInicio;
      break;
    case 'salida':
      hora = c.horaFin;
      break;
    case 'sal_almuerzo':
      hora = c.aplicaAlmuerzo ? c.horaInicioAlmuerzo : null;
      break;
    case 'ret_almuerzo':
      hora =
        c.aplicaAlmuerzo && c.horaInicioAlmuerzo && c.duracionAlmuerzoMin > 0
          ? sumarMinutosAHora(c.horaInicioAlmuerzo, c.duracionAlmuerzoMin)
          : null;
      break;
    case 'ent_break':
      hora = c.aplicaBreak ? c.horaInicioBreak : null;
      break;
    case 'sal_break':
      hora =
        c.aplicaBreak && c.horaInicioBreak && c.duracionBreakMin > 0
          ? sumarMinutosAHora(c.horaInicioBreak, c.duracionBreakMin)
          : null;
      break;
    default:
      hora = null;
  }
  if (!hora) return null;
  return {
    hora: conSegundos(hora),
    toleranciaMin: tipo.toleranciaMin,
    toleranciaOperador: tipo.toleranciaOperador,
    esSalida: tipo.esSalida,
    toleranciaMarcacionMin: tipo.toleranciaMarcacionMin,
  };
}

/**
 * Rechazo por marcar antes de la ventana (tolerancia_marcacion_min): solo cuando es más
 * temprano que "hora esperada − tolerancia". Llegar tarde no bloquea.
 */
export function rechazoPorTemprano(
  horario: HorarioTipo | null,
  ahora: string,
  etiquetaTipo: string,
): string | null {
  if (!horario || horario.toleranciaMarcacionMin <= 0) return null;
  const limite =
    segundos(`${ahora.slice(0, 10)} ${horario.hora}`) - horario.toleranciaMarcacionMin * 60;
  const actual = segundos(ahora);
  if (actual >= limite) return null;
  const faltan = Math.ceil((limite - actual) / 60);
  const desde = new Date(limite * 1000).toISOString().slice(11, 16);
  return `Muy temprano para marcar ${etiquetaTipo}: faltan ${faltan} min para la ventana permitida (desde las ${desde}).`;
}

/** Alerta de cumplimiento y mensaje (evaluarCumplimientoHorario). Sin horario: sin mensaje. */
export function evaluarCumplimiento(
  horario: HorarioTipo | null,
  ahora: string,
): { alerta: boolean; motivo: string } {
  if (!horario) return { alerta: false, motivo: '' };
  const hora = horario.hora.slice(0, 5);
  const tolerancia = horario.toleranciaMin;
  const esperado = segundos(`${ahora.slice(0, 10)} ${horario.hora}`);
  const actual = segundos(ahora);
  const tarde = horario.toleranciaOperador !== '<=';
  const esSalida = horario.esSalida;
  const etiquetaHorario = esSalida ? 'su horario de salida' : 'su hora laboral';
  const verbo = esSalida ? 'salir' : 'llegar';
  const cumplio = esSalida
    ? 'Gracias por cumplir su horario de salida.'
    : 'Gracias por llegar a tiempo.';
  const etiquetaTarde = esSalida ? 'Salida tarde' : 'Llegada tarde';
  const etiquetaTemprano = esSalida ? 'Salió temprano' : 'Llegó temprano';

  if (tolerancia === 0) {
    const diferencia = redondearPhp((actual - esperado) / 60);
    if (diferencia === 0) return { alerta: false, motivo: cumplio };
    if (diferencia > 0) {
      return {
        alerta: true,
        motivo: `${etiquetaTarde}: ${diferencia} min después de la hora pactada (${hora})`,
      };
    }
    return {
      alerta: true,
      motivo: `${etiquetaTemprano}: ${Math.abs(diferencia)} min antes de la hora pactada (${hora})`,
    };
  }

  if (tarde) {
    if (actual > esperado + tolerancia * 60) {
      const retraso = redondearPhp((actual - esperado) / 60);
      return {
        alerta: true,
        motivo: `${etiquetaTarde}: ${retraso} min después de la hora pactada (${hora})`,
      };
    }
    const antes = redondearPhp((esperado - actual) / 60);
    if (antes <= 0) return { alerta: false, motivo: cumplio };
    return {
      alerta: false,
      motivo: `Gracias por ${verbo} ${antes} minutos antes de ${etiquetaHorario}.`,
    };
  }

  if (actual < esperado - tolerancia * 60) {
    const adelanto = redondearPhp((esperado - actual) / 60);
    return {
      alerta: true,
      motivo: `${etiquetaTemprano}: ${adelanto} min antes de la hora pactada (${hora})`,
    };
  }
  return { alerta: false, motivo: cumplio };
}

/**
 * Estado del ciclo principal a partir del último tipo de entrada/salida de hoy y de ayer
 * (_ultimoTipoConsiderandoAyer, _cicloEstaAbierto y _fechaConceptoRotativoVigente): si hoy no
 * hay nada y ayer quedó una entrada sin salida (turno que cruza la medianoche), se continúa.
 */
export function estadoCiclo(
  codigoHoy: string | null,
  codigoAyer: string | null,
): { ultimo: 'entrada' | 'salida' | null; deAyer: boolean; abierto: boolean } {
  if (codigoHoy === 'entrada' || codigoHoy === 'salida') {
    return { ultimo: codigoHoy, deAyer: false, abierto: codigoHoy === 'entrada' };
  }
  if (codigoAyer === 'entrada') return { ultimo: 'entrada', deAyer: true, abierto: true };
  return { ultimo: null, deAyer: false, abierto: false };
}

/**
 * Siguiente tipo del ciclo principal (siguienteTipoDespues): Entrada → Salida → Entrada.
 * `ciclo` son los tipos visibles de entrada y salida en su orden; 0 si no hay.
 */
export function siguienteDelCiclo(
  ciclo: readonly TipoMarcacionReglas[],
  ultimo: 'entrada' | 'salida' | null,
): number {
  if (ciclo.length === 0) return 0;
  const primero = ciclo[0].id;
  if (ultimo === null) return primero;
  const i = ciclo.findIndex((t) => t.codigo === ultimo);
  if (i < 0) return primero;
  return ciclo[i + 1]?.id ?? primero;
}

/** Error de secuencia del ciclo principal (validarSecuencia), o null si es el esperado. */
export function errorSecuencia(
  ciclo: readonly TipoMarcacionReglas[],
  ultimo: 'entrada' | 'salida' | null,
  idSolicitado: number,
): string | null {
  if (ciclo.length === 0) {
    return 'No hay tipos de marcación configurados o visibles (revisa Módulos > Integrostime > Tipos de Marcación).';
  }
  const esperado = siguienteDelCiclo(ciclo, ultimo);
  if (esperado === idSolicitado) return null;
  const nombre = ciclo.find((t) => t.id === esperado)?.descripcion ?? 'ninguno';
  return `Marcación no permitida. Se esperaba: ${nombre}.`;
}

/**
 * Error de un sub-ciclo opcional (validarSubCiclo): solo con la jornada abierta, y el inicio y
 * el fin deben alternar. `ultimoCodigo` es el último del par marcado hoy.
 */
export function errorSubCiclo(a: {
  abierto: boolean;
  par: readonly [string, string];
  codigoSolicitado: string;
  ultimoCodigo: string | null;
  nombre: 'almuerzo' | 'break';
  etiquetaInicio: string;
  etiquetaFin: string;
}): string | null {
  if (!a.abierto) {
    return `No hay una jornada abierta ahora mismo — marca Entrada antes de marcar ${a.nombre}.`;
  }
  const esInicio = a.codigoSolicitado === a.par[0];
  const dentro = a.ultimoCodigo === a.par[0];
  if (esInicio && dentro) {
    return `Ya hay un(a) ${a.nombre} en curso — marca ${a.etiquetaFin} antes de iniciar otro.`;
  }
  if (!esInicio && !dentro) {
    return `No hay ningún(a) ${a.nombre} en curso — marca ${a.etiquetaInicio} primero.`;
  }
  return null;
}

/** Rechazo por anti-rebote (INTEGROSTIME_HIKVISION_MINUTOS_INTERVALO), o null. */
export function rechazoPorIntervalo(a: {
  minutosIntervalo: number;
  ultimaFechaHora: string | null;
  ahora: string;
  etiquetaAnterior: string;
  etiquetaSolicitada: string;
}): string | null {
  if (a.minutosIntervalo <= 0 || !a.ultimaFechaHora) return null;
  const transcurridos = (segundos(a.ahora) - segundos(a.ultimaFechaHora)) / 60;
  if (transcurridos >= a.minutosIntervalo) return null;
  const restantes = Math.ceil(a.minutosIntervalo - transcurridos);
  return `Evento chequeado (${a.etiquetaAnterior}, ${a.ultimaFechaHora.slice(11, 16)}). No puede chequear evento (${a.etiquetaSolicitada}) todavía: espera ${restantes} min más.`;
}
