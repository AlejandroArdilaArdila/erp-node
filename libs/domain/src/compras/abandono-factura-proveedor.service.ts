import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { PeriodosCerradosService } from '@erp/domain/contabilidad';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { AlcanceComprasService, type TienePermisoCompras } from './alcance-compras.service.js';
import { FacturasProveedorEdicionRepositorio } from './facturas-proveedor-edicion.repositorio.js';
import { FacturasProveedorEdicionService } from './facturas-proveedor-edicion.service.js';
import { FacturasProveedorRepositorio } from './facturas-proveedor.repositorio.js';
import { fechaHoraDolibarr } from './nota-credito-proveedor.js';

const activa = (v: string | undefined) => !['', '0'].includes((v ?? '').trim());

/**
 * integrosDebePedirBodegaAlValidarCompra o el módulo de contabilidad de Dolibarr: abandonar y reabrir
 * mueven stock o revisan líneas exportadas, que erp-node aún no hace (mercaboy no usa ninguno).
 */
export const CONSTANTES_ABANDONO = [
  'INTEGROS_STOCK_INCREASE_ON_ORDER',
  'INTEGROS_STOCK_INCREASE_ON_INVOICE',
  'INTEGROS_STOCK_INCREASE_ON_BOTH',
  'STOCK_CALCULATE_ON_SUPPLIER_BILL',
  'MAIN_MODULE_ACCOUNTING',
] as const;

export function abandonoNoSoportado(v: Map<string, string>): boolean {
  const stock =
    !activa(v.get('INTEGROS_STOCK_INCREASE_ON_ORDER')) &&
    [
      'INTEGROS_STOCK_INCREASE_ON_INVOICE',
      'INTEGROS_STOCK_INCREASE_ON_BOTH',
      'STOCK_CALCULATE_ON_SUPPLIER_BILL',
    ].some((c) => activa(v.get(c)));
  return stock || activa(v.get('MAIN_MODULE_ACCOUNTING'));
}

const esquema = z
  .object({
    motivo: z.enum(['badsupplier', 'abandon'], { error: 'Elija el motivo' }),
    comentario: z
      .string()
      .max(2000, 'Comentario: máximo 2000 caracteres')
      .nullish()
      .transform((v) => (v ?? '').trim()),
  })
  .strict();

/**
 * Abandonar una factura de compra ("Abandonar" de integros, integrosAbandonarFacturaFourn de
 * custom/integros/lib/anular_abandonar_factura_fourn.lib.php): solo validada y sin pagos, egresos ni
 * notas crédito, y con su mes abierto. La pasa a borrador (evento "volver al estado de borrador"),
 * borra su asiento, la deja abandonada con su motivo (evento "cancelada" y auditoría) y lo anota al
 * inicio de su nota privada. "Reabrir" (FacturasProveedorValidacionService.reabrir) la valida de
 * nuevo. Todo en una transacción.
 */
@Injectable()
export class AbandonoFacturaProveedorService {
  constructor(
    private readonly repositorio: FacturasProveedorEdicionRepositorio,
    private readonly edicion: FacturasProveedorEdicionService,
    private readonly consulta: FacturasProveedorRepositorio,
    private readonly alcances: AlcanceComprasService,
    private readonly periodos: PeriodosCerradosService,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  puede(actor: UsuarioAutenticado, tiene: TienePermisoCompras): boolean {
    return actor.admin || tiene('fournisseur.facture.creer') || tiene('supplier_invoice.creer');
  }

  async abandonar(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<{ ok: true; ref: string }> {
    if (!this.puede(actor, tiene)) {
      throw new ForbiddenException({
        error: 'No tiene permiso para crear o editar facturas de proveedor.',
      });
    }
    const r = esquema.safeParse(entrada ?? {});
    if (!r.success) {
      throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos inválidos.' });
    }
    const { motivo, comentario } = r.data;
    const alcance = await this.alcances.alcance(actor, tiene);
    if (!(await this.consulta.ficha(id, alcance))) {
      throw new NotFoundException({ error: 'La factura de proveedor no existe.' });
    }
    if (abandonoNoSoportado(await this.constantes.valores([...CONSTANTES_ABANDONO]))) {
      throw new ConflictException({
        error:
          'Con stock al validar la factura o el módulo de contabilidad de Dolibarr, la factura se abandona por ahora en Dolibarr.',
      });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const f = await this.repositorio.bloquear(tx, id, actor.entity);
      if (!f) throw new NotFoundException({ error: 'La factura de proveedor no existe.' });
      const cierre = await this.repositorio.cierreFactura(tx, id);
      // integrosAbandonarFacturaFournBloqueos
      let bloqueos: string[] = [];
      if (f.tipo !== 0) bloqueos = ['Solo se abandonan facturas de compra.'];
      else if (f.estado !== 1 || cierre.pagada) {
        bloqueos = ['Solo se puede abandonar una factura validada sin pagos.'];
      } else {
        if ((await this.repositorio.pagosDolibarr(tx, id)).length > 0)
          bloqueos.push('Tiene pagos.');
        const egresos = await this.repositorio.egresosDelDocumento(tx, id, true);
        if (egresos.length > 0) {
          bloqueos.push(`Tiene egresos: ${egresos.map((e) => e.ref).join(', ')}.`);
        }
        const notas = (await this.repositorio.notasDeFactura(tx, id)).filter((x) => x.estado !== 3);
        if (notas.length > 0) {
          bloqueos.push(`Tiene notas crédito (${notas.map((x) => x.ref).join(', ')}).`);
        }
        if (cierre.cuentaCobro) {
          bloqueos.push('Es un documento soporte electrónico ya reportado a la DIAN.');
        }
        for (const fecha of await this.repositorio.fechasAsientoFactura(tx, id)) {
          const cerrado = await this.periodos.asientoCerrado(
            actor.entity,
            [fecha],
            'supplier_invoice',
          );
          if (cerrado) {
            bloqueos.push(
              `Su mes contable (${cerrado.fecha.slice(5, 7)}/${cerrado.fecha.slice(0, 4)}) está cerrado.`,
            );
            break;
          }
        }
      }
      if (bloqueos.length > 0) {
        throw new ConflictException({
          error: `No se puede abandonar: ${bloqueos.join(' ')} Usa "Anular": crea una nota crédito y no borra asientos.`,
        });
      }

      const antes = await this.edicion.fotoAuditoria(tx, id, actor.entity);
      // setDraft (sin stock en mercaboy) con su evento, y el asiento borrado.
      await this.repositorio.pasarABorrador(tx, id);
      await this.edicion.eventoABorrador(
        tx,
        actor,
        { id, ref: f.ref, idTercero: f.idProveedor },
        ahora,
      );
      try {
        await this.repositorio.borrarAsientoFactura(tx, id);
      } catch (e) {
        throw new ConflictException({
          error:
            (await this.periodos.mensajeDesdeError(actor.entity, e)) ??
            'Ocurrió un error al eliminar los movimientos anteriores, por favor intentelo nuevamente.',
        });
      }
      await this.repositorio.cancelar(tx, id, motivo, comentario);
      await this.repositorio.anteponerNotaPrivada(
        tx,
        id,
        `=== FACTURA ABANDONADA ${fechaHoraDolibarr(ahora)} por ${actor.login} (ID:${actor.id}) ===\n` +
          `Motivo: ${motivo}${comentario ? ` — ${comentario}` : ''}\n` +
          'Se borraron sus asientos y se devolvió su stock. "Reabrir" la valida de nuevo.\n' +
          '================================\n',
      );
      await this.edicion.auditarAnulada(
        tx,
        actor,
        { id, ref: f.ref, idTercero: f.idProveedor },
        antes,
        ahora,
      );
      return { ok: true as const, ref: f.ref };
    });
  }
}
