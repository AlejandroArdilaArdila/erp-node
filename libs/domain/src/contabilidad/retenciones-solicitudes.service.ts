import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService, CorreoDolibarrService } from '@erp/domain/configuracion';
import { CorreoService } from '@erp/domain/correo';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { dosDecimales } from './notas-contables.reglas.js';
import type { FilaConciliacion, TipoRetencion } from './retenciones-recibidas.reglas.js';
import {
  RetencionesRecibidasRepositorio,
  type SolicitudCertificados,
} from './retenciones-recibidas.repositorio.js';
import { RetencionesRecibidasService } from './retenciones-recibidas.service.js';

const anio = z.coerce
  .number({ error: 'Año inválido' })
  .int({ error: 'Año inválido' })
  .min(2000, { error: 'Año inválido' })
  .max(2100, { error: 'Año inválido' });

const ESQUEMA = z
  .object({
    anio,
    agrupar: z.enum(['periodo', 'anio']).default('periodo'),
    claves: z.array(z.string().max(100)).max(5000).default([]),
    asunto: z.string().trim().max(255).default(''),
    mensaje: z.string().trim().max(10000).default(''),
    /** Ya no se usa (sale la cuenta de «Otros avisos» o el de la empresa). Se acepta y se ignora. */
    remitente: z.enum(['empresa', 'usuario']).optional(),
    correos: z.record(z.string(), z.string().trim().max(255)).default({}),
  })
  .strict();

const CORREO = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;
export const correoValido = (c: string) => c.length <= 255 && CORREO.test(c);

const escapar = (t: string) =>
  t
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const TEXTO_CORTO: Record<TipoRetencion, string> = {
  renta: 'Renta',
  iva: 'ReteIVA',
  ica: 'ReteICA',
};
const TEXTO_LARGO: Record<TipoRetencion, string> = {
  renta: 'Retención en la fuente (renta)',
  iva: 'Retención de IVA',
  ica: 'Retención de ICA',
};

/** $ 1.234.567 o $ 1.234.567,89 (pesos colombianos, exacto). */
export function pesos(valor: string): string {
  const [ent = '0', dec = '00'] = dosDecimales(Decimal.desdeTexto(valor)).split('.');
  const negativo = ent.startsWith('-');
  const miles = (negativo ? ent.slice(1) : ent).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `$ ${negativo ? '-' : ''}${miles}${dec === '00' ? '' : `,${dec}`}`;
}

export interface AgenteSolicitud {
  idTercero: number;
  tercero: string;
  nit: string;
  email: string;
  emailValido: boolean;
  filas: number;
  total: string;
  detalle: string;
}

/**
 * Solicitud de certificados de retención a los agentes retenedores por correo
 * (postSolicitarCertificados / getSolicitudes de integros). La vista previa arma, por agente, lo que
 * se le pide y su correo; al enviar, cada correo sale fuera de toda transacción y queda una fila en
 * llx_integros_ret_solicitud (enviado o error), que la conciliación muestra como «certificado pedido».
 *
 * Corrige integros: montos exactos (integros sumaba en float y mostraba sin centavos); un correo
 * cambiado a mano se valida igual que el del tercero.
 *
 * Si hay cuenta de «Otros avisos» en Administración › Correo, los correos van a la cola del módulo
 * (reintentos e historial; «enviado» significa que quedó en la cola). Si no, salen como antes por el
 * correo de la empresa del ERP clásico. Ya no se elige «mi correo».
 */
@Injectable()
export class RetencionesSolicitudesService {
  private readonly log = new Logger(RetencionesSolicitudesService.name);

  constructor(
    private readonly repositorio: RetencionesRecibidasRepositorio,
    private readonly conciliacion: RetencionesRecibidasService,
    private readonly constantes: ConstantesService,
    private readonly correo: CorreoService,
    private readonly correoClasico: CorreoDolibarrService,
    private readonly reloj: Reloj,
  ) {}

  private async empresa(): Promise<{ nombre: string; nit: string }> {
    const v = await this.constantes.valores(['MAIN_INFO_SOCIETE_NOM', 'MAIN_INFO_SIREN']);
    return { nombre: v.get('MAIN_INFO_SOCIETE_NOM') ?? '', nit: v.get('MAIN_INFO_SIREN') ?? '' };
  }

  private textos(anioSol: number, e: { nombre: string; nit: string }) {
    return {
      asunto: `Solicitud de certificados de retención ${anioSol} - ${e.nombre}`,
      mensaje:
        `Buenos días,\n\nPor favor envíennos los certificados de las retenciones que nos practicaron en ${anioSol}` +
        ` (${e.nombre}${e.nit ? `, NIT ${e.nit}` : ''}), según el detalle:\n\n__DETALLE__\n\nGracias.`,
    };
  }

  /** Filas elegidas de la conciliación, por agente. */
  private async porAgente(
    actor: UsuarioAutenticado,
    d: z.infer<typeof ESQUEMA>,
  ): Promise<Map<number, FilaConciliacion[]>> {
    if (d.claves.length === 0) {
      throw new BadRequestException({
        error: 'Elija las filas de la conciliación a las que les falta certificado.',
      });
    }
    const claves = new Set(d.claves);
    const filas = await this.conciliacion.conciliacion(actor, { anio: d.anio, agrupar: d.agrupar });
    const salida = new Map<number, FilaConciliacion[]>();
    for (const f of filas) {
      if (!claves.has(f.clave) || f.idTercero <= 0) continue;
      salida.set(f.idTercero, [...(salida.get(f.idTercero) ?? []), f]);
    }
    if (salida.size === 0) {
      throw new BadRequestException({
        error: 'Las filas elegidas ya no están en la conciliación. Vuelva a cargar.',
      });
    }
    return salida;
  }

  private async agentes(
    porAgente: Map<number, FilaConciliacion[]>,
    correos: Record<string, string>,
  ): Promise<AgenteSolicitud[]> {
    const guardados = await this.repositorio.correosTerceros([...porAgente.keys()]);
    const salida: AgenteSolicitud[] = [];
    for (const [id, filas] of porAgente) {
      const g = guardados.get(id);
      const propio = g && correoValido(g.tercero) ? g.tercero : '';
      const email =
        correos[String(id)] !== undefined
          ? (correos[String(id)] ?? '')
          : propio || (g?.contactos.find(correoValido) ?? '');
      const total = filas.reduce((a, f) => a.sumar(Decimal.desdeTexto(f.registrado)), Decimal.CERO);
      salida.push({
        idTercero: id,
        tercero: filas[0]?.tercero ?? '',
        nit: filas[0]?.nit ?? '',
        email,
        emailValido: correoValido(email),
        filas: filas.length,
        total: dosDecimales(total),
        detalle: filas.map((f) => `${TEXTO_CORTO[f.tipo]} ${f.periodoTexto}`).join(' · '),
      });
    }
    return salida.sort((a, b) => a.tercero.localeCompare(b.tercero));
  }

  /** Vista previa: agentes, su correo y lo que se les pide, con el asunto y el mensaje sugeridos. */
  async vistaPrevia(
    actor: UsuarioAutenticado,
    entrada: unknown,
  ): Promise<{ agentes: AgenteSolicitud[]; asunto: string; mensaje: string }> {
    const d = validar(entrada);
    const agentes = await this.agentes(await this.porAgente(actor, d), d.correos);
    return { agentes, ...this.textos(d.anio, await this.empresa()) };
  }

  /** Sin cuenta en el módulo de correo: el de la empresa del ERP clásico (MAIN_MAIL_EMAIL_FROM). */
  private async remitenteEmpresa(empresa: string): Promise<{ name: string; address: string }> {
    const de = (await this.correoClasico.remitente()).trim();
    if (!correoValido(de)) {
      throw new BadRequestException({
        error: 'No hay correo de envío configurado: cree una cuenta en Administración › Correo.',
      });
    }
    return { name: empresa, address: de };
  }

  /** Envía un correo a cada agente y deja su registro. */
  async enviar(
    actor: UsuarioAutenticado,
    entrada: unknown,
  ): Promise<{ enviados: number; errores: string[]; enCola: boolean }> {
    const d = validar(entrada);
    const apagado = await this.constantes.valores(['MAIN_DISABLE_ALL_MAILS']);
    if ((Number.parseInt(apagado.get('MAIN_DISABLE_ALL_MAILS') ?? '', 10) || 0) !== 0) {
      throw new BadRequestException({
        error: 'El envío de correos está desactivado en la configuración.',
      });
    }
    const porAgente = await this.porAgente(actor, d);
    const agentes = await this.agentes(porAgente, d.correos);
    const empresa = await this.empresa();
    const cola = await this.correo.hayCuenta(actor.entity, 'general');
    const from = cola ? null : await this.remitenteEmpresa(empresa.nombre);
    const def = this.textos(d.anio, empresa);
    const asunto = d.asunto || def.asunto;
    const mensaje = d.mensaje || def.mensaje;
    const resultado = { enviados: 0, errores: [] as string[], enCola: cola };
    for (const a of agentes) {
      const filas = porAgente.get(a.idTercero) ?? [];
      let estado: 'enviado' | 'error' = 'enviado';
      let error: string | null = null;
      if (!a.emailValido) {
        estado = 'error';
        error = 'Sin correo válido';
      } else {
        try {
          const html = cuerpoSolicitud(mensaje, filas);
          if (from) {
            await this.correoClasico.enviar({ from, to: a.email, subject: asunto, html });
          } else {
            await this.correo.encolar({
              entidad: actor.entity,
              idUsuario: actor.id,
              tipo: 'general',
              refDocumento: `Certificados ${d.anio} · ${a.tercero}`,
              para: [a.email],
              asunto,
              html,
            });
          }
        } catch (err) {
          this.log.warn(
            `Solicitud de certificados al tercero ${a.idTercero}: ${(err as Error).message}`,
          );
          estado = 'error';
          error = 'No se pudo enviar el correo';
        }
      }
      await this.repositorio.insertarSolicitud({
        entidad: actor.entity,
        idTercero: a.idTercero,
        anio: d.anio,
        email: a.email || null,
        claves: JSON.stringify(filas.map((f) => f.clave)),
        total: a.total,
        estado,
        error,
        fecha: formatearFechaHora(this.reloj.ahora()),
        idUsuario: actor.id,
      });
      if (estado === 'enviado') resultado.enviados++;
      else resultado.errores.push(`${a.tercero}: ${error ?? ''}`);
    }
    return resultado;
  }

  async historial(actor: UsuarioAutenticado, entrada: unknown): Promise<SolicitudCertificados[]> {
    const d = z.object({ anio }).safeParse(entrada ?? {});
    if (!d.success) throw new BadRequestException({ error: 'anio: Año inválido.' });
    return this.repositorio.listarSolicitudes(actor.entity, d.data.anio);
  }
}

function validar(entrada: unknown): z.infer<typeof ESQUEMA> {
  const r = ESQUEMA.safeParse(entrada ?? {});
  if (!r.success) {
    const p = r.error.issues[0];
    throw new BadRequestException({
      error: p ? `${p.path.join('.') || 'Datos'}: ${p.message}.` : 'Datos inválidos.',
    });
  }
  return r.data;
}

/** Mensaje en HTML con __DETALLE__ reemplazado por la tabla de lo que se le pide al agente. */
export function cuerpoSolicitud(mensaje: string, filas: readonly FilaConciliacion[]): string {
  const celda = 'style="border:1px solid #c8ced6;padding:4px 8px"';
  const tabla =
    '<table cellspacing="0" style="border-collapse:collapse;font-family:Arial;font-size:12px">' +
    `<tr style="background:#eef2f7"><th ${celda}>Retención</th><th ${celda}>Periodo</th>` +
    `<th ${celda}>Municipio</th><th ${celda} align="right">Valor registrado</th></tr>` +
    filas
      .map(
        (f) =>
          `<tr><td ${celda}>${escapar(TEXTO_LARGO[f.tipo])}</td><td ${celda}>${escapar(f.periodoTexto)}</td>` +
          `<td ${celda}>${escapar(f.municipio)}</td><td ${celda} align="right">${escapar(pesos(f.registrado))}</td></tr>`,
      )
      .join('') +
    '</table>';
  const partes = mensaje.split('__DETALLE__').map((p) => escapar(p).replace(/\r?\n/g, '<br>\n'));
  return `<div style="font-family:Arial;font-size:13px">${partes.join(tabla)}</div>`;
}
