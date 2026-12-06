import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import type { TienePermisoCompras } from './alcance-compras.service.js';
import { ComprasSugeridasRepositorio } from './compras-sugeridas.repositorio.js';

/** Códigos de integros (informes_proveedor_formula.formula) y su factor sobre la rotación mensual. */
export const FORMULAS_PEDIDO = [
  {
    codigo: 'x30',
    etiqueta: 'Mensual: pedir 1 mes de rotación',
    etiquetaIntegros: 'Mensual (×1)',
    factor: '1',
  },
  {
    codigo: 'x1.5',
    etiqueta: 'Mes y medio: 1,5 meses de rotación',
    etiquetaIntegros: 'Quincenal (×1.5)',
    factor: '1.5',
  },
  {
    codigo: '/4x3',
    etiqueta: '3 semanas: 0,75 meses de rotación',
    etiquetaIntegros: 'Semanal (×3 sem)',
    factor: '0.75',
  },
  {
    codigo: '/4x2.5',
    etiqueta: '2,5 semanas: 0,625 meses de rotación',
    etiquetaIntegros: 'Semanal (×2.5 sem)',
    factor: '0.625',
  },
] as const;
const CODIGOS = FORMULAS_PEDIDO.map((f) => f.codigo) as string[];
/** integrosConfigVariosFormulas: lo que muestra la auditoría (la comparte con integros). */
const ETIQUETA_INTEGROS = new Map<string, string>([
  ['', 'Sin configurar'],
  ...FORMULAS_PEDIDO.map((f) => [f.codigo, f.etiquetaIntegros] as [string, string]),
]);

const esquema = z
  .object({
    proveedores: z
      .array(z.number().int().positive())
      .min(1, 'Elija al menos un proveedor')
      .max(500, 'Máximo 500 proveedores a la vez'),
    /** '' o null: "Sin configurar" (se borra). */
    formula: z
      .string()
      .nullish()
      .transform((v) => (v ?? '').trim())
      .refine((v) => v === '' || CODIGOS.includes(v), 'Fórmula no válida.'),
  })
  .strict();

export interface ProveedorFormula {
  id: number;
  nombre: string;
  codigo: string | null;
  formula: string;
  productos: number;
}

/**
 * Fórmulas de pedido por proveedor de Compras sugeridas (integros api_compraspendientes getFormulas
 * y saveFormula, pestaña "Fórmulas"): la sugerencia de los productos cuyo mejor precio es de ese
 * proveedor pasa a ser la rotación mensual × el factor menos lo que hay y lo que viene (el cálculo
 * ya está en ComprasSugeridasRepositorio). Se guarda una o varias a la vez (aplicar a los elegidos),
 * con una fila de auditoría compras_sugeridas_config (pestaña formulas) por proveedor, como integros.
 *
 * Corrige integros: guardar exige el permiso de crear órdenes de compra (integros no revisaba
 * permisos), el proveedor debe ser de la empresa y estar marcado como proveedor, y el listado es solo
 * de la empresa.
 */
@Injectable()
export class FormulasComprasSugeridasService {
  constructor(
    private readonly repositorio: ComprasSugeridasRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  puedeEditar(actor: UsuarioAutenticado, tiene: TienePermisoCompras): boolean {
    return actor.admin || tiene('fournisseur.commande.creer') || tiene('supplier_order.creer');
  }

  async listar(
    actor: UsuarioAutenticado,
    q: unknown,
  ): Promise<{ formulas: typeof FORMULAS_PEDIDO; proveedores: ProveedorFormula[] }> {
    const texto = typeof q === 'string' ? q.trim().slice(0, 100) : '';
    return {
      formulas: FORMULAS_PEDIDO,
      proveedores: await this.repositorio.proveedoresConFormula(actor.entity, texto),
    };
  }

  async guardar(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<{ guardados: number }> {
    if (!this.puedeEditar(actor, tiene)) {
      throw new ForbiddenException({ error: 'No tienes permiso para cambiar esta configuración.' });
    }
    const r = esquema.safeParse(entrada ?? {});
    if (!r.success) {
      throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos inválidos.' });
    }
    const ids = [...new Set(r.data.proveedores)];
    const formula = r.data.formula;
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const proveedores = await this.repositorio.proveedoresParaFormula(tx, ids, actor.entity);
      const porId = new Map(proveedores.map((p) => [p.id, p]));
      const faltan = ids.filter((id) => !porId.get(id)?.proveedor);
      if (faltan.length > 0) {
        throw new ConflictException({
          error: `El tercero #${faltan[0]} no existe o no es un proveedor.`,
        });
      }
      let guardados = 0;
      for (const id of ids) {
        const p = porId.get(id)!;
        if (p.formula === formula) continue;
        await this.repositorio.guardarFormula(tx, id, formula);
        await this.repositorio.auditoriaConfiguracion(tx, {
          entidad: actor.entity,
          idUsuario: actor.id,
          ahora,
          pestana: 'formulas',
          cambios: [
            {
              campo: `formula_${id}`,
              etiqueta: `Fórmula de pedido: ${p.nombre}`,
              antes: ETIQUETA_INTEGROS.get(p.formula) ?? p.formula,
              despues: ETIQUETA_INTEGROS.get(formula) ?? formula,
            },
          ],
        });
        guardados++;
      }
      return { guardados };
    });
  }
}
