import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { TransaccionesLegado, validarConsulta } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { formatearFechaHora, Reloj } from '@erp/shared';
import {
  CAMPOS_RECIBO,
  type ReciboDetalle,
  type ReciboFila,
  RecibosCajaRepositorio,
  type ResumenRecibos,
} from './recibos-caja.repositorio.js';

/**
 * Recibos de caja de la aplicación web (reemplaza contabilidad_list.php?action=recibosCaja y
 * getListRecibosCajaSF): listado con grilla del servidor y total del valor filtrado, ficha con
 * medios de pago, facturas abonadas, líneas y asiento, búsqueda de clientes para cobrar (el cobro es
 * el "Registrar pago" de las facturas de venta) y anular los borradores que deja integros (no tienen
 * pago, banco ni asiento: solo cambian de estado, con auditoría). El permiso
 * (integros.recibos.write) lo exige el controlador; integros no revisaba ninguno.
 *
 * Aún en integros: validar o editar borradores, anular recibos validados, anticipos y recibos
 * libres, PDF y correo.
 */
@Injectable()
export class RecibosCajaService {
  constructor(
    private readonly repositorio: RecibosCajaRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  async consultar(
    entrada: unknown,
  ): Promise<{ filas: ReciboFila[]; total: number; valorTotal: string }> {
    return await this.repositorio.consultar(validarConsulta(CAMPOS_RECIBO, entrada));
  }

  /** Indicadores (KPI) del listado con los mismos filtros que la grilla; la página y el orden no cuentan. */
  async resumen(entrada: unknown): Promise<ResumenRecibos> {
    return await this.repositorio.resumen(validarConsulta(CAMPOS_RECIBO, entrada));
  }

  async ficha(id: number): Promise<ReciboDetalle> {
    const r = await this.repositorio.ficha(id);
    if (!r) throw new NotFoundException({ error: 'El recibo de caja no existe.' });
    return r;
  }

  /** Recibos de caja de una factura de venta (pestaña de la ficha de la factura). */
  deFactura(idFactura: number) {
    return this.repositorio.deFactura(idFactura);
  }

  clientes(q: unknown) {
    const texto = typeof q === 'string' ? q.trim().slice(0, 100) : '';
    return texto.length < 2 ? Promise.resolve([]) : this.repositorio.clientes(texto);
  }

  /** Anula un borrador (anularPago de integros con un recibo en estado 0). */
  async anularBorrador(
    actor: UsuarioAutenticado,
    id: number,
  ): Promise<{ id: number; ref: string; mensaje: string }> {
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const r = await this.repositorio.paraAnular(tx, id);
      if (!r) throw new NotFoundException({ error: 'El recibo de caja no existe.' });
      if (r.estado === 20)
        throw new ConflictException({ error: 'Este documento ya está anulado.' });
      if (r.estado !== 0) {
        throw new ConflictException({
          error: `El recibo ${r.ref} está validado: por ahora se anula en integros.`,
        });
      }
      await this.repositorio.marcarAnulado(tx, id, actor.id, ahora);
      await this.repositorio.auditoria(tx, {
        idRecibo: id,
        idUsuario: actor.id,
        ahora,
        cambios: [{ campo: 'estado', etiqueta: 'Estado', antes: 'Borrador', despues: 'Anulado' }],
      });
      return { id, ref: r.ref, mensaje: 'Borrador anulado.' };
    });
  }
}
