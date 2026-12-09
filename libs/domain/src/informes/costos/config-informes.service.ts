import { BadRequestException, Injectable } from '@nestjs/common';
import { ConstantesService } from '@erp/domain/configuracion';
import { TransaccionesLegado } from '@erp/database';
import { ConfigInformesRepositorio, type TablaColumnas } from './config-informes.repositorio.js';
import { type ColumnasCosto, type TipoMargen, tipoMargen } from './costos-sql.js';

/** Configuración común de los informes: columnas existentes y constantes de Dolibarr. */
@Injectable()
export class ConfigInformesService {
  constructor(
    private readonly repositorio: ConfigInformesRepositorio,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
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

  /**
   * dolibarr_set_const de la configuración de un informe (botón Configuración): guarda en la
   * entidad del usuario solo las constantes que cambian, en una transacción. Aplica para todos los
   * usuarios del informe, como en Dolibarr.
   */
  async guardar(constantes: Record<string, string>, entidad: number): Promise<void> {
    const actuales = await this.constantes.deEntidad(Object.keys(constantes), entidad);
    const antes = new Map(actuales.map((c) => [c.nombre, c.valor]));
    const cambiadas = Object.entries(constantes).filter(([k, v]) => antes.get(k) !== v);
    if (cambiadas.length === 0) return;
    await this.transacciones.ejecutar(async (tx) => {
      for (const [k, v] of cambiadas) await this.constantes.guardar(tx, k, v, entidad);
    });
  }
}

/** Un campo de la configuración de un informe: sus valores válidos y el error si no lo es. */
export interface CampoConfigInforme {
  valores: readonly string[];
  /** Sin él en el cuerpo se deja el valor guardado (el IVA y los almacenes, como en Dolibarr). */
  opcional?: boolean;
  error: string;
}

/**
 * Lee el cuerpo de un POST de configuración: un objeto solo con esos campos, cada uno con uno de
 * sus valores. Devuelve los que llegaron. 400 con el texto de Dolibarr si alguno no es válido.
 */
export function leerConfigInforme<K extends string>(
  entrada: unknown,
  campos: Record<K, CampoConfigInforme>,
): Partial<Record<K, string>> {
  if (!entrada || typeof entrada !== 'object' || Array.isArray(entrada)) {
    throw new BadRequestException({ error: 'Configuración inválida.' });
  }
  const cuerpo = entrada as Record<string, unknown>;
  const extra = Object.keys(cuerpo).find((k) => !(k in campos));
  if (extra) throw new BadRequestException({ error: `Campo desconocido: ${extra}.` });
  const salida: Partial<Record<K, string>> = {};
  for (const [k, c] of Object.entries(campos) as Array<[K, CampoConfigInforme]>) {
    const v = cuerpo[k];
    if (v === undefined && c.opcional) continue;
    if (typeof v !== 'string' || !c.valores.includes(v)) {
      throw new BadRequestException({ error: c.error });
    }
    salida[k] = v;
  }
  return salida;
}
