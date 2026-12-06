import { ConflictException, Injectable } from '@nestjs/common';
import type { LegacyEjecutor } from '@erp/database';
import { formatearFecha, Reloj } from '@erp/shared';
import {
  DocumentoSoporteRepositorio,
  type ResolucionSoporte,
} from './documento-soporte.repositorio.js';

const SIN_RESOLUCION =
  'No hay una resolución de documento soporte activa y vigente para asignar el consecutivo. Configure una en Facturación electrónica > Documento soporte.';

/** Una resolución que se puede usar hoy, con la ref que daría. */
export interface OpcionResolucionSoporte extends ResolucionSoporte {
  siguiente: string;
}

/**
 * Consecutivo del documento soporte (cuenta de cobro) y de su nota de ajuste por resolución de la
 * DIAN (integros getNextRefCC, lib/integros.lib.php, y el diálogo de validar de fourn/card.php):
 * prefijo + (último número usado + 1), al menos el "desde" de la resolución y nunca más allá del
 * "hasta".
 *
 * Corrige integros: "hoy" es la fecha de Bogotá (integros la tomaba en UTC: de 7 p. m. a medianoche
 * ya era mañana); solo cuentan las refs que son el prefijo seguido de dígitos, de la empresa (el
 * LIKE de integros mezclaba prefijos como DS y DSE y todas las empresas); el llamador lo toma con el
 * candado de la numeración de compras (integros no tenía, dos validaciones podían tomar el mismo);
 * la resolución elegida que ya no sirve da un error claro (integros no la mostraba).
 */
@Injectable()
export class DocumentoSoporteService {
  constructor(
    private readonly repositorio: DocumentoSoporteRepositorio,
    private readonly reloj: Reloj,
  ) {}

  private hoy(): string {
    return formatearFecha(this.reloj.ahora());
  }

  /** Las resoluciones vigentes con la ref que daría cada una (las agotadas no aparecen). */
  async opciones(
    tx: LegacyEjecutor,
    nota: boolean,
    entidad: number,
  ): Promise<OpcionResolucionSoporte[]> {
    const opciones: OpcionResolucionSoporte[] = [];
    for (const r of await this.repositorio.resolucionesVigentes(tx, nota, this.hoy())) {
      const siguiente = await this.siguienteDe(tx, r, entidad);
      if (siguiente) opciones.push({ ...r, siguiente });
    }
    return opciones;
  }

  /**
   * La ref con la resolución elegida (o, sin elegir, la vigente más reciente, como integros). Va
   * dentro de la transacción de la validación, con el candado de la numeración tomado.
   */
  async siguiente(
    tx: LegacyEjecutor,
    nota: boolean,
    entidad: number,
    idResolucion: number | null,
  ): Promise<{ ref: string; resolucion: ResolucionSoporte }> {
    const vigentes = await this.repositorio.resolucionesVigentes(tx, nota, this.hoy());
    const r = idResolucion === null ? vigentes[0] : vigentes.find((x) => x.id === idResolucion);
    if (!r) {
      throw new ConflictException({
        error:
          idResolucion === null || vigentes.length === 0
            ? SIN_RESOLUCION
            : `La resolución elegida (#${idResolucion}) ya no está activa o vigente: elija otra.`,
      });
    }
    const ref = await this.siguienteDe(tx, r, entidad);
    if (!ref) {
      throw new ConflictException({
        error: `La resolución ${r.prefijo} ${r.resolucion} agotó su rango (${r.desde} a ${r.hasta}): configure una nueva.`,
      });
    }
    return { ref, resolucion: r };
  }

  private async siguienteDe(
    tx: LegacyEjecutor,
    r: ResolucionSoporte,
    entidad: number,
  ): Promise<string | null> {
    const numero = Math.max(
      (await this.repositorio.ultimoNumero(tx, r.prefijo, entidad)) + 1,
      r.desde,
    );
    return numero > r.hasta ? null : `${r.prefijo}${numero}`;
  }
}
