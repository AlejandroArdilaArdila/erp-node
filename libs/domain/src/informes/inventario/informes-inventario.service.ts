import { BadRequestException, Injectable } from '@nestjs/common';
import { literalLike, validarConsulta } from '@erp/database';
import { z } from 'zod';
import { ConfigInformesService, leerConfigInforme } from '../costos/config-informes.service.js';
import {
  ETIQUETAS_FUENTE_COSTO,
  FUENTES_COSTO,
  type FuenteCosto,
  type TipoMargen,
  tipoMargen,
} from '../costos/costos-sql.js';
import { FECHA, ids, separarParametros } from '../ventas/filtros-ventas.js';
import {
  type AjusteSalidaFila,
  AjustesSalidaRepositorio,
  CAMPOS_AJUSTES_SALIDA,
  type ParametrosAjustesSalida,
  type TotalesAjustesSalida,
} from './ajustes-salida.repositorio.js';
import {
  condicionContiene,
  constanteActiva,
  CONSTANTES_INVENTARIO,
  type OpcionesInventario,
  separadoresBusqueda,
} from './filtros-inventario.js';
import {
  CAMPOS_INVENTARIO,
  type FiltrosInventario,
  type InventarioFila,
  InventarioRepositorio,
  type OpcionesInformeInventario,
  type TotalesInventario,
} from './inventario.repositorio.js';
import {
  CAMPOS_MERCANCIA_AGOTADA,
  type MercanciaAgotadaFila,
  MercanciaAgotadaRepositorio,
} from './mercancia-agotada.repositorio.js';
import {
  CAMPOS_REABASTECIMIENTO,
  type ReabastecimientoFila,
  ReabastecimientoRepositorio,
} from './reabastecimiento.repositorio.js';

const esquemaAjustes = z
  .object({
    fechaDesde: z.string().regex(FECHA),
    fechaHasta: z.string().regex(FECHA),
    usuarios: ids,
  })
  .strict()
  .refine((p) => p.fechaDesde <= p.fechaHasta, 'fechaDesde debe ser anterior o igual a fechaHasta');

const esquemaInventario = z.object({ categorias: ids, productos: ids }).strict();

type FuenteInventario = Exclude<FuenteCosto, 'venta'>;
/** Fuentes del costo del inventario: todas menos el costo registrado en la venta (no hay venta). */
const FUENTES_INVENTARIO = FUENTES_COSTO.filter((f): f is FuenteInventario => f !== 'venta');
const CONSTANTES_INFORME_INVENTARIO = [
  ...CONSTANTES_INVENTARIO,
  'INFORMES_INVENTARIO_COSTO',
  'INFORMES_INVENTARIO_COSTO_IVA',
  'INFORMES_INVENTARIO_ALMACENES',
  'PRECIOS_TIPO_MARGEN',
  'INTEGROS_ALMACENES_PADRES_SUCURSALES',
];

/** Configuración activa del informe Inventario (botón Configuración). */
export interface ConfigCostoInventario {
  fuente: FuenteInventario;
  opciones: Array<{ clave: FuenteInventario; etiqueta: string }>;
  /** 'con': costo unitario y total con el IVA de la ficha (el margen siempre sin IVA). */
  iva: 'con' | 'sin';
  /** 'todos': cada producto en cada almacén; 'suyos': solo en los almacenes del producto. */
  almacenes: 'todos' | 'suyos';
  tipoMargen: TipoMargen;
}

/**
 * Informes de inventario de la aplicación web (reemplazan custom/informes: inventario,
 * mercancia_agotada, reabastecimiento y ajustes_salida). Solo consulta; las exportaciones siguen en Dolibarr. Los
 * permisos los exige el controlador (los del menú de cada informe).
 */
@Injectable()
export class InformesInventarioService {
  constructor(
    private readonly agotada: MercanciaAgotadaRepositorio,
    private readonly reabastecimiento: ReabastecimientoRepositorio,
    private readonly ajustes: AjustesSalidaRepositorio,
    private readonly inventario: InventarioRepositorio,
    private readonly config: ConfigInformesService,
  ) {}

  private async opciones(): Promise<OpcionesInventario> {
    const v = await this.config.valores(CONSTANTES_INVENTARIO);
    return {
      stockDeServicios: constanteActiva(v.get('STOCK_SUPPORTS_SERVICES')),
      ocultarDescodificados: constanteActiva(v.get('INFORMES_OCULTAR_DESCODIFICADOS')),
    };
  }

  async mercanciaAgotada(
    entity: number,
    entrada: unknown,
  ): Promise<{ filas: MercanciaAgotadaFila[]; total: number }> {
    const consulta = validarConsulta(CAMPOS_MERCANCIA_AGOTADA, entrada);
    return this.agotada.consultar(consulta, entity, await this.opciones());
  }

  async reabastecimientoProductos(
    entity: number,
    entrada: unknown,
  ): Promise<{ filas: ReabastecimientoFila[]; total: number }> {
    const consulta = validarConsulta(CAMPOS_REABASTECIMIENTO, entrada);
    return this.reabastecimiento.consultar(consulta, entity, await this.opciones());
  }

  async ajustesSalida(
    entrada: unknown,
  ): Promise<{ filas: AjusteSalidaFila[]; total: number; totales: TotalesAjustesSalida }> {
    const { grilla, parametros } = separarParametros<ParametrosAjustesSalida>(
      entrada,
      esquemaAjustes,
    );
    return this.ajustes.consultar(validarConsulta(CAMPOS_AJUSTES_SALIDA, grilla), parametros);
  }

  /** Constantes del informe Inventario (fuente desconocida o vacía → precio de costo de la ficha). */
  private async opcionesInformeInventario(): Promise<Omit<OpcionesInformeInventario, 'columnas'>> {
    const v = await this.config.valores(CONSTANTES_INFORME_INVENTARIO);
    const fuente = v.get('INFORMES_INVENTARIO_COSTO');
    return {
      stockDeServicios: constanteActiva(v.get('STOCK_SUPPORTS_SERVICES')),
      ocultarDescodificados: constanteActiva(v.get('INFORMES_OCULTAR_DESCODIFICADOS')),
      fuente: FUENTES_INVENTARIO.find((f) => f === fuente) ?? 'costo',
      conIva: v.get('INFORMES_INVENTARIO_COSTO_IVA') === 'con',
      tipoMargen: tipoMargen(v.get('PRECIOS_TIPO_MARGEN')),
      almacenes: v.get('INFORMES_INVENTARIO_ALMACENES') === 'suyos' ? 'suyos' : 'todos',
      padresSucursales:
        Number.parseInt(v.get('INTEGROS_ALMACENES_PADRES_SUCURSALES') ?? '', 10) === 1,
    };
  }

  /** Informe Inventario: existencias por producto, almacén y lote (grilla + totales). */
  async consultarInventario(
    entity: number,
    entrada: unknown,
  ): Promise<{ filas: InventarioFila[]; total: number; totales: TotalesInventario }> {
    const { grilla, parametros } = separarParametros<FiltrosInventario>(entrada, esquemaInventario);
    const consulta = validarConsulta(CAMPOS_INVENTARIO, grilla);
    const [o, columnas] = await Promise.all([
      this.opcionesInformeInventario(),
      this.config.columnasCosto(),
    ]);
    return this.inventario.consultar(consulta, entity, parametros, { ...o, columnas });
  }

  async configCostoInventario(): Promise<ConfigCostoInventario> {
    const o = await this.opcionesInformeInventario();
    return {
      fuente: o.fuente,
      opciones: FUENTES_INVENTARIO.map((clave) => ({
        clave,
        etiqueta: ETIQUETAS_FUENTE_COSTO[clave],
      })),
      iva: o.conIva ? 'con' : 'sin',
      almacenes: o.almacenes,
      tipoMargen: o.tipoMargen,
    };
  }

  /**
   * Guarda la fuente del costo, su IVA y los almacenes (saveCostoConfig); devuelve la
   * configuración nueva. El IVA y los almacenes que no lleguen quedan como estaban.
   */
  async guardarConfigCostoInventario(
    entidad: number,
    entrada: unknown,
  ): Promise<ConfigCostoInventario> {
    const c = leerConfigInforme(entrada, {
      fuente: { valores: FUENTES_INVENTARIO, error: 'Opción de costo no válida.' },
      iva: { valores: ['sin', 'con'], opcional: true, error: 'Opción de IVA no válida.' },
      almacenes: {
        valores: ['todos', 'suyos'],
        opcional: true,
        error: 'Opción de almacenes no válida.',
      },
    });
    await this.config.guardar(
      {
        INFORMES_INVENTARIO_COSTO: c.fuente!,
        ...(c.iva ? { INFORMES_INVENTARIO_COSTO_IVA: c.iva } : {}),
        ...(c.almacenes ? { INFORMES_INVENTARIO_ALMACENES: c.almacenes } : {}),
      },
      entidad,
    );
    return this.configCostoInventario();
  }

  /** Selector de productos del informe: hasta 50 por ref, nombre o código de barras. */
  async productosInventario(
    entity: number,
    q: unknown,
  ): Promise<Array<{ id: number; texto: string | null }>> {
    if (q !== undefined && typeof q !== 'string') {
      throw new BadRequestException({ error: 'Búsqueda inválida.' });
    }
    const busqueda = (q ?? '').trim();
    if (busqueda.length > 200) throw new BadRequestException({ error: 'Búsqueda muy larga.' });
    const v = await this.config.valores([
      'STOCK_SUPPORTS_SERVICES',
      'SEPARADOR_BUSQUEDA',
      'SEPARADOR_BUSQUEDA_O',
    ]);
    return this.inventario.buscarProductos(
      entity,
      constanteActiva(v.get('STOCK_SUPPORTS_SERVICES')),
      busqueda
        ? {
            texto: condicionContiene(
              "CONCAT_WS(' ', p.ref, p.label, p.barcode)",
              busqueda,
              separadoresBusqueda(v),
            ),
            codigoBarras: `%${literalLike(busqueda)}%`,
          }
        : null,
    );
  }
}
