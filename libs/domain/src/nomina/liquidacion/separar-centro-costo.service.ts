import { Injectable } from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import {
  descripcionHistorial,
  resumenEmpleadosNeto,
  textoLogAccion,
} from './liquidacion-historial.reglas.js';
import { LiquidacionRepositorio } from './liquidacion.repositorio.js';
import { type PlanSeparacion, planSeparacion } from './separar-centro-costo.js';
import { SepararCentroCostoRepositorio } from './separar-centro-costo.repositorio.js';

export type PreviaSeparacion = Omit<PlanSeparacion, 'grupos'> & {
  status: 1;
  grupos: Array<Omit<PlanSeparacion['grupos'][number], 'filas'>>;
};

export interface ResultadoSeparacion {
  status: 0 | 1;
  puede: boolean;
  ref?: string | null;
  errores?: string[];
  grupos?: PreviaSeparacion['grupos'];
  creadas?: Array<{ id: number; ref: string; titulo: string; empleados: number; neto: string }>;
  msg?: string;
}

/** La revisión de la separación no pasó: sale de la transacción para deshacerla. */
class NoSepara extends Error {
  constructor(readonly plan: PlanSeparacion) {
    super('no separa');
  }
}

/**
 * Separar una liquidación "Todos" sin validar en una por centro de costo padre (separar-cc-previa y
 * separar-cc de custom/nomina): crea los encabezados copiando el original, MUEVE las filas sin
 * recalcularlas, recalcula los totales, borra el encabezado vacío y deja el historial ("separar" en
 * la original y "crear" en cada nueva). Todo en una transacción.
 */
@Injectable()
export class SepararCentroCostoService {
  constructor(
    private readonly repo: SepararCentroCostoRepositorio,
    private readonly liquidaciones: LiquidacionRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private async plan(ej: LegacyEjecutor, id: number, bloquear: boolean) {
    const l = id > 0 ? await this.repo.liquidacion(ej, id, bloquear) : null;
    if (id <= 0) {
      return {
        l,
        plan: { puede: false, errores: ['Liquidación inválida.'], ref: null, grupos: [] },
      };
    }
    const filas = l ? await this.repo.filas(ej, id) : [];
    const centros = l ? await this.repo.centros(ej) : [];
    const existentes = new Map<number, { ref: string; status: number }>();
    const p0 = planSeparacion({ liquidacion: l, filas, centros, existentes });
    if (l) {
      for (const g of p0.grupos) {
        const ex = await this.repo.existente(ej, id, l.inicio, l.fin, g.fk_cc);
        if (ex) existentes.set(g.fk_cc, ex);
      }
    }
    return {
      l,
      plan: existentes.size ? planSeparacion({ liquidacion: l, filas, centros, existentes }) : p0,
    };
  }

  /** separar-cc-previa: los grupos y los errores, sin cambiar nada. */
  async previa(id: number): Promise<PreviaSeparacion> {
    const { plan } = await this.plan(this.liquidaciones.ejecutorLectura(), id, false);
    return { status: 1, ...plan, grupos: plan.grupos.map(({ filas: _f, ...g }) => g) };
  }

  async separar(actor: UsuarioAutenticado, id: number): Promise<ResultadoSeparacion> {
    try {
      return await this.transacciones.ejecutar(async (tx) => {
        const { l, plan } = await this.plan(tx, id, true);
        if (!plan.puede || !l) throw new NoSepara(plan);
        const ahora = formatearFechaHora(this.reloj.ahora());
        const creadas: NonNullable<ResultadoSeparacion['creadas']> = [];
        for (const g of plan.grupos) {
          const nuevo = await this.repo.copiarEncabezado(tx, id, {
            ref: g.ref,
            idCentroCosto: g.fk_cc,
            idUsuario: actor.id,
            ahora,
          });
          await this.repo.moverFilas(tx, nuevo, g.filas);
          await this.liquidaciones.recalcularTotales(tx, nuevo);
          creadas.push({
            id: nuevo,
            ref: g.ref,
            titulo: g.titulo,
            empleados: g.empleados,
            neto: g.neto,
          });
        }
        await this.repo.borrarEncabezado(tx, id);
        const resumen = (c: (typeof creadas)[number]) =>
          resumenEmpleadosNeto(c.empleados, Decimal.desdeTexto(c.neto));
        const historial = async (accion: string, idLiq: number, ref: string, texto: string) => {
          const descripcion = descripcionHistorial(texto);
          await this.liquidaciones.registrarHistorial(tx, {
            ahora,
            idAutor: actor.id,
            accion,
            idLiquidacion: idLiq,
            ref,
            inicio: l.inicio,
            fin: l.fin,
            descripcion,
            textoLog: textoLogAccion(accion, ref, idLiq, descripcion),
          });
        };
        await historial(
          'separar',
          id,
          l.ref,
          `Separada por centro de costo en ${creadas.length} liquidación(es): ${creadas
            .map((c) => `${c.ref} (${c.titulo}: ${resumen(c)})`)
            .join('; ')}`,
        );
        for (const c of creadas) {
          await historial(
            'crear',
            c.id,
            c.ref,
            `Creada al separar ${l.ref} por centro de costo (${c.titulo}): ${resumen(c)}`,
          );
        }
        return {
          status: 1 as const,
          puede: true,
          creadas,
          msg: `Liquidación separada en ${creadas.length} por centro de costo.`,
        };
      });
    } catch (e) {
      if (e instanceof NoSepara) {
        return {
          status: 1,
          puede: false,
          ref: e.plan.ref,
          errores: e.plan.errores,
          grupos: e.plan.grupos.map(({ filas: _f, ...g }) => g),
        };
      }
      throw e;
    }
  }
}
