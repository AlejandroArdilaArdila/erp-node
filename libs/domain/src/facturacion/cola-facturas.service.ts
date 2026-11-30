import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConsultasPdoLegado, type SesionLegado } from '@erp/database';
import { AppConfig } from '@erp/shared';
import {
  candadoTareaFactura,
  type DatosTareaFactura,
  procesarAsientos,
  procesarJsonDian,
  type TipoTareaFactura,
} from './venta-pos-tareas.js';

/** Cada cuánto se revisa la cola. */
const INTERVALO_MS = 60_000;
/** Tareas por vuelta (cada una es una venta: segundos como mucho). */
const LOTE = 20;
/** Candado de la cola: con varias instancias de erp-node, una sola la procesa. */
const CANDADO_COLA = 'cola-facturas';

interface TareaPendiente {
  idFactura: number;
  tipo: TipoTareaFactura;
  datos: DatosTareaFactura;
}

/**
 * Reintenta las tareas posteriores a la venta POS (contabilidad y JSON DIAN) que
 * quedaron pendientes en `llx_erp_tareas_factura` (H3): un error de SQL después
 * del COMMIT, el proceso caído a mitad o la contabilidad mal configurada. La
 * venta nativa ya las ejecuta en línea; esto es la red de seguridad.
 *
 * Solo corre con VENTA_POS_NATIVA=true (la tabla es requisito de la venta nativa).
 */
@Injectable()
export class ColaFacturasService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(ColaFacturasService.name);
  private temporizador: NodeJS.Timeout | null = null;
  private enCurso: Promise<number> | null = null;

  constructor(
    private readonly consultas: ConsultasPdoLegado,
    private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.ventaPosNativa) return;
    this.temporizador = setInterval(() => void this.vuelta(), INTERVALO_MS);
    this.temporizador.unref();
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.temporizador) clearInterval(this.temporizador);
    this.temporizador = null;
    await this.enCurso?.catch(() => 0);
  }

  /** Una vuelta sin solaparse con la anterior; los errores se registran. */
  private async vuelta(): Promise<void> {
    if (this.enCurso) return;
    this.enCurso = this.procesarPendientes();
    try {
      await this.enCurso;
    } catch (error) {
      this.logger.error({ err: error }, 'La cola de facturas falló');
    } finally {
      this.enCurso = null;
    }
  }

  /** Procesa las tareas vencidas. Devuelve cuántas ejecutó. */
  async procesarPendientes(): Promise<number> {
    return this.consultas.sesion(async (s) => {
      try {
        await s.bloquear(CANDADO_COLA, 0);
      } catch {
        return 0; // otra instancia la está procesando
      }
      const filas = await s.filas(
        `SELECT fk_facture, tipo, datos FROM llx_erp_tareas_factura
          WHERE estado = 0 AND proximo_intento <= NOW()
          ORDER BY proximo_intento, rowid LIMIT ${LOTE}`,
      );
      let hechas = 0;
      for (const fila of filas) {
        const tarea = aTarea(fila);
        if (tarea && (await this.procesar(s, tarea))) hechas++;
      }
      return hechas;
    });
  }

  /** Una tarea bajo el candado de su factura (el mismo de la venta en línea). */
  private async procesar(s: SesionLegado, t: TareaPendiente): Promise<boolean> {
    try {
      await s.bloquear(candadoTareaFactura(t.idFactura), 0);
    } catch {
      return false; // la venta la está ejecutando
    }
    try {
      // Pudo terminarla la venta en línea entre la consulta y el candado.
      const [vigente] = await s.filas(
        'SELECT 1 AS ok FROM llx_erp_tareas_factura WHERE fk_facture = ? AND tipo = ? AND estado = 0',
        [t.idFactura, t.tipo],
      );
      if (!vigente) return false;
      const r =
        t.tipo === 'asientos'
          ? await procesarAsientos(s, t.idFactura, t.datos.usuario ?? null)
          : await procesarJsonDian(s, t.idFactura, t.datos.tipoFac ?? null, t.datos.local);
      const ok = r.errorSql === null && Number(r.status) !== 2;
      this.logger.log(
        { idFactura: t.idFactura, tipo: t.tipo, ok, error: ok ? undefined : r.mensaje },
        ok ? 'Tarea de factura completada' : 'Tarea de factura pospuesta',
      );
      return true;
    } finally {
      await s.soltar(candadoTareaFactura(t.idFactura));
    }
  }
}

function aTarea(fila: Record<string, unknown>): TareaPendiente | null {
  const tipo = fila.tipo;
  if (tipo !== 'asientos' && tipo !== 'json_dian') return null;
  let datos: DatosTareaFactura = {};
  if (fila.datos !== null && typeof fila.datos === 'object') {
    datos = fila.datos;
  } else if (typeof fila.datos === 'string') {
    try {
      datos = JSON.parse(fila.datos) as DatosTareaFactura;
    } catch {
      datos = {};
    }
  }
  return { idFactura: Number(fila.fk_facture), tipo, datos };
}
