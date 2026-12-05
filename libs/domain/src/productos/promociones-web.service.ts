import { Injectable, NotFoundException } from '@nestjs/common';
import { validarConsulta } from '@erp/database';
import {
  type CompraDeProducto,
  type ResumenVentasProducto,
  VentasProductosService,
} from '@erp/domain/facturacion';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import {
  CAMPOS_PROMOCION,
  type CambioPromocionProducto,
  type CambioPromocionTercero,
  type ElementoPromocion,
  type FichaPromocion,
  type ProductoDescuentoPromocion,
  type ProductoPromocion,
  type PromocionFila,
  PromocionesWebRepositorio,
} from './promociones-web.repositorio.js';

/** Ventas del producto en la vigencia de la promoción y la utilidad con su costo de referencia. */
export interface VentasEnPromocion {
  unidades: string;
  totalSinImpuestos: string;
  facturas: number;
  regaladas: string;
  precioPromedio: string;
  utilidad: string;
}

export interface FichaPromocionWeb extends FichaPromocion {
  almacenesElegidos: ElementoPromocion[];
  clientesElegidos: ElementoPromocion[];
  categoriasClientes: ElementoPromocion[];
  proveedoresElegidos: ElementoPromocion[];
  categoriasProveedores: ElementoPromocion[];
  lineas: Array<ProductoPromocion & { ventas: VentasEnPromocion }>;
  lineasDescuento: Array<ProductoDescuentoPromocion & { ventas: VentasEnPromocion }>;
  compradores: number;
}

export interface CambioPromocion {
  /** Número del cambio (el más reciente es el mayor). */
  grupo: number;
  fecha: string;
  usuario: string;
  accion: string;
  campo: string;
  antes: string;
  despues: string;
}

const CERO = Decimal.CERO;

function ventasDe(r: ResumenVentasProducto | undefined, costo: string): VentasEnPromocion {
  const unidades = Decimal.desdeTexto(r?.unidades ?? '0');
  const total = Decimal.desdeTexto(r?.totalSinImpuestos ?? '0');
  const promedio = unidades.toString() === '0' ? CERO : total.dividir(unidades).redondear(2);
  return {
    unidades: unidades.toString(),
    totalSinImpuestos: total.redondear(2).toString(),
    facturas: r?.facturas ?? 0,
    regaladas: Decimal.desdeTexto(r?.regaladas ?? '0').toString(),
    precioPromedio: promedio.toString(),
    utilidad: total.restar(Decimal.desdeTexto(costo).multiplicar(unidades)).redondear(2).toString(),
  };
}

/**
 * Promociones de integros en la aplicación web, en consulta (reemplaza el listado
 * custom/integros/src/promociones/list_promociones.php y sus ventanas de productos, clientes que
 * compraron y auditoría). Permiso integros.promociones.read (el controlador). Crear, editar,
 * lanzar, suspender y eliminar siguen en Dolibarr.
 *
 * Corrige integros:
 *  - "Expirada": se calcula con la fecha final (integros nunca la guardaba y una vencida seguía activa);
 *  - las ventas se cuentan dentro de la vigencia con hora (integros: solo el día) y con las mismas
 *    facturas en todas partes: validadas o pagadas, notas crédito restan, regalos aparte (el
 *    listado de integros contaba notas crédito y abandonadas como compradores);
 *  - "Clientes que compraron" incluye los productos con descuento del paso 5 (en las de tipo 4
 *    integros solo miraba el paso 4 y daba 0) y no cuenta devoluciones como compras;
 *  - el costo es el último precio de proveedor neto de su descuento en todas las vistas (la
 *    ventana de productos de integros no restaba el descuento y la exportación sí).
 */
@Injectable()
export class PromocionesWebService {
  constructor(
    private readonly repositorio: PromocionesWebRepositorio,
    private readonly ventas: VentasProductosService,
    private readonly reloj: Reloj,
  ) {}

  private ahora(): string {
    return formatearFechaHora(this.reloj.ahora());
  }

  async consultar(
    entity: number,
    entrada: unknown,
  ): Promise<{ filas: Array<PromocionFila & { compradores: number }>; total: number }> {
    const c = validarConsulta(CAMPOS_PROMOCION, entrada);
    const r = await this.repositorio.consultar(c, this.ahora());
    const ids = r.filas.map((f) => f.id);
    const [productos, ventanas] = await Promise.all([
      this.repositorio.productosDe(ids),
      this.repositorio.ventanas(ids),
    ]);
    const compradores = await this.ventas.compradores(
      ids.flatMap((id) => {
        const v = ventanas.get(id);
        return v ? [{ clave: id, productos: productos.get(id) ?? [], ...v }] : [];
      }),
      entity,
    );
    return {
      total: r.total,
      filas: r.filas.map((f) => ({ ...f, compradores: compradores.get(f.id) ?? 0 })),
    };
  }

  private async promocion(id: number): Promise<FichaPromocion> {
    const p = await this.repositorio.ficha(id, this.ahora());
    if (!p) throw new NotFoundException({ error: 'La promoción no existe.' });
    return p;
  }

  async ficha(entity: number, id: number): Promise<FichaPromocionWeb> {
    const p = await this.promocion(id);
    const [almacenes, clientes, catClientes, proveedores, catProveedores, lineas, descuento] =
      await Promise.all([
        p.almacenes === 2 ? this.repositorio.almacenes(id) : Promise.resolve([]),
        p.clientes === 3 ? this.repositorio.terceros(id, 'clientes') : Promise.resolve([]),
        p.clientes === 2 ? this.repositorio.categorias(id, 'clientes') : Promise.resolve([]),
        p.proveedores === 3 ? this.repositorio.terceros(id, 'proveedores') : Promise.resolve([]),
        p.proveedores === 2 ? this.repositorio.categorias(id, 'proveedores') : Promise.resolve([]),
        this.repositorio.productos(id),
        this.repositorio.productosDescuento(id),
      ]);
    const ventana = await this.repositorio.ventana(id);
    const ids = [
      ...lineas.flatMap((l) => [l.idProducto, ...l.regalos.map((r) => r.idProducto)]),
      ...descuento.map((l) => l.idProducto),
    ];
    const [resumen, compradores] = ventana
      ? await Promise.all([
          this.ventas.resumen(ids, ventana, entity),
          this.ventas.compradores(
            [
              {
                clave: id,
                productos: [...lineas, ...descuento].map((l) => l.idProducto),
                ...ventana,
              },
            ],
            entity,
          ),
        ])
      : [new Map<number, ResumenVentasProducto>(), new Map<number, number>()];
    return {
      ...p,
      almacenesElegidos: almacenes,
      clientesElegidos: clientes,
      categoriasClientes: catClientes,
      proveedoresElegidos: proveedores,
      categoriasProveedores: catProveedores,
      lineas: lineas.map((l) => ({
        ...l,
        regalos: l.regalos.map((r) => ({
          ...r,
          regaladas: resumen.get(r.idProducto)?.regaladas ?? '0',
        })),
        ventas: ventasDe(resumen.get(l.idProducto), l.costo),
      })),
      lineasDescuento: descuento.map((l) => ({
        ...l,
        ventas: ventasDe(resumen.get(l.idProducto), l.costo),
      })),
      compradores: compradores.get(id) ?? 0,
    };
  }

  /** Compras de los productos de la promoción en su vigencia (ventana "Clientes que compraron"). */
  async compras(
    entity: number,
    id: number,
  ): Promise<{
    compras: Array<CompraDeProducto & { ref: string | null; producto: string | null }>;
    completo: boolean;
  }> {
    await this.promocion(id);
    const [ventana, lineas, descuento] = await Promise.all([
      this.repositorio.ventana(id),
      this.repositorio.productos(id),
      this.repositorio.productosDescuento(id),
    ]);
    if (!ventana) return { compras: [], completo: true };
    const nombres = new Map<number, { ref: string | null; nombre: string | null }>();
    for (const l of [...lineas, ...descuento]) nombres.set(l.idProducto, l);
    const r = await this.ventas.compras([...nombres.keys()], ventana, entity);
    return {
      completo: r.completo,
      compras: r.compras
        .filter((c) => !c.regalo)
        .map((c) => ({
          ...c,
          ref: nombres.get(c.idProducto)?.ref ?? null,
          producto: nombres.get(c.idProducto)?.nombre ?? null,
        })),
    };
  }

  /**
   * Auditoría: el historial de la promoción (columna `auditoria`, una fila por campo como
   * getAuditoriaPromo de integros, el más reciente primero), los cambios de clientes, proveedores,
   * categorías y almacenes, y los de productos.
   */
  async auditoria(id: number): Promise<{
    promocion: CambioPromocion[];
    terceros: CambioPromocionTercero[];
    productos: CambioPromocionProducto[];
  }> {
    await this.promocion(id);
    const [historial, terceros, productos] = await Promise.all([
      this.repositorio.historial(id),
      this.repositorio.cambiosTerceros(id),
      this.repositorio.cambiosProductos(id),
    ]);
    return { promocion: filasHistorial(historial), terceros, productos };
  }
}

/** getAuditoriaPromo de integros: un cambio sin campos da una fila; si no, una por campo. */
export function filasHistorial(json: string | null): CambioPromocion[] {
  let historial: unknown;
  try {
    historial = JSON.parse(json ?? '');
  } catch {
    return [];
  }
  if (!Array.isArray(historial)) return [];
  const entradas = historial as Array<Record<string, unknown> | null>;
  const s = (v: unknown) =>
    v === null || v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v);
  const filas: CambioPromocion[] = [];
  const total = entradas.length;
  [...entradas].reverse().forEach((e, i) => {
    const base = {
      grupo: total - i,
      fecha: s(e?.fecha),
      usuario: s(e?.usuario),
      accion: s(e?.accion),
    };
    const cambios = Array.isArray(e?.cambios) ? (e.cambios as Array<Record<string, unknown>>) : [];
    if (cambios.length === 0) filas.push({ ...base, campo: '', antes: '', despues: '' });
    for (const c of cambios) {
      filas.push({ ...base, campo: s(c.campo), antes: s(c.antes), despues: s(c.despues) });
    }
  });
  return filas;
}
