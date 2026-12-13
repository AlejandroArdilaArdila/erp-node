import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { type LegacyEjecutor, type LegacyTx, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService, CorreoDolibarrService } from '@erp/domain/configuracion';
import { CorreoService } from '@erp/domain/correo';
import { TurnosService } from '@erp/domain/nomina';
import { formatearFecha, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { resumenDiario } from './calculo-tiempo.js';
import { MiJornadaRepositorio, type MarcaReservada } from './mi-jornada.repositorio.js';
import { RegistrosTiempoRepositorio } from './registros-tiempo.repositorio.js';
import {
  CODIGOS_ALMUERZO,
  CODIGOS_BREAK,
  CODIGOS_CICLO,
  type ConceptoTurnoDia,
  diaAnterior,
  errorSecuencia,
  errorSubCiclo,
  estadoCiclo,
  evaluarCumplimiento,
  type HorarioTipo,
  horarioDesdeConcepto,
  horarioPorDefecto,
  rechazoPorIntervalo,
  rechazoPorTemprano,
  redondearPhp,
  siguienteDelCiclo,
  type TipoMarcacionReglas,
} from './reglas-marcacion.js';

/** Origen con el que quedan las marcaciones hechas en la web (el lector usa 'lector'). */
export const ORIGEN_WEB = 'web';

const CONSTANTE_INTERVALO = 'INTEGROSTIME_HIKVISION_MINUTOS_INTERVALO';
const CONSTANTE_CORREO_EXITO = 'INTEGROSTIME_HIKVISION_ENVIAR_EMAIL_EXITO';
const CONSTANTE_CORREO_FALLO = 'INTEGROSTIME_HIKVISION_ENVIAR_EMAIL_FALLO';

const malo = (error: string) => new BadRequestException({ error });

const esquemaMarcar = z.object({
  tipo: z.coerce.number().int().min(0).max(255).default(0),
  observaciones: z.string().trim().max(2000).default(''),
  turno: z.coerce.number().int().min(0).default(0),
  comentarioTurno: z.string().trim().max(2000).default(''),
});

const esquemaExcepcion = z.object({
  tipo: z.coerce.number().int().min(0).max(255).default(0),
  motivo: z.string().trim().max(255, 'El motivo admite hasta 255 caracteres.').default(''),
});

export interface LineaJornada {
  tipo: number;
  descripcion: string;
  color: string;
  icono: string;
  /** 'HH:MM' o null sin horario. */
  horaEsperada: string | null;
  hecho: boolean;
  /** 'HH:MM' de la marcación, o null. */
  hora: string | null;
  observaciones: string | null;
  alerta: boolean;
  motivoAlerta: string | null;
  reservado: boolean;
  motivoReserva: string | null;
  /** Se puede pedir la excepción "¿Emergencia?" para este evento. */
  excepcion: boolean;
}

export interface EstadoMiJornada {
  fecha: string;
  puedeEscribir: boolean;
  marcaPorLector: boolean;
  rotativo: boolean;
  siguiente: { id: number; descripcion: string; color: string; icono: string } | null;
  jornadaCompleta: boolean;
  turnoPlanificado: {
    codigo: string;
    descripcion: string;
    color: string | null;
    rango: string | null;
  } | null;
  conceptosElegibles: { id: number; etiqueta: string }[];
  reservada: { id: number; tipo: number; descripcion: string; motivo: string | null } | null;
  linea: LineaJornada[];
  hoy: { minutosBrutos: number; minutosAlmuerzo: number; horasNetas: number };
  semana: { numero: number; horasNetas: number; horasEsperadas: number; porcentaje: number };
  mes: { horasNetas: number; dias: number; horasEsperadas: number; alerta: boolean };
}

export interface ResultadoMarcar {
  id: number;
  tipo: number;
  descripcion: string;
  alerta: boolean;
  /** Mensaje de cumplimiento ("Gracias por llegar a tiempo.", "Llegada tarde: ..."). */
  mensaje: string;
  siguienteTipo: number;
  siguienteDescripcion: string;
}

/** Contexto del ciclo del día, igual para el estado y para marcar. */
interface Contexto {
  hoy: string;
  ahora: string;
  ciclo: ReturnType<typeof estadoCiclo>;
  reservada: MarcaReservada | null;
  siguiente: number;
}

type Resultado =
  | { tipo: 'ok'; id: number; tipoMarca: number; alerta: boolean; motivo: string }
  | { tipo: 'rechazo'; mensaje: string; tipoMarca: number | null };

const hora5 = (fechaHora: string) => fechaHora.slice(11, 16);
const segundos = (fechaHora: string) => Date.parse(`${fechaHora.replace(' ', 'T')}Z`) / 1000;
const diaSemanaIso = (fecha: string) => new Date(`${fecha}T00:00:00Z`).getUTCDay() || 7;
const escaparHtml = (v: string) =>
  v.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[c]!,
  );

/** Lunes y domingo de la semana ISO de la fecha, y su número de semana. */
function semanaIso(fecha: string): { desde: string; hasta: string; numero: number } {
  const d = new Date(`${fecha}T00:00:00Z`);
  const dia = d.getUTCDay() || 7;
  const lunes = new Date(d.getTime() - (dia - 1) * 86_400_000);
  const jueves = new Date(lunes.getTime() + 3 * 86_400_000);
  const inicioAnio = new Date(Date.UTC(jueves.getUTCFullYear(), 0, 1));
  const numero = Math.floor((jueves.getTime() - inicioAnio.getTime()) / 86_400_000 / 7) + 1;
  const domingo = new Date(lunes.getTime() + 6 * 86_400_000);
  return {
    desde: lunes.toISOString().slice(0, 10),
    hasta: domingo.toISOString().slice(0, 10),
    numero,
  };
}

/**
 * "Mi jornada" de Control de tiempo (custom/integrostime/index.php y la API /integrostime:
 * estado, marcar y excepcion). Corrige integrostime:
 * - la hora: el PHP guardaba la marcación en UTC (el servidor no tiene zona horaria) y la
 *   comparaba con el horario local; aquí la hora es la local (TZ);
 * - la fila reservada por "¿Emergencia?" de un rotativo se evaluaba sin su turno del día;
 * - el comentario del turno elegido reemplazaba las observaciones; ahora se suman;
 * - el día anterior y el actual se leen por rango de fecha, no con DATE(fecha_hora);
 * - dos clics seguidos ya no pueden registrar dos marcaciones: se serializa por empleado.
 */
@Injectable()
export class MiJornadaService {
  private readonly log = new Logger(MiJornadaService.name);

  constructor(
    private readonly repo: MiJornadaRepositorio,
    private readonly registros: RegistrosTiempoRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
    private readonly constantes: ConstantesService,
    private readonly correo: CorreoService,
    private readonly correoClasico: CorreoDolibarrService,
    private readonly turnos: TurnosService,
  ) {}

  /**
   * Tipos de marcación activos y visibles, en orden (getTiposMarcacion de integrosac): los usa
   * Control de acceso para armar las marcaciones de cada franja de un perfil de horario.
   */
  async tiposMarcacion(): Promise<TipoMarcacionReglas[]> {
    return (await this.repo.tipos()).filter((t) => t.visible);
  }

  // ── Estado del día ───────────────────────────────────────────────────────────────────────

  async estado(usuario: UsuarioAutenticado, puedeEscribir: boolean): Promise<EstadoMiJornada> {
    const tipos = await this.repo.tipos();
    const ctx = await this.contexto(null, usuario.id, tipos, false);
    const { hoy } = ctx;
    const [empleado, marcaPorLector, marcasHoy, conIac] = await Promise.all([
      this.repo.datosEmpleado(null, usuario.id),
      this.repo.marcaPorLector(usuario.id),
      this.repo.marcasDelDia(usuario.id, hoy),
      this.repo.tablaExiste('iac_schedule_segment'),
    ]);
    const porId = new Map(tipos.map((t) => [t.id, t]));
    const visibles = tipos.filter((t) => t.visible);
    const conceptoHoy = empleado.rotativo
      ? await this.repo.conceptoPlanificado(null, usuario.id, hoy)
      : null;

    // Siguiente acción y turno del rotativo que abre el día.
    const siguienteTipo = porId.get(ctx.siguiente) ?? null;
    const mostrarSiguiente = puedeEscribir && !marcaPorLector && ctx.siguiente > 0;
    let turnoPlanificado: EstadoMiJornada['turnoPlanificado'] = null;
    let conceptosElegibles: EstadoMiJornada['conceptosElegibles'] = [];
    if (mostrarSiguiente && siguienteTipo?.codigo === 'entrada' && empleado.rotativo) {
      if (conceptoHoy) {
        turnoPlanificado = {
          codigo: conceptoHoy.codigo,
          descripcion: conceptoHoy.descripcion,
          color: conceptoHoy.color,
          rango:
            conceptoHoy.horaInicio && conceptoHoy.horaFin
              ? `${conceptoHoy.horaInicio.slice(0, 5)} - ${conceptoHoy.horaFin.slice(0, 5)}`
              : null,
        };
      } else {
        conceptosElegibles = (await this.repo.conceptosSeleccionables(null, empleado.rol)).map(
          (c) => ({
            id: c.id,
            etiqueta: `${c.codigo} — ${c.descripcion}${c.horaInicio && c.horaFin ? ` (${c.horaInicio.slice(0, 5)}-${c.horaFin.slice(0, 5)})` : ''}`,
          }),
        );
      }
    }

    // Línea de tiempo: el break solo si su horario lo contempla o ya está marcado.
    const idsBreak = tipos
      .filter((t) => (CODIGOS_BREAK as readonly string[]).includes(t.codigo))
      .map((t) => t.id);
    const aplicaBreak = empleado.rotativo
      ? (conceptoHoy?.aplicaBreak ?? false)
      : conIac && (await this.repo.perfilTieneTipos(usuario.id, idsBreak));
    const hayMarcaHoy = marcasHoy.length > 0;
    const puedeExcepcion = puedeEscribir && hayMarcaHoy && !ctx.reservada && ctx.siguiente > 0;
    const linea: LineaJornada[] = [];
    for (const t of visibles) {
      const marca = marcasHoy.find((m) => m.tipo === t.id) ?? null;
      if (!aplicaBreak && !marca && idsBreak.includes(t.id)) continue;
      const reservado = !marca && ctx.reservada?.tipo === t.id;
      const horario = await this.horarioTipo(null, usuario.id, t, hoy, conceptoHoy, conIac);
      linea.push({
        tipo: t.id,
        descripcion: t.descripcion,
        color: t.color,
        icono: t.icono,
        horaEsperada: horario ? horario.hora.slice(0, 5) : null,
        hecho: marca !== null,
        hora: marca ? hora5(marca.fechaHora) : null,
        observaciones: marca?.observaciones ?? null,
        alerta: marca?.alerta ?? false,
        motivoAlerta: marca?.motivoAlerta ?? null,
        reservado,
        motivoReserva: reservado ? (ctx.reservada?.motivoExcepcion ?? null) : null,
        excepcion: !marca && !reservado && puedeExcepcion,
      });
    }

    // Horas de hoy, de la semana y del mes.
    const semana = semanaIso(hoy);
    const inicioMes = `${hoy.slice(0, 8)}01`;
    const desde = semana.desde < inicioMes ? semana.desde : inicioMes;
    const finMes = new Date(Date.UTC(Number(hoy.slice(0, 4)), Number(hoy.slice(5, 7)), 0))
      .toISOString()
      .slice(0, 10);
    const hasta = semana.hasta > finMes ? semana.hasta : finMes;
    const [marcas, esperadas] = await Promise.all([
      this.repo.marcasDelRango(usuario.id, desde, hasta),
      this.registros.horasSemana([usuario.id], conIac),
    ]);
    const dias = resumenDiario(marcas);
    const suma = (desdeF: string, hastaF: string) =>
      dias.filter((d) => d.fecha >= desdeF && d.fecha <= hastaF);
    const total = (lista: typeof dias) =>
      Math.round(lista.reduce((s, d) => s + d.horasNetas, 0) * 100) / 100;
    const diaHoy = dias.find((d) => d.fecha === hoy);
    const horasSemana = esperadas.get(usuario.id) ?? 0;
    const netasSemana = total(suma(semana.desde, semana.hasta));
    const diasMes = suma(inicioMes, finMes);
    const netasMes = total(diasMes);
    const esperadasMes =
      horasSemana > 0 && diasMes.length > 0
        ? Math.round((horasSemana / 5) * diasMes.length * 10) / 10
        : 0;

    return {
      fecha: hoy,
      puedeEscribir,
      marcaPorLector,
      rotativo: empleado.rotativo,
      siguiente:
        mostrarSiguiente && siguienteTipo
          ? {
              id: siguienteTipo.id,
              descripcion: siguienteTipo.descripcion,
              color: siguienteTipo.color,
              icono: siguienteTipo.icono,
            }
          : null,
      jornadaCompleta: puedeEscribir && !marcaPorLector && ctx.siguiente <= 0,
      turnoPlanificado,
      conceptosElegibles,
      reservada: ctx.reservada
        ? {
            id: ctx.reservada.id,
            tipo: ctx.reservada.tipo,
            descripcion: porId.get(ctx.reservada.tipo)?.descripcion ?? '',
            motivo: ctx.reservada.motivoExcepcion,
          }
        : null,
      linea,
      hoy: {
        minutosBrutos:
          diaHoy?.completo && diaHoy.entrada && diaHoy.salida
            ? redondearPhp((segundos(diaHoy.salida) - segundos(diaHoy.entrada)) / 60)
            : 0,
        minutosAlmuerzo: diaHoy?.minutosAlmuerzo ?? 0,
        horasNetas: diaHoy?.horasNetas ?? 0,
      },
      semana: {
        numero: semana.numero,
        horasNetas: netasSemana,
        horasEsperadas: horasSemana,
        porcentaje:
          horasSemana > 0 ? Math.min(100, redondearPhp((netasSemana / horasSemana) * 100)) : 0,
      },
      mes: {
        horasNetas: netasMes,
        dias: diasMes.length,
        horasEsperadas: esperadasMes,
        alerta: horasSemana > 0 && netasMes < esperadasMes * 0.9,
      },
    };
  }

  // ── Marcar ───────────────────────────────────────────────────────────────────────────────

  /** Registra la marcación del usuario (POST /marcar de integrostime). */
  async marcar(usuario: UsuarioAutenticado, cuerpo: unknown, ip: string): Promise<ResultadoMarcar> {
    const r = esquemaMarcar.safeParse(cuerpo ?? {});
    if (!r.success) throw malo(r.error.issues[0]?.message ?? 'Datos inválidos');
    const datos = r.data;
    if (await this.repo.marcaPorLector(usuario.id)) {
      throw malo('Tu marcación se registra por lector de asistencia, no manualmente.');
    }
    const tipos = await this.repo.tipos();
    const [intervalo, conIac] = await Promise.all([
      this.constanteEntera(CONSTANTE_INTERVALO),
      this.repo.tablaExiste('iac_schedule_segment'),
    ]);
    let ahora = '';
    const resultado = await this.transacciones.ejecutarConBloqueo(
      `tiempo-marcar:${usuario.id}`,
      async (tx): Promise<Resultado> => {
        const ctx = await this.contexto(tx, usuario.id, tipos, true);
        ahora = ctx.ahora;
        const res = await this.marcarEnTx(
          tx,
          usuario,
          { ...datos, ip },
          ctx,
          tipos,
          intervalo,
          conIac,
        );
        await this.repo.insertarIntento(tx, {
          idUsuario: usuario.id,
          tipo: res.tipoMarca,
          fechaHora: ctx.ahora,
          exitoso: res.tipo === 'ok',
          motivo: res.tipo === 'rechazo' ? res.mensaje : null,
          idRegistro: res.tipo === 'ok' ? res.id : null,
          origen: ORIGEN_WEB,
          ip,
        });
        return res;
      },
    );

    const porId = new Map(tipos.map((t) => [t.id, t]));
    if (resultado.tipo === 'rechazo') {
      void this.correoFallo(usuario, resultado.tipoMarca, resultado.mensaje, ahora, porId);
      throw malo(resultado.mensaje);
    }
    void this.correoExito(usuario, resultado, ahora, porId);
    const despues = await this.contexto(null, usuario.id, tipos, false);
    return {
      id: resultado.id,
      tipo: resultado.tipoMarca,
      descripcion: porId.get(resultado.tipoMarca)?.descripcion ?? '',
      alerta: resultado.alerta,
      mensaje: resultado.motivo,
      siguienteTipo: despues.siguiente,
      siguienteDescripcion:
        despues.siguiente > 0
          ? (porId.get(despues.siguiente)?.descripcion ?? '')
          : 'Jornada completa',
    };
  }

  /** Validaciones y escritura de registrarMarcacion, dentro de la transacción. */
  private async marcarEnTx(
    tx: LegacyTx,
    usuario: UsuarioAutenticado,
    datos: z.infer<typeof esquemaMarcar> & { ip: string },
    ctx: Contexto,
    tipos: TipoMarcacionReglas[],
    intervalo: number,
    conIac: boolean,
  ): Promise<Resultado> {
    const porId = new Map(tipos.map((t) => [t.id, t]));
    const empleado = await this.repo.datosEmpleado(tx, usuario.id);
    const fechaConcepto = ctx.ciclo.deAyer ? diaAnterior(ctx.hoy) : ctx.hoy;

    // Una fila reservada por "¿Emergencia?" se completa con esta lectura, sin más reglas.
    if (ctx.reservada) {
      const reservada = ctx.reservada;
      const tipo = porId.get(reservada.tipo);
      const concepto = empleado.rotativo
        ? await this.repo.conceptoPlanificado(tx, usuario.id, fechaConcepto)
        : null;
      const horario = tipo
        ? await this.horarioTipo(tx, usuario.id, tipo, ctx.hoy, concepto, conIac)
        : null;
      const { alerta, motivo } = evaluarCumplimiento(horario, ctx.ahora);
      const partes = [reservada.observaciones ?? ''];
      if (reservada.sinRestriccion && reservada.motivoExcepcion) {
        partes.push(`Excepción: ${reservada.motivoExcepcion}`);
      }
      if (datos.observaciones) partes.push(datos.observaciones);
      await this.repo.completarReservada(tx, reservada.id, {
        fechaHora: ctx.ahora,
        ip: datos.ip,
        observaciones: partes.filter((p) => p !== '').join(' | '),
        alerta,
        motivoAlerta: motivo,
        origen: ORIGEN_WEB,
      });
      return { tipo: 'ok', id: reservada.id, tipoMarca: reservada.tipo, alerta, motivo };
    }

    // Tipo pedido (sin tipo: el siguiente del ciclo).
    const idTipo = datos.tipo > 0 ? datos.tipo : ctx.siguiente;
    if (idTipo <= 0) {
      return {
        tipo: 'rechazo',
        tipoMarca: null,
        mensaje:
          'La jornada del día ya fue finalizada, no se pudo autodetectar el tipo de marcación.',
      };
    }
    const tipo = porId.get(idTipo) ?? null;
    const rechazo = (mensaje: string): Resultado => ({
      tipo: 'rechazo',
      tipoMarca: idTipo,
      mensaje,
    });
    const ciclo = tipos.filter(
      (t) => t.visible && (CODIGOS_CICLO as readonly string[]).includes(t.codigo),
    );
    const etiqueta = (codigo: string) => tipos.find((t) => t.codigo === codigo)?.descripcion ?? '';

    let error: string | null;
    const par = (CODIGOS_BREAK as readonly string[]).includes(tipo?.codigo ?? '')
      ? { par: CODIGOS_BREAK, nombre: 'break' as const }
      : (CODIGOS_ALMUERZO as readonly string[]).includes(tipo?.codigo ?? '')
        ? { par: CODIGOS_ALMUERZO, nombre: 'almuerzo' as const }
        : null;
    if (par && tipo) {
      error = errorSubCiclo({
        abierto: ctx.ciclo.abierto,
        par: par.par,
        codigoSolicitado: tipo.codigo,
        ultimoCodigo: await this.repo.ultimoCodigoDelDia(tx, usuario.id, ctx.hoy, par.par),
        nombre: par.nombre,
        etiquetaInicio: etiqueta(par.par[0]),
        etiquetaFin: etiqueta(par.par[1]),
      });
    } else {
      error = errorSecuencia(ciclo, ctx.ciclo.ultimo, idTipo);
    }
    if (error) return rechazo(error);
    if (!tipo) return rechazo('Tipo de marcación inválido.');

    // Rotativo: su turno del día; si abre el día sin turno planificado, lo elige.
    let concepto: ConceptoTurnoDia | null = null;
    let turnoElegido = false;
    if (empleado.rotativo) {
      concepto = await this.repo.conceptoPlanificado(tx, usuario.id, fechaConcepto);
      if (tipo.codigo === 'entrada' && ctx.ciclo.ultimo === null && !concepto) {
        if (datos.turno <= 0) {
          return rechazo('Elige el turno que vas a cumplir hoy antes de marcar Entrada.');
        }
        concepto =
          (await this.repo.conceptosSeleccionables(tx, empleado.rol)).find(
            (c) => c.id === datos.turno,
          ) ?? null;
        if (!concepto) return rechazo('El turno seleccionado no está disponible para tu rol.');
        turnoElegido = true;
      }
    }

    const horario = await this.horarioTipo(tx, usuario.id, tipo, ctx.hoy, concepto, conIac);
    const temprano = rechazoPorTemprano(horario, ctx.ahora, tipo.descripcion);
    if (temprano) return rechazo(temprano);

    if (intervalo > 0 && ctx.ciclo.ultimo) {
      const porIntervalo = rechazoPorIntervalo({
        minutosIntervalo: intervalo,
        ultimaFechaHora: await this.repo.ultimaFechaHoraDelDia(tx, usuario.id, ctx.hoy),
        ahora: ctx.ahora,
        etiquetaAnterior: etiqueta(ctx.ciclo.ultimo),
        etiquetaSolicitada: tipo.descripcion,
      });
      if (porIntervalo) return rechazo(porIntervalo);
    }

    const { alerta, motivo } = evaluarCumplimiento(horario, ctx.ahora);
    const id = await this.repo.insertarMarca(tx, {
      idUsuario: usuario.id,
      tipo: idTipo,
      fechaHora: ctx.ahora,
      ip: datos.ip,
      observaciones: datos.observaciones,
      alerta,
      motivoAlerta: motivo,
      origen: ORIGEN_WEB,
    });
    if (turnoElegido && concepto) {
      const celda = await this.turnos.asignarDesdeFichaje(tx, {
        idUsuario: usuario.id,
        fecha: ctx.hoy,
        idTipo: concepto.id,
        idRegistro: id,
        idActor: usuario.id,
      });
      if (celda === 'creada' && datos.comentarioTurno) {
        await this.repo.cambiarObservaciones(
          tx,
          id,
          [datos.observaciones, datos.comentarioTurno].filter((p) => p !== '').join(' | '),
        );
      }
    }
    return { tipo: 'ok', id, tipoMarca: idTipo, alerta, motivo };
  }

  // ── Excepción "¿Emergencia?" ─────────────────────────────────────────────────────────────

  /** Reserva la próxima lectura de un evento sin restricciones (POST /excepcion). */
  async excepcion(usuario: UsuarioAutenticado, cuerpo: unknown): Promise<{ mensaje: string }> {
    const r = esquemaExcepcion.safeParse(cuerpo ?? {});
    if (!r.success) throw malo(r.error.issues[0]?.message ?? 'Datos inválidos');
    const { tipo: idTipo, motivo } = r.data;
    if (motivo === '' || idTipo <= 0) {
      throw malo('Debes elegir el evento y escribir el motivo de la excepción.');
    }
    const tipo = (await this.repo.tipos()).find((t) => t.id === idTipo);
    if (!tipo) throw malo('Tipo de marcación inválido.');
    await this.transacciones.ejecutarConBloqueo(`tiempo-marcar:${usuario.id}`, async (tx) => {
      if (await this.repo.reservada(tx, usuario.id, true)) {
        throw malo(
          'Ya tienes una marcación en espera de lectura. Cuando llegue, podrás habilitar otra.',
        );
      }
      await this.repo.reservar(tx, {
        idUsuario: usuario.id,
        tipo: idTipo,
        motivo,
        ahora: formatearFechaHora(this.reloj.ahora()),
      });
    });
    return {
      mensaje: `Listo: la próxima vez que marques "${tipo.descripcion}" no tendrá restricciones.`,
    };
  }

  // ── Ayudantes ────────────────────────────────────────────────────────────────────────────

  /** Último del ciclo (hoy o la entrada abierta de ayer), reservada y siguiente tipo. */
  private async contexto(
    ej: LegacyEjecutor | null,
    idUsuario: number,
    tipos: TipoMarcacionReglas[],
    bloquear: boolean,
  ): Promise<Contexto> {
    const instante = this.reloj.ahora();
    const hoy = formatearFecha(instante);
    const codigoHoy = await this.repo.ultimoCodigoDelDia(ej, idUsuario, hoy, CODIGOS_CICLO);
    const codigoAyer = codigoHoy
      ? null
      : await this.repo.ultimoCodigoDelDia(ej, idUsuario, diaAnterior(hoy), CODIGOS_CICLO);
    const ciclo = estadoCiclo(codigoHoy, codigoAyer);
    const reservada = await this.repo.reservada(ej, idUsuario, bloquear);
    const visiblesCiclo = tipos.filter(
      (t) => t.visible && (CODIGOS_CICLO as readonly string[]).includes(t.codigo),
    );
    return {
      hoy,
      ahora: formatearFechaHora(instante),
      ciclo,
      reservada,
      siguiente: reservada ? reservada.tipo : siguienteDelCiclo(visiblesCiclo, ciclo.ultimo),
    };
  }

  /**
   * Horario del tipo ese día (getHorarioTipoDelDia): del turno del rotativo; si no, del perfil
   * de horario de su jornada (integrosac); si no, los valores por defecto del tipo.
   */
  private async horarioTipo(
    ej: LegacyEjecutor | null,
    idUsuario: number,
    tipo: TipoMarcacionReglas,
    fecha: string,
    concepto: ConceptoTurnoDia | null,
    conIac: boolean,
  ): Promise<HorarioTipo | null> {
    if (concepto) return horarioDesdeConcepto(tipo, concepto);
    if (conIac) {
      const delPerfil = await this.repo.horarioDePerfil(
        ej,
        idUsuario,
        tipo.id,
        diaSemanaIso(fecha),
      );
      if (delPerfil) return delPerfil;
    }
    return horarioPorDefecto(tipo);
  }

  private async constanteEntera(nombre: string): Promise<number> {
    const valor = (await this.constantes.valores([nombre])).get(nombre);
    return Math.trunc(Number(valor ?? 0)) || 0;
  }

  // ── Correos (después del commit, si están activados) ────────────────────────────────────

  private async correoExito(
    usuario: UsuarioAutenticado,
    r: Extract<Resultado, { tipo: 'ok' }>,
    ahora: string,
    porId: Map<number, TipoMarcacionReglas>,
  ): Promise<void> {
    if ((await this.constanteEntera(CONSTANTE_CORREO_EXITO)) === 0) return;
    const intro = `Se registró tu marcación de ${porId.get(r.tipoMarca)?.descripcion || 'Marcación'} el ${this.fechaHoraTexto(ahora)}.`;
    await (r.alerta
      ? this.enviarTarjeta(usuario, {
          emoji: '⚠️',
          fondo: '#fff3e0',
          borde: '#ef6c00',
          titulo: 'A mejorar tu puntualidad',
          intro,
          mensaje: r.motivo || 'Esta marcación quedó fuera del horario esperado.',
          cierre: 'Un pequeño ajuste en tu horario marca la diferencia. ¡Tú puedes lograrlo!',
        })
      : this.enviarTarjeta(usuario, {
          emoji: '✅',
          fondo: '#e8f5e9',
          borde: '#2e7d32',
          titulo: '¡Muy bien!',
          intro,
          mensaje: r.motivo || 'Marcación registrada correctamente.',
          cierre: '¡Sigue así, tu puntualidad no pasa desapercibida!',
        }));
  }

  private async correoFallo(
    usuario: UsuarioAutenticado,
    tipo: number | null,
    mensaje: string,
    ahora: string,
    porId: Map<number, TipoMarcacionReglas>,
  ): Promise<void> {
    if ((await this.constanteEntera(CONSTANTE_CORREO_FALLO)) === 0) return;
    const etiqueta = (tipo !== null ? porId.get(tipo)?.descripcion : '') || 'una marcación';
    await this.enviarTarjeta(usuario, {
      emoji: '❌',
      fondo: '#fdecea',
      borde: '#c62828',
      titulo: 'Marcación no registrada',
      intro: `Intentaste marcar ${etiqueta} el ${this.fechaHoraTexto(ahora)}, pero no se pudo registrar.`,
      mensaje: mensaje || 'Motivo no especificado.',
      cierre: 'Por favor intenta de nuevo o comunícate con tu supervisor si el problema persiste.',
    });
  }

  /** 'dd/mm/aaaa HH:MM' como dol_print_date(..., 'dayhour'). */
  private fechaHoraTexto(fechaHora: string): string {
    return `${fechaHora.slice(8, 10)}/${fechaHora.slice(5, 7)}/${fechaHora.slice(0, 4)} ${fechaHora.slice(11, 16)}`;
  }

  /**
   * Tarjeta de resultado (enviarCorreoResultadoMarcacion). Nunca falla la marcación. Con cuenta de
   * «Otros avisos» en Administración › Correo va a la cola (reintentos e historial); sin ella sale
   * como antes por el correo del ERP clásico.
   */
  private async enviarTarjeta(
    usuario: UsuarioAutenticado,
    c: {
      emoji: string;
      fondo: string;
      borde: string;
      titulo: string;
      intro: string;
      mensaje: string;
      cierre: string;
    },
  ): Promise<void> {
    try {
      const empleado = await this.repo.datosEmpleado(null, usuario.id);
      if (!empleado.email) return;
      const nombre = empleado.nombre || 'Empleado';
      const html = `
            <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;">
                <div style="background:${c.fondo};border:1px solid ${c.borde};padding:24px;text-align:center;">
                    <div style="font-size:42px;">${c.emoji}</div>
                    <h2 style="color:${c.borde};margin:10px 0;">${escaparHtml(c.titulo)}</h2>
                    <p style="font-size:15px;color:#333;margin:0 0 6px;">Hola <strong>${escaparHtml(nombre)}</strong>,</p>
                    <p style="font-size:15px;color:#333;margin:0 0 16px;">${escaparHtml(c.intro)}</p>
                    <p style="font-size:15px;color:#333;background:#fff;padding:12px;margin:0 0 16px;">${escaparHtml(c.mensaje)}</p>
                    <p style="font-size:14px;color:#666;margin:0;">${escaparHtml(c.cierre)}</p>
                </div>
            </div>`;
      const asunto = `${c.emoji} ${c.titulo} - ${nombre}`;
      if (await this.correo.hayCuenta(usuario.entity, 'general')) {
        await this.correo.encolar({
          entidad: usuario.entity,
          idUsuario: null,
          tipo: 'general',
          refDocumento: `Mi jornada · ${nombre}`,
          para: [empleado.email],
          asunto,
          html,
        });
        return;
      }
      const remitente = await this.correoClasico.remitente();
      if (!remitente) return;
      await this.correoClasico.enviar({
        from: remitente,
        to: empleado.email,
        subject: asunto,
        html,
      });
    } catch (e) {
      this.log.warn(`No se pudo enviar el correo de la marcación: ${(e as Error).message}`);
    }
  }
}
