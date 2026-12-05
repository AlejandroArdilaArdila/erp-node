import { Injectable, Logger } from '@nestjs/common';
import { Reloj } from '@erp/shared';
import { ConstantesService } from './constantes.service.js';
import { FiscalRepositorio } from './fiscal.repositorio.js';

/** Respuesta con su status HTTP (pos/licencias responde 200, 422 o 502). */
export interface RespuestaLicencias {
  status: 200 | 422 | 502;
  cuerpo: Record<string, unknown>;
}

/** Actividades del ICA y licencias del facturador (ConfiguracionService de apipos). */
@Injectable()
export class FiscalService {
  private readonly logger = new Logger(FiscalService.name);

  constructor(
    private readonly repositorio: FiscalRepositorio,
    private readonly constantes: ConstantesService,
    private readonly reloj: Reloj,
  ) {}

  /**
   * Portado de ConfiguracionService::actividadesEconomicasIca (apipos): la base
   * imponible en pesos es la base en UVT por la UVT del año (o del anterior si
   * aún no está cargada).
   */
  async actividadesIca() {
    const anio = this.reloj.ahora().getFullYear();
    const valorUvt =
      (await this.repositorio.valorUvt(anio)) ?? (await this.repositorio.valorUvt(anio - 1)) ?? 0;
    const filas = await this.repositorio.actividadesIcaActivas();
    return filas.map((a) => ({
      agrupacion: a.agrupacion,
      tarifa: a.tarifa,
      baseUvt: a.baseUvt,
      base_imponible: a.baseUvt * valorUvt,
    }));
  }

  /**
   * Portado de ConfiguracionService::licencias (apipos): consulta el estado de
   * las licencias en la API del facturador electrónico (FACTURACIONE_MYPARAM8,
   * con FACTURACIONE_APIKEY). La ApiKey nunca se devuelve ni se registra.
   *
   * Corrige apipos (ADR 0008): sin conexión ya no se devuelve el texto interno
   * del error (traía la URL y detalles del cliente HTTP); queda en el log.
   */
  async licencias(): Promise<RespuestaLicencias> {
    const valores = await this.constantes.valores(['FACTURACIONE_MYPARAM8', 'FACTURACIONE_APIKEY']);
    const url = (valores.get('FACTURACIONE_MYPARAM8') ?? '').trim().replace(/\/+$/, '');
    const apiKey = (valores.get('FACTURACIONE_APIKEY') ?? '').trim();
    if (url === '' || apiKey === '') {
      return {
        status: 422,
        cuerpo: {
          status: 0,
          message:
            'Configure la URL API y la ApiKey del facturador electronico en el ERP (Integros > Configuracion > Ajustes software FE).',
        },
      };
    }

    let respuesta: Response;
    try {
      respuesta = await fetch(`${url}/licencias/estado`, {
        headers: { apikey: apiKey, Accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      this.logger.warn(
        `Sin conexión con la API de licencias: ${error instanceof Error ? error.name : 'error'}`,
      );
      return {
        status: 502,
        cuerpo: { status: 0, message: 'Sin conexion con la API de licencias.' },
      };
    }

    let datos: unknown;
    try {
      datos = JSON.parse(await respuesta.text());
    } catch {
      datos = null;
    }
    const objeto =
      datos !== null && typeof datos === 'object' ? (datos as Record<string, unknown>) : null;
    if (!objeto || Number(objeto.status ?? 0) !== 1) {
      const mensaje = objeto?.message;
      return {
        status: 502,
        cuerpo: {
          status: 0,
          message:
            typeof mensaje === 'string' && mensaje !== '' && mensaje !== '0'
              ? mensaje
              : `Respuesta no valida de la API de licencias (HTTP ${respuesta.status}).`,
        },
      };
    }
    return {
      status: 200,
      cuerpo: { status: 1, plan: objeto.plan ?? null, usuarios: objeto.usuarios ?? [] },
    };
  }
}
