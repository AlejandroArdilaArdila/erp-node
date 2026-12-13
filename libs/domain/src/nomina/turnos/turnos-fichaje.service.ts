import { Injectable } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { CalculoTurnosService, rangoValido } from './calculo-turnos.service.js';
import { type Festivos } from '../comun/calendario.js';
import { esFecha, lunesDe, masDias } from '../comun/fechas.js';
import {
  detalleAJson,
  detalleDeJson,
  repartirExceso,
  type SemanaExceso,
} from './exceso-semanal.reglas.js';
import { TurnosRepositorio } from './turnos.repositorio.js';
import {
  bloqueado,
  type Cuerpo,
  decimalDe,
  entero,
  ETIQUETAS_MARCA,
  malo,
  MAX_HORAS_EXCESO,
  recortar,
  segundos,
  semanaATexto,
  textoDe,
} from './turnos.reglas.js';
import { TurnosPeriodoRepositorio } from './turnos-periodo.repositorio.js';

/**
 * Lo fichado frente a los turnos: exceso semanal (consulta y confirmación) y marcaciones de
 * integrostime (informe y detalle del día).
 */
@Injectable()
export class TurnosFichajeService {
  constructor(
    private readonly repo: TurnosRepositorio,
    private readonly periodos: TurnosPeriodoRepositorio,
    private readonly calculo: CalculoTurnosService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private ahora(): string {
    return formatearFechaHora(this.reloj.ahora());
  }

  // ── Exceso semanal ──────────────────────────────────────────────────────────────────────

  /** Exceso de un empleado en las semanas que tocan el período (exceso-semana). */
  async excesoSemana(cuerpo: unknown) {
    const c = (cuerpo ?? {}) as Cuerpo;
    const idUsuario = entero(c.fk_user);
    const inicio = textoDe(c.inicio);
    const fin = textoDe(c.fin);
    if (idUsuario <= 0 || !inicio || !fin) throw malo('fk_user, inicio y fin son requeridos');
    rangoValido(inicio, fin);
    const entorno = await this.calculo.entorno();
    const semanas = (await this.calculo.excesoSemanal([idUsuario], inicio, fin, entorno)).get(
      idUsuario,
    );
    return {
      limite: entorno.normas.limiteSemanalEn(inicio),
      semanas: [...(semanas ?? new Map<string, SemanaExceso>())].map(([sem, s]) =>
        semanaATexto(sem, s, true),
      ),
    };
  }

  /**
   * Confirma cuántas horas del exceso semanal (más de 42 h) se pagan como extra; 0 deja registrado
   * que no se pagan (confirmar-exceso-semana). Se toman de las últimas horas trabajadas.
   */
  async confirmarExcesoSemana(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<{ success: true }> {
    const c = (cuerpo ?? {}) as Cuerpo;
    const idUsuario = entero(c.fk_user);
    const semanaPedida = textoDe(c.semana_inicio);
    if (idUsuario <= 0 || !esFecha(semanaPedida) || c.horas === undefined || c.horas === null) {
      throw malo('fk_user, semana_inicio y horas son requeridos');
    }
    const pedidas = decimalDe(c.horas);
    if (!pedidas || pedidas.mayorQue(MAX_HORAS_EXCESO)) throw malo('horas debe ser un número');
    const semana = lunesDe(semanaPedida);
    const entorno = await this.calculo.entorno();
    const s = (await this.calculo.excesoSemanal([idUsuario], semana, semana, entorno))
      .get(idUsuario)
      ?.get(semana);
    if (!s || !s.exceso.mayorQue(Decimal.CERO)) {
      throw malo(`Esa semana no pasa de ${entorno.normas.limiteSemanalEn(semana)} h trabajadas`);
    }
    const horas = pedidas.redondear(2);
    if (Decimal.CERO.mayorQue(horas) || horas.mayorQue(s.exceso)) {
      throw malo(`Las horas deben estar entre 0 y ${s.exceso.toString()}`);
    }
    const festivos: Festivos = await this.calculo.festivos(semana, masDias(semana, 6));
    const detalle = repartirExceso(s.dias, horas, festivos, entorno.normas);
    const nota = recortar(textoDe(c.nota), 255);

    await this.transacciones.ejecutar(async (tx) => {
      await this.repo.bloquearUsuarios(tx, [idUsuario]);
      // No se toca un día de un período vinculado (ni con lo nuevo ni con lo que había)
      const previo = await this.periodos.detalleExceso(tx, idUsuario, semana);
      const fechas = new Set([
        ...detalle.map((d) => d.fecha),
        ...detalleDeJson(previo?.detalle ?? null).map((d) => d.fecha),
      ]);
      for (const f of fechas) {
        if (await this.periodos.vinculadoParaFecha(tx, f)) {
          throw bloqueado('Esas horas caen en un período ya vinculado y no se pueden cambiar');
        }
      }
      await this.periodos.guardarExceso(tx, {
        idUsuario,
        semana,
        calculadas: s.exceso.toString(),
        horas: horas.toString(),
        detalle: detalleAJson(detalle),
        nota: nota === '' ? null : nota,
        idActor: actor.id,
        ahora: this.ahora(),
      });
    });
    return { success: true };
  }

  // ── Marcaciones de integrostime ─────────────────────────────────────────────────────────

  /** Turno asignado contra marcación real, por empleado y día (informe-fichaje). */
  async informeFichaje(cuerpo: unknown) {
    const c = (cuerpo ?? {}) as Cuerpo;
    if (!c.inicio || !c.fin) throw malo('inicio y fin requeridos');
    const { inicio, fin } = rangoValido(c.inicio, c.fin);
    const ej = this.repo.ejecutorLectura();
    const asignaciones = await this.periodos.asignacionesInforme(ej, inicio, fin);
    if (asignaciones.length === 0) return [];
    const ids = [...new Set(asignaciones.map((a) => a.idUsuario))];
    const entorno = await this.calculo.entorno(ej);
    const [nombres, marcas] = await Promise.all([
      this.repo.nombres(ej, ids),
      // Un día más: la salida de un turno nocturno queda con la fecha siguiente
      entorno.registro
        ? this.periodos.marcas(ej, ids, inicio, masDias(fin, 1))
        : Promise.resolve([]),
    ]);
    const porDia = new Map<string, typeof marcas>();
    for (const m of marcas) {
      const k = `${m.idUsuario}|${m.fechaHora.slice(0, 10)}`;
      porDia.set(k, [...(porDia.get(k) ?? []), m]);
    }
    return asignaciones.map((a) => {
      const hoy = porDia.get(`${a.idUsuario}|${a.fecha}`) ?? [];
      const manana = porDia.get(`${a.idUsuario}|${masDias(a.fecha, 1)}`) ?? [];
      const entrada = hoy.find((m) => m.tipo === 1)?.fechaHora ?? null;
      let salida: string | null = null;
      for (const m of hoy) {
        if (m.tipo === 4 && (!entrada || m.fechaHora > entrada)) salida = m.fechaHora;
      }
      // La salida del día siguiente es la de un turno nocturno: solo cuenta si ese día entró.
      // Corrige Dolibarr: sin entrada le asignaba al día la salida del día siguiente.
      if (entrada) salida ??= manana.find((m) => m.tipo === 4)?.fechaHora ?? null;
      const horasReales =
        entrada && salida
          ? Decimal.desdeTexto(String(segundos(entrada, salida)))
              .dividir(Decimal.desdeTexto('3600'))
              .redondear(2)
              .toString()
          : null;
      const laborable = a.esLaborable ? 1 : 0;
      return {
        fk_user: a.idUsuario,
        empleado: nombres.get(a.idUsuario) ?? `#${a.idUsuario}`,
        fecha: a.fecha,
        turno_codigo: a.codigo,
        turno_color: a.color,
        turno_desc: a.descripcion,
        es_laborable: laborable,
        entrada,
        salida,
        horas_reales: horasReales,
        coincide: laborable ? (entrada && salida ? 1 : 0) : entrada ? 0 : null,
      };
    });
  }

  /**
   * Marcaciones reales de un empleado en un día (marcaciones-dia): un solo ciclo, desde la primera
   * entrada hasta la primera salida de jornada que le sigue (con el día siguiente, por los turnos
   * nocturnos).
   */
  async marcacionesDia(cuerpo: unknown) {
    const c = (cuerpo ?? {}) as Cuerpo;
    const idUsuario = entero(c.fk_user);
    const fecha = textoDe(c.fecha);
    if (idUsuario <= 0 || !fecha) throw malo('fk_user y fecha requeridos');
    if (!esFecha(fecha)) throw malo('fecha debe ser AAAA-MM-DD');
    const ej = this.repo.ejecutorLectura();
    if (!(await this.calculo.entorno(ej)).registro) return [];
    const todas = (await this.periodos.marcas(ej, [idUsuario], fecha, masDias(fecha, 1))).map(
      (m) => ({
        tipo: m.tipo,
        tipo_label: ETIQUETAS_MARCA[m.tipo] ?? `Tipo ${m.tipo}`,
        fecha_hora: m.fechaHora,
        origen: m.origen,
        observaciones: m.observaciones,
      }),
    );
    // Corrige Dolibarr: sin entrada ese día tomaba la del día siguiente y mostraba sus marcas
    const ini = todas.findIndex((m) => m.tipo === 1 && m.fecha_hora.startsWith(fecha));
    if (ini < 0) return todas.filter((m) => m.fecha_hora.startsWith(fecha));
    const salida = todas.findIndex((m, i) => i >= ini && m.tipo === 4);
    return todas.slice(ini, salida < 0 ? todas.length : salida + 1);
  }
}
