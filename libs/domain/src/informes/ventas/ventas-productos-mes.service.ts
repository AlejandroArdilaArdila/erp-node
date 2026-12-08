import { BadRequestException, Injectable } from '@nestjs/common';
import { validarConsulta } from '@erp/database';
import { ConfigInformesService, leerConfigInforme } from '../costos/config-informes.service.js';
import {
  descripcionesFuenteCosto,
  ETIQUETAS_FUENTE_COSTO,
  FUENTES_COSTO,
  type FuenteCosto,
  type TipoMargen,
} from '../costos/costos-sql.js';
import { armarExplicacion, type ExplicacionMargen, idExplicacion } from './explicar-margen.js';
import {
  esquemaParametrosVentasMes,
  type ParametrosVentasMes,
  separarParametros,
} from './filtros-ventas.js';
import {
  camposVentasProductosMes,
  type DiaVentaProductoMes,
  type OpcionesVentasProductosMes,
  type TotalesVentasProductosMes,
  type VentaProductoMesFila,
  VentasProductosMesRepositorio,
} from './ventas-productos-mes.repositorio.js';

export interface ConfigCostoVentasProductosMes {
  fuente: FuenteCosto;
  opciones: Array<{ clave: FuenteCosto; etiqueta: string }>;
  iva: 'con' | 'sin';
  tipoMargen: TipoMargen;
}

/**
 * Informe "Ventas de productos por mes" de la aplicación web (reemplaza
 * custom/informes/src/informes/ventas_productos_por_mes.php: la grilla cliente × producto y su
 * detalle por día). Permiso: informes.informes.ver_informe_ventas_productos (el del menú de
 * Dolibarr). La fuente del costo y su IVA se leen de INFORMES_VPPM_COSTO (por defecto PMP) y
 * INFORMES_VPPM_COSTO_IVA; se cambian con export_informe_ventas_productos (saveCostoConfig).
 */
@Injectable()
export class VentasProductosMesService {
  constructor(
    private readonly repositorio: VentasProductosMesRepositorio,
    private readonly config: ConfigInformesService,
  ) {}

  private async opciones(): Promise<OpcionesVentasProductosMes> {
    const [o, columnas, extras] = await Promise.all([
      this.config.opcionesCosto(
        'INFORMES_VPPM_COSTO',
        'INFORMES_VPPM_COSTO_IVA',
        FUENTES_COSTO,
        'pmp',
      ),
      this.config.columnasCosto(),
      this.config.columnas('facture_extrafields'),
    ]);
    return { ...o, columnas, columnaAlmacenVenta: extras.has('fk_almacen_venta') };
  }

  async configCosto(): Promise<ConfigCostoVentasProductosMes> {
    const o = await this.config.opcionesCosto(
      'INFORMES_VPPM_COSTO',
      'INFORMES_VPPM_COSTO_IVA',
      FUENTES_COSTO,
      'pmp',
    );
    return {
      fuente: o.fuente,
      opciones: FUENTES_COSTO.map((clave) => ({ clave, etiqueta: ETIQUETAS_FUENTE_COSTO[clave] })),
      iva: o.conIva ? 'con' : 'sin',
      tipoMargen: o.tipoMargen,
    };
  }

  /** Guarda la fuente del costo y su IVA (saveCostoConfig); devuelve la configuración nueva. */
  async guardarConfigCosto(
    entidad: number,
    entrada: unknown,
  ): Promise<ConfigCostoVentasProductosMes> {
    const c = leerConfigInforme(entrada, {
      fuente: { valores: FUENTES_COSTO, error: 'Opción de costo no válida.' },
      iva: { valores: ['sin', 'con'], opcional: true, error: 'Opción de IVA no válida.' },
    });
    await this.config.guardar(
      { INFORMES_VPPM_COSTO: c.fuente!, ...(c.iva ? { INFORMES_VPPM_COSTO_IVA: c.iva } : {}) },
      entidad,
    );
    return this.configCosto();
  }

  async consultar(
    entity: number,
    entrada: unknown,
  ): Promise<{
    filas: VentaProductoMesFila[];
    total: number;
    totales: TotalesVentasProductosMes;
  }> {
    const { grilla, parametros } = separarParametros<ParametrosVentasMes>(
      entrada,
      esquemaParametrosVentasMes,
    );
    const o = await this.opciones();
    const consulta = validarConsulta(
      camposVentasProductosMes(parametros.modoRentabilidad, o.tipoMargen),
      grilla,
    );
    return this.repositorio.consultar(consulta, entity, parametros, o);
  }

  /** Detalle por día de una fila: `idCliente` e `idProducto`, con los mismos `parametros`. */
  async detalleDiario(entity: number, entrada: unknown): Promise<DiaVentaProductoMes[]> {
    const { idCliente, idProducto, ...resto } = (
      entrada && typeof entrada === 'object' ? entrada : {}
    ) as Record<string, unknown>;
    const ok = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0;
    if (!ok(idCliente) || !ok(idProducto)) {
      throw new BadRequestException({ error: 'Falta el cliente o el producto.' });
    }
    const { parametros } = separarParametros<ParametrosVentasMes>(
      resto,
      esquemaParametrosVentasMes,
    );
    return this.repositorio.detalleDiario(
      entity,
      idCliente,
      idProducto,
      parametros,
      await this.opciones(),
    );
  }

  /**
   * "¿Cómo se calculó?" de una fila (explicarRentabilidad): `idProducto`, `idCliente` (opcional:
   * sin él, todos los clientes) y los mismos `parametros` de la grilla.
   */
  async explicar(entity: number, entrada: unknown): Promise<ExplicacionMargen> {
    const { idProducto, idCliente, ...resto } = (
      entrada && typeof entrada === 'object' ? entrada : {}
    ) as Record<string, unknown>;
    const id = idExplicacion(idProducto, 'Falta el producto.');
    const cliente =
      idCliente === undefined || idCliente === null || idCliente === 0
        ? null
        : idExplicacion(idCliente, 'Cliente no válido.');
    const { parametros } = separarParametros<ParametrosVentasMes>(
      resto,
      esquemaParametrosVentasMes,
    );
    const [o, constantes] = await Promise.all([
      this.opciones(),
      this.config.valores(['PRECIOS_MARGEN_MINIMO', 'INFORMES_MARGEN_UMBRAL_BAJO']),
    ]);
    const datos = await this.repositorio.explicar(entity, id, cliente, parametros, o);
    return armarExplicacion(datos, {
      desde: parametros.fechaDesde,
      hasta: parametros.fechaHasta,
      tipo: o.tipoMargen,
      fuente: {
        clave: o.fuente,
        etiqueta: ETIQUETAS_FUENTE_COSTO[o.fuente],
        descripcion: descripcionesFuenteCosto(o.columnas)[o.fuente],
      },
      constantes,
    });
  }
}
