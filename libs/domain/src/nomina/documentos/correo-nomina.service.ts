import { resolveMx } from 'node:dns/promises';
import { Injectable, Logger } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService, CorreoDolibarrService } from '@erp/domain/configuracion';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { LiquidacionRepositorio } from '../liquidacion/liquidacion.repositorio.js';
import { descripcionHistorial, textoLogAccion } from '../liquidacion/liquidacion.js';
import { type EmpleadoCorreo, CorreoNominaRepositorio } from './correo-nomina.repositorio.js';
import { DocumentosNominaService } from './documentos-nomina.service.js';

export const ASUNTO_DEFECTO = 'Desprendible de pago __NOMINA_REF__';
export const MENSAJE_DEFECTO =
  '<p>Hola __EMPLEADO_NOMBRE__,</p>' +
  '<p>Adjunto encontrarás tu desprendible de pago del período __PERIODO_INICIO__ al __PERIODO_FIN__.</p>' +
  '<p>Cordialmente,<br>__EMPRESA__</p>';

/** Variables del asunto y el mensaje (NominaCorreo::variables). */
export const VARIABLES_CORREO: Record<string, string> = {
  __EMPLEADO_NOMBRE__: 'Nombre del empleado',
  __EMPLEADO_CEDULA__: 'Cédula del empleado',
  __NOMINA_REF__: 'Referencia de la nómina',
  __PERIODO_INICIO__: 'Inicio del período',
  __PERIODO_FIN__: 'Fin del período',
  __FECHA_PAGO__: 'Fecha de pago',
  __EMPRESA__: 'Nombre de la empresa',
  __USER_FULLNAME__: 'Tu nombre',
  __USER_SIGNATURE__: 'Tu firma',
};

const CORREO = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;
const fecha = (iso: string) =>
  iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '';

export interface Remitente {
  id: string;
  texto: string;
}

export interface EmpleadoEnvio {
  fk_user: number;
  rowid: number;
  nombre: string;
  cedula: string;
  email: string;
  emailValido: boolean;
  motivo: string;
}

export interface RespuestaEnvio {
  status: 0 | 1;
  msg: string;
  email?: string;
}

/**
 * Envío por correo de los desprendibles de una nómina liquidada (NominaCorreo y
 * desprendibles-correo-datos / desprendible-correo-enviar de custom/nomina): remitentes como el
 * "Enviar correo" de las facturas, plantillas nomina_send, variables y el PDF adjunto. Cada envío
 * queda en el historial de la liquidación.
 */
@Injectable()
export class CorreoNominaService {
  /** Dominio → recibe correos (una consulta de DNS por dominio mientras vive el servicio). */
  private readonly dominios = new Map<string, Promise<boolean>>();
  private readonly log = new Logger(CorreoNominaService.name);

  constructor(
    private readonly repo: CorreoNominaRepositorio,
    private readonly documentos: DocumentosNominaService,
    private readonly liquidaciones: LiquidacionRepositorio,
    private readonly constantes: ConstantesService,
    private readonly correo: CorreoDolibarrService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  /** '' si el correo sirve; si no, el motivo (formato o dominio sin MX). */
  async motivoCorreoInvalido(email: string): Promise<string> {
    if (!CORREO.test(email) || email.length > 255) return 'Correo con formato inválido';
    const dominio = email.slice(email.lastIndexOf('@') + 1).toLowerCase();
    let consulta = this.dominios.get(dominio);
    if (!consulta) {
      consulta = resolveMx(dominio)
        .then((mx) => mx.length > 0)
        .catch(() => false);
      this.dominios.set(dominio, consulta);
    }
    return (await consulta) ? '' : 'El dominio del correo no recibe correos';
  }

  private async empleadoEnvio(e: EmpleadoCorreo): Promise<EmpleadoEnvio> {
    let email = '';
    let motivo = 'Sin correo registrado';
    for (const c of e.correos) {
      motivo = await this.motivoCorreoInvalido(c);
      if (motivo === '') {
        email = c;
        break;
      }
      if (email === '') email = c;
    }
    return {
      fk_user: e.idUsuario,
      rowid: e.idFila,
      nombre: `${e.nombres} ${e.apellidos}`.trim(),
      cedula: e.cedula,
      email,
      emailValido: motivo === '',
      motivo,
    };
  }

  /** Remitentes como en el envío de facturas: usuario, empresa, alias y perfiles de envío. */
  async remitentes(actor: UsuarioAutenticado): Promise<Remitente[]> {
    const [u, c, perfiles] = await Promise.all([
      this.repo.usuario(actor.id),
      this.constantes.valores([
        'MAIN_INFO_SOCIETE_NOM',
        'MAIN_INFO_SOCIETE_MAIL',
        'MAIN_INFO_SOCIETE_MAIL_ALIASES',
      ]),
      this.repo.perfilesEnvio(actor.id),
    ]);
    const lista: Remitente[] = [];
    if (u.email) lista.push({ id: 'user', texto: `${u.nombre} <${u.email}>` });
    const correoEmpresa = c.get('MAIN_INFO_SOCIETE_MAIL') ?? '';
    if (correoEmpresa) {
      lista.push({
        id: 'company',
        texto: `${c.get('MAIN_INFO_SOCIETE_NOM') ?? ''} <${correoEmpresa}>`,
      });
    }
    for (const [tipo, valor] of [
      ['user_aliases', u.alias],
      ['global_aliases', c.get('MAIN_INFO_SOCIETE_MAIL_ALIASES') ?? ''],
    ] as const) {
      valor.split(',').forEach((a, i) => {
        if (a.trim()) lista.push({ id: `${tipo}_${i + 1}`, texto: a.trim() });
      });
    }
    for (const p of perfiles) {
      lista.push({ id: `senderprofile_${p.id}_1`, texto: `${p.nombre} <${p.email}>` });
    }
    return lista;
  }

  /** Lo que abre "Enviar desprendibles": remitentes, plantillas, valores por defecto y empleados. */
  async datos(actor: UsuarioAutenticado, idNomina: number, idUsuario = 0) {
    const nomina = await this.repo.nomina(idNomina);
    if (!nomina) return { status: 0 as const, msg: 'No se encontró la nómina.' };
    if (nomina.estado !== 2) {
      return {
        status: 0 as const,
        msg: 'Solo se pueden enviar desprendibles de nóminas liquidadas.',
      };
    }
    const [remitentes, plantillas, empleados, cfg] = await Promise.all([
      this.remitentes(actor),
      this.repo.plantillas(actor.id, actor.entity),
      this.repo.empleados(idNomina, idUsuario),
      this.constantes.valores(['MAIN_MAIL_DEFAULT_FROMTYPE']),
    ]);
    const def = this.predeterminados(
      plantillas,
      remitentes,
      cfg.get('MAIN_MAIL_DEFAULT_FROMTYPE') ?? '',
    );
    return {
      status: 1 as const,
      nomina: { id: nomina.id, ref: nomina.ref },
      remitentes,
      remitente: def.fromtype,
      plantillas,
      plantilla: def.plantilla,
      plantillaNombre: def.plantillaNombre,
      variables: VARIABLES_CORREO,
      asunto: def.subject,
      mensaje: def.message,
      asuntoDefecto: ASUNTO_DEFECTO,
      mensajeDefecto: MENSAJE_DEFECTO,
      empleados: await Promise.all(empleados.map((e) => this.empleadoEnvio(e))),
    };
  }

  /** La plantilla predeterminada de desprendibles (o el mensaje fijo) y el remitente por defecto. */
  private predeterminados(
    plantillas: Awaited<ReturnType<CorreoNominaRepositorio['plantillas']>>,
    remitentes: Remitente[],
    porDefecto: string,
  ) {
    const p = plantillas[0]?.propia ? plantillas[0] : null;
    const ids = remitentes.map((r) => r.id);
    return {
      plantilla: p ? p.id : 0,
      plantillaNombre: p ? p.nombre : 'Mensaje predeterminado',
      subject: p ? p.asunto : ASUNTO_DEFECTO,
      message: p ? p.mensaje : MENSAJE_DEFECTO,
      fromtype: ids.includes(porDefecto) ? porDefecto : (ids[0] ?? ''),
    };
  }

  /**
   * Envía el desprendible de UN empleado (el masivo lo llama una vez por empleado).
   * Cuerpo: {fk_user, fromtype, sendto?, sendtocc?, subject, message} o {fk_user, directo: 1}
   * (plantilla y remitente predeterminados, al correo del empleado).
   */
  async enviar(
    actor: UsuarioAutenticado,
    idNomina: number,
    cuerpo: unknown,
  ): Promise<RespuestaEnvio> {
    const c = (cuerpo ?? {}) as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');
    const idUsuario = Number(c.fk_user) || 0;
    const nomina = await this.repo.nomina(idNomina);
    if (!nomina) return { status: 0, msg: 'No se encontró la nómina.' };
    if (nomina.estado !== 2) {
      return { status: 0, msg: 'Solo se pueden enviar desprendibles de nóminas liquidadas.' };
    }
    const [crudo] = await this.repo.empleados(idNomina, idUsuario);
    if (!crudo || idUsuario <= 0) return { status: 0, msg: 'El empleado no está en esta nómina.' };
    const empleado = await this.empleadoEnvio(crudo);

    let datos = {
      fromtype: str(c.fromtype),
      sendto: str(c.sendto),
      sendtocc: str(c.sendtocc),
      subject: str(c.subject),
      message: str(c.message),
    };
    const remitentes = await this.remitentes(actor);
    if (c.directo) {
      const [plantillas, cfg] = await Promise.all([
        this.repo.plantillas(actor.id, actor.entity),
        this.constantes.valores(['MAIN_MAIL_DEFAULT_FROMTYPE']),
      ]);
      const def = this.predeterminados(
        plantillas,
        remitentes,
        cfg.get('MAIN_MAIL_DEFAULT_FROMTYPE') ?? '',
      );
      datos = {
        fromtype: def.fromtype,
        sendto: '',
        sendtocc: '',
        subject: def.subject,
        message: def.message,
      };
    }

    let para = datos.sendto.trim();
    if (para === '') {
      if (!empleado.emailValido)
        return { status: 0, msg: `${empleado.motivo}.`, email: empleado.email };
      para = empleado.email;
    }
    const copia = datos.sendtocc.trim();
    for (const dir of `${para},${copia}`
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean)) {
      if (!CORREO.test(dir))
        return { status: 0, msg: `El correo "${dir}" no es válido.`, email: para };
    }
    const elegido = remitentes.find((r) => r.id === datos.fromtype);
    if (!elegido) return { status: 0, msg: 'Elige quién envía el correo.', email: para };
    const m = /^(.*)<([^>]+)>\s*$/.exec(elegido.texto);
    const de = m
      ? { name: m[1].replace(/[,"]/g, ' ').trim(), address: m[2].trim() }
      : elegido.texto;
    if (!datos.subject.trim())
      return { status: 0, msg: 'Escribe el asunto del correo.', email: para };

    const cfg = await this.constantes.valores(['MAIN_DISABLE_ALL_MAILS', 'MAIN_INFO_SOCIETE_NOM']);
    if (
      (cfg.get('MAIN_DISABLE_ALL_MAILS') ?? '') !== '' &&
      cfg.get('MAIN_DISABLE_ALL_MAILS') !== '0'
    ) {
      return {
        status: 0,
        msg: 'El envío de correos está desactivado en la configuración.',
        email: para,
      };
    }
    let pdf: Buffer;
    try {
      pdf = (await this.documentos.desprendible(idNomina, empleado.rowid)).contenido;
    } catch {
      return { status: 0, msg: 'No se pudo generar el desprendible.', email: para };
    }
    const usuario = await this.repo.usuario(actor.id);
    const variables: Record<string, string> = {
      __EMPLEADO_NOMBRE__: empleado.nombre,
      __EMPLEADO_CEDULA__: empleado.cedula,
      __NOMINA_REF__: nomina.ref,
      __PERIODO_INICIO__: fecha(nomina.inicio),
      __PERIODO_FIN__: fecha(nomina.fin),
      __FECHA_PAGO__: fecha(nomina.pago),
      __EMPRESA__: cfg.get('MAIN_INFO_SOCIETE_NOM') ?? '',
      __USER_FULLNAME__: usuario.nombre,
      __USER_SIGNATURE__: usuario.firma,
    };
    const sustituir = (t: string) =>
      Object.entries(variables).reduce((a, [k, v]) => a.split(k).join(v), t);
    const nombreArchivo = `Desprendible ${nomina.ref} ${empleado.nombre}`
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^A-Za-z0-9._ -]/g, '');
    try {
      await this.correo.enviar({
        from: de,
        to: para,
        ...(copia ? { cc: copia } : {}),
        subject: sustituir(datos.subject),
        html: sustituir(datos.message),
        attachments: [
          { filename: `${nombreArchivo}.pdf`, content: pdf, contentType: 'application/pdf' },
        ],
      });
    } catch (e) {
      // El detalle técnico (SMTP) queda en el log, no en pantalla.
      this.log.error(`Desprendible ${idNomina}/${idUsuario} por correo: ${(e as Error).message}`);
      return {
        status: 0,
        msg: 'No se pudo enviar el correo. Revisa la configuración de correo saliente.',
        email: para,
      };
    }
    const descripcion = descripcionHistorial(`${empleado.nombre} <${para}>`);
    await this.transacciones.ejecutar((tx) =>
      this.liquidaciones.registrarHistorial(tx, {
        ahora: formatearFechaHora(this.reloj.ahora()),
        idAutor: actor.id,
        accion: 'correo',
        idLiquidacion: nomina.id,
        ref: nomina.ref,
        inicio: nomina.inicio,
        fin: nomina.fin,
        descripcion,
        textoLog: textoLogAccion('correo', nomina.ref, nomina.id, descripcion),
      }),
    );
    return { status: 1, msg: 'Enviado', email: para };
  }
}
