import { Decimal } from '@erp/shared';
import { Injectable } from '@nestjs/common';
import { entero, texto } from '../comun/valores.js';
import { d, type Fila, type Objeto, s } from './liquidacion-datos.reglas.js';
import { type FilaBorrador, LiquidacionDatosRepositorio } from './liquidacion-datos.repositorio.js';

/**
 * Liquidación guardada (borrador): los valores de cada empleado para volver a abrirla en el
 * liquidador.
 */
@Injectable()
export class LiquidacionDatosBorradorService {
  constructor(private readonly repo: LiquidacionDatosRepositorio) {}

  // ── Liquidación guardada ─────────────────────────────────────────────────

  /**
   * Valores guardados por empleado en una liquidación (liquidacion-borrador): horas extra, bono y
   * deducción ocasional con su detalle, devengos, sanciones y anticipos, horas por día, días
   * quitados a mano y, si está validada, la libranza que se descontó. Con idUsuario, solo ese.
   */
  async borrador(idLiquidacion: number, idUsuario: number | null) {
    const out: Record<number, Objeto> = {};
    if (idLiquidacion <= 0) return out;
    const filas = await this.repo.borrador(
      idLiquidacion,
      idUsuario && idUsuario > 0 ? idUsuario : null,
    );
    const idsNomina = filas.map((f) => entero(f.fk_nomina));
    const validadas = filas
      .filter((f) => entero(f.status_liquidacion) === 2)
      .map((f) => entero(f.fk_nomina));
    const [conceptos, horas, libranzas] = await Promise.all([
      this.repo.conceptosLiquidacion(idsNomina),
      this.repo.horasDia(idsNomina),
      this.repo.libranzasDescontadas(validadas),
    ]);
    const ocasionales = conceptos.filter(
      (c) => ['deduccion', 'bono'].includes(texto(c.tipo) ?? '') && c.fk_concepto === null,
    );
    const nombres = await this.repo.nombresCuentas(
      ocasionales.map((c) => texto(c.cuenta_contable) ?? ''),
    );
    for (const f of filas) {
      const id = entero(f.fk_nomina);
      out[entero(f.fk_user)] = this.valoresBorrador(f, {
        ocasionales: ocasionales.filter((c) => entero(c.fk_nomina) === id),
        nombres,
        ajuste:
          conceptos
            .filter(
              (c) =>
                entero(c.fk_nomina) === id &&
                texto(c.tipo) === 'ajuste_dia' &&
                d(c.valor).mayorQue(Decimal.CERO),
            )
            .pop() ?? null,
        horas: horas.filter((h) => entero(h.fk_nomina) === id),
        libranzas: validadas.includes(id)
          ? libranzas.filter((l) => entero(l.fk_nomina) === id)
          : null,
      });
    }
    return out;
  }

  private valoresBorrador(
    f: FilaBorrador,
    x: {
      ocasionales: Fila[];
      nombres: Map<string, string>;
      ajuste: Fila | null;
      horas: Fila[];
      libranzas: Fila[] | null;
    },
  ): Objeto {
    const detalle = (tipo: string) =>
      x.ocasionales
        .filter((c) => texto(c.tipo) === tipo)
        .map((c) => {
          const cuenta = texto(c.cuenta_contable) ?? '';
          return {
            concepto: texto(c.concepto),
            valor: s(c.valor),
            cuenta,
            cuentaNombre: cuenta === '' ? '' : (x.nombres.get(cuenta) ?? ''),
          };
        });
    // j/n/Y del período, para aplicar el ajuste solo en ese período
    const jnY = (v: unknown) => {
      const t = texto(v);
      if (!t || !/^\d{4}-\d{2}-\d{2}$/.test(t)) return '';
      return `${Number(t.slice(8, 10))}/${Number(t.slice(5, 7))}/${t.slice(0, 4)}`;
    };
    const r: Objeto = {
      salary: s(f.basico),
      diurna: s(f.no_horas_extras_diurnas),
      diurnaTotal: s(f.horas_extras_diurnas),
      nocturna: s(f.no_horas_nocturnas),
      nocturnaTotal: s(f.horas_nocturnas),
      dominical: s(f.no_horas_festivas),
      dominicalTotal: s(f.horas_festivas),
      dominicalNocturna: s(f.no_horas_festivas_nocturnas),
      dominicalNocturnaTotal: s(f.horas_festivas_nocturnas),
      extraNocturna: s(f.no_horas_extras_nocturnas),
      extraNocturnaTotal: s(f.horas_extras_nocturnas),
      dominicalExtra: s(f.no_horas_extras_festivas),
      dominicalExtraTotal: s(f.horas_extras_festivas),
      dominicalExtraNocturna: s(f.no_horas_extras_festivas_nocturnas),
      dominicalExtraNocturnaTotal: s(f.horas_extras_festivas_nocturnas),
      deduccionOcasional: s(f.deduccion_ocasional),
      bonoOcasional: s(f.bono_ocasional),
      anticipos: s(f.anticipos),
      helpPay: s(f.auxilios_s),
      helpPayNs: s(f.auxilios_ns),
      dotacion: s(f.dotacion),
      apoyo_sostenimiento: s(f.apoyo_sostenimiento),
      teletrabajo: s(f.teletrabajo),
      bonificacion: s(f.bonificacion),
      indemnizacion: s(f.indemnizacion),
      reintegro: s(f.reintegro),
      viaticos: s(f.viaticos),
      viaticosNs: s(f.viaticos_ns),
      sancionPublica: s(f.sancion_publica),
      sancionPrivada: s(f.sancion_privada),
      anticiposNegativos: s(f.anticipos_negativos),
      deduccionesOcasionalesJson: detalle('deduccion'),
      bonosOcasionalesJson: detalle('bono'),
      heDetalle: x.horas.map((h) => ({
        fecha: texto(h.fecha),
        horas: s(h.horas),
        tipo: texto(h.tipo),
      })),
      ajusteDias: x.ajuste
        ? {
            dias: s(x.ajuste.valor),
            motivo: texto(x.ajuste.concepto),
            periodo: `${jnY(f.periodo_inicio)}|${jnY(f.periodo_fin)}`,
          }
        : null,
    };
    if (x.libranzas) {
      const l: Objeto = {};
      let suma = Decimal.CERO;
      x.libranzas.forEach((o, i) => {
        suma = suma.sumar(d(o.valor));
        l[String(i)] = {
          rowid: entero(o.rowid),
          descripcion: texto(o.descripcion),
          cuotas: texto(o.cuotas),
          valor: s(o.valor),
        };
      });
      l.suma = suma.toString();
      r.libranza = l;
    }
    return r;
  }
}
