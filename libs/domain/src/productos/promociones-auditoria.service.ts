import { Injectable } from '@nestjs/common';
import type { LegacyEjecutor } from '@erp/database';
import { ConstantesService } from '@erp/domain/configuracion';
import {
  diferencias,
  type Foto,
  filaAuditoria,
  fotoPaso,
  type PasoPromocion,
} from './promociones-auditoria.js';
import { PromocionesAuditoriaRepositorio } from './promociones-auditoria.repositorio.js';

/** Fotos de los pasos tomadas antes de guardar (con los niveles de precio del sistema). */
export interface FotosPromocion {
  id: number;
  pasos: readonly PasoPromocion[];
  niveles: number[];
  antes: Map<PasoPromocion, Foto>;
}

/**
 * Auditoría global por pasos (llx_integros_auditoria_cambios) de integros: `antes()` dentro de la
 * transacción y antes de escribir, `registrar()` al final de la misma transacción. integros la
 * escribe al terminar la petición (fuera de la transacción); aquí va dentro, para que el cambio y su
 * auditoría queden juntos o no quede ninguno.
 */
@Injectable()
export class PromocionesAuditoriaService {
  constructor(
    private readonly repositorio: PromocionesAuditoriaRepositorio,
    private readonly constantes: ConstantesService,
  ) {}

  /** integrosNivelesPrecioSistema: 1..PRODUIT_MULTIPRICES_LIMIT o hasta el nivel más alto usado. */
  async nivelesSistema(ej: LegacyEjecutor): Promise<number[]> {
    const limite = (await this.constantes.valores(['PRODUIT_MULTIPRICES_LIMIT'])).get(
      'PRODUIT_MULTIPRICES_LIMIT',
    );
    let n = /^\s*\d+/.test(limite ?? '') ? Number.parseInt(limite ?? '', 10) : 0;
    if (n <= 0) n = await this.repositorio.nivelMaximoPrecio(ej);
    return Array.from({ length: Math.max(1, n) }, (_, i) => i + 1);
  }

  /**
   * Foto de los pasos antes del cambio. `nueva`: la promoción aún no existe (todo queda como
   * "después").
   */
  async antes(
    ej: LegacyEjecutor,
    id: number,
    pasos: readonly PasoPromocion[],
    nueva = false,
  ): Promise<FotosPromocion> {
    const niveles = await this.nivelesSistema(ej);
    const datos = nueva ? null : await this.repositorio.datosFoto(ej, id);
    return {
      id,
      pasos,
      niveles,
      antes: new Map(pasos.map((p) => [p, fotoPaso(p, datos, niveles)])),
    };
  }

  /** Compara con la foto actual y, si algo cambió, deja la fila. `id` para una recién creada. */
  async registrar(
    tx: LegacyEjecutor,
    fotos: FotosPromocion,
    idUsuario: number,
    ahora: string,
    id = fotos.id,
  ): Promise<void> {
    const datos = await this.repositorio.datosFoto(tx, id);
    const fila = filaAuditoria(
      fotos.pasos.map((paso) => ({
        paso,
        cambios: diferencias(
          fotos.antes.get(paso) ?? (new Map() as Foto),
          fotoPaso(paso, datos, fotos.niveles),
        ),
      })),
    );
    if (!fila || id <= 0) return;
    await this.repositorio.registrar(tx, { id, idUsuario, ahora, ...fila });
  }
}
