import { BadRequestException, Injectable } from '@nestjs/common';
import { validarConsulta } from '@erp/database';
import { ConfigInformesService } from '../costos/config-informes.service.js';
import {
  esquemaParametrosVentasCliente,
  type ParametrosVentasCliente,
  separarParametros,
} from './filtros-ventas.js';
import {
  CAMPOS_VENTAS_CLIENTE,
  type FacturaDeFilaCliente,
  type OpcionesVentasCliente,
  type TotalesVentasCliente,
  type VentaClienteFila,
  VentasClienteRepositorio,
} from './ventas-cliente.repositorio.js';

/**
 * Informe "Ventas por cliente" de la aplicación web (reemplaza
 * custom/informes/src/informes/ventas_cliente.php: la grilla cliente × producto y el detalle de
 * facturas de una fila). Permiso: informes.informes.ver_informe_compras_cliente (el del informe en
 * Dolibarr; el nombre viene de cuando se llamaba "compras por cliente"). La rentabilidad, que el
 * original solo muestra en el Excel y el PDF, y la exportación siguen en Dolibarr por ahora.
 */
@Injectable()
export class VentasClienteService {
  constructor(
    private readonly repositorio: VentasClienteRepositorio,
    private readonly config: ConfigInformesService,
  ) {}

  private async opciones(): Promise<OpcionesVentasCliente> {
    const [centroCostoActivo, extras] = await Promise.all([
      this.config.centroCostoActivo(),
      this.config.columnas('facture_extrafields'),
    ]);
    return {
      centroCostoActivo,
      columnaAlmacenVenta: extras.has('fk_almacen_venta'),
    };
  }

  async consultar(
    entity: number,
    entrada: unknown,
  ): Promise<{ filas: VentaClienteFila[]; total: number; totales: TotalesVentasCliente }> {
    const { grilla, parametros } = separarParametros<ParametrosVentasCliente>(
      entrada,
      esquemaParametrosVentasCliente,
    );
    const consulta = validarConsulta(CAMPOS_VENTAS_CLIENTE, grilla);
    return this.repositorio.consultar(consulta, entity, parametros, await this.opciones());
  }

  /**
   * Facturas de una fila: `idTercero` e `idProducto`, con los mismos `parametros` y filtros de la
   * grilla (solo los de fila cambian qué líneas cuentan). La suma de sus cantidades es la de la fila.
   */
  async facturasDeFila(entity: number, entrada: unknown): Promise<FacturaDeFilaCliente[]> {
    const { idTercero, idProducto, ...resto } = (
      entrada && typeof entrada === 'object' ? entrada : {}
    ) as Record<string, unknown>;
    const ok = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0;
    if (!ok(idTercero) || !ok(idProducto)) {
      throw new BadRequestException({ error: 'Falta el cliente o el producto.' });
    }
    const { grilla, parametros } = separarParametros<ParametrosVentasCliente>(
      resto,
      esquemaParametrosVentasCliente,
    );
    const consulta = validarConsulta(CAMPOS_VENTAS_CLIENTE, grilla);
    return this.repositorio.facturasDeFila(
      entity,
      idTercero,
      idProducto,
      parametros,
      await this.opciones(),
      consulta.filtros,
    );
  }
}
