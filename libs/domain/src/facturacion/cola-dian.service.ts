import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { ConsultasPdoLegado, type SesionLegado } from '@erp/database';
import { userInfo } from 'node:os';
import { AppConfig, formatearFechaHora, Reloj } from '@erp/shared';
import { type CandidatoDian, ColaDianRepositorio } from './cola-dian.repositorio.js';
import { TABLA_CUENTA_COBRO } from './envio-dian-respuesta.js';
import {
  type CorridaDian,
  EnvioDianService,
  type ResultadoDocumento,
} from './envio-dian.service.js';
import { candadoTareaFactura } from './venta-pos-tareas.js';

/**
 * Cola de envío a la DIAN (docs/envio-dian.md, etapa 3). Reemplaza a la tarea programada de
 * Dolibarr que corre scripts/dian/enviarFacturasDian.php; solo con DIAN_ENVIO_COLA=true.
 *
 * Lo que corrige del lote de Dolibarr:
 *  - Dos corridas a la vez enviaban el mismo documento (el estado "en proceso" está comentado).
 *    Aquí: un candado de la cola (una sola instancia de erp-node procesa) y, por documento, el
 *    candado de su factura (el mismo de la venta POS y de la cola H3: no se envía mientras se
 *    arma el JSON) y la relectura de que siga pendiente antes de enviar.
 *  - Los errores se reintentaban en cada corrida, sin espera ni tope. Aquí: espera creciente
 *    (1, 2, 4… minutos, hasta 6 h) y, pasados MAX_INTENTOS, el documento queda "fallido"
 *    (estado 2 en llx_erp_envio_dian) para revisión.
 *  - Si la autenticación falla, la cola se pausa (5 min, 10… hasta 1 h) en vez de intentar
 *    de nuevo con cada documento y en cada corrida.
 *
 * No coordina con el lote de Dolibarr: al encender la cola hay que apagar su tarea programada.
 */

/** Documentos por vuelta (cada envío puede tardar hasta 120 s). */
export const LOTE_DIAN = 20;
/** Intentos con error temporal antes de dejar el documento fallido. */
export const MAX_INTENTOS_DIAN = 20;
/** Tope de la espera entre intentos de un documento. */
const ESPERA_MAXIMA_MIN = 360;
/** Pausa de la cola tras un error de autenticación o configuración (se duplica hasta 1 h). */
const PAUSA_INICIAL_MS = 5 * 60_000;
const PAUSA_MAXIMA_MS = 60 * 60_000;
/** Candado de la cola: con varias instancias de erp-node, una sola la procesa. */
const CANDADO_COLA = 'cola-dian';
/** Candado del envío de un documento soporte (la cola y el botón de la ficha). */
export const candadoDocumentoSoporte = (idFactura: number) => `envio-soporte:${idFactura}`;

/** Resultados definitivos: el documento ya no está pendiente en Dolibarr. */
const DEFINITIVOS = new Set(['Aceptado', 'Procesado anteriormente', 'Rechazado']);

/**
 * Qué hacer con el control de un documento después de un intento: terminado si el resultado
 * es definitivo; si no, otro intento con espera creciente o fallido al llegar al tope. Si el
 * control estaba terminado (Dolibarr lo volvió a dejar pendiente), la cuenta empieza de cero.
 */
export function siguienteIntento(
  controlEstado: number | null,
  controlIntentos: number,
  resultado: string,
): { estado: 0 | 1 | 2; intentos: number; esperaMinutos: number } {
  const intentos = (controlEstado === 0 ? controlIntentos : 0) + 1;
  if (DEFINITIVOS.has(resultado)) return { estado: 1, intentos, esperaMinutos: 0 };
  if (intentos >= MAX_INTENTOS_DIAN) return { estado: 2, intentos, esperaMinutos: 0 };
  return {
    estado: 0,
    intentos,
    esperaMinutos: Math.min(2 ** (intentos - 1), ESPERA_MAXIMA_MIN),
  };
}

/** Resumen de una vuelta de la cola. */
export interface VueltaDian {
  procesados: number;
  enviados: number;
  conErrores: number;
  /** Por qué no se procesó (otra instancia, pausa, sin configuración, auth). */
  motivo?: string;
}

@Injectable()
export class ColaDianService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(ColaDianService.name);
  private temporizador: NodeJS.Timeout | null = null;
  private enCurso: Promise<VueltaDian> | null = null;
  private pausaHasta = 0;
  private pausaMs = PAUSA_INICIAL_MS;

  constructor(
    private readonly consultas: ConsultasPdoLegado,
    private readonly repositorio: ColaDianRepositorio,
    private readonly envio: EnvioDianService,
    private readonly config: AppConfig,
    private readonly reloj: Reloj,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.dianEnvioCola) return;
    this.logger.log(
      `Cola de envío a la DIAN encendida (cada ${this.config.dianEnvioIntervaloSegundos} s` +
        (this.config.dianEnvioDesde
          ? `, solo documentos desde ${this.config.dianEnvioDesde})`
          : ')'),
    );
    this.temporizador = setInterval(
      () => void this.vuelta(),
      this.config.dianEnvioIntervaloSegundos * 1000,
    );
    this.temporizador.unref();
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.temporizador) clearInterval(this.temporizador);
    this.temporizador = null;
    await this.enCurso?.catch(() => null);
  }

  /** Una vuelta sin solaparse con la anterior; los errores se registran. */
  private async vuelta(): Promise<void> {
    if (this.enCurso) return;
    this.enCurso = this.procesarPendientes();
    try {
      await this.enCurso;
    } catch (error) {
      this.logger.error({ err: error }, 'La cola de envío a la DIAN falló');
    } finally {
      this.enCurso = null;
    }
  }

  /** Procesa los documentos cuyo turno llegó. */
  async procesarPendientes(): Promise<VueltaDian> {
    const vuelta: VueltaDian = { procesados: 0, enviados: 0, conErrores: 0 };
    if (this.reloj.ahora().getTime() < this.pausaHasta) return { ...vuelta, motivo: 'pausa' };
    return this.consultas.sesion(async (s) => {
      try {
        await s.bloquear(CANDADO_COLA, 0);
      } catch {
        return { ...vuelta, motivo: 'otra instancia' };
      }
      const candidatos = await this.repositorio.candidatos(
        s,
        LOTE_DIAN,
        this.config.dianEnvioDesde,
      );
      if (candidatos.length === 0) return vuelta;

      const corrida = await this.envio.abrirCorrida();
      if (!('cfg' in corrida)) {
        const motivo = 'modoPrueba' in corrida ? 'modo prueba' : corrida.errorFatal;
        this.pausar(motivo);
        return { ...vuelta, motivo };
      }
      for (const c of candidatos) {
        const r = await this.procesar(s, c, corrida);
        if (!r) continue;
        vuelta.procesados++;
        if (r.status === 1) vuelta.enviados++;
        else vuelta.conErrores++;
        if (r.errorFatal) {
          this.pausar(r.errorFatal);
          vuelta.motivo = r.errorFatal;
          break;
        }
      }
      if (!vuelta.motivo) this.pausaMs = PAUSA_INICIAL_MS;
      if (vuelta.procesados > 0) await this.constancia(s, vuelta, candidatos.length);
      this.logger.log(
        { ...vuelta, candidatos: candidatos.length },
        'Vuelta de la cola de envío a la DIAN',
      );
      return vuelta;
    });
  }

  /** Un documento bajo el candado de su factura; null si no tocaba (tomado o ya enviado). */
  private async procesar(
    s: SesionLegado,
    c: CandidatoDian,
    corrida: CorridaDian,
  ): Promise<ResultadoDocumento | null> {
    // El documento soporte lleva el candado de su envío manual desde la ficha (enviarSoporte).
    const candado =
      c.tabla === TABLA_CUENTA_COBRO
        ? candadoDocumentoSoporte(c.fkFactura)
        : candadoTareaFactura(c.fkFactura);
    try {
      await s.bloquear(candado, 0);
    } catch {
      return null; // la venta, la cola H3 o el envío manual lo está procesando: la próxima vuelta
    }
    try {
      const t = await this.repositorio.vigente(s, c.tabla, c.rowid);
      if (!t) return null; // Dolibarr la envió entre la consulta y el candado
      const r = await this.envio.enviarUno(t, corrida);
      // La autenticación no es culpa del documento: no cuenta como intento.
      if (!r.errorFatal) {
        const sig = siguienteIntento(c.controlEstado, c.controlIntentos, r.resultado);
        await this.repositorio.registrar(s, t, {
          ...sig,
          resultado: r.resultado,
          error: sig.estado === 1 ? null : r.mensaje,
        });
        if (sig.estado === 2) {
          this.logger.warn(
            { tabla: t.tabla, rowid: t.rowid, intentos: sig.intentos, resultado: r.resultado },
            'Documento DIAN fallido: no se reintenta más (revisar llx_erp_envio_dian)',
          );
        }
      }
      return r;
    } finally {
      await s.soltar(candado);
    }
  }

  /**
   * Enviar ya el documento soporte de una factura de proveedor (botón de la ficha; integros:
   * send_dian_cuenta_cobro.js): el mismo trámite de la cola sobre su transacción pendiente, con el
   * candado del documento (la cola toma el mismo, así nunca sale dos veces) y el intento queda en el
   * control de la cola. null si no tiene nada pendiente o la cola lo está enviando.
   */
  async enviarSoporte(
    idFactura: number,
  ): Promise<ResultadoDocumento | { errorFatal: string } | { modoPrueba: true } | null> {
    return this.consultas.sesion(async (s) => {
      const c = await this.repositorio.pendienteSoporte(s, idFactura);
      if (!c) return null;
      const corrida = await this.envio.abrirCorrida();
      if (!('cfg' in corrida)) return corrida;
      return this.procesar(s, c, corrida);
    });
  }

  /** Constancia de la corrida; nunca frena la cola. */
  private async constancia(s: SesionLegado, v: VueltaDian, candidatos: number): Promise<void> {
    let usuarioSistema = '';
    try {
      usuarioSistema = userInfo().username;
    } catch {
      /* sin usuario del sistema */
    }
    try {
      await this.repositorio.constanciaCorrida(
        s,
        { ...v, candidatos, resultado: v.motivo ?? '', usuarioSistema },
        formatearFechaHora(this.reloj.ahora()),
      );
    } catch (error) {
      this.logger.error({ err: error }, 'No se guardó la constancia de la cola DIAN');
    }
  }

  /** Pausa toda la cola, con espera creciente, y lo registra. */
  private pausar(motivo: string): void {
    this.pausaHasta = this.reloj.ahora().getTime() + this.pausaMs;
    this.logger.warn(
      { minutos: this.pausaMs / 60_000, motivo },
      'Cola de envío a la DIAN en pausa',
    );
    this.pausaMs = Math.min(this.pausaMs * 2, PAUSA_MAXIMA_MS);
  }
}
