import { BadRequestException, Injectable } from '@nestjs/common';
import { DirectorioUsuariosService, type UsuarioAutenticado } from '@erp/domain/auth';
import {
  type CorreoEncolado,
  CorreoService,
  LOTE_VALIDO,
  type EnvioCorreo,
  separarCorreos,
} from './correo.service.js';
import { CuentasCorreoService } from './cuentas-correo.service.js';
import { PlantillasCorreoService } from './plantillas-correo.service.js';
import type { AdjuntoCorreo } from './proveedores/mensaje.js';
import { correoValido, NOMBRE_PROVEEDOR, type TipoCorreo } from './tipos-correo.js';

/** Un documento que se puede enviar por correo, armado por el dominio dueño del documento. */
export interface DocumentoCorreo {
  tipo: TipoCorreo;
  idDocumento: number;
  refDocumento: string;
  /** Correos sugeridos (el del tercero, sus contactos…); los inválidos se descartan. */
  para: string[];
  /** Variables de la plantilla (REF, TERCERO, TOTAL…), ya formateadas. */
  valores: Record<string, string>;
  /** Archivos que se pueden adjuntar; se generan solo al enviar. */
  adjuntos: Array<{ clave: string; nombre: string; marcado: boolean; nota?: string }>;
}

/** Lo que muestra el panel «Enviar por correo». */
export interface PreparacionCorreo {
  /** Hay una cuenta de correo activa para este tipo de documento. */
  disponible: boolean;
  aviso: string | null;
  remitente: string | null;
  cuenta: string | null;
  para: string[];
  plantillas: Array<{ id: number; nombre: string; predeterminada: boolean }>;
  idPlantilla: number | null;
  asunto: string;
  html: string;
  adjuntos: DocumentoCorreo['adjuntos'];
  historial: EnvioCorreo[];
}

/** Lo que el usuario confirma en el panel. */
export interface EnvioDocumentoEntrada {
  para: string[];
  cc: string[];
  cco: string[];
  asunto: string;
  html: string;
  adjuntos: string[];
  /** Envío masivo: el lote que agrupa los correos (lo genera la pantalla). */
  lote: string | null;
}

const textoLista = (v: unknown): string[] =>
  Array.isArray(v)
    ? v.flatMap((x) => (typeof x === 'string' ? separarCorreos(x) : []))
    : typeof v === 'string'
      ? separarCorreos(v)
      : [];

/**
 * Envío de documentos por correo (CO4): arma el correo con la plantilla del tipo de documento,
 * el remitente de la cuenta asignada y el historial del documento, y lo deja en la cola.
 * Cada dominio (facturas, recibos, egresos…) le entrega sus datos y sus archivos.
 */
@Injectable()
export class EnvioDocumentoService {
  constructor(
    private readonly correo: CorreoService,
    private readonly cuentas: CuentasCorreoService,
    private readonly plantillas: PlantillasCorreoService,
    private readonly usuarios: DirectorioUsuariosService,
  ) {}

  /** Lee lo que confirma el usuario; los adjuntos son claves de `DocumentoCorreo.adjuntos`. */
  static leerEntrada(cuerpo: unknown): EnvioDocumentoEntrada {
    const c = (cuerpo && typeof cuerpo === 'object' ? cuerpo : {}) as Record<string, unknown>;
    return {
      para: textoLista(c.para),
      cc: textoLista(c.cc),
      cco: textoLista(c.cco),
      asunto: typeof c.asunto === 'string' ? c.asunto : '',
      html: typeof c.html === 'string' ? c.html : '',
      adjuntos: Array.isArray(c.adjuntos)
        ? c.adjuntos.filter((x): x is string => typeof x === 'string')
        : [],
      lote: typeof c.lote === 'string' && LOTE_VALIDO.test(c.lote) ? c.lote : null,
    };
  }

  private async valores(actor: UsuarioAutenticado, doc: DocumentoCorreo, respuesta: string) {
    const u = (await this.usuarios.nombresPorIds([actor.id])).get(actor.id);
    const email = (u?.email ?? '').trim();
    return {
      USER_FULLNAME: actor.nombre,
      USER_EMAIL: correoValido(email) ? email : respuesta,
      ...doc.valores,
    };
  }

  async preparar(
    actor: UsuarioAutenticado,
    doc: DocumentoCorreo,
    idPlantilla: number | null,
  ): Promise<PreparacionCorreo> {
    const [cuenta, historial, lista] = await Promise.all([
      this.cuentas.cuentaPara(actor.entity, doc.tipo).catch(() => null),
      this.correo.deDocumento(actor.entity, doc.tipo, doc.idDocumento),
      this.plantillas.plantillasPara(actor.entity, actor.id, doc.tipo),
    ]);
    const remitente = cuenta?.remitente ?? null;
    const compuesto = await this.plantillas.componer(
      actor.entity,
      actor.id,
      doc.tipo,
      idPlantilla,
      await this.valores(actor, doc, cuenta?.responderA || remitente || ''),
    );
    const para = [...new Set(doc.para.map((x) => x.trim()).filter(correoValido))];
    return {
      disponible: cuenta !== null,
      aviso:
        cuenta === null
          ? 'No hay una cuenta de correo activa para este documento: configúrela en Administración › Correo.'
          : null,
      remitente,
      cuenta: cuenta ? `${cuenta.nombre} (${NOMBRE_PROVEEDOR[cuenta.proveedor]})` : null,
      para,
      // Las del tipo del documento y después las de «todos los documentos».
      plantillas: lista.map((p) => ({
        id: p.id,
        nombre: p.nombre,
        predeterminada: p.predeterminada,
      })),
      idPlantilla: compuesto.idPlantilla,
      asunto: compuesto.asunto,
      html: compuesto.html,
      adjuntos: doc.adjuntos.map((a) => ({
        ...a,
        // Una plantilla del ERP clásico sin «adjuntar archivos» no marca nada por defecto.
        marcado: a.marcado && compuesto.adjuntar,
      })),
      historial,
    };
  }

  /**
   * Deja el correo en la cola. `archivos` genera solo los adjuntos elegidos (el PDF, el ZIP…):
   * los errores al generarlos se devuelven tal cual, sin encolar nada.
   */
  async enviar(
    actor: UsuarioAutenticado,
    doc: Pick<DocumentoCorreo, 'tipo' | 'idDocumento' | 'refDocumento' | 'adjuntos'>,
    entrada: EnvioDocumentoEntrada,
    archivos: (clave: string) => Promise<AdjuntoCorreo>,
  ): Promise<CorreoEncolado> {
    if (entrada.html.trim() === '') {
      throw new BadRequestException({ error: 'El correo no tiene mensaje.' });
    }
    const claves = [...new Set(entrada.adjuntos)];
    const desconocido = claves.find((c) => !doc.adjuntos.some((a) => a.clave === c));
    if (desconocido) throw new BadRequestException({ error: 'Adjunto desconocido.' });
    const adjuntos: AdjuntoCorreo[] = [];
    for (const c of claves) adjuntos.push(await archivos(c));
    return this.correo.encolar({
      entidad: actor.entity,
      idUsuario: actor.id,
      tipo: doc.tipo,
      idDocumento: doc.idDocumento,
      refDocumento: doc.refDocumento,
      para: entrada.para,
      cc: entrada.cc,
      cco: entrada.cco,
      asunto: entrada.asunto,
      html: entrada.html,
      adjuntos,
      lote: entrada.lote,
    });
  }
}
