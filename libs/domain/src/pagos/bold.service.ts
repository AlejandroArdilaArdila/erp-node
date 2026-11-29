import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import { descifrarDolibarr } from '@erp/dolibarr';
import { ApiKeyService } from '@erp/domain/auth';
import {
  AppConfig,
  carbonParse,
  formatearFechaHora,
  mbSubstr,
  phpBooleano,
  phpEnteroDeEntrada,
  phpRound,
  phpString,
  phpTrim,
  Reloj,
} from '@erp/shared';
import { BoldCliente } from './bold.cliente.js';
import { BoldRepositorio, type Fila } from './bold.repositorio.js';
import { validarCobroBold } from './bold.validacion.js';

const URL_API = 'https://integrations.api.bold.co';
const URL_PAGOS = 'https://api.online.payments.bold.co';

const ESTADOS_WEBHOOK: Record<string, string> = {
  SALE_APPROVED: 'APROBADO',
  SALE_REJECTED: 'RECHAZADO',
  VOID_APPROVED: 'ANULADO',
  VOID_REJECTED: 'APROBADO',
};
const ESTADOS_LINK: Record<string, string> = {
  ACTIVE: 'PENDIENTE',
  PROCESSING: 'PENDIENTE',
  PAID: 'APROBADO',
  REJECTED: 'RECHAZADO',
  CANCELLED: 'CANCELADO',
  EXPIRED: 'EXPIRADO',
};
const ESTADOS_PAGO: Record<string, string> = {
  APPROVED: 'APROBADO',
  REJECTED: 'RECHAZADO',
  RUNNING: 'PENDIENTE',
  PROCESSING: 'PENDIENTE',
  PENDING: 'PENDIENTE',
};

/** Respuesta con su status HTTP. */
export interface RespuestaBold {
  status: number;
  cuerpo: Record<string, unknown>;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {};
const txt = (v: unknown) => phpString(v);

/** Fecha local con zona: '2026-11-10T19:15:12-05:00' (toIso8601String de Carbon). */
function iso8601(fecha: Date): string {
  const dos = (n: number) => String(Math.abs(n)).padStart(2, '0');
  const desfase = -fecha.getTimezoneOffset();
  return (
    `${fecha.getFullYear()}-${dos(fecha.getMonth() + 1)}-${dos(fecha.getDate())}T${dos(fecha.getHours())}:` +
    `${dos(fecha.getMinutes())}:${dos(fecha.getSeconds())}${desfase >= 0 ? '+' : '-'}${dos(Math.trunc(desfase / 60))}:${dos(desfase % 60)}`
  );
}
/** 'Y-m-d H:i:s' local → Date. */
function desdeLocal(texto: string): Date | null {
  const f = carbonParse(texto);
  if (!f) return null;
  const [d, h] = f.fechaHora.split(' ');
  const [a, m, dia] = d.split('-').map(Number);
  const [hh, mm, ss] = h.split(':').map(Number);
  return new Date(a, m - 1, dia, hh, mm, ss);
}

/**
 * Cobros Bold del POS (BoldService de apipos): QR Bre-B (o link de pagos de
 * respaldo), datáfono Bold, consulta de estado y webhook.
 */
@Injectable()
export class BoldService {
  private readonly logger = new Logger(BoldService.name);

  constructor(
    private readonly repositorio: BoldRepositorio,
    private readonly cliente: BoldCliente,
    private readonly transacciones: TransaccionesLegado,
    private readonly apiKeys: ApiKeyService,
    private readonly config: AppConfig,
    private readonly reloj: Reloj,
  ) {}

  private descifrar(valor: unknown): string {
    return (
      descifrarDolibarr(
        valor === null || valor === undefined ? '' : txt(valor),
        this.config.dolibarrInstanceKey,
      ) ?? ''
    );
  }

  /** Configuración de la sucursal (con SUCURSALES) o la global (fk_sucursal 0). */
  private async configSucursal(idSucursal: number): Promise<Fila | null> {
    return this.repositorio.configuracion(
      (await this.repositorio.conSucursales()) ? idSucursal : 0,
    );
  }

  /** Validación de BoldController::validar: 422 { ok: false, errores }. */
  validar(datos: Json): RespuestaBold | null {
    const errores = validarCobroBold(datos);
    return errores ? { status: 422, cuerpo: { ok: false, errores } } : null;
  }

  /**
   * Referencia única del cobro: la propuesta si es válida y no se ha usado; si
   * no, una generada 'POS-ymdHis-XXXXXX'. Corrige apipos: la elección y el
   * registro van bajo un candado por referencia (dos cobros con la misma
   * referencia propuesta ya no terminan en un 500 por el índice único).
   */
  private async conReferencia<T>(
    propuesta: unknown,
    trabajo: (ref: string) => Promise<T>,
  ): Promise<T> {
    const texto = phpTrim(txt(propuesta));
    if (texto !== '' && /^[A-Za-z0-9_-]{1,60}$/.test(texto)) {
      return this.transacciones.conBloqueo(`bold-ref:${texto}`, async () =>
        trabajo(
          (await this.repositorio.transaccion('referencia', texto)) ? this.generada() : texto,
        ),
      );
    }
    return trabajo(this.generada());
  }

  private generada(): string {
    const letras = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    const ahora = formatearFechaHora(this.reloj.ahora());
    const marca = `${ahora.slice(2, 4)}${ahora.slice(5, 7)}${ahora.slice(8, 10)}${ahora.slice(11, 13)}${ahora.slice(14, 16)}${ahora.slice(17, 19)}`;
    return `POS-${marca}-${Array.from({ length: 6 }, () => letras[randomInt(letras.length)]).join('')}`;
  }

  /** Portado de BoldService::crearQr (apipos). */
  async crearQr(datos: Json, idUsuario: number): Promise<RespuestaBold> {
    const config = await this.configSucursal(phpEnteroDeEntrada(datos.idSucursal ?? 0));
    if (
      !config ||
      !Number(config.activo) ||
      (!config.llave_identidad_boton && !config.llave_identidad_pagos)
    ) {
      return {
        status: 422,
        cuerpo: {
          ok: false,
          message:
            'Bold no esta activo o no tiene las llaves del API Pagos en linea ni del Boton / Link de pagos para esta sucursal.',
        },
      };
    }
    return this.conReferencia(datos.referencia, async (referencia) => {
      const monto = phpRound(Number(datos.monto), 2);
      const descripcion = mbSubstr(
        phpTrim(txt(datos.descripcion)) || `Venta POS ${referencia}`,
        100,
      );
      const texto = txt(datos.formatoQr).toUpperCase() === 'TEXT';

      const breB = await this.crearQrBreB(config, referencia, monto, descripcion, datos, texto);
      if (breB.ok) {
        await this.guardar(config, 'QR', referencia, monto, descripcion, datos, idUsuario, {
          qr_modo: 'BREB',
          integration_id: breB.transactionId,
          expira: breB.expira ? formatearFechaHora(breB.expira) : null,
          respuesta: breB.respuesta,
        });
        return {
          status: 201,
          cuerpo: {
            ok: true,
            tipo: 'QR',
            modoQr: 'BREB',
            referencia,
            monto,
            estado: 'PENDIENTE',
            qr: texto ? breB.payload : null,
            qr_image: texto ? null : breB.payload,
            url: null,
            expira_en: breB.expira ? iso8601(breB.expira) : null,
            transactionId: breB.transactionId,
          },
        };
      }
      const llaveBoton = this.descifrar(config.llave_identidad_boton);
      if (phpBooleano(datos.soloBreB ?? false) || llaveBoton === '') {
        return {
          status: 502,
          cuerpo: {
            ok: false,
            message: `Bold no creo el QR Bre-B. ${breB.mensaje}`,
            codigoBold: breB.codigo,
            errores: breB.errores,
          },
        };
      }
      // Respaldo: link de pagos (el cliente escanea con la cámara y paga en la página de Bold).
      const cuerpo: Json = {
        amount_type: 'CLOSE',
        amount: { currency: 'COP', total_amount: monto, tip_amount: 0, taxes: [] },
        reference: referencia,
        description: descripcion,
      };
      const metodos = datos.metodosPago;
      if (metodos && typeof metodos === 'object' && Object.keys(metodos).length > 0) {
        cuerpo.payment_methods = Object.values(metodos);
      }
      const [codigo, respuesta] = await this.cliente.llamar(
        'post',
        `${URL_API}/online/link/v1`,
        llaveBoton,
        cuerpo,
      );
      const payload = obj(respuesta.payload);
      const link = payload.payment_link;
      const url = payload.url;
      if (codigo >= 300 || !link || !url) {
        return {
          status: 502,
          cuerpo: {
            ok: false,
            message: `Bold no creo el QR Bre-B (${breB.mensaje}) ni el link de pago.`,
            codigoBold: codigo,
            errores: respuesta.errors ?? respuesta,
            erroresBreB: breB.errores,
          },
        };
      }
      await this.guardar(config, 'QR', referencia, monto, descripcion, datos, idUsuario, {
        qr_modo: 'LINK',
        payment_link: link,
        url,
        respuesta: JSON.stringify(respuesta),
      });
      return {
        status: 201,
        cuerpo: {
          ok: true,
          tipo: 'QR',
          modoQr: 'LINK',
          referencia,
          monto,
          estado: 'PENDIENTE',
          qr: url,
          qr_image: null,
          url,
          paymentLink: link,
          expira_en: null,
          avisoBold: `Bold no dejo crear el QR Bre-B (${breB.mensaje}); se genero un link de pagos: el cliente escanea con la camara y paga en la pagina de Bold.`,
        },
      };
    });
  }

  /** Intención de pago + intento con método QR (API de Pagos en línea). */
  private async crearQrBreB(
    config: Fila,
    referencia: string,
    monto: number,
    descripcion: string,
    datos: Json,
    texto: boolean,
  ) {
    const llave = config.llave_identidad_pagos ? this.descifrar(config.llave_identidad_pagos) : '';
    if (llave === '') {
      return {
        ok: false as const,
        codigo: 0,
        mensaje: 'faltan las llaves del API Pagos en linea',
        errores: null,
      };
    }
    let [codigo, respuesta] = await this.cliente.llamar(
      'post',
      `${URL_PAGOS}/v1/payment-intent`,
      llave,
      {
        reference_id: referencia,
        description: descripcion,
        amount: { currency: 'COP', total_amount: monto, tip_amount: 0, taxes: [] },
      },
    );
    if (codigo >= 300) {
      return {
        ok: false as const,
        codigo,
        mensaje: mensajeBold(respuesta, 'no creo la intencion de pago'),
        errores: respuesta,
      };
    }
    [codigo, respuesta] = await this.cliente.llamar('post', `${URL_PAGOS}/v1/payment`, llave, {
      reference_id: referencia,
      payment_method: { name: 'QR', qr_format: texto ? 'TEXT' : 'BOLD_BASE64' },
      payer: pagador(datos.cliente, config),
    });
    const cuerpo = respuesta.payload !== undefined ? obj(respuesta.payload) : respuesta;
    const acciones = obj(cuerpo.next_actions);
    let payload = acciones.qr_payload;
    if (codigo >= 300 || !payload) {
      return {
        ok: false as const,
        codigo,
        mensaje: mensajeBold(respuesta, 'no genero el QR'),
        errores: respuesta,
      };
    }
    if (!texto) payload = txt(payload).replace(/^data:image\/[a-z]+;base64,/i, '');
    const expira =
      this.fechaNanos(acciones.expires_at) ?? new Date(this.reloj.ahora().getTime() + 10 * 60_000);
    const guardar = JSON.parse(JSON.stringify(respuesta)) as Json;
    delete obj(obj(guardar.payload).next_actions).qr_payload;
    delete obj(guardar.next_actions).qr_payload;
    return {
      ok: true as const,
      payload: txt(payload),
      transactionId: cuerpo.transaction_id ?? null,
      expira,
      respuesta: JSON.stringify(guardar),
    };
  }

  /** expires_at de Bold (nanosegundos; también ms, s o fecha). */
  private fechaNanos(valor: unknown): Date | null {
    if (valor === null || valor === undefined || valor === '') return null;
    const n = Number(valor);
    if (Number.isFinite(n) && txt(valor).trim() !== '') {
      const seg = n > 1e17 ? n / 1e9 : n > 1e14 ? n / 1e6 : n > 1e11 ? n / 1e3 : n;
      return new Date(Math.trunc(seg) * 1000);
    }
    const d = new Date(txt(valor));
    return Number.isNaN(d.getTime()) ? null : d;
  }

  /** Portado de BoldService::cobrarDatafono (apipos). */
  async cobrarDatafono(datos: Json, idUsuario: number): Promise<RespuestaBold> {
    const config = await this.configSucursal(phpEnteroDeEntrada(datos.idSucursal ?? 0));
    if (
      !config ||
      !Number(config.activo) ||
      !config.llave_identidad_datafono ||
      !config.terminal_serial ||
      !config.user_email
    ) {
      return {
        status: 422,
        cuerpo: {
          ok: false,
          message:
            'Bold no esta activo o no tiene configurado el API Datafono (llaves, correo y datafono) para esta sucursal.',
        },
      };
    }
    return this.conReferencia(datos.referencia, async (referencia) => {
      const monto = phpRound(Number(datos.monto), 2);
      const metodo =
        'metodoPago' in datos && datos.metodoPago !== null
          ? txt(datos.metodoPago)
          : txt(config.metodo_pago);
      const descripcion = mbSubstr(
        phpTrim(txt(datos.descripcion)) || `Venta POS ${referencia}`,
        100,
      );
      const [codigo, respuesta] = await this.cliente.llamar(
        'post',
        `${URL_API}/payments/app-checkout`,
        this.descifrar(config.llave_identidad_datafono),
        {
          amount: { currency: 'COP', taxes: [], tip_amount: 0, total_amount: monto },
          payment_method: metodo,
          terminal_model: config.terminal_model,
          terminal_serial: config.terminal_serial,
          reference: referencia,
          user_email: config.user_email,
          description: descripcion,
        },
      );
      const integrationId = obj(respuesta.payload).integration_id;
      if (codigo >= 300 || !integrationId) {
        return {
          status: 502,
          cuerpo: {
            ok: false,
            message: 'Bold no recibio el cobro en el datafono.',
            codigoBold: codigo,
            errores: respuesta.errors ?? respuesta,
          },
        };
      }
      await this.guardar(config, 'DATAFONO', referencia, monto, descripcion, datos, idUsuario, {
        integration_id: integrationId,
        metodo_pago: metodo !== '' ? metodo : null,
        respuesta: JSON.stringify(respuesta),
      });
      return {
        status: 201,
        cuerpo: {
          ok: true,
          tipo: 'DATAFONO',
          referencia,
          integrationId,
          monto,
          estado: 'PENDIENTE',
        },
      };
    });
  }

  private async guardar(
    config: Fila,
    tipo: string,
    referencia: string,
    monto: number,
    descripcion: string,
    datos: Json,
    idUsuario: number,
    extra: Json,
  ) {
    await this.repositorio.crearTransaccion({
      entity: 1,
      fk_sucursal: Math.trunc(Number(config.fk_sucursal ?? 0)),
      tipo,
      ambiente: config.ambiente,
      referencia,
      monto,
      descripcion,
      estado: 'PENDIENTE',
      ref_local:
        datos.refLocal !== undefined && datos.refLocal !== null
          ? mbSubstr(txt(datos.refLocal), 60)
          : null,
      fk_facture: datos.idFactura ? phpEnteroDeEntrada(datos.idFactura) : null,
      fk_user: idUsuario || null,
      ...extra,
    });
  }

  /**
   * Portado de BoldService::estado (apipos): si es un QR pendiente, se le
   * pregunta a Bold (por si el webhook no ha llegado).
   */
  async estado(referencia: string): Promise<RespuestaBold> {
    let trx = await this.repositorio.transaccion('referencia', referencia);
    if (!trx)
      return {
        status: 404,
        cuerpo: { ok: false, message: `No existe el cobro Bold ${referencia}` },
      };

    if (trx.tipo === 'QR' && trx.estado === 'PENDIENTE' && trx.qr_modo === 'BREB') {
      const config = await this.repositorio.configuracion(Math.trunc(Number(trx.fk_sucursal ?? 0)));
      const llave = config?.llave_identidad_pagos
        ? this.descifrar(config.llave_identidad_pagos)
        : '';
      if (llave !== '') {
        const [codigo, respuesta] = await this.cliente.llamar(
          'get',
          `${URL_PAGOS}/v1/payment/${encodeURIComponent(txt(trx.referencia))}`,
          llave,
        );
        const cuerpo = respuesta.payload !== undefined ? obj(respuesta.payload) : respuesta;
        const estadoPago = txt(cuerpo.status).toUpperCase();
        let estado: string | null = codigo === 200 ? (ESTADOS_PAGO[estadoPago] ?? null) : null;
        if (estado === null || estado === 'PENDIENTE') {
          // Vencido sin pago (un minuto de gracia por si el pago va en camino).
          const expira = trx.expira ? desdeLocal(txt(trx.expira)) : null;
          estado =
            expira && this.reloj.ahora().getTime() > expira.getTime() + 60_000 ? 'EXPIRADO' : null;
        }
        if (estado) {
          const metodo = cuerpo.payment_method;
          await this.repositorio.actualizarTransaccion(trx.rowid, {
            estado,
            estado_bold: estadoPago || trx.estado_bold,
            payment_id: cuerpo.transaction_id ?? trx.payment_id,
            metodo_pago:
              (metodo !== null && typeof metodo === 'object' ? obj(metodo).name : metodo) ?? 'QR',
          });
          trx = (await this.repositorio.transaccion('rowid', trx.rowid))!;
          if (estado !== 'EXPIRADO') await this.avisarCajero(trx);
        }
      }
    } else if (trx.tipo === 'QR' && trx.estado === 'PENDIENTE' && trx.payment_link) {
      const config = await this.repositorio.configuracion(Math.trunc(Number(trx.fk_sucursal ?? 0)));
      const llave = config?.llave_identidad_boton
        ? this.descifrar(config.llave_identidad_boton)
        : '';
      if (llave !== '') {
        const [codigo, respuesta] = await this.cliente.llamar(
          'get',
          `${URL_API}/online/link/v1/${txt(trx.payment_link)}`,
          llave,
        );
        const payload = obj(respuesta.payload);
        const estadoLink = txt(payload.status);
        if (codigo === 200 && ESTADOS_LINK[estadoLink]) {
          await this.repositorio.actualizarTransaccion(trx.rowid, {
            estado: ESTADOS_LINK[estadoLink],
            estado_bold: estadoLink,
            payment_id: payload.transaction_id ?? trx.payment_id,
          });
          trx = (await this.repositorio.transaccion('rowid', trx.rowid))!;
        }
      }
    }
    return { status: 200, cuerpo: formatear(trx) };
  }

  /**
   * Portado de BoldService::webhook (apipos): valida la firma, actualiza el
   * cobro por referencia y avisa al cajero (WSS "bold_pago"). Idempotente.
   *
   * Corrige apipos (ADR 0008):
   * - S14: la firma con la llave vacía (la que usa Bold en pruebas) solo vale
   *   para cobros del ambiente de pruebas. apipos la aceptaba para cualquier
   *   cobro si alguna sucursal estaba en pruebas: con eso se podía marcar como
   *   APROBADO un cobro real sin pagar;
   * - la notificación se procesa bajo un candado por cobro (dos
   *   notificaciones simultáneas ya no avisan dos veces).
   */
  async webhook(cuerpoCrudo: string, firma: unknown): Promise<RespuestaBold> {
    const llave = await this.llaveDeFirma(cuerpoCrudo, txt(firma));
    if (llave === null) {
      this.logger.warn('Webhook Bold con firma invalida');
      return { status: 401, cuerpo: { ok: false, message: 'Firma invalida' } };
    }
    let evento: Json;
    try {
      evento = obj(JSON.parse(cuerpoCrudo));
    } catch {
      evento = {};
    }
    const data = obj(evento.data);
    const referencia = txt(obj(data.metadata).reference);
    const estado = ESTADOS_WEBHOOK[txt(evento.type)] ?? null;
    let trx =
      referencia !== '' ? await this.repositorio.transaccion('referencia', referencia) : null;
    if (!trx && referencia !== '')
      trx = await this.repositorio.transaccion('payment_link', referencia);
    if (!trx || !estado || (llave === 'vacia' && trx.ambiente !== 'pruebas')) {
      // No es un cobro del POS (otra venta de la cuenta Bold): se acepta para que Bold no reintente.
      return { status: 200, cuerpo: { ok: true, procesado: false } };
    }
    const rowid = trx.rowid;
    await this.transacciones.conBloqueo(`bold-trx:${txt(rowid)}`, async () => {
      const actual = (await this.repositorio.transaccion('rowid', rowid))!;
      const yaProcesado =
        !!actual.webhook &&
        (data.payment_id ?? null) === actual.payment_id &&
        actual.estado === estado;
      const avisar = actual.estado !== estado || (actual.qr_modo !== 'BREB' && !actual.webhook);
      if (yaProcesado) return;
      await this.repositorio.actualizarTransaccion(rowid, {
        estado,
        estado_bold: evento.type,
        payment_id: data.payment_id ?? actual.payment_id,
        metodo_pago: data.payment_method ?? actual.metodo_pago,
        webhook: cuerpoCrudo,
      });
      if (avisar) await this.avisarCajero((await this.repositorio.transaccion('rowid', rowid))!);
    });
    return { status: 200, cuerpo: { ok: true, procesado: true } };
  }

  /**
   * HMAC-SHA256 (hex) del cuerpo en base64 con las llaves secretas de todas
   * las sucursales; la llave vacía solo si alguna está en pruebas. Devuelve
   * 'real', 'vacia' o null (firma inválida).
   */
  private async llaveDeFirma(cuerpo: string, firma: string): Promise<'real' | 'vacia' | null> {
    if (firma === '') return null;
    const reales = new Set<string>();
    let pruebas = false;
    for (const c of await this.repositorio.todasLasConfiguraciones()) {
      for (const col of ['llave_secreta_datafono', 'llave_secreta_boton', 'llave_secreta_pagos']) {
        if (c[col]) reales.add(this.descifrar(c[col]));
      }
      if (c.ambiente === 'pruebas') pruebas = true;
    }
    const base64 = Buffer.from(cuerpo).toString('base64');
    const coincide = (llave: string) => {
      const calculada = Buffer.from(createHmac('sha256', llave).update(base64).digest('hex'));
      const recibida = Buffer.from(firma);
      return calculada.length === recibida.length && timingSafeEqual(calculada, recibida);
    };
    for (const llave of reales) if (llave !== '' && coincide(llave)) return 'real';
    if ((pruebas || reales.has('')) && coincide('')) return 'vacia';
    return null;
  }

  /** Evento WSS "bold_pago" al cajero y al receptor del servidor local (avisarCajero de apipos). */
  private async avisarCajero(trx: Fila): Promise<void> {
    try {
      const idCajero = Math.trunc(Number(trx.fk_user ?? 0));
      const usuarios = idCajero ? [idCajero] : [];
      let apiKey: string | null = null;
      const claveReceptor = this.descifrar(await this.repositorio.claveReceptorWss());
      const receptor = claveReceptor ? await this.apiKeys.usuarioPorApiKey(claveReceptor) : null;
      if (receptor) {
        usuarios.push(receptor.id);
        apiKey = claveReceptor;
      } else if (idCajero) {
        apiKey = this.descifrar(await this.repositorio.apiKeyDeUsuario(idCajero));
      }
      if (!apiKey || usuarios.length === 0) return;
      await this.cliente.emitirWss(this.config.wssUrl, apiKey, {
        usuarios: [...new Set(usuarios)],
        evento: 'bold_pago',
        datos: { ...formatear(trx), idUsuario: idCajero || null },
      });
    } catch (error) {
      this.logger.warn(
        `No se pudo avisar por WSS el pago Bold ${txt(trx.referencia)} (${(error as Error).name})`,
      );
    }
  }
}

function mensajeBold(respuesta: Json, porDefecto: string): string {
  const errores = respuesta.errors;
  const error: unknown =
    (Array.isArray(errores) ? (errores[0] as unknown) : undefined) ?? respuesta.error ?? null;
  if (error !== null && typeof error === 'object') {
    const e = obj(error);
    return (
      phpTrim(`${txt(e.code ?? e.error_code ?? '')} ${txt(e.message ?? e.description ?? '')}`) ||
      porDefecto
    );
  }
  return txt(respuesta.message ?? error ?? porDefecto);
}

/** Pagador del QR: el cliente del POS o consumidor final. */
function pagador(cliente: unknown, config: Fila): Json {
  const c = obj(cliente);
  const documento = txt(c.documento).replace(/\D/g, '') || '222222222222';
  let tipo = txt(c.tipoDocumento).toUpperCase() || 'CEDULA';
  if (!['CEDULA', 'CEDULA_EXTRANJERIA', 'TARJETA_IDENTIDAD', 'PASAPORTE', 'NIT'].includes(tipo))
    tipo = 'CEDULA';
  const email = txt(c.email);
  const valores: Json = {
    person_type: tipo === 'NIT' ? 'LEGAL_PERSON' : 'NATURAL_PERSON',
    name: mbSubstr(phpTrim(txt(c.nombre)) || 'Consumidor final', 100),
    document_type: tipo,
    document_number: documento,
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : config.user_email || null,
    phone: txt(c.telefono).replace(/\D/g, '') || null,
  };
  return Object.fromEntries(Object.entries(valores).filter(([, v]) => v !== null && v !== ''));
}

function formatear(trx: Fila): Json {
  const expira = trx.expira ? desdeLocal(txt(trx.expira)) : null;
  return {
    referencia: trx.referencia,
    tipo: trx.tipo,
    modoQr: trx.qr_modo ?? null,
    estado: trx.estado,
    estadoBold: trx.estado_bold,
    monto: Number(trx.monto),
    paymentLink: trx.payment_link,
    url: trx.url,
    expiraEn: expira ? iso8601(expira) : null,
    integrationId: trx.integration_id,
    paymentId: trx.payment_id,
    metodoPago: trx.metodo_pago,
    idSucursal: Math.trunc(Number(trx.fk_sucursal ?? 0)),
    refLocal: trx.ref_local,
    idFactura:
      trx.fk_facture !== null && trx.fk_facture !== undefined
        ? Math.trunc(Number(trx.fk_facture))
        : null,
  };
}
