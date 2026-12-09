import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConsultasPdoLegado } from '@erp/database';
import { Decimal } from '@erp/shared';
import {
  crearNotaCreditoWeb,
  type LineaFacturaNota,
  lineasParaNota,
  type NotaWebCreada,
  pendienteFactura,
  RechazoNotaWeb,
} from './nota-credito-venta-web.js';
import { armarJsonNotaCreditoDian } from './venta-pos-json-dian-nc.js';
import { conIntercalacionDeLaBase, DEC, ent, txt, uno } from './venta-pos-json-dian.js';

/** Para el panel de la nota crédito de la ficha. */
export interface OpcionesNotaCreditoWeb {
  /** null: se puede; si no, por qué no. */
  bloqueo: string | null;
  lineas: LineaFacturaNota[];
  bodegas: Array<{ id: number; nombre: string }>;
  /** Bodega de la venta (fk_almacen_venta o la del inventario que salió); null si no hay. */
  bodega: number | null;
  /** Lo que le falta a la factura (pagos y créditos descontados). */
  pendiente: string;
  /** Suma (positiva) de las notas crédito validadas de la factura. */
  notas: string;
  total: string;
  /** Con INTEGROS_STOCK_DECREASE_ON_INVOICE la nota devuelve la mercancía a la bodega. */
  devuelveInventario: boolean;
}

export interface NotaCreditoWebRegistrada extends NotaWebCreada {
  avisos: string[];
}

const esquema = z.object({
  lineas: z
    .array(
      z.object({
        idLinea: z.number().int().positive(),
        cantidad: z.string().regex(/^\d+(\.\d{1,8})?$/, 'Cantidad no válida'),
      }),
    )
    .min(1, 'Elija al menos una línea'),
  bodega: z.number().int().min(0).default(0),
  motivo: z.string().trim().min(3, 'Escriba el motivo de la nota crédito').max(255),
});

/**
 * Notas crédito de venta desde la ficha de la factura (integros: «Crear nota crédito» de
 * facture/card.php y su validación). Ver nota-credito-venta-web.ts.
 */
@Injectable()
export class NotasCreditoWebService {
  private readonly log = new Logger(NotasCreditoWebService.name);

  constructor(private readonly consultas: ConsultasPdoLegado) {}

  async opciones(actor: UsuarioAutenticado, idFactura: number): Promise<OpcionesNotaCreditoWeb> {
    return this.consultas.sesion(async (s) => {
      const f = await uno(
        s,
        `SELECT f.type, f.fk_statut, f.entity, CAST(f.total_ttc AS ${DEC}) AS ttc,
                CAST(IFNULL(fe.retefuente, 0) + IFNULL(fe.reteiva, 0) + IFNULL(fe.reteica, 0) AS ${DEC}) AS ret,
                fe.fk_almacen_venta AS almacen,
                CAST(IFNULL((SELECT SUM(ABS(n.total_ttc)) FROM llx_facture n
                              WHERE n.fk_facture_source = f.rowid AND n.type = 2 AND n.fk_statut > 0), 0) AS ${DEC}) AS notas,
                (SELECT sm.fk_entrepot FROM llx_stock_mouvement sm
                  WHERE sm.fk_origin = f.rowid AND sm.origintype = 'facture' ORDER BY sm.rowid LIMIT 1) AS salio
           FROM llx_facture f LEFT JOIN llx_facture_extrafields fe ON fe.fk_object = f.rowid
          WHERE f.rowid = ? AND f.entity = ?`,
        [idFactura, actor.entity],
      );
      if (!f) throw new BadRequestException({ error: 'La factura no existe.' });
      const lineas = await lineasParaNota(s, idFactura);
      const bodegas = (
        await s.filas(
          'SELECT rowid, ref FROM llx_entrepot WHERE statut = 1 AND entity = ? ORDER BY ref',
          [actor.entity],
        )
      ).map((b) => ({ id: ent(b.rowid) ?? 0, nombre: txt(b.ref) ?? '' }));
      const stock = await uno(
        s,
        "SELECT value AS v FROM llx_const WHERE name = 'INTEGROS_STOCK_DECREASE_ON_INVOICE' AND entity IN (0, 1) ORDER BY entity DESC LIMIT 1",
      );
      const estado = ent(f.fk_statut) ?? 0;
      const total = Decimal.desdeValorPhp(f.ttc);
      const notas = Decimal.desdeValorPhp(f.notas);
      const quedan = lineas.some((l) =>
        Decimal.desdeTexto(l.cantidad).mayorQue(Decimal.desdeTexto(l.devuelta)),
      );
      const bloqueo =
        ent(f.type) !== 0
          ? 'Solo se hacen notas crédito de facturas estándar.'
          : estado !== 1 && estado !== 2
            ? 'La factura debe estar validada o pagada.'
            : Decimal.desdeValorPhp(f.ret).absoluto().mayorQue(Decimal.CERO)
              ? 'La factura tiene retenciones: haga la nota crédito en integros.'
              : !quedan || !total.absoluto().mayorQue(notas)
                ? 'Las notas crédito ya cubren toda la factura.'
                : null;
      const almacen = ent(f.almacen) ?? ent(f.salio);
      return {
        bloqueo,
        lineas,
        bodegas,
        bodega: almacen && bodegas.some((b) => b.id === almacen) ? almacen : null,
        pendiente: (await pendienteFactura(s, idFactura)).toString(),
        notas: notas.toString(),
        total: total.toString(),
        devuelveInventario: txt(stock?.v) === '1',
      };
    });
  }

  async crear(
    actor: UsuarioAutenticado,
    idFactura: number,
    cuerpo: unknown,
    puede: boolean,
  ): Promise<NotaCreditoWebRegistrada> {
    if (!puede) {
      throw new ConflictException({
        error: 'No tiene permiso para crear facturas (notas crédito).',
      });
    }
    const r = esquema.safeParse(cuerpo);
    if (!r.success) {
      throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos no válidos' });
    }
    const e = r.data;
    const nota = await this.consultas.sesion(async (s) => {
      // Mismo candado que la numeración de las notas del POS: dos notas a la vez no se cruzan.
      await s.bloquear(`nota-credito-web:${idFactura}`, 15);
      try {
        const f = await uno(s, 'SELECT entity FROM llx_facture WHERE rowid = ?', [idFactura]);
        if (!f || ent(f.entity) !== actor.entity) {
          throw new BadRequestException({ error: 'La factura no existe.' });
        }
        return await conIntercalacionDeLaBase(s, () =>
          crearNotaCreditoWeb(s, {
            idFactura,
            lineas: e.lineas,
            bodega: e.bodega,
            motivo: e.motivo,
            usuario: actor.id,
          }),
        );
      } catch (error) {
        if (error instanceof RechazoNotaWeb) throw new ConflictException({ error: error.message });
        throw error;
      } finally {
        await s.soltar(`nota-credito-web:${idFactura}`);
      }
    });

    const avisos: string[] = [];
    if (nota.estadoAsiento !== 1) {
      avisos.push(
        `La nota quedó sin contabilizar: ${nota.mensajeAsiento ?? 'revise la configuración contable'}.`,
      );
    }
    if (nota.cruce === 'reembolso_pendiente') {
      avisos.push('La factura ya estaba pagada: reembolse la nota crédito al cliente.');
    } else if (nota.cruce === 'saldo_a_favor') {
      avisos.push(
        'La nota no cubre todo lo pendiente de la factura: queda como saldo a favor del cliente.',
      );
    }
    // Después del commit: el JSON de la DIAN (lo transmite el envío programado, como las notas del POS).
    if (nota.tipoFac === '1' || nota.tipoFac === '2') {
      try {
        const [st, msg] = await this.consultas.sesion((s) =>
          conIntercalacionDeLaBase(s, () => armarJsonNotaCreditoDian(s, nota.idNota, 0)),
        );
        if (st !== 1) avisos.push(`No se pudo preparar el envío a la DIAN: ${msg ?? 'error'}.`);
      } catch (error) {
        this.log.error(`JSON DIAN de la nota ${nota.ref}`, error as Error);
        avisos.push(
          'No se pudo preparar el envío a la DIAN; revise la nota en Documentos electrónicos.',
        );
      }
    }
    return { ...nota, avisos };
  }
}
