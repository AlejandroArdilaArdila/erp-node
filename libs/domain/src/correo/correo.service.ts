import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type UsuarioAutenticado, DirectorioUsuariosService } from '@erp/domain/auth';
import { esDiaValido, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { AdjuntosCorreoArchivos } from './adjuntos-correo.archivos.js';
import { CuentasCorreoRepositorio, type CuentaCorreoFila } from './cuentas-correo.repositorio.js';
import { CuentasCorreoService, escaparHtml } from './cuentas-correo.service.js';
import {
  type EnvioFila,
  ESTADOS_ENVIO,
  type EstadoEnvio,
  EnviosCorreoRepositorio,
} from './envios-correo.repositorio.js';
import type { AdjuntoCorreo } from './proveedores/mensaje.js';
import { ErrorCorreo, LIMITE_BYTES } from './proveedores/proveedores.js';
import {
  correoValido,
  esTipoCorreo,
  NOMBRE_PROVEEDOR,
  TIPOS_CORREO,
  type TipoCorreo,
} from './tipos-correo.js';

/** Esperas antes de cada reintento (minutos): 1, 5, 30 y 2 h; al quinto intento queda fallido. */
export const ESPERAS_REINTENTO_MIN = [1, 5, 30, 120];
export const MAXIMO_INTENTOS = ESPERAS_REINTENTO_MIN.length + 1;
/** Un envío "enviando" por más de esto se da por interrumpido y vuelve a la cola. */
const ATASCADO_MIN = 10;
const MAXIMO_DESTINATARIOS = 50;
const MAXIMO_FILAS = 5000;

/** Lo que una función del ERP pide enviar. */
export interface NuevoCorreo {
  entidad: number;
  idUsuario: number | null;
  tipo: TipoCorreo;
  idDocumento?: number | null;
  refDocumento?: string;
  para: string[];
  cc?: string[];
  cco?: string[];
  asunto: string;
  html: string;
  adjuntos?: AdjuntoCorreo[];
  /** Envío masivo: los correos del mismo lote. */
  lote?: string | null;
}

export interface CorreoEncolado {
  id: number;
  remitente: string;
  mensaje: string;
}

/** Un envío para la pantalla (sin el cuerpo). */
export interface EnvioCorreo {
  id: number;
  tipo: string;
  tipoNombre: string;
  idDocumento: number | null;
  refDocumento: string;
  remitente: string;
  para: string;
  cc: string;
  cco: string;
  asunto: string;
  adjuntos: Array<{ nombre: string; bytes: number }>;
  estado: EstadoEnvio;
  intentos: number;
  proximoIntento: string | null;
  ultimoError: string;
  lote: string;
  usuario: string;
  creado: string;
  enviado: string | null;
}

export interface ListadoEnvios {
  instalado: boolean;
  filas: EnvioCorreo[];
  conteos: Record<string, number>;
  total: number;
  tipos: Array<{ tipo: string; nombre: string }>;
}

/** Avance de un envío masivo: sus correos y cuántos hay en cada estado. */
export interface AvanceLote {
  lote: string;
  total: number;
  conteos: Record<string, number>;
  filas: EnvioCorreo[];
}

/** Identificador de un lote de envío masivo (lo genera la pantalla al empezar). */
export const LOTE_VALIDO = /^[A-Za-z0-9-]{8,64}$/;

const NOMBRE_TIPO = new Map<string, string>(TIPOS_CORREO.map((x) => [x.tipo, x.nombre]));

const lista = (v: string[] | undefined) => [
  ...new Set((v ?? []).map((x) => x.trim().toLowerCase()).filter((x) => x !== '')),
];

/** Separa "a@x.com; b@y.com, c@z.com" en correos. */
export const separarCorreos = (texto: string) =>
  texto
    .split(/[;,\s]+/)
    .map((x) => x.trim())
    .filter((x) => x !== '');

const esquemaFiltro = z.object({
  desde: z.string().refine(esDiaValido, 'Fecha «desde» inválida.'),
  hasta: z.string().refine(esDiaValido, 'Fecha «hasta» inválida.'),
  estado: z.enum(ESTADOS_ENVIO).nullish(),
  tipo: z.string().nullish(),
});

const esquemaManual = z.object({
  para: z.string().trim().min(1, 'Escriba al menos un destinatario.'),
  cc: z.string().trim().default(''),
  asunto: z.string().trim().min(1, 'Escriba el asunto.').max(255, 'Máximo 255 caracteres.'),
  mensaje: z.string().trim().min(1, 'Escriba el mensaje.').max(20000, 'Mensaje demasiado largo.'),
});

function leer<T>(esquema: z.ZodType<T>, cuerpo: unknown): T {
  const r = esquema.safeParse(cuerpo);
  if (!r.success) {
    throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos inválidos.' });
  }
  return r.data;
}

/** Texto plano a HTML (párrafos y saltos de línea), escapado. */
export const textoAHtml = (texto: string) =>
  texto
    .split(/\n{2,}/)
    .map((p) => `<p>${escaparHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('\n');

/**
 * Envío de correos del ERP: las funciones encolan (`encolar`), la cola envía con la cuenta del
 * tipo de documento y reintenta los fallos temporales; la pantalla consulta el historial, reenvía
 * y cancela. Nunca envía dentro de una transacción.
 */
@Injectable()
export class CorreoService {
  /** Lo llama la cola para despertarse al encolar (sin esperar al intervalo). */
  private avisar: (() => void) | null = null;

  constructor(
    private readonly envios: EnviosCorreoRepositorio,
    private readonly cuentasRepo: CuentasCorreoRepositorio,
    private readonly cuentas: CuentasCorreoService,
    private readonly archivos: AdjuntosCorreoArchivos,
    private readonly directorio: DirectorioUsuariosService,
    private readonly reloj: Reloj,
  ) {}

  /** Lo registra la cola. */
  alEncolar(avisar: () => void): void {
    this.avisar = avisar;
  }

  private ahora(): string {
    return formatearFechaHora(this.reloj.ahora());
  }

  private exigirAdmin(actor: UsuarioAutenticado): void {
    if (!actor.admin) {
      throw new ForbiddenException({
        error: 'Solo el administrador puede ver los envíos de correo.',
      });
    }
  }

  private async exigirInstalado(): Promise<void> {
    if (!(await this.cuentasRepo.instalado())) {
      throw new BadRequestException({
        error: 'El correo no está configurado: falta crear sus tablas (Administración › Correo).',
      });
    }
  }

  /** Cuenta con la que saldría un correo de ese tipo; BadRequest si no hay ninguna activa. */
  private async cuentaActiva(entidad: number, tipo: TipoCorreo): Promise<CuentaCorreoFila> {
    const cuenta = await this.cuentasRepo.cuentaPara(entidad, tipo);
    if (!cuenta) {
      throw new BadRequestException({
        error: `No hay una cuenta de correo activa para «${NOMBRE_TIPO.get(tipo) ?? tipo}»: configúrela en Administración › Correo.`,
      });
    }
    return cuenta;
  }

  /**
   * ¿Hay cuenta activa para el tipo? Los envíos que antes salían por el correo del ERP clásico lo
   * usan para pasar a la cola solo cuando ya hay una cuenta configurada (convivencia).
   */
  async hayCuenta(entidad: number, tipo: TipoCorreo): Promise<boolean> {
    if (!(await this.cuentasRepo.instalado())) return false;
    return (await this.cuentasRepo.cuentaPara(entidad, tipo)) !== null;
  }

  /**
   * Encola un correo con la cuenta del tipo de documento (o la por defecto) y copia los adjuntos.
   * Lanza BadRequest si no hay cuenta, si faltan destinatarios o si los adjuntos pasan del límite.
   */
  async encolar(c: NuevoCorreo): Promise<CorreoEncolado> {
    await this.exigirInstalado();
    if (!esTipoCorreo(c.tipo)) throw new BadRequestException({ error: 'Tipo de correo inválido.' });
    const para = lista(c.para);
    const cc = lista(c.cc).filter((x) => !para.includes(x));
    const cco = lista(c.cco).filter((x) => !para.includes(x) && !cc.includes(x));
    if (para.length === 0) {
      throw new BadRequestException({ error: 'El correo no tiene destinatario.' });
    }
    const malo = [...para, ...cc, ...cco].find((x) => !correoValido(x));
    if (malo) throw new BadRequestException({ error: `«${malo}» no es un correo válido.` });
    if (para.length + cc.length + cco.length > MAXIMO_DESTINATARIOS) {
      throw new BadRequestException({
        error: `Máximo ${MAXIMO_DESTINATARIOS} destinatarios por correo.`,
      });
    }
    const asunto = c.asunto.replace(/[\r\n]+/g, ' ').trim();
    if (asunto === '') throw new BadRequestException({ error: 'El correo no tiene asunto.' });
    if (asunto.length > 255) {
      throw new BadRequestException({ error: 'El asunto pasa de 255 caracteres.' });
    }
    const cuenta = await this.cuentaActiva(c.entidad, c.tipo);
    const adjuntos = c.adjuntos ?? [];
    const limite = LIMITE_BYTES[cuenta.proveedor];
    if (adjuntos.reduce((t, a) => t + a.contenido.length, 0) > limite) {
      throw new BadRequestException({
        error: `Los adjuntos pasan de ${limite / 1048576} MB, el máximo de ${NOMBRE_PROVEEDOR[cuenta.proveedor]} (cuenta «${cuenta.nombre}»).`,
      });
    }
    const ahora = this.ahora();
    let guardados;
    try {
      guardados = await this.archivos.guardar(adjuntos, ahora);
    } catch (e) {
      throw new BadRequestException({
        error: e instanceof ErrorCorreo ? e.message : 'No se pudieron guardar los adjuntos.',
      });
    }
    let id: number;
    try {
      id = await this.envios.insertar({
        entidad: c.entidad,
        idCuenta: cuenta.id,
        tipo: c.tipo,
        idDocumento: c.idDocumento ?? null,
        refDocumento: (c.refDocumento ?? '').slice(0, 60),
        remitente: cuenta.remitente,
        para,
        cc,
        cco,
        asunto,
        cuerpo: c.html,
        adjuntos: guardados,
        lote: c.lote ?? null,
        idUsuario: c.idUsuario,
        ahora,
      });
    } catch (e) {
      await this.archivos.quitar(guardados);
      throw e;
    }
    this.avisar?.();
    return {
      id,
      remitente: cuenta.remitente,
      mensaje: `Correo en cola para ${para.join(', ')} desde ${cuenta.remitente}.`,
    };
  }

  /** Correo escrito a mano desde la pantalla de envíos (tipo «otros avisos»). */
  async encolarManual(actor: UsuarioAutenticado, cuerpo: unknown): Promise<CorreoEncolado> {
    this.exigirAdmin(actor);
    const d = leer(esquemaManual, cuerpo);
    return this.encolar({
      entidad: actor.entity,
      idUsuario: actor.id,
      tipo: 'general',
      para: separarCorreos(d.para),
      cc: separarCorreos(d.cc),
      asunto: d.asunto,
      html: textoAHtml(d.mensaje),
    });
  }

  /** Cuenta con la que sale el envío ahora: la suya si sigue activa, si no la del tipo. */
  private async cuentaDe(e: EnvioFila): Promise<CuentaCorreoFila | null> {
    if (e.idCuenta !== null) {
      const c = await this.cuentasRepo.cuenta(e.idCuenta, e.entidad);
      if (c?.activa) return c;
    }
    return this.cuentasRepo.cuentaPara(e.entidad, e.tipo);
  }

  /**
   * Envía un envío pendiente (lo llama la cola). Devuelve el estado final, o null si otro proceso
   * ya lo tomó.
   */
  async enviarUno(id: number): Promise<EstadoEnvio | null> {
    if (!(await this.envios.tomar(id, this.ahora()))) return null;
    const e = await this.envios.uno(id, null);
    if (!e) return null;
    const intentos = e.intentos + 1;
    try {
      const cuenta = await this.cuentaDe(e);
      if (!cuenta) {
        throw new ErrorCorreo(
          'No hay una cuenta de correo activa para este documento (Administración › Correo).',
          false,
        );
      }
      const adjuntos: AdjuntoCorreo[] = [];
      for (const a of e.adjuntos) adjuntos.push(await this.archivos.leer(a));
      const r = await this.cuentas.enviarCon(cuenta, {
        para: e.para,
        cc: e.cc,
        cco: e.cco,
        asunto: e.asunto,
        html: await this.envios.cuerpo(id),
        adjuntos,
      });
      await this.envios.marcarEnviado(id, {
        ahora: this.ahora(),
        idMensaje: r.idMensaje,
        idCuenta: cuenta.id,
        remitente: cuenta.remitente,
      });
      return 'enviado';
    } catch (err) {
      const temporal = !(err instanceof ErrorCorreo) || err.temporal;
      const mensaje =
        err instanceof ErrorCorreo ? err.message : 'Error inesperado al enviar el correo.';
      const espera = ESPERAS_REINTENTO_MIN[intentos - 1];
      const reintenta = temporal && intentos < MAXIMO_INTENTOS && espera !== undefined;
      await this.envios.marcarFallo(id, {
        estado: reintenta ? 'pendiente' : 'fallido',
        intentos,
        proximo: reintenta
          ? formatearFechaHora(new Date(this.reloj.ahora().getTime() + espera * 60_000))
          : null,
        error: mensaje,
      });
      return reintenta ? 'pendiente' : 'fallido';
    }
  }

  /** Ids listos para la cola, después de devolver a la cola los interrumpidos. */
  async listos(limite: number): Promise<number[]> {
    if (!(await this.cuentasRepo.instalado())) return [];
    const ahora = this.reloj.ahora();
    await this.envios.recuperarAtascados(
      formatearFechaHora(new Date(ahora.getTime() - ATASCADO_MIN * 60_000)),
    );
    return this.envios.listos(formatearFechaHora(ahora), limite);
  }

  private async aPantalla(filas: EnvioFila[]): Promise<EnvioCorreo[]> {
    const nombres = await this.directorio.nombresPorIds(
      filas.map((f) => f.idUsuario).filter((x): x is number => x !== null),
    );
    return filas.map((f) => {
      const u = f.idUsuario === null ? undefined : nombres.get(f.idUsuario);
      return {
        id: f.id,
        tipo: f.tipo,
        tipoNombre: NOMBRE_TIPO.get(f.tipo) ?? f.tipo,
        idDocumento: f.idDocumento,
        refDocumento: f.refDocumento,
        remitente: f.remitente,
        para: f.para.join(', '),
        cc: f.cc.join(', '),
        cco: f.cco.join(', '),
        asunto: f.asunto,
        adjuntos: f.adjuntos.map((a) => ({ nombre: a.nombre, bytes: a.bytes })),
        estado: f.estado,
        intentos: f.intentos,
        proximoIntento: f.estado === 'pendiente' ? f.proximoIntento : null,
        ultimoError: f.ultimoError,
        lote: f.lote,
        usuario: u ? `${u.nombre ?? ''} ${u.apellido ?? ''}`.trim() || u.login : '',
        creado: f.creado,
        enviado: f.enviado,
      };
    });
  }

  /** Historial entre dos fechas (Administración › Envíos de correo). */
  async listar(actor: UsuarioAutenticado, filtro: unknown): Promise<ListadoEnvios> {
    this.exigirAdmin(actor);
    const tipos = TIPOS_CORREO.map((x) => ({ tipo: x.tipo, nombre: x.nombre }));
    if (!(await this.cuentasRepo.instalado())) {
      return { instalado: false, filas: [], conteos: {}, total: 0, tipos };
    }
    const f = leer(esquemaFiltro, filtro);
    if (f.desde > f.hasta) {
      throw new BadRequestException({ error: '«Desde» es posterior a «Hasta».' });
    }
    const r = await this.envios.listar(
      actor.entity,
      { desde: f.desde, hasta: f.hasta, estado: f.estado ?? null, tipo: f.tipo || null },
      MAXIMO_FILAS,
    );
    const total = f.estado
      ? (r.conteos[f.estado] ?? 0)
      : Object.values(r.conteos).reduce((a, b) => a + b, 0);
    return {
      instalado: true,
      filas: await this.aPantalla(r.filas),
      conteos: r.conteos,
      total,
      tipos,
    };
  }

  private async envio(actor: UsuarioAutenticado, id: number): Promise<EnvioFila> {
    this.exigirAdmin(actor);
    await this.exigirInstalado();
    const e = await this.envios.uno(id, actor.entity);
    if (!e) throw new NotFoundException({ error: 'El envío no existe.' });
    return e;
  }

  /** Un envío con su cuerpo, para el panel de detalle. */
  async detalle(actor: UsuarioAutenticado, id: number): Promise<EnvioCorreo & { html: string }> {
    const e = await this.envio(actor, id);
    const [p] = await this.aPantalla([e]);
    return { ...p, html: await this.envios.cuerpo(id) };
  }

  /** Un adjunto de un envío, para descargarlo. */
  async adjunto(actor: UsuarioAutenticado, id: number, indice: number): Promise<AdjuntoCorreo> {
    const e = await this.envio(actor, id);
    const a = e.adjuntos[indice];
    if (!a) throw new NotFoundException({ error: 'El adjunto no existe.' });
    try {
      return await this.archivos.leer(a);
    } catch (err) {
      throw new NotFoundException({
        error: err instanceof ErrorCorreo ? err.message : 'No se pudo leer el adjunto.',
      });
    }
  }

  /** Cancela un envío que todavía no sale. */
  async cancelar(actor: UsuarioAutenticado, id: number): Promise<{ mensaje: string }> {
    const e = await this.envio(actor, id);
    if (!(await this.envios.cancelar(id, actor.entity))) {
      throw new ConflictException({
        error:
          e.estado === 'enviando'
            ? 'El correo se está enviando en este momento: ya no se puede cancelar.'
            : 'Solo se cancelan los correos pendientes.',
      });
    }
    return { mensaje: 'Envío cancelado.' };
  }

  /**
   * Vuelve a enviar: un envío nuevo con el mismo contenido y adjuntos (el original queda en el
   * historial). Sale con la cuenta actual del tipo de documento.
   */
  async reenviar(actor: UsuarioAutenticado, id: number): Promise<CorreoEncolado> {
    const e = await this.envio(actor, id);
    if (e.estado === 'pendiente' || e.estado === 'enviando') {
      throw new ConflictException({ error: 'Ese correo todavía está en la cola.' });
    }
    const cuenta = await this.cuentasRepo.cuentaPara(e.entidad, e.tipo);
    if (!cuenta) {
      throw new BadRequestException({
        error: 'No hay una cuenta de correo activa para este documento (Administración › Correo).',
      });
    }
    const nuevo = await this.envios.insertar({
      entidad: e.entidad,
      idCuenta: cuenta.id,
      tipo: e.tipo,
      idDocumento: e.idDocumento,
      refDocumento: e.refDocumento,
      remitente: cuenta.remitente,
      para: e.para,
      cc: e.cc,
      cco: e.cco,
      asunto: e.asunto,
      cuerpo: await this.envios.cuerpo(id),
      adjuntos: e.adjuntos,
      lote: null,
      idUsuario: actor.id,
      ahora: this.ahora(),
    });
    this.avisar?.();
    return {
      id: nuevo,
      remitente: cuenta.remitente,
      mensaje: `Correo en cola de nuevo para ${e.para.join(', ')}.`,
    };
  }

  /** Envíos de un documento (para el historial en su ficha; quien llama revisa el permiso). */
  /**
   * Avance de un envío masivo (CO5). Cada usuario ve sus lotes; el administrador, los de todos.
   */
  async avanceLote(actor: UsuarioAutenticado, lote: string): Promise<AvanceLote> {
    if (!LOTE_VALIDO.test(lote)) throw new BadRequestException({ error: 'Lote no válido.' });
    if (!(await this.cuentasRepo.instalado())) return { lote, total: 0, conteos: {}, filas: [] };
    const filas = await this.envios.porLote(actor.entity, lote, actor.admin ? null : actor.id);
    const conteos: Record<string, number> = {};
    for (const f of filas) conteos[f.estado] = (conteos[f.estado] ?? 0) + 1;
    return { lote, total: filas.length, conteos, filas: await this.aPantalla(filas) };
  }

  async deDocumento(
    entidad: number,
    tipo: TipoCorreo,
    idDocumento: number,
  ): Promise<EnvioCorreo[]> {
    if (!(await this.cuentasRepo.instalado())) return [];
    return this.aPantalla(await this.envios.porDocumento(entidad, tipo, idDocumento));
  }
}
