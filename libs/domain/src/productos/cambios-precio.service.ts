import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado, validarConsulta } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { z } from 'zod';
import {
  CAMPOS_CAMBIO_PRECIO,
  type CambioPrecioFila,
  type CambioPrecioParaEditar,
  CambiosPrecioRepositorio,
} from './cambios-precio.repositorio.js';
import { FichaProductoService } from './ficha-producto.service.js';

const DECIMAL = /^\d{1,15}(\.\d{1,8})?$/;
const decimal = (nombre: string) =>
  z
    .string()
    .trim()
    .transform((v) => v.replace(',', '.'))
    .refine((v) => DECIMAL.test(v), `${nombre}: número no válido`);

const esquemaConfirmar = z
  .object({
    precioVenta: decimal('Precio de venta')
      .refine((v) => Number(v) > 0, 'El precio debe ser mayor que 0')
      .nullish()
      .transform((v) => v ?? null),
    precioMinimo: decimal('Precio mínimo')
      .nullish()
      .transform((v) => v ?? null),
    margen: decimal('Margen')
      .nullish()
      .transform((v) => v ?? null),
  })
  .strict();

const esquemaEtiquetado = z.object({ etiquetado: z.boolean() }).strict();

/** Estados de integros que se pueden confirmar o descartar: 1 por confirmar, 2 en edición. */
const VIGENTE = new Set([1, 2]);

/**
 * Cambios de precio (pantalla Precios del módulo Precios de integros, conf_precios.php): las
 * propuestas de precio de venta que deja la validación de una compra cuando varió el costo y los
 * cambios manuales, para confirmarlos (con el precio propuesto o uno corregido), descartarlos y
 * llevar el etiquetado. Confirmar fija el precio como la pestaña Precios del producto (redondeo,
 * historial de Dolibarr, auditoría, tienda en línea, aviso a los POS) y deja la fila confirmada.
 *
 * Corrige integros: getPriceConfigList, confirmPriceUpdate, discardPriceUpdate y updateTagState no
 * revisaban permisos (el controlador exige ver productos para listar y crear productos para
 * cambiar) ni la empresa de la fila; se podía confirmar o descartar una fila ya confirmada o
 * descartada (otra pestaña, doble clic) y aplicar dos veces el precio. Un precio ≤ 0 se rechaza en
 * el servidor (integros solo lo revisaba en el navegador).
 *
 * Sin portar (se pide hacerlo en integros): filas con impuestos especiales editados en el editor de
 * integros, varios niveles de precio y precio por almacén (los rechaza aplicarPrecio).
 */
@Injectable()
export class CambiosPrecioService {
  constructor(
    private readonly repositorio: CambiosPrecioRepositorio,
    private readonly fichas: FichaProductoService,
    private readonly transacciones: TransaccionesLegado,
  ) {}

  async consultar(
    actor: UsuarioAutenticado,
    entrada: unknown,
  ): Promise<{
    filas: CambioPrecioFila[];
    total: number;
    tipoMargen: 'utilidad' | 'rentabilidad';
    /** Motivo si aquí no se pueden confirmar (varios niveles de precio, precio por almacén). */
    noSoportado: string | null;
  }> {
    const [r, reglas] = await Promise.all([
      this.repositorio.consultar(validarConsulta(CAMPOS_CAMBIO_PRECIO, entrada), actor.entity),
      this.fichas.reglasPrecio(),
    ]);
    return { ...r, tipoMargen: reglas.tipoMargen, noSoportado: reglas.noSoportado };
  }

  private async vigente(
    actor: UsuarioAutenticado,
    e: Parameters<CambiosPrecioRepositorio['paraEditar']>[0],
    id: number,
  ): Promise<CambioPrecioParaEditar> {
    const c = await this.repositorio.paraEditar(e, id, actor.entity);
    if (!c) throw new NotFoundException({ error: 'El cambio de precio no existe.' });
    if (!VIGENTE.has(c.estado)) {
      throw new ConflictException({
        error:
          c.estado === 3
            ? 'Este cambio de precio ya fue confirmado.'
            : 'Este cambio de precio fue descartado.',
      });
    }
    return c;
  }

  async confirmar(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
  ): Promise<{ id: number; precio: string; minimo: string; cambio: boolean }> {
    const r = esquemaConfirmar.safeParse(entrada ?? {});
    if (!r.success) {
      throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos no válidos' });
    }
    // Lectura previa (sin bloquear) para saber qué producto bloquear primero, como cambiarPrecio.
    const previa = await this.transacciones.ejecutar((tx) => this.vigente(actor, tx, id));
    if (previa.impuestosExtra) {
      throw new ConflictException({
        error: 'Este cambio trae impuestos especiales editados: confírmelo en integros.',
      });
    }
    const precio = r.data.precioVenta ?? previa.precioVenta;
    if (!(Number(precio) > 0)) {
      throw new BadRequestException({ error: 'El precio propuesto no es válido: corríjalo.' });
    }
    const minimoPropuesto =
      r.data.precioMinimo ??
      (r.data.precioVenta === null &&
      previa.precioMinimo !== null &&
      Number(previa.precioMinimo) > 0
        ? previa.precioMinimo
        : null);
    let final = { precio, minimo: precio };
    const { cambio } = await this.fichas.aplicarPrecio(
      actor,
      previa.idProducto,
      { precioVenta: precio, precioMinimo: minimoPropuesto, margen: r.data.margen },
      {
        historial: false,
        minimoActual: true,
        pantalla: 'Cambios de precio (aplicación web)',
        antes: async (tx) => {
          const c = await this.vigente(actor, tx, id);
          if (c.idProducto !== previa.idProducto) {
            throw new ConflictException({ error: 'El cambio de precio cambió: vuelva a cargar.' });
          }
        },
        despues: async (tx, p, m) => {
          final = { precio: p, minimo: m };
          await this.repositorio.confirmar(tx, id, p, m);
        },
      },
    );
    return { id, ...final, cambio };
  }

  async descartar(actor: UsuarioAutenticado, id: number): Promise<{ id: number }> {
    await this.transacciones.ejecutar(async (tx) => {
      await this.vigente(actor, tx, id);
      await this.repositorio.descartar(tx, id);
    });
    return { id };
  }

  async etiquetado(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
  ): Promise<{ id: number; etiquetado: boolean }> {
    const r = esquemaEtiquetado.safeParse(entrada);
    if (!r.success) throw new BadRequestException({ error: 'Datos no válidos' });
    await this.transacciones.ejecutar(async (tx) => {
      await this.vigente(actor, tx, id);
      await this.repositorio.etiquetado(tx, id, r.data.etiquetado);
    });
    return { id, etiquetado: r.data.etiquetado };
  }
}
