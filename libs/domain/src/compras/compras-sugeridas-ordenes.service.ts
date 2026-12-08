import { BadRequestException, HttpException, Injectable, Logger } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import type { TienePermisoCompras } from './alcance-compras.service.js';
import { ComprasSugeridasRepositorio } from './compras-sugeridas.repositorio.js';
import { ComprasSugeridasService } from './compras-sugeridas.service.js';
import { OrdenesCompraEdicionService } from './ordenes-compra-edicion.service.js';

const MAX_ORDENES = 30;
const MAX_LINEAS = 500;
const DECIMAL = /^\d{1,15}(\.\d{1,8})?$/;
const decimal = (campo: string) =>
  z
    .string({ error: `${campo}: escriba un número` })
    .trim()
    .regex(DECIMAL, `${campo} no es válido`);

const esquema = z
  .object({
    idProveedor: z.number({ error: 'Elija el proveedor' }).int().positive('Elija el proveedor'),
    periodo: z.enum(['week', '15d', 'month']).default('week'),
    ordenes: z
      .array(
        z
          .object({
            /** Almacén de la fila (null: la empresa no compra por almacén). */
            idAlmacen: z.number().int().positive().nullable(),
            lineas: z
              .array(
                z
                  .object({
                    idProducto: z.number().int().positive(),
                    cantidad: decimal('Cantidad').refine(
                      (v) => Number(v) > 0,
                      'La cantidad debe ser mayor que cero',
                    ),
                    precioNegociado: decimal('Precio negociado')
                      .refine((v) => Number(v) > 0, 'El precio negociado debe ser mayor que cero')
                      .nullish()
                      .transform((v) => v ?? null),
                  })
                  .strict(),
              )
              .min(1, 'Cada orden necesita al menos un producto')
              .max(MAX_LINEAS, `Máximo ${MAX_LINEAS} productos por orden`),
          })
          .strict(),
      )
      .min(1, 'No hay productos para pedir')
      .max(MAX_ORDENES, `Máximo ${MAX_ORDENES} órdenes a la vez`),
  })
  .strict();

export interface ResultadoOrdenSugerida {
  idAlmacen: number | null;
  almacen: string | null;
  productos: number;
  /** Productos que quedaron con precio 0 (sin precio en la fuente ni negociado). */
  sinPrecio: number;
  id: number | null;
  ref: string | null;
  error: string | null;
}

/**
 * Crear órdenes de compra desde la grilla de compras sugeridas (crearOrdenDesdeComprasPendientes):
 * una orden en borrador por almacén, para el proveedor elegido, con la cantidad y el precio
 * negociado de cada fila. El precio de cada línea lo decide el servidor: el negociado (con o sin
 * IVA según INTEGROS_COMPRAS_SUGERIDAS_NEG_CON_IVA) o, si no, el de la grilla (si la fuente es un
 * precio de proveedor, primero el registrado para ESE proveedor). Va neto, sin descuento de línea.
 * Cada orden se crea con OrdenesCompraEdicionService.crear (líneas como Dolibarr, totales, evento)
 * y queda en el historial de órdenes de integros en la misma transacción. Una orden que falla no
 * detiene las demás.
 *
 * Corrige integros: la fecha del historial se guarda en hora local (integros dejaba el
 * CURRENT_TIMESTAMP de MySQL, en UTC: cinco horas adelante en Colombia).
 */
@Injectable()
export class ComprasSugeridasOrdenesService {
  private readonly log = new Logger(ComprasSugeridasOrdenesService.name);

  constructor(
    private readonly sugeridas: ComprasSugeridasService,
    private readonly repositorio: ComprasSugeridasRepositorio,
    private readonly edicion: OrdenesCompraEdicionService,
    private readonly reloj: Reloj,
  ) {}

  async crearOrdenes(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<{ ordenes: ResultadoOrdenSugerida[] }> {
    if (!actor.admin && !tiene('fournisseur.commande.creer')) {
      throw new HttpException({ error: 'No tiene permiso para crear órdenes de compra.' }, 403);
    }
    const r = esquema.safeParse(entrada ?? {});
    if (!r.success) {
      throw new BadRequestException({ error: r.error.issues.map((i) => i.message).join('. ') });
    }
    const e = r.data;
    const ids = [...new Set(e.ordenes.flatMap((o) => o.lineas.map((l) => l.idProducto)))];
    const [{ precios, deProveedor, negociadoConIva }, tarifas, proveedor] = await Promise.all([
      this.sugeridas.preciosParaOrden(actor, ids),
      this.repositorio.tarifasProveedor(e.idProveedor, ids, actor.entity),
      this.repositorio.nombreProveedor(e.idProveedor),
    ]);
    const faltan = ids.filter((id) => !precios.has(id));
    if (faltan.length) {
      throw new BadRequestException({
        error: `Productos que no están en compras sugeridas: ${faltan.join(', ')}.`,
      });
    }

    const ordenes: ResultadoOrdenSugerida[] = [];
    for (const o of e.ordenes) {
      let almacen: { idAlmacen: number | null; etiqueta: string | null } = {
        idAlmacen: o.idAlmacen,
        etiqueta: null,
      };
      let sinPrecio = 0;
      try {
        almacen = await this.sugeridas.almacenDeOrden(actor, tiene, o.idAlmacen);
        const lineas = o.lineas.map((l) => {
          const fila = precios.get(l.idProducto)!;
          const tarifa = tarifas.get(l.idProducto);
          // IVA: el de la tarifa del proveedor; si no tiene, el de la fuente (corrige el (int) de
          // integros, que dejaba 5,5 % en 5 %).
          const iva = tarifa?.iva ?? fila.iva;
          if (l.precioNegociado !== null) {
            return {
              idProducto: l.idProducto,
              cantidad: l.cantidad,
              precio: l.precioNegociado,
              precioIncluyeIva: negociadoConIva,
              descuento: '0',
              iva,
            };
          }
          const deLaFuente = Decimal.desdeValorPhp(fila.precio);
          const precio =
            deProveedor && tarifa
              ? tarifa.precio
              : deLaFuente.mayorQue(Decimal.CERO)
                ? fila.precio
                : '0';
          if (!Decimal.desdeValorPhp(precio).mayorQue(Decimal.CERO)) sinPrecio++;
          return {
            idProducto: l.idProducto,
            cantidad: l.cantidad,
            precio: Decimal.desdeValorPhp(precio).redondear(8).toString(),
            descuento: '0',
            iva,
          };
        });
        const creada = await this.edicion.crear(
          actor,
          { idProveedor: e.idProveedor, idAlmacen: almacen.idAlmacen, lineas },
          tiene,
          (tx, orden) =>
            this.repositorio.registrarHistorial(tx, {
              idUsuario: actor.id,
              idProveedor: e.idProveedor,
              proveedor,
              idOrden: orden.id,
              ref: orden.ref,
              idAlmacen: almacen.idAlmacen,
              almacen: almacen.etiqueta,
              periodo: e.periodo,
              productos: lineas.length,
              entidad: actor.entity,
              ahora: formatearFechaHora(this.reloj.ahora()),
            }),
        );
        ordenes.push({
          idAlmacen: almacen.idAlmacen,
          almacen: almacen.etiqueta,
          productos: lineas.length,
          sinPrecio,
          id: creada.id,
          ref: creada.ref,
          error: null,
        });
      } catch (err) {
        // Las órdenes ya creadas quedan: se informa el error de esta y se sigue con las demás.
        let mensaje = 'No se pudo crear por un error interno.';
        if (err instanceof HttpException && err.getStatus() < 500) {
          mensaje = (err.getResponse() as { error?: string }).error ?? err.message;
        } else {
          this.log.error({ err }, 'Error creando una orden desde compras sugeridas');
        }
        ordenes.push({
          idAlmacen: almacen.idAlmacen,
          almacen: almacen.etiqueta,
          productos: o.lineas.length,
          sinPrecio: 0,
          id: null,
          ref: null,
          error: mensaje,
        });
      }
    }
    return { ordenes };
  }
}
