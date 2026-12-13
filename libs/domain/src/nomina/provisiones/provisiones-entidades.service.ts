import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Injectable } from '@nestjs/common';
import { entero, texto } from '../comun/valores.js';
import {
  cuentasEntidades,
  detalleDocumento,
  entidadesMes,
  entidadTexto,
  etiquetaMes,
  porPagar,
  TIPOS_ENTIDAD,
  type EntidadMes,
} from './pagos-entidades.js';
import { PagosEntidadesRepositorio } from './pagos-entidades.repositorio.js';
import { enteroPhp, flotante, mesPedido } from './provisiones-lectura.reglas.js';
import { ProvisionesRepositorio } from './provisiones.repositorio.js';
import { TABLAS_PROVISIONES } from './provisiones.sql.js';

/**
 * Pago a entidades (solo lectura): lo causado, pagado y pendiente por entidad del mes y el
 * consolidado del año.
 */
@Injectable()
export class ProvisionesEntidadesService {
  constructor(
    private readonly repo: ProvisionesRepositorio,
    private readonly pagos: PagosEntidadesRepositorio,
  ) {}

  // ─── Pago a entidades (lectura) ──────────────────────────────────────────

  /** Entidades del mes con lo causado, pagado y pendiente (entidadesMes); lo usa el pago. */
  async entidadesDelMes(anio: number, mes: number): Promise<EntidadMes[]> {
    const ss = (await this.repo.cuentasEntidadesSs(['EPS', 'AFP', 'ARL', 'CAJA'])).map((f) => ({
      code: texto(f.code) ?? '',
      cuenta: texto(f.cuenta_credito) ?? '',
    }));
    const { libranzas, cesantias } = await this.pagos.cuentasLibranzasYCesantias();
    const cuentas = cuentasEntidades(ss, libranzas, cesantias);
    const causado = (await this.pagos.causado(anio, mes, [...cuentas.keys()])).map((f) => ({
      fkSoc: entero(f.fk_tercero),
      cuenta: texto(f.numero_compte) ?? '',
      centroCostos: f.fk_centro_costos === null ? null : entero(f.fk_centro_costos),
      valor: flotante(f.valor),
    }));
    const pagado = (await this.pagos.pagado(anio, mes)).map((f) => ({
      fkSoc: entero(f.fk_soc),
      cuenta: texto(f.cuenta) ?? '',
      centroCostos: f.fk_centro_costos === null ? null : entero(f.fk_centro_costos),
      valor: flotante(f.valor),
    }));
    const socs = [...new Set([...causado, ...pagado].map((l) => l.fkSoc))];
    if (socs.length === 0) return [];
    const tiposPorTercero = new Map<number, string>();
    for (const f of await this.pagos.tiposPorTercero()) {
      tiposPorTercero.set(entero(f.valor), texto(f.code) ?? '');
    }
    const terceros = new Map(
      (await this.pagos.terceros(socs)).map((f) => [
        entero(f.rowid),
        { nombre: texto(f.nom) ?? '', nit: texto(f.siren) ?? '' },
      ]),
    );
    return entidadesMes({ cuentas, tiposPorTercero, causado, pagado, terceros });
  }

  /**
   * pagoEntidades/datos: entidades a las que la nómina del mes les debe (causado, pagado y
   * pendiente), los egresos hechos y los bancos para pagar.
   */
  async pagoEntidades(
    actor: UsuarioAutenticado,
    anio: unknown,
    mes: unknown,
    puedePagar: boolean,
  ): Promise<Record<string, unknown>> {
    const p = mesPedido(anio, mes);
    const disponible = (await this.repo.tablas([TABLAS_PROVISIONES.pagosEntidades])).has(
      TABLAS_PROVISIONES.pagosEntidades,
    );
    // Egresos y notas de cierre del mes, con los ajustes de cada uno (pagosMes)
    const pagos = (await this.pagos.pagosMes(p.anio, p.mes)).map((o) => {
      const esNota = entero(o.fk_nota) > 0;
      return {
        doc: esNota ? 'nota' : 'egreso',
        fk_egreso: entero(o.fk_egreso),
        fk_nota: entero(o.fk_nota),
        ref: texto(o.ref),
        fecha: texto(o.fecha) ?? '',
        anulado: entero(o.estado) === 20 ? 1 : 0,
        fk_soc: entero(o.fk_soc),
        nombre: texto(o.nom),
        tipo: texto(o.tipo),
        tipo_label: TIPOS_ENTIDAD[texto(o.tipo) ?? ''] ?? texto(o.tipo),
        valor: flotante(o.valor).redondear(2).toString(),
        banco: esNota ? 'Nota contable' : texto(o.banco),
        detalle: detalleDocumento(texto(o.conceptos) ?? '', texto(o.observacion)),
      };
    });
    return {
      status: 1,
      disponible: disponible ? 1 : 0,
      mes: etiquetaMes(p.anio, p.mes),
      refs_borrador: await this.pagos.borradoresMes(p.anio, p.mes),
      entidades: (await this.entidadesDelMes(p.anio, p.mes)).map(entidadTexto),
      pagos,
      bancos: (await this.pagos.bancos(actor.entity)).map((b) => ({
        id: entero(b.rowid),
        text: texto(b.label),
      })),
      puede_pagar: puedePagar ? 1 : 0,
    };
  }

  /** pagoEntidades/consolidado: por entidad, todos los meses del año (0 = todos los años). */
  async consolidado(anio: unknown, puedePagar: boolean): Promise<Record<string, unknown>> {
    const a = enteroPhp(anio);
    const meses = await this.pagos.mesesConMovimiento(a > 0 ? a : null);
    const datos: Array<{ anio: number; mes: number; entidades: EntidadMes[] }> = [];
    for (const [y, m] of meses)
      datos.push({ anio: y, mes: m, entidades: await this.entidadesDelMes(y, m) });
    const anios = [...new Set((await this.pagos.mesesConMovimiento(null)).map(([y]) => y))];
    const disponible = (await this.repo.tablas([TABLAS_PROVISIONES.pagosEntidades])).has(
      TABLAS_PROVISIONES.pagosEntidades,
    );
    return {
      status: 1,
      anio: a,
      anios,
      disponible: disponible ? 1 : 0,
      entidades: porPagar(datos).map((e) => ({
        ...e,
        causado: e.causado.toString(),
        pagado: e.pagado.toString(),
        pendiente: e.pendiente.toString(),
        meses: e.meses.map((m) => ({
          ...m,
          causado: m.causado.toString(),
          pagado: m.pagado.toString(),
          pendiente: m.pendiente.toString(),
        })),
      })),
      puede_pagar: puedePagar ? 1 : 0,
    };
  }
}
