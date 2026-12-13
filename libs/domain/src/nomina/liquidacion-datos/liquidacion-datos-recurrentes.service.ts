import { Decimal } from '@erp/shared';
import { BadRequestException, Injectable } from '@nestjs/common';
import { BaseNominaRepositorio } from '../comun/base-nomina.repositorio.js';
import { motivoViatico } from '../comun/deducciones-externas.js';
import { fechaPeriodoIso } from '../comun/fechas.js';
import { entero } from '../comun/valores.js';
import { d, type Objeto } from './liquidacion-datos.reglas.js';
import {
  type DeduccionCatalogo,
  LiquidacionDatosRepositorio,
} from './liquidacion-datos.repositorio.js';

/**
 * Bonos y deducciones recurrentes vigentes en el período de la liquidación.
 */
@Injectable()
export class LiquidacionDatosRecurrentesService {
  constructor(
    private readonly repo: LiquidacionDatosRepositorio,
    private readonly base: BaseNominaRepositorio,
  ) {}

  // ── Bonos y deducciones recurrentes ──────────────────────────────────────

  /**
   * Bonos y deducciones recurrentes vigentes en el período (recurrentes-periodo). Body:
   * { fk_users: number[], inicioPeriodo, finPeriodo } en dd/mm/yyyy.
   */
  async recurrentesPeriodo(cuerpo: unknown) {
    const b = (cuerpo ?? {}) as Objeto;
    const inicio = fechaPeriodoIso(b.inicioPeriodo);
    const fin = fechaPeriodoIso(b.finPeriodo);
    if (!inicio && !fin) {
      throw new BadRequestException({
        error: 'Período inválido: se esperan inicioPeriodo y finPeriodo en dd/mm/yyyy',
      });
    }
    const crudos = Array.isArray(b.fk_users) ? (b.fk_users as unknown[]) : [];
    const ids = [...new Set(crudos.map((v) => entero(v)).filter((v) => v > 0))];
    return this.recurrentesDe(ids, inicio ?? fin ?? '', fin ?? inicio ?? '');
  }

  async recurrentesDe(ids: number[], inicio: string, fin: string) {
    if (ids.length === 0) return {};
    const [a, b] = inicio <= fin ? [inicio, fin] : [fin, inicio];
    const [bonos, asignadas, catalogo, conAsignacion] = await Promise.all([
      this.repo.bonosVigentes(ids, a, b),
      this.repo.deduccionesAsignadas(ids, a, b),
      this.repo.deduccionesCatalogo(ids),
      this.repo.conceptosConAsignacion(ids),
    ]);
    const viaticos = await this.base.deduccionesDeViaticos(asignadas.map((x) => x.id));

    interface Ded extends Objeto {
      valueSet: Decimal;
    }
    const porUsuario = new Map<number, { deds: Map<number, Ded>; suma: Decimal }>();
    const de = (u: number) => {
      let r = porUsuario.get(u);
      if (!r) porUsuario.set(u, (r = { deds: new Map(), suma: Decimal.CERO }));
      return r;
    };
    const entrada = (c: DeduccionCatalogo, valor: string | null): Ded => ({
      rowid: c.id,
      global: c.global,
      fk_user: c.idUsuarioCatalogo,
      label: c.etiqueta,
      cuenta_contable: c.cuenta ?? '',
      value: c.valor,
      valueSet: d(valor),
      fecha_inicio: null,
      fecha_fin: null,
    });
    // 1. Asignadas al empleado con vigencia en el período (dos vigencias se suman)
    for (const x of asignadas) {
      const r = de(x.idUsuario);
      const valor = x.valorAsignado ?? x.valor;
      r.suma = r.suma.sumar(d(valor));
      const ya = r.deds.get(x.id);
      if (ya) {
        ya.valueSet = ya.valueSet.sumar(d(valor));
        continue;
      }
      const ref = viaticos.get(x.id);
      r.deds.set(x.id, {
        ...entrada(x, valor),
        fecha_inicio: x.desde,
        fecha_fin: x.hasta,
        bloqueo: ref ? motivoViatico(ref) : '',
      });
    }
    for (const u of ids) {
      const r = de(u);
      // 2. Globales del catálogo, si el empleado no tiene una asignación propia
      for (const c of catalogo.globales) {
        if (conAsignacion.has(`${u}|${c.id}`)) continue;
        r.deds.set(c.id, entrada(c, c.valor));
        r.suma = r.suma.sumar(d(c.valor));
      }
      // 3. Antiguas con fk_user en el catálogo
      for (const c of catalogo.antiguas) {
        if (c.idUsuario !== u || conAsignacion.has(`${u}|${c.id}`) || r.deds.has(c.id)) continue;
        r.deds.set(c.id, entrada(c, c.valor));
        r.suma = r.suma.sumar(d(c.valor));
      }
    }
    const cuentas = await this.repo.nombresCuentas(
      [...porUsuario.values()].flatMap((r) =>
        [...r.deds.values()].map((x) => String(x.cuenta_contable)),
      ),
    );

    const out: Record<
      number,
      {
        bonosRecurrentes: string;
        bonosRecurrentesJson: Record<number, Objeto>;
        deduccionesRecurrentes: string;
        deduccionesRecurrentesJson: Record<number, Objeto>;
      }
    > = {};
    for (const u of ids) {
      const lista: Record<number, Objeto & { valor: Decimal }> = {};
      let sumaBonos = Decimal.CERO;
      for (const x of bonos.filter((y) => y.idUsuario === u)) {
        sumaBonos = sumaBonos.sumar(x.valor);
        const ya = lista[x.id];
        if (ya) ya.valor = ya.valor.sumar(x.valor);
        else
          lista[x.id] = {
            rowid: x.id,
            label: x.etiqueta,
            valor: x.valor,
            cuenta_contable: x.cuenta ?? '',
          };
      }
      const bonosJson: Record<number, Objeto> = {};
      for (const [k, v] of Object.entries(lista)) {
        const { valor, ...resto } = v;
        bonosJson[Number(k)] = {
          rowid: resto.rowid,
          label: resto.label,
          value: valor.toString(),
          valueSet: valor.toString(),
          cuenta_contable: resto.cuenta_contable,
        };
      }
      const r = porUsuario.get(u);
      const dedsJson: Record<number, Objeto> = {};
      for (const [id, x] of r?.deds ?? []) {
        dedsJson[id] = {
          ...x,
          valueSet: x.valueSet.toString(),
          cuenta_nombre: cuentas.get(String(x.cuenta_contable)) ?? '',
        };
      }
      out[u] = {
        bonosRecurrentes: sumaBonos.toString(),
        bonosRecurrentesJson: bonosJson,
        deduccionesRecurrentes: (r?.suma ?? Decimal.CERO).toString(),
        deduccionesRecurrentesJson: dedsJson,
      };
    }
    return out;
  }
}
