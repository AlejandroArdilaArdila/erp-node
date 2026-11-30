import { Injectable } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import {
  AppConfig,
  exigirAccesoAUsuario,
  formatearFecha,
  formatearFechaHora,
  phpEnteroDeEntrada,
  Reloj,
} from '@erp/shared';
import { PuntosRepositorio } from './puntos.repositorio.js';

/** Respuesta de puntosfidelizacion/redimirPuntos (contrato apipos): status 0 = redimidos. */
export interface RedencionLegado {
  message: string;
  status: 0 | 1;
  /** 'Y-m-d g:ia' (p. ej. '2026-11-29 3:05pm'). */
  fecha: string;
}

/** `date('Y-m-d g:ia')` de PHP. */
function fechaCorta(fecha: Date): string {
  const d = formatearFechaHora(fecha);
  const hora = fecha.getHours();
  const h12 = hora % 12 === 0 ? 12 : hora % 12;
  return `${d.slice(0, 10)} ${h12}:${d.slice(14, 16)}${hora < 12 ? 'am' : 'pm'}`;
}

/** Puntos que muestra el detalle de una factura. */
export interface PuntosDeFactura {
  acumulados: number;
  venta: number;
  redimidos: number;
  proximosVencer: number;
  /** 'YYYY-MM-DD'; hoy si el cliente no tiene fecha de vencimiento. */
  fechaVencimiento: string;
}

/** Clientes por transacción en el vencimiento en lote. */
const GRUPO_PUNTOS = 500;

@Injectable()
export class PuntosService {
  constructor(
    private readonly puntos: PuntosRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
    private readonly config: AppConfig,
  ) {}

  /**
   * Lote de sp_pos_actualizar_puntos_fidelizacion(0): vence los lotes caducados y recalcula los
   * resúmenes desactualizados. Con VENTA_POS_NATIVA, en TypeScript: la lista de clientes se toma
   * antes de vencer (como el procedimiento) y se procesa en transacciones cortas de
   * `GRUPO_PUNTOS` clientes (el procedimiento era una sola sentencia larga sobre todos).
   */
  async vencerTodos(): Promise<void> {
    if (!this.config.ventaPosNativa) {
      await this.puntos.actualizarVencidosConProcedimiento();
      return;
    }
    const hoy = await this.puntos.hoy();
    const clientes = await this.puntos.clientesPorActualizar(0, hoy);
    for (let i = 0; i < clientes.length; i += GRUPO_PUNTOS) {
      const grupo = clientes.slice(i, i + GRUPO_PUNTOS);
      await this.transacciones.ejecutar((tx) => this.puntos.recalcular(tx, grupo, hoy));
    }
  }

  /**
   * Puntos del cliente y los de una factura, para el detalle de la factura
   * (datosPuntos de apipos). Antes vence los lotes caducados del cliente con
   * sp_pos_actualizar_puntos_fidelizacion: un punto vencido no cuenta.
   */
  async deFactura(idCliente: number, idFactura: number): Promise<PuntosDeFactura> {
    if (idCliente > 0) await this.puntos.actualizarFueraDeTransaccion(idCliente);
    const [resumen, lote] = await Promise.all([
      this.puntos.resumen(idCliente),
      this.puntos.loteDeFactura(idFactura),
    ]);
    return {
      acumulados: resumen?.acumulados ?? 0,
      venta: lote?.cantidad ?? 0,
      redimidos: lote?.redimidos ?? 0,
      proximosVencer: resumen?.proximosVencer ?? 0,
      fechaVencimiento:
        resumen?.fechaVencimiento?.split(' ')[0] || formatearFecha(this.reloj.ahora()),
    };
  }

  /**
   * Réplica de ClientesService::redimirPuntos (apipos): descuenta puntos del
   * cliente tomándolos de los lotes más próximos a vencer.
   *
   * Corrige apipos (ADR 0004 y 0008):
   * - Concurrencia: todo ocurre con un candado por cliente y los lotes
   *   bloqueados (FOR UPDATE). apipos leía los saldos sin bloqueo y escribía
   *   valores absolutos: dos redenciones simultáneas gastaban los mismos puntos.
   * - La cantidad debe ser mayor a cero (apipos registraba redenciones de 0 o
   *   negativas).
   * - S7: `idUser` debe ser el usuario de la DOLAPIKEY o un administrador; sin
   *   `idUser` se registra el de la DOLAPIKEY (apipos guardaba 0).
   * - Fechas en hora local (apipos: UTC).
   */
  async redimir(
    entrada: Record<string, unknown>,
    actual: UsuarioAutenticado,
  ): Promise<RedencionLegado> {
    const objetivo = phpEnteroDeEntrada(entrada.puntos ?? 0);
    const idCliente = phpEnteroDeEntrada(entrada.idCliente ?? 0);
    const idProducto = phpEnteroDeEntrada(entrada.idProducto ?? 0);
    const idUsuarioEntrada = phpEnteroDeEntrada(entrada.idUser ?? 0);
    if (idUsuarioEntrada !== 0) exigirAccesoAUsuario(actual, idUsuarioEntrada);
    const idUsuario = idUsuarioEntrada || actual.id;

    const ahora = this.reloj.ahora();
    const fecha = fechaCorta(ahora);
    const respuesta = (message: string, status: 0 | 1): RedencionLegado => ({
      message,
      status,
      fecha,
    });

    if (objetivo <= 0) {
      return respuesta('La cantidad de puntos a redimir debe ser mayor a cero', 1);
    }

    return this.transacciones.ejecutarConBloqueo(`puntos-cliente:${idCliente}`, async (tx) => {
      // Un punto vencido no se puede redimir: primero se vencen los lotes caducados.
      await this.puntos.actualizar(tx, idCliente);
      if (objetivo > (await this.puntos.redimibles(tx, idCliente))) {
        return respuesta('No hay suficientes puntos para redimir', 1);
      }

      const hoy = `${formatearFechaHora(ahora).slice(0, 10)} 00:00:00`;
      const lotes = await this.puntos.lotesParaRedimir(tx, idCliente, hoy);
      let pendiente = objetivo;
      const usados: Array<{ id: number; restante: number; redimidos: number }> = [];
      for (const lote of lotes) {
        if (pendiente <= 0) break;
        const aUsar = Math.min(lote.restante, pendiente);
        usados.push({
          id: lote.id,
          restante: lote.restante - aUsar,
          redimidos: lote.redimidos + aUsar,
        });
        pendiente -= aUsar;
      }
      if (pendiente > 0) {
        return respuesta('Puntos insuficientes para redimir la cantidad solicitada', 1);
      }

      for (const u of usados) {
        await this.puntos.actualizarLote(tx, u.id, {
          restante: u.restante,
          redimidos: u.redimidos,
          estado: u.restante <= 0 ? 3 : 4,
        });
      }
      await this.puntos.registrarRedencion(tx, {
        idUsuario,
        idCliente,
        idProducto,
        fecha: formatearFechaHora(ahora),
        puntos: objetivo,
      });
      // Redimibles, próximos a vencer y fecha se recalculan desde los lotes.
      await this.puntos.actualizar(tx, idCliente);
      return respuesta(`${objetivo} puntos redimidos`, 0);
    });
  }
}
