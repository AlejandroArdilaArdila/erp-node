import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import {
  CAMPOS_TOTALES,
  enteroPhp,
  fechaIso,
  fechaPeriodo,
  flotante,
  leerEmpleado,
  leerPayroll,
  mesDe,
  mesesLiquidacion,
  periodoVigencia,
  porcentajeArl,
  refBorrador,
  refEmpleado,
  refLiquidacion,
  sumaArl,
  str,
} from './liquidacion.js';
import {
  ACCIONES_AUDITORIA,
  armarSnapshot,
  corto,
  descripcionHistorial,
  diferencias,
  resumenEmpleadosNeto,
  textoHistorial,
  textoLogAccion,
} from './liquidacion-historial.reglas.js';
import {
  conceptosLiquidacion,
  deduccionesNomina,
  deduccionesRecurrentes,
  devengos,
  filasRetencionLista,
  horasExtrasPorDia,
  horasPorDia,
  pagosLibranza,
  pagosVacaciones,
  retencion,
  retencionSemestral,
  bonosRecurrentes,
} from './liquidacion-detalle.reglas.js';
import { LiquidacionDetalleRepositorio } from './liquidacion-detalle.repositorio.js';
import { LiquidacionRepositorio } from './liquidacion.repositorio.js';
import { type TotalesLiquidacion } from './liquidacion.tipos.js';
import { TABLAS_LIQUIDACION } from './liquidacion.sql.js';
import {
  RecalculoProvisionNomina,
  type ResultadoRecalculoProvision,
} from './recalculo-provision.js';

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {};

/** Respuesta de guardar la nómina (setNewPayroll). */
export interface RespuestaGuardarNomina {
  status: 200;
  message: string;
  /** Fila (llx_nomina_liquidador) del último empleado guardado, como el PHP. */
  id: number | null;
  /** La liquidación (llx_liquidaciones_totales) creada o actualizada. */
  id_liquidacion: number;
  totalArl: number;
  usuarios_ingresados: Record<string, string>;
  usuarios_rechazados: never[];
}

/** Cambio de un empleado que espera la fila del historial para quedar registrado. */
interface CambioPendiente {
  idEmpleado: number;
  ref: string | null;
  cambios: string;
}

/** Columnas de liquidaciones_totales ← totales de la nómina. */
const COLUMNAS_TOTALES: Array<[keyof TotalesLiquidacion, string]> = [
  ['auxtransporte', 'auxTransporte'],
  ['salariosdevengados', 'salarioDevengado'],
  ['salud', 'salud'],
  ['pensiontotal', 'pension'],
  ['fondosdesolidaridad', 'fondoSolidaridad'],
  ['retenciones', 'retencion'],
  ['otrasdeducciones', 'deduccionesRecurrentes'],
  ['pagosnetos', 'pagoNeto'],
  ['totalhorasextras', 'diurnaTotal'],
  ['totalhorasNocturnas', 'nocturnaTotal'],
  ['totalhorasextrasFestivas', 'dominicalExtraTotal'],
  ['totalhorasextrasFestivasNocturnas', 'dominicalExtraNocturnaTotal'],
  ['totalhorasextrasNocturnas', 'extraNocturnaTotal'],
  ['totalhorasFestivas', 'dominicalTotal'],
  ['totalhorasFestivasNocturnas', 'dominicalNocturnaTotal'],
];

const MSG_VALIDADA =
  'Una nómina validada no se puede volver a guardar: para corregirla, revierte primero su contabilización desde el listado de nómina.';

/**
 * Guardar, borrar y auditar las liquidaciones de nómina (reemplaza setNewPayroll, totalPayroll,
 * setDraftData, deletePayroll, deleteNominaUsuario, deleteLiquidacionUsuario y
 * registrarAuditoriaLiquidador de custom/nomina/class/api_nomina.class.php). El cálculo de cada
 * empleado lo hace la pantalla; aquí se guarda, se calcula la ARL y se lleva el historial.
 *
 * Corrige Dolibarr (ver docs/pendientes-equipo.md):
 *  - Todo el guardado es UNA transacción, serializada por período: un error a mitad ya no deja la
 *    nómina a medias, y dos guardados simultáneos no duplican empleados ni liquidaciones.
 *  - El autor es el usuario de la sesión (el PHP usaba user_id del cuerpo).
 *  - Al volver a guardar un empleado se borran TODOS los detalles de su fila anterior (quedaban
 *    huérfanos devengos, sanciones, retenciones, horas extra y deducciones recurrentes).
 *  - Las horas (tms/fecha) se guardaban con reloj de 12 horas y, en la liquidación, con minutos y
 *    segundos al revés.
 *  - El historial de la liquidación se registraba dos veces por guardado.
 *  - No se puede guardar como validada (status 2) ni borrar una nómina validada.
 *  - Un valor que no es número es un 400 (el PHP armaba un SQL inválido y dejaba lo anterior).
 *  - La base de cotización quincenal sumaba el devengado de TODOS los empleados (faltaban
 *    paréntesis) y no excluía las filas eliminadas.
 *  - Borrar la fila de un empleado (status 3) ahora recalcula los totales de la liquidación.
 */
@Injectable()
export class NominasService {
  constructor(
    private readonly repo: LiquidacionRepositorio,
    private readonly detalles: LiquidacionDetalleRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly provisiones: RecalculoProvisionNomina,
    private readonly reloj: Reloj,
  ) {}

  private ahora(): string {
    return formatearFechaHora(this.reloj.ahora());
  }

  // ─── Guardar ─────────────────────────────────────────────────────────────

  async guardar(actor: UsuarioAutenticado, cuerpo: unknown): Promise<RespuestaGuardarNomina> {
    const c = obj(cuerpo);
    const inicioTexto = str(c.starttimepayroll).trim();
    const inicio = fechaPeriodo(inicioTexto);
    const fin = fechaPeriodo(c.endtimepay);
    const fechaPago = fechaIso(c.paytime);
    if (!inicio || !fin || inicio > fin)
      throw new BadRequestException({ error: 'El período de pago no es válido (dd/mm/aaaa).' });
    if (!fechaPago) throw new BadRequestException({ error: 'La fecha de pago no es válida.' });
    const estado = str(c.status);
    if (estado !== '0' && estado !== '1')
      throw new BadRequestException({ error: 'El estado de la nómina debe ser 0 o 1.' });
    const centroCosto = Math.max(0, enteroPhp(c.centroCosto));
    const idLiquidacionEditada = Math.max(0, enteroPhp(c.idLiquidacion));
    const ultimoPeriodo = enteroPhp(c.lastPeriod);
    const crudos = leerPayroll(c.aPayroll);
    if (crudos.length === 0)
      throw new BadRequestException({ error: 'No hay empleados para liquidar.' });
    const usuarios = crudos.map((v) => enteroPhp(v.rowid));
    if (new Set(usuarios).size !== usuarios.length)
      throw new BadRequestException({ error: 'Un empleado viene más de una vez en la nómina.' });

    const [cfg, tablas, conFkHistorial] = await Promise.all([
      this.constantes.valores(['TIPO_NOMINA', 'SALARIO_MINIMO', 'RIESGO_ARL_MINIMO']),
      this.repo.tablasExistentes(TABLAS_LIQUIDACION),
      this.repo.existeColumna('nomina_liquidador_historial_campos', 'fk_historial'),
    ]);
    const tipoNomina = enteroPhp(cfg.get('TIPO_NOMINA'));
    const valorMaximoRetencion = flotante(cfg.get('SALARIO_MINIMO'))
      .multiplicar(Decimal.desdeTexto('420'))
      .toString();
    const ahora = this.ahora();
    const autor = actor.id;
    const estadoNum = Number(estado);

    return this.transacciones.ejecutarConBloqueo(
      `nomina:liquidacion:${inicio}:${fin}`,
      async (tx) => {
        const filasPeriodo = await this.repo.bloquearPeriodo(tx, inicio, fin, usuarios);
        if (filasPeriodo.some((f) => f.estado === 2)) {
          const validadas = await this.repo.validadasEnPeriodo(tx, inicio, fin, usuarios);
          throw new ConflictException({
            error: validadas.length
              ? `Este período ya tiene la nómina validada ${validadas.join(', ')}. ${MSG_VALIDADA}`
              : `Hay empleados con la nómina de este período ya validada. ${MSG_VALIDADA}`,
          });
        }
        const previas = new Map(filasPeriodo.map((f) => [f.idUsuario, f]));
        const arl = await this.repo.porcentajesArl(tx, usuarios);

        const totales = new Map<string, Decimal>(CAMPOS_TOTALES.map((k) => [k, Decimal.CERO]));
        let totalArl = Decimal.CERO;
        const ids: number[] = [];
        const ingresados: Record<string, string> = {};
        const cambiosEmpleados: string[] = [];
        const pendientes: CambioPendiente[] = [];
        let ultimoId: number | null = null;

        for (const crudo of crudos) {
          const e = leerEmpleado(
            crudo,
            porcentajeArl(arl.get(enteroPhp(crudo.rowid)), cfg.get('RIESGO_ARL_MINIMO')),
          );
          const quien = e.nombre || `#${e.idUsuario}`;
          // Se validan los detalles antes de escribir nada
          const det = {
            devengos: devengos(crudo, quien),
            deducciones: deduccionesNomina(crudo, quien),
            retencion: retencion(crudo, quien),
            rentaTrabajo: [
              ...filasRetencionLista(obj(crudo.retencionJson).withHoldingDefault),
              ...filasRetencionLista(obj(crudo.retencionJson).withHoldingAdditional),
            ],
            noConstitutivos: [
              ...filasRetencionLista(obj(crudo.retencionJson).NonConstitutiveDefault),
              ...filasRetencionLista(obj(crudo.retencionJson).NonConstitutiveAdditional),
            ],
            exentas: [
              ...filasRetencionLista(obj(crudo.retencionJson).ExemptIncomesDefault),
              ...filasRetencionLista(obj(crudo.retencionJson).ExemptIncomesAdditional),
            ],
          };

          const previa = previas.get(e.idUsuario);
          const antes = previa
            ? armarSnapshot(await this.repo.datosSnapshot(tx, previa.id, tablas))
            : null;
          if (previa) await this.repo.eliminarFilaEmpleado(tx, previa.id, tablas);

          const ref = refEmpleado(e.idUsuario, inicio, tipoNomina);
          const id = await this.repo.insertarFilaEmpleado(tx, {
            tms: ahora,
            fk_user_creat: autor,
            fk_user: e.idUsuario,
            fecha: ahora,
            status: estadoNum,
            periodo_inicio: inicio,
            periodo_fin: fin,
            fecha_liquidacion: fechaPago,
            ref,
            ...e.columnas,
          });
          ids.push(id);
          if (sumaArl(e.idContrato)) totalArl = totalArl.sumar(e.arl);
          for (const k of CAMPOS_TOTALES)
            totales.set(k, (totales.get(k) ?? Decimal.CERO).sumar(e.totales[k] ?? Decimal.CERO));
          ingresados[String(e.idUsuario)] = e.usuario;
          if (estadoNum !== 1) continue;
          ultimoId = id;

          const base = { ahora, idAutor: autor, idNomina: id, idUsuario: e.idUsuario };
          if (det.retencion && tablas.has('retenciones'))
            await this.detalles.insertarRetencion(tx, {
              ...base,
              valorMaximo: valorMaximoRetencion,
              ...det.retencion,
            });
          const semestral = retencionSemestral(crudo);
          if (semestral && tablas.has('retenciones_semestrales')) {
            await this.detalles.insertarRetencionSemestral(tx, { ...base, valores: semestral });
            await this.detalles.actualizarPorcentajeRetencion(
              tx,
              e.idUsuario,
              semestral.base_retencion_porcentaje ?? 0,
            );
          }
          if (tablas.has('retenciones_renta_trabajo'))
            await this.detalles.insertarListaRetencion(
              tx,
              'retenciones_renta_trabajo',
              base,
              det.rentaTrabajo,
            );
          if (tablas.has('retenciones_no_constitutivos'))
            await this.detalles.insertarListaRetencion(
              tx,
              'retenciones_no_constitutivos',
              base,
              det.noConstitutivos,
            );
          const libranzas = pagosLibranza(crudo.libranza);
          if (libranzas.length) {
            this.exigirTabla(tablas, 'libranzas_pagos');
            await this.detalles.insertarPagosLibranza(tx, id, libranzas);
          }
          if (det.deducciones) {
            this.exigirTabla(tablas, 'deducciones_nomina');
            await this.detalles.insertarDeduccionesNomina(tx, autor, id, det.deducciones);
          }
          this.exigirTabla(tablas, 'devengos_nomina');
          await this.detalles.insertarDevengos(tx, autor, id, det.devengos);
          const horasExtras = horasExtrasPorDia(crudo.horasExtrasPorDia, inicio, fin);
          if (horasExtras.length) {
            this.exigirTabla(tablas, 'horas_extras');
            await this.detalles.insertarHorasExtras(tx, id, horasExtras);
          }
          if (tablas.has('retenciones_rentas_exentas'))
            await this.detalles.insertarListaRetencion(
              tx,
              'retenciones_rentas_exentas',
              base,
              det.exentas,
            );
          const recurrentes = deduccionesRecurrentes(crudo.deduccionesRecurrentesJson);
          if (recurrentes.length) {
            this.exigirTabla(tablas, 'deducciones');
            await this.detalles.insertarDeduccionesRecurrentes(tx, base, recurrentes);
          }
          const conceptos = conceptosLiquidacion(
            crudo,
            await this.detalles.nombresBonos(tx, [...bonosRecurrentes(crudo).keys()]),
          );
          if (conceptos.length) {
            this.exigirTabla(tablas, 'nomina_liquidacion_conceptos');
            await this.detalles.insertarConceptos(tx, base, conceptos);
          }
          const horasDia = horasPorDia(crudo);
          // Solo para volver a mostrarlo: sin la tabla (módulo sin reinicializar) se guarda igual
          if (horasDia.length && tablas.has('nomina_liquidacion_horas_dia'))
            await this.detalles.insertarHorasDia(tx, base, horasDia);
          if (tablas.has('nomina_vacaciones_pagos'))
            await this.detalles.insertarPagosVacaciones(
              tx,
              { ...base, fechaPago },
              pagosVacaciones(crudo.vacacionesDetalle, e.salario),
            );

          if (antes) {
            const dif = diferencias(
              antes,
              armarSnapshot(await this.repo.datosSnapshot(tx, id, tablas)),
            );
            if (dif.detalle.length) {
              cambiosEmpleados.push(`${quien} (${dif.etiquetas.join(', ')})`);
              pendientes.push({ idEmpleado: e.idUsuario, ref, cambios: dif.detalle.join('; ') });
            }
          }

          // Base de cotización automática: semanal o quincenal, en el último período del mes
          if (
            (tipoNomina === 1 || tipoNomina === 2) &&
            ultimoPeriodo === 2 &&
            tablas.has('nomina_base_cotizacion')
          ) {
            const mes = mesDe(inicio);
            await this.detalles.insertarBaseCotizacion(tx, {
              ahora,
              idUsuario: e.idUsuario,
              idNomina: id,
              basico: e.salario.toString(),
              total: await this.detalles.devengadoDelMes(tx, e.idUsuario, mes.desde, mes.hasta),
              inicio,
              fin,
              mes: mes.mes,
              anio: mes.anio,
            });
          }
        }

        // Liquidación que se edita: las filas activas de empleados que ya no vienen se borran
        if (idLiquidacionEditada > 0) {
          for (const r of await this.repo.filasRetiradas(tx, idLiquidacionEditada, usuarios)) {
            const tenia = armarSnapshot(await this.repo.datosSnapshot(tx, r.id, tablas));
            await this.repo.eliminarFilaEmpleado(tx, r.id, tablas);
            const resumen = ['Días trabajados', 'Total devengado', 'Total deducido', 'Total neto']
              .filter((k) => tenia.has(k))
              .map((k) => `${k}: ${flotante(tenia.get(k)).toString()} → (vacío)`);
            const nombre = r.nombre.trim() || `#${r.idUsuario}`;
            cambiosEmpleados.push(`Empleado retirado de la liquidación: ${nombre}`);
            pendientes.push({
              idEmpleado: r.idUsuario,
              ref: null,
              cambios: `Retirado de la liquidación: (sí) → (borrado); ${resumen.join('; ')}`,
            });
          }
        }

        // Totales de la liquidación (totalPayroll)
        const valores = Object.fromEntries(
          COLUMNAS_TOTALES.map(([col, k]) => [col, (totales.get(k) ?? Decimal.CERO).toString()]),
        ) as unknown as TotalesLiquidacion;
        const ref = refLiquidacion(inicioTexto, tipoNomina, centroCosto);
        const existente = await this.repo.liquidacionDelPeriodo(tx, inicio, fin, centroCosto);
        const idLiquidacion =
          existente ??
          (await this.repo.crearLiquidacion(tx, {
            ahora,
            idAutor: autor,
            ref,
            estado: estadoNum,
            inicio,
            fin,
            fechaPago,
            centroCosto,
            totales: valores,
          }));
        if (existente)
          await this.repo.actualizarLiquidacion(tx, existente, {
            estado: estadoNum,
            fechaPago,
            totales: valores,
          });
        await this.repo.asignarLiquidacion(tx, ids, idLiquidacion);

        const resumen = resumenEmpleadosNeto(ids.length, totales.get('pagoNeto') ?? Decimal.CERO);
        const descripcion = !existente
          ? resumen
          : cambiosEmpleados.length
            ? `Cambios en ${cambiosEmpleados.length} empleado(s): ${cambiosEmpleados.join('; ')}`
            : `Guardada sin cambios en los valores de los empleados. ${resumen}`;
        const idHistorial = await this.historial(tx, autor, {
          accion: existente ? 'editar' : 'crear',
          idLiquidacion,
          ref,
          inicio,
          fin,
          descripcion,
        });
        for (const p of pendientes)
          await this.cambiosCampos(tx, autor, conFkHistorial, {
            ...p,
            idHistorial,
            idLiquidacion,
            inicio,
            fin,
          });
        await this.repo.recalcularTotales(tx, idLiquidacion);

        return {
          status: 200 as const,
          message: 'Nóminas agregadas',
          id: ultimoId,
          id_liquidacion: idLiquidacion,
          totalArl: totalArl.aNumero(),
          usuarios_ingresados: ingresados,
          usuarios_rechazados: [],
        };
      },
    );
  }

  private exigirTabla(tablas: Set<string>, tabla: string) {
    if (!tablas.has(tabla))
      throw new InternalServerErrorException({
        error: `Falta la tabla ${tabla}: hay que actualizar el módulo de Nómina.`,
      });
  }

  /**
   * Acción sobre una nómina hecha fuera de estas pantallas (el envío del desprendible por correo:
   * desprendibleCorreoEnviar → _registrarHistorialLiquidacion('correo')), en su propia transacción.
   */
  registrarAccion(
    autor: number,
    d: {
      accion: string;
      idLiquidacion: number;
      ref: string | null;
      inicio: string | null;
      fin: string | null;
      descripcion: string | null;
    },
  ): Promise<number> {
    return this.transacciones.ejecutar((tx) => this.historial(tx, autor, d));
  }

  private historial(
    tx: LegacyEjecutor,
    autor: number,
    d: {
      accion: string;
      idLiquidacion: number | null;
      ref: string | null;
      inicio: string | null;
      fin: string | null;
      descripcion: string | null;
    },
  ): Promise<number> {
    const descripcion = descripcionHistorial(d.descripcion);
    return this.repo.registrarHistorial(tx, {
      ...d,
      descripcion,
      ahora: this.ahora(),
      idAutor: autor,
      textoLog: textoLogAccion(d.accion, d.ref, d.idLiquidacion, descripcion),
    });
  }

  private cambiosCampos(
    tx: LegacyEjecutor,
    autor: number,
    conFkHistorial: boolean,
    d: CambioPendiente & {
      idHistorial: number | null;
      idLiquidacion: number | null;
      inicio: string | null;
      fin: string | null;
    },
  ): Promise<void> {
    return this.repo.registrarCambiosCampos(tx, {
      ...d,
      ahora: this.ahora(),
      idAutor: autor,
      conFkHistorial,
      textoLog: corto(
        `Editó datos de nómina del empleado #${d.idEmpleado} (${d.ref || 'liquidación'}): ${d.cambios}`,
        195,
      ),
    });
  }

  // ─── Borrador ────────────────────────────────────────────────────────────

  /** setDraftData: guarda la pantalla como liquidación en borrador (status 0). */
  async borrador(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<{ status: true; message: string; id: number }> {
    const c = obj(cuerpo);
    const inicioTexto = str(c.starttimepayroll).trim();
    const inicio = fechaPeriodo(inicioTexto);
    const fin = fechaPeriodo(c.endtimepay);
    if (!inicio || !fin)
      throw new BadRequestException({ error: 'El periodo de pago es obligatorio.' });
    if (!Array.isArray(c.dataJson) && (c.dataJson === null || typeof c.dataJson !== 'object'))
      throw new BadRequestException({ error: 'dataJson debe ser la lista de empleados.' });
    const filas = (Array.isArray(c.dataJson) ? c.dataJson : Object.values(c.dataJson as Obj)).map(
      (f) => {
        const o = obj(f);
        const d = o.deduccionesRecurrentesJson;
        let dec: unknown = d ?? null;
        if (typeof d === 'string') {
          try {
            dec = JSON.parse(d) as unknown;
          } catch {
            dec = null;
          }
        }
        return { ...o, deduccionesRecurrentesJson: dec };
      },
    );
    const id = await this.transacciones.ejecutar((tx) =>
      this.repo.crearBorrador(tx, {
        ahora: this.ahora(),
        idAutor: actor.id,
        ref: refBorrador(inicioTexto),
        inicio,
        fin,
        json: JSON.stringify(filas),
      }),
    );
    return { status: true, message: 'Borrador creado', id };
  }

  // ─── Eliminar ────────────────────────────────────────────────────────────

  /**
   * deletePayroll: marca como eliminada (status 3) la nómina de un empleado dentro de su
   * liquidación y recalcula la provisión del mes.
   */
  async eliminarNominaEmpleado(
    actor: UsuarioAutenticado,
    id: number,
  ): Promise<{ msg: string; status: true }> {
    const fila = await this.transacciones.ejecutar(async (tx) => {
      const f = await this.repo.filaEmpleado(tx, id);
      if (!f || f.estado === 3)
        throw new NotFoundException({ error: 'Registro de nómina no encontrado' });
      if (f.estado === 2 || f.estadoLiquidacion === 2)
        throw new ConflictException({
          error:
            'La nómina de este empleado ya está validada: revierta primero su contabilización.',
        });
      await this.repo.marcarEliminada(tx, id);
      await this.historial(tx, actor.id, {
        accion: 'eliminar',
        idLiquidacion: f.idLiquidacion,
        ref: null,
        inicio: f.inicio,
        fin: f.fin,
        descripcion: `Eliminación de la nómina del empleado (id ${f.idUsuario}) dentro de la liquidación`,
      });
      if (f.idLiquidacion) await this.repo.recalcularTotales(tx, f.idLiquidacion);
      return f;
    });
    const mes = fila.inicioLiquidacion ?? fila.inicio ?? '';
    const r = await this.provisiones.recalcularMes(
      Number(mes.slice(0, 4)),
      Number(mes.slice(5, 7)),
      actor.id,
      'delete',
    );
    return {
      msg: r.status
        ? 'Se eliminó el registro de nómina y se actualizó la provisión'
        : `Se eliminó el registro de nómina, pero no se pudo actualizar la provisión: ${r.msg}`,
      status: true,
    };
  }

  /** deleteNominaUsuario: borra la fila de un empleado con todos sus detalles. */
  async eliminarFilaEmpleado(
    _actor: UsuarioAutenticado,
    id: number,
  ): Promise<{ status: 1; msg: string }> {
    const tablas = await this.repo.tablasExistentes(TABLAS_LIQUIDACION);
    await this.transacciones.ejecutar(async (tx) => {
      const f = await this.repo.filaEmpleado(tx, id);
      if (!f) throw new NotFoundException({ error: 'Registro de nómina no encontrado' });
      if (f.estado === 2 || f.estadoLiquidacion === 2)
        throw new ConflictException({
          error:
            'La nómina de este empleado ya está validada: revierta primero su contabilización.',
        });
      await this.repo.eliminarFilaEmpleado(tx, id, tablas);
      if (f.idLiquidacion) await this.repo.recalcularTotales(tx, f.idLiquidacion);
    });
    return { status: 1, msg: 'Registro eliminado' };
  }

  /**
   * deleteLiquidacionUsuario: borra la liquidación completa (todas sus filas con sus detalles) y
   * recalcula la provisión de sus meses.
   */
  async eliminarLiquidacion(
    actor: UsuarioAutenticado,
    id: number,
  ): Promise<{
    status: true;
    msg: string;
    updates: Array<{ mes: string; status: boolean; msg: string }>;
  }> {
    const tablas = await this.repo.tablasExistentes(TABLAS_LIQUIDACION);
    const lt = await this.transacciones.ejecutar(async (tx) => {
      const l = await this.repo.liquidacionConFilas(tx, id);
      if (!l) throw new NotFoundException({ error: 'Liquidación no encontrada' });
      if (l.estado === 2 || l.filas.some((f) => f.estado === 2))
        throw new ConflictException({
          error: 'La liquidación ya está validada: revierta primero su contabilización.',
        });
      let neto = Decimal.CERO;
      for (const f of l.filas) {
        neto = neto.sumar(flotante(f.neto));
        await this.repo.eliminarFilaEmpleado(tx, f.id, tablas);
      }
      await this.repo.eliminarLiquidacion(tx, id);
      await this.historial(tx, actor.id, {
        accion: 'eliminar',
        idLiquidacion: id,
        ref: l.ref,
        inicio: l.inicio,
        fin: l.fin,
        descripcion: `Liquidación eliminada. Tenía ${resumenEmpleadosNeto(l.filas.length, neto)}`,
      });
      return l;
    });
    let msg = 'Registro eliminado.';
    const updates: Array<{ mes: string; status: boolean; msg: string }> = [];
    for (const [anio, mes] of mesesLiquidacion(lt.inicio, lt.fin)) {
      const r: ResultadoRecalculoProvision = await this.provisiones.recalcularMes(
        anio,
        mes,
        actor.id,
        'delete',
      );
      updates.push({
        mes: `${anio}-${String(mes).padStart(2, '0')}`,
        status: r.status,
        msg: r.msg,
      });
      msg += ` | ${r.msg}`;
    }
    return { status: true, msg, updates };
  }

  // ─── Auditoría de pantalla ───────────────────────────────────────────────

  /**
   * registrarAuditoriaLiquidador: lo que se hizo en el liquidador sin "Guardar cambios" (cambios
   * en pantalla, recargar, quitar o agregar empleados, subir la plantilla).
   */
  async auditoria(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<{ status: 1; fk_historial: number }> {
    const c = obj(cuerpo);
    const accion = str(c.accion);
    if (!(ACCIONES_AUDITORIA as readonly string[]).includes(accion))
      throw new BadRequestException({ error: 'Acción de historial no válida' });
    const idLiquidacion = enteroPhp(c.fk_liquidacion) || null;
    const [inicio, fin] = periodoVigencia(c.inicioPeriodo, c.finPeriodo);

    const porEmpleado: Array<[number, string[]]> = [];
    const resumen: string[] = [];
    const empleados = Array.isArray(c.empleados) ? c.empleados : Object.values(obj(c.empleados));
    for (const emp of empleados) {
      const o = obj(emp);
      const idUsuario = enteroPhp(o.fk_user);
      if (idUsuario <= 0) continue;
      const cambios = Array.isArray(o.cambios) ? o.cambios : Object.values(obj(o.cambios));
      const lineas = cambios.map((x) => {
        const cb = obj(x);
        return `${corto(str(cb.campo).trim(), 120)}: ${textoHistorial(cb.antes)} → ${textoHistorial(cb.despues)}`;
      });
      const nombre = str(o.nombre).trim() || `#${idUsuario}`;
      porEmpleado.push([idUsuario, lineas]);
      resumen.push(
        lineas.length ? `${nombre} (${lineas.map((l) => l.split(':')[0]).join(', ')})` : nombre,
      );
    }
    let descripcion = str(c.descripcion).trim();
    if (resumen.length) descripcion = `${descripcion} ${resumen.join('; ')}`.trim();
    const conFkHistorial = await this.repo.existeColumna(
      'nomina_liquidador_historial_campos',
      'fk_historial',
    );

    const idHistorial = await this.transacciones.ejecutar(async (tx) => {
      const idH = await this.historial(tx, actor.id, {
        accion,
        idLiquidacion,
        ref: null,
        inicio,
        fin,
        descripcion: descripcion || null,
      });
      for (const [idEmpleado, lineas] of porEmpleado) {
        if (!lineas.length) continue;
        await this.cambiosCampos(tx, actor.id, conFkHistorial, {
          idEmpleado,
          ref: null,
          cambios: lineas.join('; '),
          idHistorial: idH,
          idLiquidacion,
          inicio,
          fin,
        });
      }
      return idH;
    });
    return { status: 1, fk_historial: idHistorial };
  }
}
