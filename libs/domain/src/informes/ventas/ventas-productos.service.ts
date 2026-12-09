import { Injectable } from '@nestjs/common';
import { validarConsulta } from '@erp/database';
import { ConfigInformesService, leerConfigInforme } from '../costos/config-informes.service.js';
import {
  descripcionesFuenteCosto,
  ETIQUETAS_FUENTE_COSTO,
  FUENTES_COSTO,
  type TipoMargen,
} from '../costos/costos-sql.js';
import { armarExplicacion, type ExplicacionMargen, idExplicacion } from './explicar-margen.js';
import {
  esquemaParametrosVentas,
  type ParametrosVentas,
  separarParametros,
} from './filtros-ventas.js';
import {
  CAMPOS_VENTAS_PRODUCTOS,
  type FuenteCostoVentasProductos,
  type TotalesVentasProductos,
  type VentaProductoFila,
  VentasProductosRepositorio,
} from './ventas-productos.repositorio.js';

const FUENTES: readonly FuenteCostoVentasProductos[] = ['periodo', ...FUENTES_COSTO];
const ETIQUETAS: Record<FuenteCostoVentasProductos, string> = {
  periodo: 'Promedio de compras del período',
  ...ETIQUETAS_FUENTE_COSTO,
};
/** Descripción de la fuente 'periodo' (la de Dolibarr para _costoUnitarioSql). */
export const DESCRIPCION_COSTO_PERIODO =
  'Costo promedio de las facturas de compra validadas dentro del rango de fechas del informe (total sin IVA más impuestos especiales y flete, dividido por la cantidad). Si el producto no tuvo compras en el período, se usa el promedio simple de sus precios de proveedor registrados en ese mismo período (con sus impuestos especiales). Cambia según las fechas elegidas.';

export interface ConfigCostoVentasProductos {
  fuente: FuenteCostoVentasProductos;
  opciones: Array<{ clave: FuenteCostoVentasProductos; etiqueta: string }>;
  /** 'con': el costo y el CMV se muestran con el IVA de la línea (el margen siempre sin IVA). */
  iva: 'con' | 'sin';
  tipoMargen: TipoMargen;
}

/**
 * Informe "Ventas de productos" de la aplicación web (reemplaza
 * custom/informes/src/informes/ventas_productos.php y listVentasProductos). Permiso:
 * informes.informes.ver_informe_ventas_productos (el controlador). La fuente del costo y el IVA
 * del costo se leen de INFORMES_VENTAS_PRODUCTOS_COSTO y _COSTO_IVA (saveCostoConfig: con el
 * mismo permiso se cambian).
 */
@Injectable()
export class VentasProductosService {
  constructor(
    private readonly repositorio: VentasProductosRepositorio,
    private readonly config: ConfigInformesService,
  ) {}

  private opciones() {
    return this.config.opcionesCosto(
      'INFORMES_VENTAS_PRODUCTOS_COSTO',
      'INFORMES_VENTAS_PRODUCTOS_COSTO_IVA',
      FUENTES,
      'periodo',
    );
  }

  async configCosto(): Promise<ConfigCostoVentasProductos> {
    const o = await this.opciones();
    return {
      fuente: o.fuente,
      opciones: FUENTES.map((clave) => ({ clave, etiqueta: ETIQUETAS[clave] })),
      iva: o.conIva ? 'con' : 'sin',
      tipoMargen: o.tipoMargen,
    };
  }

  /** Guarda la fuente del costo y su IVA (saveCostoConfig); devuelve la configuración nueva. */
  async guardarConfigCosto(entidad: number, entrada: unknown): Promise<ConfigCostoVentasProductos> {
    const c = leerConfigInforme(entrada, {
      fuente: { valores: FUENTES, error: 'Opción de costo no válida.' },
      iva: { valores: ['sin', 'con'], opcional: true, error: 'Opción de IVA no válida.' },
    });
    await this.config.guardar(
      {
        INFORMES_VENTAS_PRODUCTOS_COSTO: c.fuente!,
        ...(c.iva ? { INFORMES_VENTAS_PRODUCTOS_COSTO_IVA: c.iva } : {}),
      },
      entidad,
    );
    return this.configCosto();
  }

  async consultar(
    entity: number,
    entrada: unknown,
  ): Promise<{
    filas: VentaProductoFila[];
    total: number;
    totales: TotalesVentasProductos;
  }> {
    const { grilla, parametros } = separarParametros<ParametrosVentas>(
      entrada,
      esquemaParametrosVentas,
    );
    const consulta = validarConsulta(CAMPOS_VENTAS_PRODUCTOS, grilla);
    const [o, columnas, extrasFactura] = await Promise.all([
      this.opciones(),
      this.config.columnasCosto(),
      this.config.columnas('facture_extrafields'),
    ]);
    return this.repositorio.consultar(consulta, entity, parametros, {
      ...o,
      columnas,
      columnaAlmacenVenta: extrasFactura.has('fk_almacen_venta'),
    });
  }

  /**
   * "¿Cómo se calculó?" del margen de un producto (explicarRentabilidad): `idProducto` y los
   * mismos `parametros` de la grilla.
   */
  async explicar(entity: number, entrada: unknown): Promise<ExplicacionMargen> {
    const { idProducto, ...resto } = (
      entrada && typeof entrada === 'object' ? entrada : {}
    ) as Record<string, unknown>;
    const id = idExplicacion(idProducto, 'Falta el producto.');
    const { parametros } = separarParametros<ParametrosVentas>(resto, esquemaParametrosVentas);
    const [o, columnas, extrasFactura, constantes] = await Promise.all([
      this.opciones(),
      this.config.columnasCosto(),
      this.config.columnas('facture_extrafields'),
      this.config.valores(['PRECIOS_MARGEN_MINIMO', 'INFORMES_MARGEN_UMBRAL_BAJO']),
    ]);
    const datos = await this.repositorio.explicar(entity, id, parametros, {
      ...o,
      columnas,
      columnaAlmacenVenta: extrasFactura.has('fk_almacen_venta'),
    });
    return armarExplicacion(datos, {
      desde: parametros.fechaDesde,
      hasta: parametros.fechaHasta,
      tipo: o.tipoMargen,
      fuente: {
        clave: o.fuente,
        etiqueta: ETIQUETAS[o.fuente],
        descripcion:
          o.fuente === 'periodo'
            ? DESCRIPCION_COSTO_PERIODO
            : descripcionesFuenteCosto(columnas)[o.fuente],
      },
      constantes,
    });
  }
}
