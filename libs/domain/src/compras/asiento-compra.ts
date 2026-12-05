/**
 * Asiento contable de una factura de proveedor (AsientosContablesServices de integros,
 * custom/integros/services/asientos_contables.services.php, doc_type supplier_invoice):
 * getMovimientos + getMovimientosPlantilla, reconciliarResiduoRedondeo y validarContrapartida.
 *
 * Imita la aritmética de PHP (float): el libro (llx_integros_accounting_bookkeeping) guarda
 * débito y crédito en columnas `double` que integros llena con esos floats, y el residuo de
 * redondeo que absorbe una cuenta depende de esa misma suma. El comparador exige el mismo valor.
 *
 * Solo el caso de compra con los centros de costo por reglas apagados (MAIN_INFO_COSTCENTER /
 * INTEGROS_CC_REGLAS): con ellas, el servicio deja la validación en Dolibarr.
 */
import { phpRound } from '@erp/shared';

/** Grupo de cuenta de cartera/tesorería: nunca absorbe el residuo de redondeo. */
const GRUPO_CARTERA_TESORERIA = '12';

/** Fila de llx_integros_plantillas_contables_cuentas con su cuenta (el orden de la consulta). */
export interface CuentaPlantilla {
  cuenta: string;
  /** COALESCE(fk_grupo_cuenta_override, fk_grupo_cuenta). */
  grupo: string;
  tipoCuenta: number;
  naturaleza: 'D' | 'C';
  nombre: string | null;
}

/** Línea de la factura con lo que lee la consulta de getMovimientos (supplier_invoice). */
export interface LineaAsiento {
  idFactura: number;
  refFactura: string;
  idTercero: number;
  /** societe.code_fournisseur (null → -1, como `?? -1` en PHP). */
  codigoProveedor: string | null;
  fecha: string | null;
  /** product.label (para el mensaje de producto sin plantilla). */
  etiqueta: string | null;
  refDetalle: string | null;
  idDescuento: number;
  plantilla: number | null;
  totalSinIva: number;
  totalConIva: number;
  totalIva: number;
  /** f.total_ttc: el neto de retenciones de la cabecera. */
  totalFactura: number;
  precio: number;
  cantidad: number;
  descuento: number;
  ivaTasa: number;
  esRegalo: boolean;
  retefuente: number;
  retefuenteCabecera: number;
  reteiva: number;
  reteica: number;
  icui: number;
  ibua: number;
  icl: number;
  adv: number;
  otrosImpuestos: number;
  impuestoConsumo: number;
  activoFijo: number;
  cuentaActivoFijo: string | null;
  grupoActivoFijo: string | null;
  centroCostos: number | null;
  /** Centro de costos de la bodega del último movimiento de stock de la factura para el producto. */
  centroCostosStock: number | null;
}

/** Fila del asiento (un movimiento de una cuenta, centro de costos y naturaleza). */
export interface MovimientoAsiento {
  grupo: string;
  cuenta: string;
  /** -1: sin centro de costos (integros lo guarda así). */
  centroCostos: number;
  naturaleza: 'D' | 'C';
  valor: number;
  base: number;
  etiquetaCuenta: string | null;
  idFactura: number;
  refFactura: string;
  idTercero: number;
  codigoProveedor: string;
}

export interface OpcionesAsiento {
  /** fk_plantilla de la línea de descuento según su IVA (resolverPlantillaDescuento). */
  plantillaDescuento: (ivaTasa: number) => number;
  /** Cuentas de la plantilla para el tipo de documento y la clasificación del proveedor. */
  cuentas: (plantilla: number) => CuentaPlantilla[];
  /** Cuenta de reteICA de la ciudad con que se liquidó la factura (reemplaza la del grupo 9). */
  cuentaReteicaCiudad: { cuenta: string; nombre: string | null } | null;
  /** La retefuente guardada por línea cuadra con la de la cabecera (calcularRetefuentePorLinea). */
  retefuentePorLinea: boolean;
  /** PRECIOS_SIN_DECIMALES. */
  sinDecimales: boolean;
}

type Resultado = { ok: true; movimientos: MovimientoAsiento[] } | { ok: false; error: string };

/** resolverPlantillaDescuento: la plantilla configurada para la tasa, o 167. */
export function plantillaDescuento(
  ivaTasa: number,
  c: { exento: number; cinco: number; diecinueve: number },
): number {
  const tasa = phpRound(ivaTasa, 2);
  const p = tasa === 5 ? c.cinco : tasa === 0 ? c.exento : c.diecinueve;
  return p > 0 ? p : 167;
}

/**
 * Movimientos del asiento en el orden en que integros los arma (grupo, luego cuenta, luego centro
 * de costos, en el orden de aparición). Antes de reconciliar el residuo de redondeo.
 */
export function movimientosCompra(
  idFactura: number,
  lineas: LineaAsiento[],
  o: OpcionesAsiento,
): Resultado {
  if (lineas.length === 0) {
    return {
      ok: false,
      error: `La factura [${idFactura}], no cuenta con productos a contabilizar.`,
    };
  }
  const libro = new Libro();
  const retefuenteHecha = new Set<string>();
  for (const l of lineas) {
    if (l.idDescuento > 0 || l.refDetalle === 'Remisse') {
      const r = aplicarPlantilla(libro, o.plantillaDescuento(l.ivaTasa), l, o, retefuenteHecha);
      if (r) return { ok: false, error: r };
      continue;
    }
    if (!l.plantilla) {
      return {
        ok: false,
        error: `El producto [${l.etiqueta ?? ''}], no cuenta con plantilla contable asociada.`,
      };
    }
    // Obsequio con IVA cobrado: el inventario entra por su valor comercial y ese mismo valor va
    // al crédito de la plantilla de descuento exento.
    const obsequioConIva = l.esRegalo && l.descuento >= 100 && l.totalIva !== 0;
    const linea = obsequioConIva ? { ...l, totalSinIva: phpRound(l.precio * l.cantidad, 2) } : l;
    const r = aplicarPlantilla(libro, l.plantilla, linea, o, retefuenteHecha);
    if (r) return { ok: false, error: r };
    if (obsequioConIva) {
      const descuento: LineaAsiento = {
        ...linea,
        totalConIva: linea.totalSinIva,
        totalIva: 0,
        ivaTasa: 0,
        retefuente: 0,
        reteiva: 0,
        reteica: 0,
        retefuenteCabecera: 0,
        icui: 0,
        ibua: 0,
        icl: 0,
        adv: 0,
        otrosImpuestos: 0,
        impuestoConsumo: 0,
      };
      const r2 = aplicarPlantilla(libro, o.plantillaDescuento(0), descuento, o, retefuenteHecha);
      if (r2) return { ok: false, error: r2 };
    }
  }
  const movimientos = libro.filas();
  reconciliarResiduo(movimientos, o.sinDecimales);
  return { ok: true, movimientos };
}

/** $this->movimientos[grupo][cuenta][centroCostos][] con el orden de inserción de PHP. */
class Libro {
  private readonly grupos = new Map<string, Map<string, Map<number, MovimientoAsiento[]>>>();

  registros(grupo: string, cuenta: string, cc: number): MovimientoAsiento[] | undefined {
    return this.grupos.get(grupo)?.get(cuenta)?.get(cc);
  }

  /** Crea la fila 0 de la cuenta si no existe (en cero) y devuelve sus filas. */
  asegurar(
    grupo: string,
    cuenta: string,
    cc: number,
    base: MovimientoAsiento,
  ): MovimientoAsiento[] {
    let g = this.grupos.get(grupo);
    if (!g) this.grupos.set(grupo, (g = new Map<string, Map<number, MovimientoAsiento[]>>()));
    let c = g.get(cuenta);
    if (!c) g.set(cuenta, (c = new Map<number, MovimientoAsiento[]>()));
    let filas = c.get(cc);
    if (!filas) c.set(cc, (filas = [base]));
    return filas;
  }

  filas(): MovimientoAsiento[] {
    return [...this.grupos.values()].flatMap((g) =>
      [...g.values()].flatMap((c) => [...c.values()].flat()),
    );
  }
}

/** agregarMovimientoPorNaturaleza: suma en la fila de esa naturaleza o crea una nueva. */
function agregarPorNaturaleza(
  filas: MovimientoAsiento[],
  naturaleza: 'D' | 'C',
  monto: number,
  nueva: MovimientoAsiento,
  base?: number,
) {
  const f = filas.find((r) => r.naturaleza === naturaleza);
  if (f) {
    f.valor += monto;
    if (base !== undefined) f.base += base;
    return;
  }
  filas.push({ ...nueva, naturaleza, valor: monto, base: base ?? 0 });
}

/** getMovimientosPlantilla de una línea (centros de costo por reglas apagados). */
function aplicarPlantilla(
  libro: Libro,
  plantilla: number,
  l: LineaAsiento,
  o: OpcionesAsiento,
  retefuenteHecha: Set<string>,
): string | null {
  const cuentas = o.cuentas(plantilla);
  if (cuentas.length === 0) return 'No se encontro plantilla contable para los parametros dados';
  const activo = l.activoFijo > 0;
  for (const c0 of cuentas) {
    const c =
      c0.grupo === '9' && o.cuentaReteicaCiudad
        ? {
            ...c0,
            cuenta: o.cuentaReteicaCiudad.cuenta,
            nombre: o.cuentaReteicaCiudad.nombre || c0.nombre,
          }
        : c0;
    // Sin reglas de centro de costo: solo las cuentas de ventas/costo/inventario lo llevan.
    let cc = -1;
    if (!activo && [5, 10, 20, 21, 22].includes(c.tipoCuenta)) {
      if ((c.grupo === '22' || c.tipoCuenta === 22) && l.centroCostosStock)
        cc = l.centroCostosStock;
      else cc = l.centroCostos ? l.centroCostos : -1;
    }
    const nueva = (naturaleza: 'D' | 'C', grupo: string, cuenta: string): MovimientoAsiento => ({
      grupo,
      cuenta,
      centroCostos: cc,
      naturaleza,
      valor: 0,
      base: 0,
      etiquetaCuenta: c.nombre,
      idFactura: l.idFactura,
      refFactura: l.refFactura,
      idTercero: l.idTercero,
      codigoProveedor: l.codigoProveedor ?? '-1',
    });
    const grupoAf = l.grupoActivoFijo ?? '';
    const cuentaAf = l.cuentaActivoFijo ?? '';
    const filas =
      !activo || c.grupo !== '5'
        ? libro.asegurar(c.grupo, c.cuenta, cc, nueva(c.naturaleza, c.grupo, c.cuenta))
        : libro.asegurar(grupoAf, cuentaAf, cc, nueva(c.naturaleza, grupoAf, cuentaAf));
    const f0 = filas[0];
    switch (c.grupo) {
      case '4': // IVA
        if (!activo) {
          agregarPorNaturaleza(
            filas,
            c.naturaleza,
            Math.abs(l.totalIva),
            nueva(c.naturaleza, c.grupo, c.cuenta),
            Math.abs(l.totalSinIva),
          );
        }
        break;
      case '5': // normal (inventario/gasto); con activo fijo, el total con IVA a su cuenta
        if (!activo) {
          agregarPorNaturaleza(
            filas,
            c.naturaleza,
            Math.abs(l.totalSinIva),
            nueva(c.naturaleza, c.grupo, c.cuenta),
          );
        } else {
          agregarPorNaturaleza(
            filas,
            c.naturaleza,
            Math.abs(l.totalConIva),
            nueva(c.naturaleza, grupoAf, cuentaAf),
          );
        }
        break;
      case '9': // reteICA de la cabecera
        f0.valor = Math.abs(l.reteica);
        f0.base += Math.abs(l.totalSinIva);
        break;
      case '10': // reteIVA de la cabecera; su base es el IVA
        f0.valor = Math.abs(l.reteiva);
        f0.base += Math.abs(l.totalIva);
        break;
      case '11': {
        // Retefuente: por línea si cuadra con la cabecera; si no, la de la cabecera una vez por cuenta.
        let valor = 0;
        if (o.retefuentePorLinea) valor = Math.abs(l.retefuente);
        else if (!retefuenteHecha.has(`${l.idFactura}|${c.cuenta}`)) {
          valor = Math.abs(l.retefuenteCabecera);
          retefuenteHecha.add(`${l.idFactura}|${c.cuenta}`);
        }
        f0.valor += valor;
        f0.base += Math.abs(l.totalSinIva);
        break;
      }
      case '12': // cartera: el total neto de la factura
        f0.valor = Math.abs(l.totalFactura);
        break;
      case '16':
      case '17':
      case '18':
      case '19':
      case '20':
      case '6': {
        const impuesto = {
          '16': l.icui,
          '17': l.ibua,
          '18': l.icl,
          '19': l.adv,
          '20': l.otrosImpuestos,
          '6': l.impuestoConsumo,
        }[c.grupo];
        f0.valor += Math.abs(impuesto);
        f0.base += Math.abs(l.totalSinIva);
        break;
      }
      case '21': // descuentos
        f0.valor += Math.abs(l.totalConIva);
        f0.base += Math.abs(l.totalSinIva);
        break;
      // 13/14 (autorretención) y 22 (costo de venta) no aplican a la compra: quedan en cero.
      default:
        break;
    }
  }
  return null;
}

/**
 * reconciliarResiduoRedondeo (tolerancia 2): cada fila a centavos (o a pesos con
 * PRECIOS_SIN_DECIMALES, por mayor residuo por lado) y el residuo de unos centavos entre débito y
 * crédito lo absorbe la fila de mayor valor que no sea de cartera/tesorería.
 */
export function reconciliarResiduo(
  filas: MovimientoAsiento[],
  sinDecimales: boolean,
  tolerancia = 2,
) {
  if (sinDecimales) redondearPorLado(filas);
  else for (const f of filas) f.valor = phpRound(f.valor, 2);
  let debito = 0;
  let credito = 0;
  let mayor: MovimientoAsiento | null = null;
  let mayorValor = -1;
  for (const f of filas) {
    if (!f.valor) continue;
    if (f.naturaleza === 'D') debito += f.valor;
    else credito += f.valor;
    if (f.grupo === GRUPO_CARTERA_TESORERIA) continue;
    if (f.valor > mayorValor) {
      mayorValor = f.valor;
      mayor = f;
    }
  }
  const decimales = sinDecimales ? 0 : 2;
  const residuo = phpRound(credito - debito, decimales);
  if (residuo !== 0 && Math.abs(residuo) <= tolerancia && mayor) {
    mayor.valor = phpRound(
      mayor.valor + (mayor.naturaleza === 'D' ? residuo : -residuo),
      decimales,
    );
  }
}

/** redondearPorLadoMayorResiduo: a pesos, con la suma de cada lado igual a su suma redondeada. */
function redondearPorLado(filas: MovimientoAsiento[]) {
  for (const lado of ['D', 'C'] as const) {
    const delLado = filas
      .filter((f) => f.valor && f.naturaleza === lado)
      .map((f) => ({ f, crudo: f.valor, redondeado: phpRound(f.valor) }));
    if (delLado.length === 0) continue;
    const crudo = delLado.reduce((a, x) => a + x.crudo, 0);
    const redondeado = delLado.reduce((a, x) => a + x.redondeado, 0);
    const diferencia = Math.trunc(phpRound(phpRound(crudo, 2))) - Math.trunc(redondeado);
    if (diferencia !== 0) {
      const paso = diferencia > 0 ? 1 : -1;
      delLado.sort((a, b) => (b.crudo - b.redondeado) * paso - (a.crudo - a.redondeado) * paso);
      for (let k = 0; k < Math.abs(diferencia); k++) delLado[k % delLado.length].redondeado += paso;
    }
    for (const x of delLado) x.f.valor = x.redondeado;
  }
}

/** validarContrapartida (tolerancia 0,01): el mensaje de integros con los valores si no cuadra. */
export function errorPartidaDoble(filas: MovimientoAsiento[], tolerancia = 0.01): string | null {
  let debito = 0;
  let credito = 0;
  for (const f of filas) {
    if (!(f.valor > 0)) continue;
    if (f.naturaleza === 'D') debito += f.valor;
    else credito += f.valor;
  }
  debito = phpRound(debito, 2);
  credito = phpRound(credito, 2);
  const valores = `[Debito: ${debito.toFixed(2)}][Credito: ${credito.toFixed(2)}]`;
  if (debito > 0 && credito > 0) {
    if (Math.abs(debito - credito) <= tolerancia) return null;
    return `Error. No hay partida doble en el registro del documento. ${valores}`;
  }
  return `Error. No hay partida doble en el registro del documento ${valores}`;
}
