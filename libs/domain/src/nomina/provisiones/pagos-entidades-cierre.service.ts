import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { CANDADO_EGRESOS, MotorEgresosService } from '@erp/domain/compras';
import {
  CANDADO_NOTAS,
  type LineaNota,
  NotasContablesService,
  NotasGeneradasService,
  type NumeracionNotas,
} from '@erp/domain/contabilidad';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { HttpException, Injectable } from '@nestjs/common';
import { PagosEntidadesCuentasService } from './pagos-entidades-cuentas.service.js';
import {
  aEntero,
  CERO,
  esquemaCierre,
  fechaValida,
  inicioDeMes,
  limpiarCuenta,
  MENSAJE_PERIODO_CERRADO,
  motivo,
  ORIGEN,
  sinPuntoFinal,
  UMBRAL,
} from './pagos-entidades-peticion.reglas.js';
import { ccPrincipal, type CuentaConcepto, nombreMes, pesos } from './pagos-entidades.js';
import { PagosEntidadesRepositorio } from './pagos-entidades.repositorio.js';
import { ProvisionesRepositorio } from './provisiones.repositorio.js';
import { ResultadoPagoEntidad } from './provisiones.tipos.js';

/**
 * Cierre de la diferencia con una entidad por nota contable (cerrarDiferencia) y su anulación.
 */
@Injectable()
export class PagosEntidadesCierreService {
  constructor(
    private readonly cuentas: PagosEntidadesCuentasService,
    private readonly repo: ProvisionesRepositorio,
    private readonly pagos: PagosEntidadesRepositorio,
    private readonly reloj: Reloj,
    private readonly motor: MotorEgresosService,
    private readonly generadas: NotasGeneradasService,
    private readonly notas: NotasContablesService,
    private readonly transacciones: TransaccionesLegado,
  ) {}

  /**
   * Cierra el saldo pendiente de una entidad en un mes (diferencia que no se va a pagar) con una nota
   * contable validada: débito a cada cuenta por pagar, crédito a la cuenta de recuperación
   * (cerrarDiferencia). Se anula desde Provisiones y el saldo vuelve a quedar pendiente.
   */
  async cerrarDiferencia(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<ResultadoPagoEntidad> {
    if (!(await this.pagos.conAjustes())) {
      return { status: 0, msg: 'Falta reinicializar el módulo de Nómina para cerrar diferencias.' };
    }
    const r = esquemaCierre.safeParse(cuerpo ?? {});
    if (!r.success) return { status: 0, msg: 'Datos incompletos.' };
    const anio = aEntero(r.data.anio);
    const mes = aEntero(r.data.mes);
    const idTercero = aEntero(r.data.idTercero);
    const fecha = r.data.fecha.trim();
    if (anio <= 0 || mes < 1 || mes > 12 || idTercero <= 0) {
      return { status: 0, msg: 'Datos incompletos.' };
    }
    if (!fechaValida(fecha)) return { status: 0, msg: 'Indica la fecha de la nota.' };
    if (fecha < inicioDeMes(anio, mes)) {
      return {
        status: 0,
        msg: `La fecha de la nota no puede ser anterior a ${nombreMes(mes)} ${anio}.`,
      };
    }
    const observacion = r.data.observacion.trim();
    if (observacion === '') return { status: 0, msg: 'Escribe por qué se cierra la diferencia.' };
    const cta = (
      await this.cuentas.cuentasConceptos({ CIERRE: limpiarCuenta(r.data.cuenta) }, ['CIERRE'])
    ).CIERRE as CuentaConcepto;
    if (cta.cuenta === '') return { status: 0, msg: cta.msgFalta };

    const antes = await this.cuentas.pagadoEntidad(this.repo.ejecutorLectura(), idTercero);
    const ent = await this.cuentas.entidad(anio, mes, idTercero);
    const lineas = ent ? ent.lineas.filter((l) => l.pendiente.mayorQue(UMBRAL)) : [];
    const total = lineas.reduce((s, l) => s.sumar(l.pendiente), CERO).redondear(2);
    if (!ent || lineas.length === 0 || !total.mayorQue(UMBRAL)) {
      return { status: 0, msg: 'Esta entidad no tiene saldo pendiente en el mes.' };
    }
    if (lineas.some((l) => l.fk_centro_costos !== null && l.fk_centro_costos > 0)) {
      return {
        status: 0,
        msg: `Lo que se debe a ${ent.nombre} está repartido por centro de costo, y la aplicación web aún no lo maneja: cierra la diferencia en el ERP clásico.`,
      };
    }
    const mesTexto = `${nombreMes(mes)} ${anio}`;
    const desc = `Cierre de diferencia ${ent.tipo_label} - ${mesTexto}`;
    const plan = [
      ...lineas.map((l) => ({
        cuenta: l.cuenta,
        detalle: `${ent.tipo_label} por pagar - ${mesTexto}`,
        debito: l.pendiente,
        credito: CERO,
        cc: l.fk_centro_costos,
      })),
      {
        cuenta: cta.cuenta,
        detalle: `Recuperación diferencia ${ent.tipo_label} - ${mesTexto}`,
        debito: CERO,
        credito: total,
        cc: ccPrincipal(lineas),
      },
    ];
    let numeracion: NumeracionNotas;
    try {
      numeracion = await this.generadas.numeracion('cierra la diferencia desde el ERP clásico');
    } catch (err) {
      const m = motivo(err);
      if (m !== null) return { status: 0, msg: m };
      throw err;
    }
    const empresa = await this.notas.empresa();
    const ahora = formatearFechaHora(this.reloj.ahora());
    try {
      const nota = await this.transacciones.ejecutarConBloqueos(
        [CANDADO_EGRESOS, CANDADO_NOTAS],
        async (tx) => {
          await this.cuentas.exigirSinCambios(tx, antes, ent);
          const puc = await this.motor.cuentasPuc(tx, [...new Set(plan.map((l) => l.cuenta))]);
          const lineasNota: LineaNota[] = plan.map((l, i) => {
            const c = puc.get(l.cuenta);
            // Corrige Dolibarr: guardarNotaContable no revisaba que la cuenta existiera ni fuera hoja.
            if (!c || !c.activa || !c.hoja) {
              throw new HttpException(
                {
                  error: `línea ${i + 1}: la cuenta ${l.cuenta} no existe en el plan de cuentas, está inactiva o tiene subcuentas.`,
                },
                409,
              );
            }
            return {
              cuenta: c.codigo,
              nombreCuenta: c.nombre,
              tipoTercero: 2,
              idTercero,
              tercero: null,
              idCentroCostos: l.cc,
              centroCostos: null,
              base: '0',
              detalle: l.detalle,
              descripcion: desc,
              debito: l.debito.toString(),
              credito: l.credito.toString(),
            };
          });
          const n = await this.generadas.crearValidada(tx, actor, {
            numeracion,
            fecha,
            observacion: `${desc} - ${sinPuntoFinal(ent.nombre)}: ${observacion}`,
            lineas: lineasNota,
            // Como nominaTipoNotaCausacion: sin máscara por tipo la nota queda sin tipo.
            tipoNota: null,
            origen: ORIGEN,
            accion: 'cerrar la diferencia',
            empresa,
          });
          for (const l of lineas) {
            await this.pagos.registrarPagoEntidad(
              tx,
              {
                anio,
                mes,
                idTercero,
                tipo: ent.tipo,
                cuenta: l.cuenta,
                centroCostos: l.fk_centro_costos,
                valor: l.pendiente.toString(),
                idEgreso: 0,
                idUsuario: actor.id,
                ahora,
                concepto: 'CIERRE',
                idNota: n.idNota,
                observacion,
              },
              true,
            );
          }
          await this.cuentas.recordarCuentas(tx, { CIERRE: cta.cuenta });
          return n;
        },
      );
      return {
        status: 1,
        idNota: nota.idNota,
        ref: nota.ref,
        msg: `Nota ${nota.ref} generada: el saldo de ${pesos(total)} con ${sinPuntoFinal(ent.nombre)} de ${mesTexto} queda cerrado.`,
      };
    } catch (err) {
      const m = motivo(err);
      if (m !== null) return { status: 0, msg: `No se pudo cerrar la diferencia: ${m}` };
      throw err;
    }
  }

  /** Anula la nota de un cierre de diferencia: el saldo vuelve a quedar pendiente. */
  async anularCierre(actor: UsuarioAutenticado, idNota: number): Promise<ResultadoPagoEntidad> {
    if (!(await this.pagos.conAjustes())) {
      return { status: 0, msg: 'Falta reinicializar el módulo de Nómina.' };
    }
    const id = Number.isInteger(idNota) ? idNota : 0;
    const cierre = id > 0 ? await this.pagos.cierreDeNota(id) : null;
    if (!cierre)
      return { status: 0, msg: 'Esa nota no es un cierre de diferencia de Provisiones.' };
    if (cierre.estado === 20) return { status: 0, msg: `La nota ${cierre.ref} ya está anulada.` };
    try {
      await this.transacciones.ejecutarConBloqueos([CANDADO_EGRESOS, CANDADO_NOTAS], (tx) =>
        this.notas.anularGenerada(tx, actor, id, ORIGEN, MENSAJE_PERIODO_CERRADO),
      );
    } catch (err) {
      const m = motivo(err);
      if (m !== null) return { status: 0, msg: m };
      throw err;
    }
    return { status: 1, msg: `Nota ${cierre.ref} anulada. El saldo vuelve a quedar pendiente.` };
  }
}
