import { Decimal } from '@erp/shared';
import { Injectable } from '@nestjs/common';
import { entero } from '../comun/valores.js';
import { PilaService } from '../pila/pila.service.js';
import { PagosEntidadesCuentasService } from './pagos-entidades-cuentas.service.js';
import { aEntero, CERO, mesLabel } from './pagos-entidades-peticion.reglas.js';
import {
  type EntidadMes,
  pesos,
  saldoPendiente,
  TIPOS_ENTIDAD,
  tratamientoPila,
} from './pagos-entidades.js';
import { PagosEntidadesRepositorio } from './pagos-entidades.repositorio.js';
import { ProvisionesService } from './provisiones.service.js';

/**
 * Propuesta de pago a entidades desde la planilla PILA del mes.
 */
@Injectable()
export class PagosEntidadesPilaService {
  constructor(
    private readonly cuentas: PagosEntidadesCuentasService,
    private readonly provisiones: ProvisionesService,
    private readonly pagos: PagosEntidadesRepositorio,
    private readonly pila: PilaService,
  ) {}

  /**
   * "Pagar según PILA" (propuestaPila): el valor de cada entidad en la planilla del mes frente a lo
   * pendiente y cómo se registraría la diferencia. La entidad de la planilla se lleva a su tercero
   * con c_nomina_configuracion_seguridad_social.valor.
   */
  async propuestaPila(cuerpo: unknown): Promise<Record<string, unknown>> {
    const c = (cuerpo ?? {}) as Record<string, unknown>;
    const texto = (v: unknown): string =>
      typeof v === 'string' || typeof v === 'number' ? String(v) : '';
    const anio = aEntero(texto(c.anio ?? c.year));
    const mes = aEntero(texto(c.mes ?? c.month));
    if (anio <= 0 || mes < 1 || mes > 12) return { status: 0, msg: 'Indica el año y el mes.' };
    const pila = await this.pila.generar(anio, mes);
    if (!pila.ok) {
      return { status: 0, msg: `No se pudo armar la planilla del mes: ${pila.avisos.join(' ')}` };
    }
    const avisos: string[] = [];
    if (pila.borrador)
      avisos.push('La planilla sale de nóminas sin validar: revisa antes de pagar.');
    const pe = pila.por_entidad ?? { entidades: [], sinEntidad: [], parafiscales: CERO };
    for (const s of pe.sinEntidad) {
      avisos.push(
        `La planilla tiene ${pesos(s.valor)} de ${s.code} de empleados sin entidad asignada: no se pueden pagar desde aquí.`,
      );
    }
    if (pe.parafiscales.mayorQue(CERO)) {
      avisos.push(
        `La planilla tiene ${pesos(pe.parafiscales)} de SENA e ICBF, que la nómina no causa: no se pagan desde aquí.`,
      );
    }
    const terceroDe = new Map(
      (await this.pagos.tercerosDeEntidades(pe.entidades.map((x) => x.id))).map((f) => [
        entero(f.rowid),
        entero(f.valor),
      ]),
    );
    const pilaSoc = new Map<number, Decimal>();
    for (const x of pe.entidades) {
      const soc = terceroDe.get(x.id) ?? 0;
      if (soc <= 0) {
        avisos.push(
          `${x.nombre} (${x.code}, ${pesos(x.valor)} en la planilla) no tiene tercero configurado en la configuración de seguridad social: no se puede pagar desde aquí.`,
        );
        continue;
      }
      pilaSoc.set(soc, (pilaSoc.get(soc) ?? CERO).sumar(x.valor));
    }

    const margen = await this.cuentas.margen();
    const conAjustes = await this.pagos.conAjustes();
    const ents = new Map<number, EntidadMes>();
    for (const e of await this.provisiones.entidadesDelMes(anio, mes)) {
      if (['EPS', 'AFP', 'ARL', 'CAJA'].includes(e.tipo)) ents.set(e.fk_soc, e);
    }
    const socs = [...new Set([...ents.keys(), ...pilaSoc.keys()])];
    const nombres = new Map(
      (await this.pagos.terceros(socs.filter((s) => !ents.has(s)))).map((f) => [
        entero(f.rowid),
        { nombre: texto(f.nom) ?? '', nit: texto(f.siren) ?? '' },
      ]),
    );
    const out: Array<Record<string, unknown> & { tipo: string; nombre: string }> = [];
    for (const soc of socs) {
      const e = ents.get(soc);
      const valPila = (pilaSoc.get(soc) ?? CERO).redondear(2);
      const pend = e ? saldoPendiente(e) : CERO;
      const n = nombres.get(soc);
      const base = e ?? {
        fk_soc: soc,
        nombre: n?.nombre ?? `Tercero ${soc}`,
        nit: n?.nit ?? '',
        tipo: 'OTRO',
        tipo_label: TIPOS_ENTIDAD.OTRO,
        causado: CERO,
        pagado: CERO,
      };
      const t = tratamientoPila({
        pila: valPila,
        causado: base.causado,
        pagado: base.pagado,
        pendiente: pend,
        margen,
      });
      const fila: Record<string, unknown> & { tipo: string; nombre: string } = {
        fk_soc: soc,
        nombre: base.nombre,
        nit: base.nit,
        tipo: base.tipo,
        tipo_label: base.tipo_label,
        causado: base.causado.toString(),
        pagado: base.pagado.toString(),
        pendiente: pend.toString(),
        pila: valPila.toString(),
        a_pagar: t.a_pagar.toString(),
        diferencia: t.diferencia.toString(),
        tratamiento: t.tratamiento,
      };
      if (t.tratamiento === 'concepto') {
        const meses = await this.cuentas.mesesPendientesEntidad(soc, anio, mes);
        fila.meses_correccion = meses;
        fila.opciones = await this.cuentas.opcionesExcedente(meses);
      }
      if ((t.tratamiento === 'ajuste' || t.tratamiento === 'concepto') && !conAjustes) {
        fila.bloqueo =
          'Falta reinicializar el módulo de Nómina para pagar por encima de lo causado.';
      }
      out.push(fila);
    }
    const orden = (tipo: string) => {
      const i = Object.keys(TIPOS_ENTIDAD).indexOf(tipo);
      return i < 0 ? 99 : i;
    };
    out.sort(
      (a, b) =>
        orden(a.tipo) - orden(b.tipo) || (a.nombre < b.nombre ? -1 : a.nombre > b.nombre ? 1 : 0),
    );
    return {
      status: 1,
      mes: mesLabel(anio, mes),
      margen: margen.toString(),
      config: await this.cuentas.configAjustes(),
      total_pila: [...pilaSoc.values()]
        .reduce((s, v) => s.sumar(v), CERO)
        .redondear(2)
        .toString(),
      entidades: out,
      avisos: [...new Set(avisos)],
    };
  }
}
