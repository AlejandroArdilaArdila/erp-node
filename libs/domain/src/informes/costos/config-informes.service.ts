import { Injectable } from '@nestjs/common';
import { ConstantesService } from '@erp/domain/configuracion';
import { ConfigInformesRepositorio, type TablaColumnas } from './config-informes.repositorio.js';
import { type ColumnasCosto, type TipoMargen, tipoMargen } from './costos-sql.js';

/** Configuración común de los informes: columnas existentes y constantes de Dolibarr. */
@Injectable()
export class ConfigInformesService {
  constructor(
    private readonly repositorio: ConfigInformesRepositorio,
    private readonly constantes: ConstantesService,
  ) {}

  columnas(tabla: TablaColumnas): Promise<ReadonlySet<string>> {
    return this.repositorio.columnas(tabla);
  }

  async columnasCosto(): Promise<ColumnasCosto> {
    const [producto, lineaCompra, precioProveedor] = await Promise.all([
      this.repositorio.columnas('product_extrafields'),
      this.repositorio.columnas('facture_fourn_det_extrafields'),
      this.repositorio.columnas('product_fournisseur_price_extrafields'),
    ]);
    return { producto, lineaCompra, precioProveedor };
  }

  /**
   * Fuente del costo, si muestra el costo con IVA, la fórmula del margen y si hay centros de
   * costo, con las constantes del informe (getDolGlobalString). Una fuente desconocida o vacía
   * pasa a `porDefecto`.
   */
  async opcionesCosto<F extends string>(
    constanteFuente: string,
    constanteIva: string,
    fuentes: readonly F[],
    porDefecto: F,
  ): Promise<{ fuente: F; conIva: boolean; tipoMargen: TipoMargen; centroCostoActivo: boolean }> {
    const v = await this.constantes.valores([
      constanteFuente,
      constanteIva,
      'PRECIOS_TIPO_MARGEN',
      'MAIN_INFO_COSTCENTER',
    ]);
    const fuente = v.get(constanteFuente);
    return {
      fuente:
        fuente && (fuentes as readonly string[]).includes(fuente) ? (fuente as F) : porDefecto,
      conIva: v.get(constanteIva) === 'con',
      tipoMargen: tipoMargen(v.get('PRECIOS_TIPO_MARGEN')),
      centroCostoActivo: v.get('MAIN_INFO_COSTCENTER') === '1',
    };
  }

  /** ¿La empresa maneja centros de costo? (MAIN_INFO_COSTCENTER = 1, informesCentroCostoActivo) */
  async centroCostoActivo(): Promise<boolean> {
    const v = await this.constantes.valores(['MAIN_INFO_COSTCENTER']);
    return v.get('MAIN_INFO_COSTCENTER') === '1';
  }

  /** Valores de constantes de Dolibarr (llx_const, la entidad 1 gana sobre la 0). */
  valores(nombres: string[]): Promise<Map<string, string>> {
    return this.constantes.valores(nombres);
  }
}
