import { Injectable } from '@nestjs/common';
import { validarConsulta } from '@erp/database';
import { ConfigInformesService, leerConfigInforme } from '../costos/config-informes.service.js';
import { type TipoMargen, tipoMargen } from '../costos/costos-sql.js';
import { separarParametros } from '../ventas/filtros-ventas.js';
import {
  camposComparativo,
  type ComparativoComprasFila,
  ComparativoComprasRepositorio,
  periodosComparativo,
  type TotalesComparativoCompras,
} from './comparativo-compras.repositorio.js';
import {
  CAMPOS_COMPRAS_MENSUALES,
  type CompraMensualFila,
  ComprasMensualesRepositorio,
  type TotalesComprasMensuales,
} from './compras-mensuales.repositorio.js';
import {
  CAMPOS_COMPRAS_PROVEEDOR,
  type CompraProveedorFila,
  type ConfigMargenCompras,
  ComprasProveedorRepositorio,
  type PrecioMargenCompras,
  type TotalesComprasProveedor,
} from './compras-proveedor.repositorio.js';
import { ConfigComprasRepositorio } from './config-compras.repositorio.js';
import {
  CONSTANTES_COMPRAS,
  esquemaParametrosComparativoCompras,
  esquemaParametrosComprasMensuales,
  esquemaParametrosComprasProveedor,
  esquemaParametrosResumenCompras,
  type OpcionesCompras,
  type ParametrosComparativoCompras,
  type ParametrosComprasMensuales,
  type ParametrosComprasProveedor,
  type ParametrosResumenCompras,
} from './filtros-compras.js';
import {
  CAMPOS_RESUMEN_COMPRAS,
  type ResumenComprasFila,
  ResumenComprasRepositorio,
  type TotalesResumenCompras,
} from './resumen-compras.repositorio.js';

/** Precios de venta del margen de Compras por proveedor (PRECIOS_VENTA_MARGEN del original). */
const PRECIOS_MARGEN: Record<PrecioMargenCompras, { etiqueta: string; descripcion: string }> = {
  ficha: {
    etiqueta: 'Precio de venta de la ficha',
    descripcion:
      'El precio de venta actual del producto, sin IVA (el de la ficha). Muestra cuánto se le ganaría hoy a lo comprado.',
  },
  ultima_venta: {
    etiqueta: 'Último precio vendido',
    descripcion:
      'El precio unitario sin IVA de la última factura de venta validada del producto (ya con descuento). Si nunca se ha vendido, se usa el de la ficha.',
  },
};

/** Configuración del margen de Compras por proveedor (botón Configuración). */
export interface ConfigMargenComprasProveedor extends ConfigMargenCompras {
  opcionesPrecio: Array<{ clave: PrecioMargenCompras; etiqueta: string; descripcion: string }>;
  opcionesTipo: Array<{ clave: 'valor' | 'pct'; etiqueta: string; descripcion: string }>;
}

const activa = (v: string | undefined) => !!v && v !== '0';

/**
 * Informes de compras de la aplicación web (reemplazan custom/informes: resumen_compras,
 * compras_proveedor, compras_mensuales_proveedor y comparativo_compras_anual). Consultan; lo
 * único que escriben es la configuración del margen de Compras por proveedor. Los permisos los
 * exige el controlador (los del menú de cada informe).
 */
@Injectable()
export class InformesComprasService {
  constructor(
    private readonly resumen: ResumenComprasRepositorio,
    private readonly proveedor: ComprasProveedorRepositorio,
    private readonly mensuales: ComprasMensualesRepositorio,
    private readonly comparativo: ComparativoComprasRepositorio,
    private readonly configCompras: ConfigComprasRepositorio,
    private readonly config: ConfigInformesService,
  ) {}

  private async constantes(): Promise<Map<string, string>> {
    return this.config.valores([...CONSTANTES_COMPRAS]);
  }

  private async opciones(v: Map<string, string>): Promise<OpcionesCompras> {
    const [columnasLineaCompra, columnaAlmacenCompra] = await Promise.all([
      this.config.columnas('facture_fourn_det_extrafields'),
      this.configCompras.columnaAlmacenCompra(),
    ]);
    return {
      ocultarDescodificados: activa(v.get('INFORMES_OCULTAR_DESCODIFICADOS')),
      centroCostoActivo: v.get('MAIN_INFO_COSTCENTER') === '1',
      almacenPorPadre:
        Number.parseInt(v.get('INTEGROS_ALMACENES_PADRES_SUCURSALES') ?? '', 10) === 1,
      columnaAlmacenCompra,
      columnasLineaCompra,
    };
  }

  private margen(v: Map<string, string>): ConfigMargenCompras {
    const precio = v.get('INFORMES_COMPRAS_MARGEN_PRECIO');
    return {
      precio: precio === 'ultima_venta' ? 'ultima_venta' : 'ficha',
      // Valores viejos ('pct_venta', 'pct_costo') o vacío → 'pct' (informesTipoMargenNormalizado).
      tipo: v.get('INFORMES_COMPRAS_MARGEN_TIPO') === 'valor' ? 'valor' : 'pct',
      tipoMargen: tipoMargen(v.get('PRECIOS_TIPO_MARGEN')),
    };
  }

  /** Resumen de compras: facturas de proveedor por año y mes (grilla + totales del pie). */
  async consultarResumen(
    entity: number,
    entrada: unknown,
  ): Promise<{ filas: ResumenComprasFila[]; total: number; totales: TotalesResumenCompras }> {
    const { grilla, parametros } = separarParametros<ParametrosResumenCompras>(
      entrada,
      esquemaParametrosResumenCompras,
    );
    return this.resumen.consultar(
      validarConsulta(CAMPOS_RESUMEN_COMPRAS, grilla),
      entity,
      parametros,
    );
  }

  /** Selector de proveedor (con facturas de compra), por nombre. */
  proveedores(
    entity: number,
    q: string | undefined,
  ): Promise<Array<{ id: number; nombre: string }>> {
    return this.resumen.proveedores(entity, (q ?? '').slice(0, 100));
  }

  /** Compras por proveedor: proveedor × producto × factura con margen (grilla + totales). */
  async consultarComprasProveedor(
    entity: number,
    entrada: unknown,
  ): Promise<{ filas: CompraProveedorFila[]; total: number; totales: TotalesComprasProveedor }> {
    const { grilla, parametros } = separarParametros<ParametrosComprasProveedor>(
      entrada,
      esquemaParametrosComprasProveedor,
    );
    const consulta = validarConsulta(CAMPOS_COMPRAS_PROVEEDOR, grilla);
    const v = await this.constantes();
    return this.proveedor.consultar(
      consulta,
      entity,
      parametros,
      await this.opciones(v),
      this.margen(v),
    );
  }

  /** Guarda el precio y la forma del margen (saveMargenConfig); devuelve la configuración nueva. */
  async guardarConfigMargen(
    entidad: number,
    entrada: unknown,
  ): Promise<ConfigMargenComprasProveedor> {
    const c = leerConfigInforme(entrada, {
      precio: {
        valores: Object.keys(PRECIOS_MARGEN),
        error: 'Opción no válida.',
      },
      tipo: { valores: ['valor', 'pct'], error: 'Opción no válida.' },
    });
    await this.config.guardar(
      { INFORMES_COMPRAS_MARGEN_PRECIO: c.precio!, INFORMES_COMPRAS_MARGEN_TIPO: c.tipo! },
      entidad,
    );
    return this.configMargen();
  }

  /** Configuración del margen de Compras por proveedor y sus opciones (getMargenConfig). */
  async configMargen(): Promise<ConfigMargenComprasProveedor> {
    const m = this.margen(await this.constantes());
    const formula: Record<TipoMargen, string> = {
      utilidad: '(Venta − Costo) ÷ Costo × 100',
      rentabilidad: '(Venta − Costo) ÷ Venta × 100',
    };
    return {
      ...m,
      opcionesPrecio: (Object.keys(PRECIOS_MARGEN) as PrecioMargenCompras[]).map((clave) => ({
        clave,
        ...PRECIOS_MARGEN[clave],
      })),
      opcionesTipo: [
        {
          clave: 'valor',
          etiqueta: 'Valor en pesos',
          descripcion: 'Margen = Venta − Costo. Es la ganancia en pesos.',
        },
        {
          clave: 'pct',
          etiqueta: `Porcentaje: ${m.tipoMargen === 'rentabilidad' ? 'Rentabilidad (sobre venta)' : 'Utilidad (sobre costo)'}`,
          descripcion: `Margen = ${formula[m.tipoMargen]}. Es la fórmula de la empresa (Precios > Configuración, tipo de margen). Sin ${m.tipoMargen === 'rentabilidad' ? 'venta' : 'costo'} no aplica ("—").`,
        },
      ],
    };
  }

  /** Compras mensuales por proveedor del año (grilla + totales). */
  async consultarComprasMensuales(
    entity: number,
    entrada: unknown,
  ): Promise<{ filas: CompraMensualFila[]; total: number; totales: TotalesComprasMensuales }> {
    const { grilla, parametros } = separarParametros<ParametrosComprasMensuales>(
      entrada,
      esquemaParametrosComprasMensuales,
    );
    const consulta = validarConsulta(CAMPOS_COMPRAS_MENSUALES, grilla);
    return this.mensuales.consultar(
      consulta,
      entity,
      parametros,
      await this.opciones(await this.constantes()),
    );
  }

  /**
   * Comparativo de compras año vs año. Las columnas dependen de los años y meses de `parametros`
   * (ver camposComparativo); la respuesta los devuelve ordenados como los usa la grilla.
   */
  async consultarComparativo(
    entity: number,
    entrada: unknown,
  ): Promise<{
    filas: ComparativoComprasFila[];
    total: number;
    totales: TotalesComparativoCompras;
    anios: number[];
    meses: number[];
  }> {
    const { grilla, parametros } = separarParametros<ParametrosComparativoCompras>(
      entrada,
      esquemaParametrosComparativoCompras,
    );
    const consulta = validarConsulta(camposComparativo(parametros), grilla);
    const r = await this.comparativo.consultar(
      consulta,
      entity,
      parametros,
      await this.opciones(await this.constantes()),
    );
    return { ...r, ...periodosComparativo(parametros) };
  }
}
