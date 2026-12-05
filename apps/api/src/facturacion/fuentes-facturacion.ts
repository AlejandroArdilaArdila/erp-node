import { Injectable } from '@nestjs/common';
import { ConstantesService } from '@erp/domain/configuracion';
import type { FuentesDetalleFactura, FuentesListadoFacturas } from '@erp/domain/facturacion';
import { AperturasCajaService } from '@erp/domain/pos';
import { ProductosService } from '@erp/domain/productos';
import { PuntosService, TercerosService } from '@erp/domain/terceros';

/**
 * Consultas de terceros, productos, configuración y pos que el dominio facturación
 * necesita y no puede importar (esos dominios dependen de facturación).
 */
@Injectable()
export class FuentesFacturacion {
  readonly detalle: FuentesDetalleFactura;
  readonly listado: FuentesListadoFacturas;

  constructor(
    terceros: TercerosService,
    puntos: PuntosService,
    productos: ProductosService,
    constantes: ConstantesService,
    aperturas: AperturasCajaService,
  ) {
    this.detalle = {
      clientes: (ids) => terceros.basicosPorIds(ids),
      puntos: (idCliente, idFactura) => puntos.deFactura(idCliente, idFactura),
      productos: (ids) => productos.paraFactura(ids),
      constantes: (nombres) => constantes.valores(nombres),
    };
    this.listado = {
      clientes: (ids) => terceros.basicosPorIds(ids),
      productos: (ids) => productos.basicosPorIds(ids),
      productosQueContienen: (texto) => productos.idsQueContienen(texto),
      aperturas: (filtro) => aperturas.idsAperturas(filtro),
      refLocalesDeAperturas: (ids) => aperturas.refLocalesDeAperturas(ids),
    };
  }
}
