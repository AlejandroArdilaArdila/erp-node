import { Decimal } from '@erp/shared';

/**
 * Retenciones de una factura de proveedor: calcularRetencionesFactura de integros
 * (custom/integros/lib/productos.lib.php) para una factura estándar de compra, con los datos ya
 * leídos de la base. Devuelve lo que integros escribe: por línea (retefuente, reteIVA y reteICA
 * con su cuenta, concepto o actividad) y en la cabecera (los tres totales, la tarifa de ciudad del
 * ReteICA y el total con IVA neto de retenciones), o el primer error que integros daría.
 *
 * Qué retenciones se calculan sale de las plantillas contables de los productos: un grupo de cuenta
 * 11 (retefuente), 9 (reteICA) o 10 (reteIVA) en la plantilla de algún producto, para el tipo de
 * documento y la clasificación tributaria del proveedor, sin las exclusiones de grupo. Además el
 * proveedor debe tener marcado su "Aplica …".
 *
 * Corrige integros: el reteIVA y el reteICA de la cabecera se redondean a centavos, como los de las
 * líneas y la retefuente (integros los guardaba con todos los decimales del cálculo y el total de
 * la factura quedaba con fracciones de centavo).
 */

export type Grupo = 9 | 10 | 11;

export interface LineaRetenciones {
  id: number;
  idProducto: number | null;
  totalSinIva: string;
  totalIva: string;
  totalConIva: string;
  /** Línea regalo del cargue XML (es_regalo): no suma a la base de retefuente. */
  regalo: boolean;
}

/** Tarifa de retefuente de un producto (getRetencionProducto). */
export type TarifaRetefuente =
  | { tipo: 'ok'; cuenta: string; porcentaje: string; base: string }
  /** Modo "producto" sin base o tarifa en el producto: la línea no retiene. */
  | { tipo: 'no-aplica' }
  | { tipo: 'error'; mensaje: string };

export type Resultado<T> = { ok: true; valor: T } | { ok: false; mensaje: string };

export interface EntradaRetenciones {
  /** PRECIOS_SIN_DECIMALES: las retenciones en pesos enteros. */
  sinDecimales: boolean;
  totalSinIva: string;
  totalIva: string;
  lineas: LineaRetenciones[];
  /** Grupos con retención en orden de aparición, con los productos que los tienen. */
  grupos: Array<{ grupo: Grupo; productos: Set<number> }>;
  /** "Aplica retefuente / reteICA / reteIVA" del proveedor. */
  aplica: { retefuente: boolean; reteica: boolean; reteiva: boolean };
  /** Tarifa de retefuente de cada producto con el grupo 11. */
  retefuente: Map<number, TarifaRetefuente>;
  /** Concepto de reteIVA del proveedor (null: no tiene; no se calcula). */
  reteiva: Resultado<{ id: number; porcentaje: string; base: string }> | null;
  reteica: EntradaReteica;
  /**
   * Nota crédito (tipo de documento 5). Con factura de origen, cada retención se practica si la
   * factura la practicó (validarRetenciones: su valor > 0); sin origen, si el valor absoluto llega a
   * la base mínima.
   */
  notaCredito?: { origen: { retefuente: boolean; reteiva: boolean; reteica: boolean } | null };
}

export interface EntradaReteica {
  /** MAIN_INFO_SOCIETE_TOWN_ID (≤ 0: sin ciudad). */
  ciudadEmpresa: number;
  /** societe.town del proveedor (rowid de c_ciudades_fe; ≤ 0: sin ciudad). */
  ciudadTercero: number;
  /** INTEGROS_RETEICA_OMITIR_MISMA_CIUDAD. */
  omitirMismaCiudad: boolean;
  /** Tarifa de la actividad del CIIU aplicado (getRetencionIcaTercero). */
  actividad: Resultado<{ id: number; tarifa: string; base: string }>;
  /** Tarifa de la ciudad del proveedor (reteica_ciudad_tercero), si tiene. */
  ciudad: Resultado<{ id: number; tarifa: string; base: string | null }> | null;
}

export interface RetencionLinea {
  retefuente: string;
  cuentaRetefuente: string | null;
  reteiva: string;
  conceptoReteiva: number | null;
  ica: string;
  actividadIca: number | null;
}

export interface SalidaRetenciones {
  lineas: Map<number, RetencionLinea>;
  cabecera: {
    retefuente: string;
    reteiva: string;
    reteica: string;
    /** Fila de c_reteica_ciudad con la que se liquidó (undefined: el reteICA no se calculó). */
    reteicaCiudad: number | null | undefined;
  };
  /** Total con IVA de la factura: suma de las líneas menos las retenciones. */
  totalConIva: string;
  /** Grupos que se calcularon (escriben su total en la cabecera, aunque sea 0). */
  calculados: Set<Grupo>;
}

const CIEN = Decimal.desdeTexto('100');
const MIL = Decimal.desdeTexto('1000');
const d = (v: string) => Decimal.desdeTexto(v);

export function calcularRetenciones(e: EntradaRetenciones): Resultado<SalidaRetenciones> {
  const decimales = e.sinDecimales ? 0 : 2;
  const lineas = new Map<number, RetencionLinea>(
    e.lineas.map((l) => [
      l.id,
      {
        retefuente: '0',
        cuentaRetefuente: null,
        reteiva: '0',
        conceptoReteiva: null,
        ica: '0',
        actividadIca: null,
      },
    ]),
  );
  const cabecera: SalidaRetenciones['cabecera'] = {
    retefuente: '0',
    reteiva: '0',
    reteica: '0',
    reteicaCiudad: undefined,
  };
  const calculados = new Set<Grupo>();
  const totalSinIva = d(e.totalSinIva);
  const conProducto = e.lineas.filter((l) => l.idProducto);
  const nc = e.notaCredito;
  /** ¿Se practica la retención? base ≥ mínima, o lo que diga la nota crédito. */
  const alcanza = (base: Decimal, minima: Decimal, campo: 'retefuente' | 'reteiva' | 'reteica') =>
    !minima.mayorQue(base) ||
    (nc !== undefined && (nc.origen ? nc.origen[campo] : !minima.mayorQue(base.absoluto())));

  for (const { grupo, productos } of e.grupos) {
    if (grupo === 11) {
      if (!e.aplica.retefuente) continue;
      calculados.add(11);
      // calcularRetencionesFuente: la base mínima se mide por cuenta (sumando sus líneas) y cada
      // línea retiene con su propia tarifa.
      const porCuenta = new Map<
        string,
        {
          base: Decimal;
          minima: Decimal;
          lineas: Array<{ id: number; tarifa: Decimal; ht: Decimal }>;
        }
      >();
      for (const l of e.lineas) {
        if (l.regalo || !l.idProducto || !productos.has(l.idProducto)) continue;
        const t = e.retefuente.get(l.idProducto);
        if (!t || t.tipo === 'no-aplica') continue;
        if (t.tipo === 'error') return { ok: false, mensaje: t.mensaje };
        const ht = d(l.totalSinIva);
        const c = porCuenta.get(t.cuenta);
        if (c) {
          c.base = c.base.sumar(ht);
          c.lineas.push({ id: l.id, tarifa: d(t.porcentaje), ht });
        } else {
          porCuenta.set(t.cuenta, {
            base: ht,
            minima: d(t.base),
            lineas: [{ id: l.id, tarifa: d(t.porcentaje), ht }],
          });
        }
      }
      let total = Decimal.CERO;
      for (const [cuenta, c] of porCuenta) {
        if (!alcanza(c.base, c.minima, 'retefuente')) continue;
        for (const l of c.lineas) {
          const valor = l.tarifa.multiplicar(l.ht).redondear(decimales);
          const r = lineas.get(l.id)!;
          r.retefuente = valor.toString();
          r.cuentaRetefuente = cuenta;
          total = total.sumar(valor);
        }
      }
      cabecera.retefuente = total.redondear(decimales).toString();
    } else if (grupo === 9) {
      if (!e.aplica.reteica) continue;
      const r = reteica(e.reteica, totalSinIva, (base, minima) => alcanza(base, minima, 'reteica'));
      if (!r.ok) return r;
      calculados.add(9);
      cabecera.reteicaCiudad = r.valor.ciudad;
      if (r.valor.tarifa === null) continue;
      const tarifa = r.valor.tarifa;
      for (const l of conProducto) {
        const x = lineas.get(l.id)!;
        x.ica = tarifa.multiplicar(d(l.totalSinIva)).dividir(MIL).redondear(decimales).toString();
        x.actividadIca = r.valor.actividad;
      }
      cabecera.reteica = totalSinIva
        .multiplicar(tarifa)
        .dividir(MIL)
        .redondear(decimales)
        .toString();
    } else {
      if (!e.aplica.reteiva || e.reteiva === null) continue;
      if (!e.reteiva.ok) return e.reteiva;
      calculados.add(10);
      const c = e.reteiva.valor;
      if (!alcanza(totalSinIva, d(c.base), 'reteiva')) continue;
      const porcentaje = d(c.porcentaje);
      for (const l of conProducto) {
        const x = lineas.get(l.id)!;
        x.reteiva = porcentaje
          .multiplicar(d(l.totalIva))
          .dividir(CIEN)
          .redondear(decimales)
          .toString();
        x.conceptoReteiva = c.id;
      }
      cabecera.reteiva = d(e.totalIva)
        .multiplicar(porcentaje)
        .dividir(CIEN)
        .redondear(decimales)
        .toString();
    }
  }

  // setRetencionesATotalFactura: el total con IVA queda neto de retenciones.
  const suma = e.lineas.reduce((s, l) => s.sumar(d(l.totalConIva)), Decimal.CERO);
  let total = suma
    .restar(d(cabecera.reteiva))
    .restar(d(cabecera.reteica))
    .restar(d(cabecera.retefuente));
  if (e.sinDecimales) total = total.redondear(0);
  return { ok: true, valor: { lineas, cabecera, totalConIva: total.toString(), calculados } };
}

/**
 * calcularRetencionIca: con la tarifa de la ciudad del proveedor, o si la regla de ciudad lo
 * permite (misma ciudad que la empresa u "omitir misma ciudad"). tarifa null: no retiene.
 */
function reteica(
  r: EntradaReteica,
  base: Decimal,
  alcanza: (base: Decimal, minima: Decimal) => boolean,
): Resultado<{ ciudad: number | null; tarifa: Decimal | null; actividad: number | null }> {
  const ciudad = r.ciudad && r.ciudad.ok ? r.ciudad.valor : null;
  if (!ciudad && !r.omitirMismaCiudad && !(r.ciudadEmpresa > 0 && r.ciudadTercero > 0)) {
    return {
      ok: false,
      mensaje:
        r.ciudadTercero > 0
          ? 'La empresa no tiene una ciudad asignada.'
          : 'El tercero no tiene una ciudad asignada.',
    };
  }
  if (!ciudad && !r.omitirMismaCiudad && r.ciudadEmpresa !== r.ciudadTercero) {
    return { ok: true, valor: { ciudad: null, tarifa: null, actividad: null } };
  }
  if (!r.actividad.ok) return r.actividad;
  let tarifa = d(r.actividad.valor.tarifa);
  let minima = d(r.actividad.valor.base);
  if (ciudad) {
    tarifa = d(ciudad.tarifa);
    if (ciudad.base !== null) minima = d(ciudad.base);
  }
  const id = ciudad?.id ?? null;
  if (!alcanza(base, minima))
    return { ok: true, valor: { ciudad: id, tarifa: null, actividad: null } };
  return { ok: true, valor: { ciudad: id, tarifa, actividad: r.actividad.valor.id } };
}
