import { Decimal, mbSubstr, phpString, phpTrim } from '@erp/shared';
import { esFecha } from '../comun/fechas.js';
import { type DetalleEntrega, type Entrega } from './dotacion-actas.reglas.js';
import {
  ESTADOS_ENTREGA,
  FORMAS,
  type Resultado,
  en,
  falla,
  largo,
  normalizarMedida,
} from './dotacion.js';

/**
 * Entregas de dotación: producto de cada elemento, diferencias de stock y plan de registro de una
 * entrega.
 */

/* ─────────────────────────── Inventario ─────────────────────────── */
export interface ProductoElemento {
  medida: string;
  fk_product: number;
  ref: string;
  label: string;
}

/**
 * Producto que sale para un elemento y talla: el de esa talla o el de "cualquier talla"; 0 si el
 * elemento no tiene productos (no descuenta) y -1 si tiene pero no para esa talla (productoPara).
 */
export function productoPara(
  productos: readonly ProductoElemento[] | undefined,
  medida: string,
): number {
  if (!productos || productos.length === 0) return 0;
  const m = normalizarMedida(medida);
  let general = 0;
  for (const p of productos) {
    if (m !== '' && p.medida === m) return p.fk_product;
    if (p.medida === '') general = p.fk_product;
  }
  return general || -1;
}

/** Texto de los productos de un elemento para la grilla de elementos. */
export function productosTexto(prods: readonly ProductoElemento[]): string {
  if (prods.length === 1 && prods[0]?.medida === '') return prods[0].ref;
  return prods.map((p) => `${p.medida === '' ? 'Otras' : p.medida}: ${p.ref}`).join(', ');
}

/** Clave producto|bodega de los movimientos. */
export const claveStock = (producto: number, bodega: number) => `${producto}|${bodega}`;

/**
 * Lo que falta mover para que lo movido con un código quede igual a lo deseado (cantidades por
 * producto|bodega; negativo = salió). Solo las diferencias distintas de cero, ordenadas por
 * producto (así se bloquean en orden).
 */
export function diferenciasStock(
  actual: ReadonlyMap<string, Decimal>,
  deseado: ReadonlyMap<string, Decimal>,
): Array<{ producto: number; bodega: number; cantidad: Decimal }> {
  const out: Array<{ producto: number; bodega: number; cantidad: Decimal }> = [];
  for (const k of new Set([...actual.keys(), ...deseado.keys()])) {
    const dif = (deseado.get(k) ?? Decimal.CERO).restar(actual.get(k) ?? Decimal.CERO);
    if (dif.toString() === '0') continue;
    const [p, b] = k.split('|').map(Number);
    out.push({ producto: p ?? 0, bodega: b ?? 0, cantidad: dif });
  }
  return out.sort((a, b) => a.producto - b.producto || a.bodega - b.bodega);
}

/* ─────────────────────────── Registro de una entrega ─────────────────────────── */
/** Cambios de una entrega al registrarla (solo las claves presentes se escriben). */
export interface CambiosEntrega {
  estado: string;
  fechaEntrega?: string | null;
  fkUserEntrega?: number | null;
  motivo?: string | null;
  forma?: string;
  fkEmisor?: number | null;
  referencia?: string | null;
  valor?: string;
  fkEntrepot?: number | null;
  observaciones?: string | null;
}

export interface CambioDetalle {
  det: number;
  entregado: boolean;
  cantidad: number;
  medida: string;
  /** Producto que sale (solo si se recalculó el inventario). */
  producto?: number | null;
}

export interface PlanRegistro {
  cambios: CambiosEntrega;
  detalle: CambioDetalle[];
  /** Tallas que quedan en la ficha del empleado (tipo de medida → talla). */
  medidas: Array<[string, string]>;
  /** Lo que debe quedar movido con DOTE-<id>; null = no tocar el inventario. */
  deseado: Map<string, Decimal> | null;
  /** Inventario devuelto del todo sin cambios de detalle: limpiar fk_product. */
  limpiarProductos: boolean;
}

export interface ContextoRegistro {
  entrega: Entrega;
  detalle: readonly DetalleEntrega[];
  hoy: string;
  idAutor: number;
  /** ¿Ya hay movimientos con DOTE-<id>? */
  yaMovida: boolean;
  inventario: {
    activo: boolean;
    bodegaDefecto: number | null;
    bodegas: readonly number[];
    productos: ReadonlyMap<number, ProductoElemento[]>;
  };
  /** Emisores activos. */
  emisores: readonly number[];
}

const entrada = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

const vacio = (v: unknown) =>
  v === undefined || v === null || v === false || v === 0 || v === '' || v === '0';

/**
 * Valida y arma lo que se escribe al registrar una entrega (NominaDotacionEntregas::registrar):
 * pendiente, no entregada con motivo, o entregada física (elementos, cantidades y tallas, con el
 * producto que sale por talla si el inventario está activo) o en vale / tarjeta (emisor, valor y
 * número).
 */
export function planRegistro(
  d: Record<string, unknown>,
  cx: ContextoRegistro,
): Resultado<PlanRegistro> {
  const en_ = cx.entrega;
  const estado = d.estado === undefined ? 'ENTREGADO' : phpString(d.estado);
  if (!en(ESTADOS_ENTREGA, estado)) return falla('Estado no válido.');
  if (en_.devoluciones !== '') {
    return falla('Esta entrega tiene devoluciones registradas; anúlalas antes de cambiarla.');
  }
  let deseado: Map<string, Decimal> | null = cx.yaMovida ? new Map() : null;
  const cambios: CambiosEntrega = { estado };
  const detalle: CambioDetalle[] = [];
  const medidas = new Map<string, string>();
  if (estado === 'PENDIENTE') {
    Object.assign(cambios, { fechaEntrega: null, fkUserEntrega: null, motivo: null });
  } else if (estado === 'NO_ENTREGADO') {
    const motivo = phpTrim(phpString(d.motivo));
    if (largo(motivo) < 5) return falla('Escribe por qué no se entregó.');
    Object.assign(cambios, {
      fechaEntrega: null,
      fkUserEntrega: cx.idAutor,
      motivo: mbSubstr(motivo, 255),
    });
  } else {
    const fecha = phpString(d.fecha_entrega);
    if (!esFecha(fecha)) return falla('Escribe la fecha de entrega.');
    if (fecha > cx.hoy) return falla('La fecha de entrega no puede ser futura.');
    const forma = d.forma_entrega === undefined ? en_.forma_entrega : phpString(d.forma_entrega);
    if (!en(FORMAS, forma)) return falla('Forma de entrega no válida.');
    Object.assign(cambios, { fechaEntrega: fecha, fkUserEntrega: cx.idAutor, motivo: null, forma });
    if (forma === 'FISICA') {
      const porId = new Map<number, Record<string, unknown>>();
      for (const x of Array.isArray(d.detalle) ? d.detalle : []) {
        const o = entrada(x);
        porId.set(Math.trunc(Number(o.rowid ?? 0)) || 0, o);
      }
      let alguno = false;
      for (const det of cx.detalle) {
        const x = porId.get(det.rowid) ?? {
          entregado: det.entregado,
          cantidad: det.cantidad,
          medida: det.medida,
        };
        const ent = !vacio(x.entregado);
        const cant = Math.trunc(Number(x.cantidad ?? det.cantidad)) || 0;
        const med = normalizarMedida(x.medida);
        if (ent && (cant < 1 || cant > 99)) {
          return falla(`La cantidad de ${det.label} debe estar entre 1 y 99.`);
        }
        if (largo(med) > 20) return falla(`La talla de ${det.label} es muy larga.`);
        if (ent && det.tipo_medida !== 'NINGUNA' && med === '') {
          return falla(`Falta la talla de ${det.label}.`);
        }
        alguno ||= ent;
        detalle.push({ det: det.rowid, entregado: ent, cantidad: Math.max(1, cant), medida: med });
        if (ent && med !== '' && det.tipo_medida && det.tipo_medida !== 'NINGUNA') {
          medidas.set(det.tipo_medida, med);
        }
      }
      if (cx.detalle.length === 0) {
        return falla(
          'El empleado no tiene elementos para entregar: asígnale un grupo de dotación o cambia la forma de entrega.',
        );
      }
      if (!alguno) return falla('Marca al menos un elemento entregado.');
      Object.assign(cambios, { fkEmisor: null, referencia: null, valor: '0' });
      if (!cx.inventario.activo) deseado = null;
      else if (cx.yaMovida || en_.estado !== 'ENTREGADO') {
        deseado = new Map();
        const bodega =
          Math.trunc(Number(d.fk_entrepot ?? 0)) ||
          0 ||
          en_.fk_entrepot ||
          cx.inventario.bodegaDefecto ||
          0;
        const porDet = new Map(cx.detalle.map((x) => [x.rowid, x]));
        for (const x of detalle) {
          x.producto = null;
          if (!x.entregado) continue;
          const det = porDet.get(x.det);
          const prod = productoPara(cx.inventario.productos.get(det?.fk_elemento ?? 0), x.medida);
          if (prod === -1) {
            return falla(
              `No hay producto del inventario para ${det?.label ?? ''} talla ${x.medida}: agrégalo en Configuración › Dotación › Elementos.`,
            );
          }
          if (!prod) continue;
          if (!bodega) return falla('Elige la bodega de donde sale la dotación.');
          x.producto = prod;
          const k = claveStock(prod, bodega);
          deseado.set(
            k,
            (deseado.get(k) ?? Decimal.CERO).restar(Decimal.desdeTexto(String(x.cantidad))),
          );
        }
        if (bodega && !cx.inventario.bodegas.includes(bodega)) {
          return falla('La bodega elegida no existe o está cerrada.');
        }
        cambios.fkEntrepot = deseado.size > 0 ? bodega : null;
      }
    } else {
      const emisor = Math.trunc(Number(d.fk_emisor ?? 0)) || 0;
      let valor: Decimal;
      try {
        valor = Decimal.desdeValorPhp(d.valor ?? 0).redondear(2);
      } catch {
        valor = Decimal.CERO;
      }
      const ref = phpTrim(phpString(d.referencia));
      if (!cx.emisores.includes(emisor)) {
        return falla(`Elige el emisor ${forma === 'VALE' ? 'del vale.' : 'de la tarjeta.'}`);
      }
      if (!valor.mayorQue(Decimal.CERO)) {
        return falla(
          `Escribe el valor ${forma === 'VALE' ? 'del vale.' : 'cargado en la tarjeta.'}`,
        );
      }
      if (largo(ref) > 50) return falla('El número es muy largo.');
      Object.assign(cambios, {
        fkEmisor: emisor,
        valor: valor.toString(),
        referencia: ref === '' ? null : ref,
      });
    }
  }
  if (deseado !== null && deseado.size === 0) cambios.fkEntrepot = null;
  if (Object.hasOwn(d, 'observaciones')) {
    const obs = phpTrim(phpString(d.observaciones));
    cambios.observaciones = obs === '' ? null : mbSubstr(obs, 255);
  }
  return {
    ok: true,
    valor: {
      cambios,
      detalle,
      medidas: [...medidas],
      deseado,
      limpiarProductos:
        deseado !== null && deseado.size === 0 && cx.yaMovida && detalle.length === 0,
    },
  };
}
