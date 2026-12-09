import { BadRequestException, Injectable } from '@nestjs/common';
import { validarConsulta } from '@erp/database';
import { ConfigInformesService, leerConfigInforme } from '../costos/config-informes.service.js';
import {
  ETIQUETAS_FUENTE_COSTO,
  type FuenteCosto,
  FUENTES_COSTO,
  type TipoMargen,
  tipoMargen,
} from '../costos/costos-sql.js';
import { separarParametros } from '../ventas/filtros-ventas.js';
import {
  esquemaParametrosIngresos,
  esquemaParametrosMargen,
  esquemaParametrosUtilidad,
  type ParametrosIngresos,
  type ParametrosMargen,
  type ParametrosUtilidad,
} from './filtros-rentabilidad.js';
import {
  CAMPOS_INGRESOS,
  type IngresoClienteFila,
  IngresosClienteRepositorio,
  type TotalesIngresos,
} from './ingresos-cliente.repositorio.js';
import {
  CAMPOS_MARGEN,
  type MargenProductoFila,
  MargenProductoRepositorio,
} from './margen-producto.repositorio.js';
import { type FormaMargen, formaMargen, type OpcionesMargen } from './margen-sql.js';
import {
  type OpcionSelector,
  SelectoresRentabilidadRepositorio,
} from './selectores-rentabilidad.repositorio.js';
import {
  CAMPOS_UTILIDAD,
  type TotalesUtilidad,
  type UtilidadFila,
  UtilidadFacturaRepositorio,
} from './utilidad-factura.repositorio.js';

/** Constantes de cada informe y sus valores por defecto (configMargen de cada API). */
const CONFIG = {
  utilidad: {
    fuente: 'INFORMES_UTILIDAD_COSTO',
    forma: 'INFORMES_UTILIDAD_TIPO',
    fuentePorDefecto: 'venta',
    formaPorDefecto: 'pct',
  },
  margen: {
    fuente: 'INFORMES_MARGEN_COSTO',
    forma: 'INFORMES_MARGEN_TIPO',
    fuentePorDefecto: 'venta',
    formaPorDefecto: 'valor',
  },
} as const satisfies Record<
  string,
  { fuente: string; forma: string; fuentePorDefecto: FuenteCosto; formaPorDefecto: FormaMargen }
>;
type InformeConMargen = keyof typeof CONFIG;

/** Configuración del costo y el margen de un informe (margenConfig). */
export interface ConfigMargenRentabilidad {
  fuente: FuenteCosto;
  /** 'valor': margen en pesos; 'pct': en % con la fórmula de la empresa. */
  forma: FormaMargen;
  /** Fórmula del % (PRECIOS_TIPO_MARGEN). */
  tipoMargen: TipoMargen;
  opcionesFuente: Array<{ clave: FuenteCosto; etiqueta: string }>;
  opcionesForma: Array<{ clave: FormaMargen; etiqueta: string }>;
}

const ETIQUETA_FORMULA: Record<TipoMargen, string> = {
  rentabilidad: 'Rentabilidad: (Venta − Costo) ÷ Venta × 100',
  utilidad: 'Utilidad: (Venta − Costo) ÷ Costo × 100',
};

/**
 * Informes de rentabilidad de la aplicación web (solo consulta). Reemplazan las grillas de
 * custom/informes:
 *  - utilidad_factura.php (UtilidadfacturaApi): permiso ver_informe_utilidad_factura;
 *  - margen_producto.php (MargenporproductoApi): permiso ver_informe_margen_producto;
 *  - ingresos_cliente.php (InformesApi::ingresosPorCliente): permiso ver_informe_ingresos_cliente.
 * Los permisos los exige el controlador; con el del informe también se cambia la configuración
 * del costo y el margen (saveMargenConfig).
 */
@Injectable()
export class InformesRentabilidadService {
  constructor(
    private readonly utilidad: UtilidadFacturaRepositorio,
    private readonly margen: MargenProductoRepositorio,
    private readonly ingresos: IngresosClienteRepositorio,
    private readonly selectores: SelectoresRentabilidadRepositorio,
    private readonly config: ConfigInformesService,
  ) {}

  /** Fuente del costo y forma del margen con las constantes del informe (informesFuenteCostoConfigurada). */
  private async opciones(informe: InformeConMargen): Promise<Omit<OpcionesMargen, 'columnas'>> {
    const c = CONFIG[informe];
    const v = await this.config.valores([c.fuente, c.forma, 'PRECIOS_TIPO_MARGEN']);
    const fuente = v.get(c.fuente);
    return {
      fuente:
        fuente && (FUENTES_COSTO as readonly string[]).includes(fuente)
          ? (fuente as FuenteCosto)
          : c.fuentePorDefecto,
      forma: formaMargen(v.get(c.forma), c.formaPorDefecto),
      tipoMargen: tipoMargen(v.get('PRECIOS_TIPO_MARGEN')),
    };
  }

  private async opcionesConColumnas(informe: InformeConMargen): Promise<OpcionesMargen> {
    const [o, columnas] = await Promise.all([this.opciones(informe), this.config.columnasCosto()]);
    return { ...o, columnas };
  }

  async configMargen(informe: InformeConMargen): Promise<ConfigMargenRentabilidad> {
    const o = await this.opciones(informe);
    return {
      ...o,
      opcionesFuente: FUENTES_COSTO.map((clave) => ({
        clave,
        etiqueta: ETIQUETAS_FUENTE_COSTO[clave],
      })),
      opcionesForma: [
        { clave: 'valor', etiqueta: 'Valor en pesos' },
        { clave: 'pct', etiqueta: `Porcentaje: ${ETIQUETA_FORMULA[o.tipoMargen]}` },
      ],
    };
  }

  /** Guarda la fuente del costo y la forma del margen (saveMargenConfig); devuelve la nueva. */
  async guardarConfigMargen(
    informe: InformeConMargen,
    entidad: number,
    entrada: unknown,
  ): Promise<ConfigMargenRentabilidad> {
    const c = leerConfigInforme(entrada, {
      fuente: { valores: FUENTES_COSTO, error: 'Opción no válida.' },
      forma: { valores: ['valor', 'pct'], error: 'Opción no válida.' },
    });
    const k = CONFIG[informe];
    await this.config.guardar({ [k.fuente]: c.fuente!, [k.forma]: c.forma! }, entidad);
    return this.configMargen(informe);
  }

  /** Grilla de Utilidad real (listUtilidad). */
  async consultarUtilidad(
    entity: number,
    entrada: unknown,
  ): Promise<{
    filas: UtilidadFila[];
    total: number;
    totales: TotalesUtilidad;
    forma: FormaMargen;
  }> {
    const { grilla, parametros } = separarParametros<ParametrosUtilidad>(
      entrada,
      esquemaParametrosUtilidad,
    );
    const consulta = validarConsulta(CAMPOS_UTILIDAD, grilla);
    const o = await this.opcionesConColumnas('utilidad');
    const r = await this.utilidad.consultar(consulta, entity, parametros, o);
    return { ...r, forma: o.forma };
  }

  /** Grilla de Margen por producto (listMargenPorProducto). */
  async consultarMargen(
    entity: number,
    entrada: unknown,
  ): Promise<{ filas: MargenProductoFila[]; total: number; forma: FormaMargen }> {
    const { grilla, parametros } = separarParametros<ParametrosMargen>(
      entrada,
      esquemaParametrosMargen,
    );
    const consulta = validarConsulta(CAMPOS_MARGEN, grilla);
    const o = await this.opcionesConColumnas('margen');
    const r = await this.margen.consultar(consulta, entity, parametros, o);
    return { ...r, forma: o.forma };
  }

  /** Grilla de Ingresos por cliente (ingresosPorCliente). */
  async consultarIngresos(
    entity: number,
    entrada: unknown,
  ): Promise<{ filas: IngresoClienteFila[]; total: number; totales: TotalesIngresos }> {
    const { grilla, parametros } = separarParametros<ParametrosIngresos>(
      entrada,
      esquemaParametrosIngresos,
    );
    const consulta = validarConsulta(CAMPOS_INGRESOS, grilla);
    return this.ingresos.consultar(consulta, entity, parametros);
  }

  private busqueda(q: unknown): string {
    if (q !== undefined && typeof q !== 'string') {
      throw new BadRequestException({ error: 'Búsqueda inválida.' });
    }
    const texto = (q ?? '').trim();
    if (texto.length > 200) throw new BadRequestException({ error: 'Búsqueda muy larga.' });
    return texto;
  }

  /** Clientes con facturas para el filtro (getTerceros). */
  async terceros(entity: number, q: unknown): Promise<OpcionSelector[]> {
    return this.selectores.terceros(entity, this.busqueda(q));
  }

  /** Productos y servicios para el filtro de Margen por producto (getProductos). */
  async productos(entity: number, q: unknown): Promise<OpcionSelector[]> {
    return this.selectores.productos(entity, this.busqueda(q));
  }

  /** Categorías de producto para el filtro de Margen por producto (getCategorias). */
  async categorias(entity: number, q: unknown): Promise<OpcionSelector[]> {
    return this.selectores.categorias(entity, this.busqueda(q));
  }
}
