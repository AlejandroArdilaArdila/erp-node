import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { PeriodosCerradosService } from '@erp/domain/contabilidad';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { AlcanceComprasService, type TienePermisoCompras } from './alcance-compras.service.js';
import { FacturasProveedorEdicionRepositorio } from './facturas-proveedor-edicion.repositorio.js';
import { FacturasProveedorEdicionService } from './facturas-proveedor-edicion.service.js';
import { FacturasProveedorRepositorio } from './facturas-proveedor.repositorio.js';
import { fechaHoraDolibarr, precioDolibarr } from './nota-credito-proveedor.js';

/** Motivos del diálogo de integros: "mal proveedor" u "otro". */
export const MOTIVOS_ANULAR_NOTA = ['badsupplier', 'abandon'] as const;

const esquema = z
  .object({
    motivo: z.enum(MOTIVOS_ANULAR_NOTA, { error: 'Elija el motivo de la anulación' }),
    comentario: z
      .string()
      .max(2000, 'Comentario: máximo 2000 caracteres')
      .nullish()
      .transform((v) => (v ?? '').trim()),
  })
  .strict();

const DOC_TYPES = ['supplier_invoice', 'credit_note_supplier'] as const;

/**
 * Anular una nota crédito de proveedor (custom/integros/fourn/card.php, action=confirm_canceled con
 * una nota): no se anula con egresos activos que la apliquen (el intento queda en la nota privada),
 * ni la que reversa una factura anulada, ni la de un mes cerrado, ni si hoy está cerrado. Desvincula
 * los pagos de Dolibarr que tenga (cruces de integros), registra su asiento contrario con fecha de
 * hoy, deja el contexto al inicio de la nota privada y la marca abandonada con su motivo (con el
 * evento de agenda y la auditoría). Todo en una transacción.
 */
@Injectable()
export class AnulacionNotaCreditoService {
  constructor(
    private readonly repositorio: FacturasProveedorEdicionRepositorio,
    private readonly edicion: FacturasProveedorEdicionService,
    private readonly consulta: FacturasProveedorRepositorio,
    private readonly alcances: AlcanceComprasService,
    private readonly periodos: PeriodosCerradosService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  puedeAnular(actor: UsuarioAutenticado, tiene: TienePermisoCompras): boolean {
    return actor.admin || tiene('fournisseur.facture.creer') || tiene('supplier_invoice.creer');
  }

  async anular(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<{ ok: true; ref: string }> {
    if (!this.puedeAnular(actor, tiene)) {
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
    const ahora = formatearFechaHora(this.reloj.ahora());
    const hoy = ahora.slice(0, 10);
    const quien = `${actor.login} (ID:${actor.id})`;

    // Con egresos activos el intento queda en la nota privada (integros lo confirma aparte).
    const bloqueo = await this.transacciones.ejecutar(async (tx) => {
      const n = await this.notaAnulable(tx, id, actor.entity);
      const egresos = await this.repositorio.egresosDelDocumento(tx, id, true);
      if (egresos.length === 0) return null;
      const lista = egresos.map((e) => `${e.ref} (ID:${e.id})`);
      const antes = await this.edicion.fotoAuditoria(tx, id, actor.entity);
      await this.repositorio.anteponerNotaPrivada(
        tx,
        id,
        `=== INTENTO DE ANULACIÓN BLOQUEADO ${fechaHoraDolibarr(ahora)} por ${quien} ===\n` +
          'Motivo: La nota crédito tiene egreso(s) activos vinculados. Anúlelos antes de anular esta nota crédito.\n' +
          '[EGRESOS VINCULADOS AL MOMENTO DEL INTENTO]\n' +
          lista.map((x) => `  - ${x}\n`).join('') +
          '================================\n',
      );
      // El cambio de la nota privada queda en la auditoría ("modificada (Factura)"), como integros.
      await this.edicion.auditarReabierta(tx, actor, id, antes, ahora);
      return { ref: n.ref, lista };
    });
    if (bloqueo) {
      throw new ConflictException({
        error: `No se puede anular la nota crédito: tiene egreso(s) vinculado(s) activos: ${bloqueo.lista.join(', ')}. Anúlelos primero. El intento quedó registrado en la nota privada.`,
      });
    }

    return this.transacciones.ejecutar(async (tx) => {
      const n = await this.notaAnulable(tx, id, actor.entity);
      // Corrige integros: se revisa otra vez dentro de la transacción (integros lo leía antes).
      if ((await this.repositorio.egresosDelDocumento(tx, id, true)).length > 0) {
        throw new ConflictException({
          error:
            'La nota crédito quedó aplicada en un egreso mientras se anulaba: inténtelo de nuevo.',
        });
      }
      if (n.idOrigen !== null) {
        const o = await this.repositorio.facturaOrigenNota(tx, n.idOrigen, actor.entity);
        if (o && (o.estado === 3 || ['abandon', 'badsupplier'].includes(o.codigoCierre ?? ''))) {
          throw new ConflictException({
            error: `No se puede anular esta nota crédito: es la que reversa la factura anulada ${o.ref}. Si quedó mal, usa "Modificar" para corregirla.`,
          });
        }
      }
      const intento = {
        idUsuario: actor.id,
        origen: 'fourn/confirm_canceled',
        idDoc: id,
        docRef: n.ref,
      };
      for (const fecha of await this.repositorio.fechasAsientoDocumento(tx, id)) {
        for (const dt of DOC_TYPES) {
          const cerrado = await this.periodos.validarFecha(
            actor.entity,
            fecha,
            dt,
            'anular esta nota crédito',
            intento,
          );
          if (cerrado) throw new ConflictException({ error: cerrado });
        }
      }
      const hoyCerrado = await this.periodos.validarFecha(
        actor.entity,
        hoy,
        'credit_note_supplier',
        'anular este documento con fecha de hoy',
        intento,
      );
      if (hoyCerrado) throw new ConflictException({ error: hoyCerrado });

      const antes = await this.edicion.fotoAuditoria(tx, id, actor.entity);
      const pagos = await this.repositorio.pagosDolibarr(tx, id);
      await this.repositorio.desvincularPagos(tx, id);
      try {
        for (const dt of DOC_TYPES) {
          await this.repositorio.asientoContrario(tx, dt, id, { hoy, idUsuario: actor.id, ahora });
        }
      } catch (e) {
        const msg = await this.periodos.mensajeDesdeError(actor.entity, e, 'anular este documento');
        throw new ConflictException({
          error: msg ?? 'No se pudo registrar el asiento contrario. Inténtalo de nuevo.',
        });
      }
      const egresos = await this.repositorio.egresosDelDocumento(tx, id, false);
      const dia = (f: string | null) =>
        f ? `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}` : '';
      await this.repositorio.anteponerNotaPrivada(
        tx,
        id,
        `=== NOTA CRÉDITO ANULADA ${fechaHoraDolibarr(ahora)} por ${quien} ===\n` +
          `Motivo de cierre: ${motivo}${comentario ? ` — ${comentario}` : ''}\n` +
          (pagos.length > 0
            ? '[PAGOS DESVINCULADOS]\n' +
              pagos
                .map(
                  (p) =>
                    `  - ${p.ref} (ID:${p.id}) - Monto: ${precioDolibarr(p.monto)} - Fecha: ${dia(p.fecha)}\n`,
                )
                .join('')
            : '[SIN PAGOS VINCULADOS]\n') +
          (egresos.length > 0
            ? '[EGRESOS VINCULADOS DIRECTAMENTE A ESTE DOCUMENTO]\n' +
              egresos.map((e) => `  - ${e.ref} (ID:${e.id})\n`).join('')
            : '') +
          '================================\n',
      );
      await this.repositorio.cancelar(tx, id, motivo, comentario);
      await this.edicion.auditarAnulada(
        tx,
        actor,
        { id, ref: n.ref, idTercero: n.idProveedor },
        antes,
        ahora,
      );
      return { ok: true as const, ref: n.ref };
    });
  }

  /** La nota crédito bloqueada: validada (o pagada) y no documento soporte. */
  private async notaAnulable(
    tx: Parameters<FacturasProveedorEdicionRepositorio['bloquear']>[0],
    id: number,
    entidad: number,
  ) {
    const n = await this.repositorio.bloquear(tx, id, entidad);
    if (!n) throw new NotFoundException({ error: 'La factura de proveedor no existe.' });
    if (n.tipo !== 2) {
      throw new ConflictException({
        error: `${n.ref} no es una nota crédito: las facturas se anulan con "Anular con nota crédito".`,
      });
    }
    if ((await this.repositorio.cierreFactura(tx, id)).cuentaCobro) {
      throw new ConflictException({
        error: `${n.ref} es una nota de ajuste de documento soporte ya reportada a la DIAN: no se anula desde aquí.`,
      });
    }
    if (n.estado !== 1 && n.estado !== 2) {
      throw new ConflictException({
        error:
          n.estado === 3
            ? `La nota crédito ${n.ref} ya está anulada.`
            : `La nota crédito ${n.ref} está en borrador: elimínela en vez de anularla.`,
      });
    }
    return n;
  }
}
