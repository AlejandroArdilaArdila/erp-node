import { Injectable, Logger } from '@nestjs/common';
import { ConstantesService } from '@erp/domain/configuracion';
import { descifrarDolibarr } from '@erp/dolibarr';
import { AppConfig, formatearFechaHora, phpTrim, Reloj } from '@erp/shared';
import { type FacturaParaEnvio, jsonDianParaEnvio } from './envio-dian-json.js';
import { constantesReferidas } from './envio-dian-sustituciones.js';
import {
  constanciaEnvio,
  interpretarRespuestaDian,
  type ResultadoEnvio,
  TABLA_CUENTA_COBRO,
  tipoDocumento,
} from './envio-dian-respuesta.js';
import { EnvioDianRepositorio, type TransaccionDian } from './envio-dian.repositorio.js';
import { FacturadorDianCliente } from './facturador-dian.cliente.js';

/**
 * Envío de documentos a la DIAN por el facturador electrónico (fase 4, etapa 2): port de
 * custom/integros/scripts/enviarFacturasDian.php y de enviarFactura()/getToken() de
 * lib/facturacion_dian.lib.php.
 *
 * Nada lo llama todavía: la etapa 3 (cola que reclama documentos sin duplicar, con reintentos
 * espaciados) lo enciende. Hasta entonces el envío sigue en Dolibarr.
 *
 * Ninguna llamada HTTP va dentro de una transacción: primero se guarda el JSON completado
 * (commit), luego se envía y después se registra la respuesta en una transacción corta.
 *
 * Corrige Dolibarr (ver docs/envio-dian.md, "Diferencias con Dolibarr"):
 *  - tiempo límite en el token y en el envío (antes ninguno);
 *  - una respuesta 200 que no es JSON ya no marca el documento como rechazado (estado 0, que
 *    nunca se reintenta, con todos sus campos en blanco): queda pendiente;
 *  - las escrituras del resultado van en una transacción (antes consultas sueltas);
 *  - sin documentos pendientes no se pide token; con usuario o clave vacíos no se llama;
 *  - un type_code desconocido no se envía a la raíz del facturador.
 */

/** Configuración del facturador (Integros > Configuración > Ajustes software FE). */
export interface ConfigFacturador {
  url: string;
  usuario: string;
  clave: string;
  modoPrueba: boolean;
  textoLibre: string;
}

/** Resultado del envío de un documento. */
export interface ResultadoDocumento {
  rowid: number;
  tabla: string;
  idDian: string | null;
  status: 0 | 1;
  resultado: ResultadoEnvio;
  mensaje: string;
  /** Detiene el lote (la autenticación falló aun con un token nuevo). */
  errorFatal?: string;
}

/** Resumen de una corrida (lo que contaba el script de Dolibarr). */
export interface ResumenEnvioDian {
  pendientes: number;
  enviados: string[];
  conErrores: string[];
  errorFatal: string | null;
  modoPrueba: boolean;
  documentos: ResultadoDocumento[];
}

/** Token vigente de la corrida; se renueva una vez ante un 401. */
interface SesionFacturador {
  token: string;
}

/** Corrida abierta: configuración y token (abrirCorrida), para enviar documentos uno a uno. */
export interface CorridaDian {
  cfg: ConfigFacturador;
  sesion: SesionFacturador;
}

/** Por qué no se pudo abrir una corrida. */
export type SinCorrida = { modoPrueba: true } | { errorFatal: string };

const MSG_HTTP = (codigo: number) =>
  `Ocurrió un error en la consulta HTTP, código de error: ${codigo}`;
/** Constantes que usan las variables de sustitución (setMysoc, price(), idioma). */
const CONSTANTES_SUSTITUCION = [
  'MAIN_INFO_SOCIETE_NOM',
  'MAIN_INFO_SOCIETE_MAIL',
  'MAIN_INFO_SOCIETE_WEB',
  'MAIN_INFO_SOCIETE_TEL',
  'MAIN_INFO_SOCIETE_MOBILE',
  'MAIN_INFO_SOCIETE_FAX',
  'MAIN_INFO_SIREN',
  'MAIN_INFO_SIRET',
  'MAIN_INFO_APE',
  'MAIN_INFO_RCS',
  'MAIN_INFO_PROFID5',
  'MAIN_INFO_PROFID6',
  'MAIN_INFO_PROFID7',
  'MAIN_INFO_PROFID8',
  'MAIN_INFO_PROFID9',
  'MAIN_INFO_PROFID10',
  'MAIN_INFO_CAPITAL',
  'MAIN_INFO_SOCIETE_ADDRESS',
  'MAIN_INFO_TVAINTRA',
  'MAIN_INFO_SOCIETE_ZIP',
  'MAIN_INFO_SOCIETE_TOWN',
  'MAIN_INFO_SOCIETE_COUNTRY',
  'MAIN_MONNAIE',
  'MAIN_MAX_DECIMALS_UNIT',
  'MAIN_MAX_DECIMALS_TOT',
  'MAIN_LANG_DEFAULT',
];
const MSG_SIN_URL = 'No se ha definido la URL del API para envio de documentos a la DIAN';
const MSG_NO_VALIDA = 'Respuesta no válida del facturador (no es JSON): queda pendiente.';

@Injectable()
export class EnvioDianService {
  private readonly logger = new Logger(EnvioDianService.name);

  constructor(
    private readonly repositorio: EnvioDianRepositorio,
    private readonly cliente: FacturadorDianCliente,
    private readonly constantes: ConstantesService,
    private readonly config: AppConfig,
    private readonly reloj: Reloj,
  ) {}

  /** Constantes del facturador; la clave se descifra si Dolibarr la guardó con dolcrypt. */
  async configuracion(): Promise<ConfigFacturador> {
    const v = await this.constantes.valores([
      'FACTURACIONE_MYPARAM8',
      'FACTURACIONE_API_USUARIO',
      'FACTURACIONE_API_CLAVE',
      'INTEGROS_DIAN_SIMULAR_ENVIO',
      'INVOICE_FREE_TEXT',
    ]);
    return {
      url: phpTrim(v.get('FACTURACIONE_MYPARAM8') ?? '').replace(/\/+$/, ''),
      usuario: v.get('FACTURACIONE_API_USUARIO') ?? '',
      clave:
        descifrarDolibarr(v.get('FACTURACIONE_API_CLAVE') ?? '', this.config.dolibarrInstanceKey) ??
        '',
      // getDolGlobalInt(...) === 1
      modoPrueba: Number.parseInt(phpTrim(v.get('INTEGROS_DIAN_SIMULAR_ENVIO') ?? ''), 10) === 1,
      textoLibre: v.get('INVOICE_FREE_TEXT') ?? '',
    };
  }

  /**
   * Una corrida del lote (enviarFacturasDian.php): los documentos pendientes, o solo los de
   * `fkFactura`. Se detiene si la autenticación falla aun con un token nuevo.
   */
  async enviarPendientes(fkFactura = 0): Promise<ResumenEnvioDian> {
    const resumen: ResumenEnvioDian = {
      pendientes: 0,
      enviados: [],
      conErrores: [],
      errorFatal: null,
      modoPrueba: false,
      documentos: [],
    };
    const cfg = await this.configuracion();
    const valida = this.validar(cfg);
    if (valida) {
      if ('modoPrueba' in valida) resumen.modoPrueba = true;
      else resumen.errorFatal = valida.errorFatal;
      return resumen;
    }
    const documentos = await this.repositorio.pendientes(fkFactura);
    resumen.pendientes = documentos.length;
    if (documentos.length === 0) return resumen;

    const corrida = await this.abrirCorrida(cfg);
    if (!('cfg' in corrida)) {
      if ('errorFatal' in corrida) resumen.errorFatal = corrida.errorFatal;
      return resumen;
    }
    for (const t of documentos) {
      const r = await this.enviarUno(t, corrida);
      resumen.documentos.push(r);
      (r.status === 1 ? resumen.enviados : resumen.conErrores).push(t.idDian ?? String(t.rowid));
      if (r.errorFatal) {
        resumen.errorFatal = r.errorFatal;
        break;
      }
    }
    this.logger.log(
      {
        pendientes: resumen.pendientes,
        enviados: resumen.enviados.length,
        conErrores: resumen.conErrores.length,
        errorFatal: resumen.errorFatal ?? undefined,
      },
      'Envío de documentos a la DIAN terminado',
    );
    return resumen;
  }

  /** Sin URL del facturador o en modo prueba no se envía nada. */
  private validar(cfg: ConfigFacturador): SinCorrida | null {
    if (cfg.url === '') return { errorFatal: MSG_SIN_URL };
    // Modo prueba: no se envía nada a la DIAN (los documentos siguen pendientes).
    if (cfg.modoPrueba) return { modoPrueba: true };
    return null;
  }

  /** Configuración y token para una corrida (la cola la abre en cada vuelta con documentos). */
  async abrirCorrida(cfg?: ConfigFacturador): Promise<CorridaDian | SinCorrida> {
    const c = cfg ?? (await this.configuracion());
    const valida = this.validar(c);
    if (valida) return valida;
    const token = await this.token(c);
    if ('error' in token) return { errorFatal: token.error };
    return { cfg: c, sesion: { token: token.token } };
  }

  /**
   * enviarFactura() de un documento dentro de una corrida. Nunca lanza: un error de la base (o
   * inesperado) deja el documento como estaba ("No enviado"); si la DIAN ya lo había aceptado,
   * el próximo envío recibe la regla 90 y se corrige solo.
   */
  async enviarUno(t: TransaccionDian, corrida: CorridaDian): Promise<ResultadoDocumento> {
    try {
      return await this.enviarDocumento(t, corrida.cfg, corrida.sesion);
    } catch (error) {
      this.logger.error(
        { err: error, rowid: t.rowid, tabla: t.tabla },
        'Error enviando un documento a la DIAN',
      );
      return {
        rowid: t.rowid,
        tabla: t.tabla,
        idDian: t.idDian,
        status: 0,
        resultado: 'No enviado',
        mensaje: 'Error interno al enviar el documento; queda pendiente.',
      };
    }
  }

  /**
   * Factura para completar el JSON (etapa 1) con los datos de las variables de sustitución si
   * la nota pública o el texto libre las usan.
   */
  async facturaParaEnvio(id: number, textoLibre: string): Promise<FacturaParaEnvio | null> {
    const factura = await this.repositorio.factura(id, textoLibre);
    if (!factura) return null;
    const nota = factura.notePublic ?? '';
    const libre = factura.type === 2 ? '' : textoLibre;
    if (!nota.includes('__') && !libre.includes('__')) return factura;
    const datos = await this.repositorio.datosSustitucion(id);
    if (!datos) return factura;
    const nombres = [...CONSTANTES_SUSTITUCION, ...constantesReferidas(`${nota} ${libre}`)];
    const constantes = await this.constantes.valores(nombres);
    // Valores por defecto de Conf::setValues de Dolibarr.
    const defecto = (k: string, v: string, siVacia = false) => {
      if (!constantes.has(k) || (siVacia && constantes.get(k) === '')) constantes.set(k, v);
    };
    defecto('MAIN_MAX_DECIMALS_UNIT', '5');
    defecto('MAIN_MAX_DECIMALS_TOT', '2');
    defecto('MAIN_LANG_DEFAULT', 'en_US', true);
    defecto('MAIN_MONNAIE', 'EUR', true);
    factura.sustitucion = {
      ...datos,
      constantes,
      traduccionesPropias: await this.constantes.traduccionesPropias(
        constantes.get('MAIN_LANG_DEFAULT') ?? '',
      ),
      ahora: this.reloj.ahora(),
    };
    return factura;
  }

  /** getToken(): POST login_check. */
  private async token(cfg: ConfigFacturador): Promise<{ token: string } | { error: string }> {
    if (cfg.usuario === '' || cfg.clave === '') {
      return {
        error:
          'Faltan el usuario o la clave del API del facturador (FACTURACIONE_API_USUARIO / FACTURACIONE_API_CLAVE, Ajustes software FE)',
      };
    }
    const r = await this.cliente.login(cfg.url, cfg.usuario, cfg.clave);
    if (r.tipo === 'conexion') {
      return {
        error: `Ocurrió un error al obtener el token de autenticación, error: ${r.detalle}`,
      };
    }
    if (r.tipo === 'http') {
      return {
        error: `Ocurrió un error en la consulta HTTP para obtener el token de autenticación, código de error: ${r.status}`,
      };
    }
    const token =
      r.cuerpo !== null && typeof r.cuerpo === 'object'
        ? (r.cuerpo as Record<string, unknown>).token
        : undefined;
    // Corrige Dolibarr: un 200 sin token seguía con un token vacío (y cada envío daba 401).
    if (typeof token !== 'string' || token === '') {
      return { error: 'El facturador no devolvió el token de autenticación' };
    }
    return { token };
  }

  /** enviarFactura(): completa el JSON, lo envía y registra la respuesta. */
  private async enviarDocumento(
    t: TransaccionDian,
    cfg: ConfigFacturador,
    sesion: SesionFacturador,
  ): Promise<ResultadoDocumento> {
    const base = { rowid: t.rowid, tabla: t.tabla, idDian: t.idDian };
    const tipo = tipoDocumento(t.tabla, t.typeCode);
    if (!tipo) {
      const mensaje = `Tipo de documento desconocido (${t.typeCode ?? 'vacío'}): no se envía.`;
      await this.constancia(t, 'No enviado', mensaje);
      return { ...base, status: 0, resultado: 'No enviado', mensaje };
    }

    // Mismos datos de la representación gráfica que el PDF del ERP (etapa 1).
    let json = t.jsonDian;
    if (t.tabla !== TABLA_CUENTA_COBRO && t.fkFactura > 0 && json !== '') {
      const factura = await this.facturaParaEnvio(t.fkFactura, cfg.textoLibre);
      const r = await jsonDianParaEnvio(json, factura, (ref) => this.repositorio.embalaje(ref));
      if (!r.ok) {
        // Variables de sustitución sin portar: nunca sale una factura con observaciones distintas.
        const mensaje = `JSON no soportado todavía por erp-node: ${r.noSoportado}`;
        await this.constancia(t, 'No enviado', mensaje);
        return { ...base, status: 0, resultado: 'No enviado', mensaje };
      }
      if (r.cambio && t.rowid > 0) await this.repositorio.guardarJson(t.tabla, t.rowid, r.json);
      json = r.json;
    }

    let respuesta = await this.cliente.enviar(cfg.url, tipo.endpoint, json, sesion.token);
    let errorFatal: string | undefined;
    if (respuesta.tipo === 'http' && respuesta.status === 401) {
      // Token vencido: se renueva una vez y se reintenta.
      const nuevo = await this.token(cfg);
      if ('error' in nuevo) {
        errorFatal = `Ocurrió un error al intentar refrescar el token de autenticación, debido a esto, se pauso la ejecución del programa. Código de error: 401`;
      } else {
        sesion.token = nuevo.token;
        respuesta = await this.cliente.enviar(cfg.url, tipo.endpoint, json, sesion.token);
        if (respuesta.tipo === 'http' && respuesta.status === 401) {
          errorFatal =
            'La autenticación para el API ha fallado en varias ocasiones, debido a esto, se pauso la ejecución del programa';
        }
      }
    }

    if (
      respuesta.tipo !== 'ok' ||
      respuesta.cuerpo === null ||
      typeof respuesta.cuerpo !== 'object' ||
      Array.isArray(respuesta.cuerpo)
    ) {
      const [resultado, mensaje]: [ResultadoEnvio, string] =
        respuesta.tipo === 'conexion'
          ? ['Error de conexión con el facturador', respuesta.detalle]
          : respuesta.tipo === 'http'
            ? [`Error HTTP ${respuesta.status}`, MSG_HTTP(respuesta.status)]
            : ['Respuesta no válida del facturador', MSG_NO_VALIDA];
      await this.repositorio.registrarLog(t.fkFactura, tipo.numero, mensaje, 0);
      await this.constancia(t, resultado, mensaje);
      return { ...base, status: 0, resultado, mensaje, ...(errorFatal ? { errorFatal } : {}) };
    }

    const r = interpretarRespuestaDian(
      respuesta.cuerpo as Record<string, unknown>,
      t.tabla,
      tipo.numero,
    );
    await this.repositorio.registrarRespuesta(t, tipo.numero, r);
    await this.constancia(t, r.resultado, r.resultado === 'Aceptado' ? '' : r.mensaje);
    return { ...base, status: r.status, resultado: r.resultado, mensaje: r.mensaje };
  }

  /** Constancia en la auditoría; nunca frena el envío. */
  private async constancia(t: TransaccionDian, resultado: ResultadoEnvio, mensaje: string) {
    const c = constanciaEnvio(t.tabla, t.fkFactura, t.idDian, resultado, mensaje);
    if (!c) return;
    try {
      await this.repositorio.guardarConstancia(c, formatearFechaHora(this.reloj.ahora()));
    } catch (error) {
      this.logger.error(
        { err: error, fkFactura: t.fkFactura },
        'No se guardó la constancia del envío DIAN',
      );
    }
  }
}
