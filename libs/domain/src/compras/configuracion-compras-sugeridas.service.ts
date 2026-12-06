import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import type { TienePermisoCompras } from './alcance-compras.service.js';
import {
  ComprasSugeridasRepositorio,
  FUENTES_PRECIO_COMPRA,
  type FuentePrecioCompra,
} from './compras-sugeridas.repositorio.js';
import { FUENTES } from './compras-sugeridas.service.js';

const esquema = z
  .object({
    fuente: z.enum(FUENTES_PRECIO_COMPRA, { error: 'Opción de precio no válida.' }).optional(),
    negociadoConIva: z.boolean().optional(),
  })
  .strict()
  .refine((e) => e.fuente !== undefined || e.negociadoConIva !== undefined, {
    message: 'No hay nada que guardar.',
  });

/**
 * Configuración de la grilla de Compras sugeridas (integros api_compraspendientes
 * savePrecioCompraConfig y savePrecioNegConfig): la fuente del precio de compra
 * (INTEGROS_COMPRAS_SUGERIDAS_PRECIO) y si el precio negociado se escribe con IVA
 * (INTEGROS_COMPRAS_SUGERIDAS_NEG_CON_IVA), para todos los usuarios de la empresa, con la auditoría
 * compras_sugeridas_config (pestaña precio). Permiso: crear órdenes de compra o administrador.
 */
@Injectable()
export class ConfiguracionComprasSugeridasService {
  constructor(
    private readonly repositorio: ComprasSugeridasRepositorio,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  async guardar(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<{ fuente: FuentePrecioCompra; negociadoConIva: boolean }> {
    if (!actor.admin && !tiene('fournisseur.commande.creer') && !tiene('supplier_order.creer')) {
      throw new ForbiddenException({ error: 'No tienes permiso para cambiar esta configuración.' });
    }
    const r = esquema.safeParse(entrada ?? {});
    if (!r.success) {
      throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos inválidos.' });
    }
    const e = r.data;
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const antes = await this.foto(tx, actor.entity);
      if (e.fuente !== undefined) {
        await this.constantes.guardar(
          tx,
          'INTEGROS_COMPRAS_SUGERIDAS_PRECIO',
          e.fuente,
          actor.entity,
        );
      }
      if (e.negociadoConIva !== undefined) {
        await this.constantes.guardar(
          tx,
          'INTEGROS_COMPRAS_SUGERIDAS_NEG_CON_IVA',
          e.negociadoConIva ? '1' : '0',
          actor.entity,
        );
      }
      const despues = await this.foto(tx, actor.entity);
      const cambios = (['precio_compra', 'precio_neg_con_iva'] as const)
        .filter((k) => antes.campos[k].valor !== despues.campos[k].valor)
        .map((k) => ({
          campo: k,
          etiqueta: despues.campos[k].etiqueta,
          antes: antes.campos[k].valor,
          despues: despues.campos[k].valor,
        }));
      if (cambios.length > 0) {
        await this.repositorio.auditoriaConfiguracion(tx, {
          entidad: actor.entity,
          idUsuario: actor.id,
          ahora,
          cambios,
        });
      }
      return {
        fuente: despues.fuente,
        negociadoConIva: despues.campos.precio_neg_con_iva.valor === 'Sí',
      };
    });
  }

  /** integrosConfigVariosFotoComprasConfig, pestaña precio. */
  private async foto(tx: Parameters<ConstantesService['guardar']>[0], entidad: number) {
    const v = await this.repositorio.constantesEntidad(tx, entidad, [
      'INTEGROS_COMPRAS_SUGERIDAS_PRECIO',
      'INTEGROS_COMPRAS_SUGERIDAS_NEG_CON_IVA',
    ]);
    const f = v.get('INTEGROS_COMPRAS_SUGERIDAS_PRECIO') ?? '';
    const fuente = (FUENTES_PRECIO_COMPRA as readonly string[]).includes(f)
      ? (f as FuentePrecioCompra)
      : 'pmp';
    return {
      fuente,
      campos: {
        precio_compra: { etiqueta: 'Precio de compra', valor: FUENTES[fuente].etiqueta },
        precio_neg_con_iva: {
          etiqueta: 'Precio negociado con IVA incluido',
          valor: v.get('INTEGROS_COMPRAS_SUGERIDAS_NEG_CON_IVA') === '1' ? 'Sí' : 'No',
        },
      },
    };
  }
}
