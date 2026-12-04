import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { leerPrimeraHojaXlsx, leerZip, type ValorXlsx } from '@erp/shared';
import { BloqueosPeriodosRepositorio } from './bloqueos-periodos.repositorio.js';
import {
  ESTADOS_RADIAN,
  type EstadoRadian,
  leerListadoRadian,
  MAX_BYTES_RADIAN,
  normalizarNitRadian,
  normalizarNit,
  normalizarNumero,
} from './radian.reglas.js';
import { type DocumentoListado, RadianRepositorio } from './radian.repositorio.js';
import { type DocumentoRadianEstado, RevisionCierreService } from './revision-cierre.service.js';
import { esMes, limitesMes } from './tardios.service.js';

const ENTIDAD = 1;
const ORIGEN = 'confBloqueos';
/** Excel dentro del .zip: hasta 10 veces el tope del archivo (como integros). */
const MAX_XLSX_EN_ZIP = 10 * MAX_BYTES_RADIAN;

const error = (mensaje: string) => new BadRequestException({ error: mensaje });

export interface ArchivoSubido {
  originalname: string;
  buffer: Buffer;
  size: number;
}

export interface ResultadoCargaRadian {
  mensaje: string;
  nuevos: number;
  actualizados: number;
  omitidos: number;
  desde: string;
  hasta: string;
}

export interface ResumenRadian {
  mes: string;
  total: number;
  resumen: Record<EstadoRadian, number>;
  filas: DocumentoRadianEstado[];
}

/** basename() de PHP sobre el nombre que manda el navegador. */
const nombreBase = (nombre: string) => nombre.split(/[\\/]/).pop() ?? '';

/**
 * Documentos recibidos según la DIAN contra las compras causadas
 * (custom/integros/lib/periodo_bloqueo_radian.lib.php). El portal no tiene un servicio para
 * listar lo recibido: alguien descarga el listado (Histórico › Descarga de listados › Recibidos),
 * lo sube aquí y se cruza por CUFE o por NIT del emisor + número. Lo que falta por causar sale
 * como aviso en la revisión del cierre.
 */
@Injectable()
export class RadianService {
  constructor(
    private readonly repositorio: RadianRepositorio,
    private readonly revision: RevisionCierreService,
    private readonly bloqueos: BloqueosPeriodosRepositorio,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
  ) {}

  /** integrosRadianLeerFilas: el .zip de la DIAN (el primer Excel adentro) o el Excel suelto. */
  private filas(nombre: string, contenido: Buffer): ValorXlsx[][] {
    const extension = /\.([^./\\]*)$/.exec(nombre)?.[1]?.toLowerCase() ?? '';
    let xlsx = contenido;
    if (extension === 'zip') {
      let entrada;
      try {
        entrada = leerZip(contenido).find(
          (e) => /\.xlsx$/i.test(e.nombre) && e.tamano <= MAX_XLSX_EN_ZIP,
        );
        xlsx = entrada ? entrada.leer() : Buffer.alloc(0);
      } catch {
        entrada = undefined;
      }
      if (!entrada) {
        throw error(
          'El .zip no trae un archivo de Excel (.xlsx). Súbelo tal como lo entrega la DIAN.',
        );
      }
    } else if (extension !== 'xlsx') {
      throw error('Sube el listado en formato .zip o .xlsx, tal como lo entrega la DIAN.');
    }
    try {
      return leerPrimeraHojaXlsx(xlsx);
    } catch {
      throw error('No se pudo leer el archivo: revisa que sea el Excel que entrega la DIAN.');
    }
  }

  /**
   * integrosRadianCargar: volver a subir un mes actualiza sus datos y conserva lo revisado.
   * Corrige integros: los omitidos de otra empresa se contaban por NIT distinto, no por fila.
   */
  async cargar(
    actor: UsuarioAutenticado,
    archivo: ArchivoSubido | undefined,
  ): Promise<ResultadoCargaRadian> {
    if (!archivo || archivo.size === 0) throw error('No llegó el archivo. Inténtalo de nuevo.');
    if (archivo.size > MAX_BYTES_RADIAN) {
      throw error('El archivo es muy grande: descarga un solo mes.');
    }
    const nombre = nombreBase(archivo.originalname);
    const filas = this.filas(nombre, archivo.buffer);
    const nitEmpresa = normalizarNitRadian(
      (await this.constantes.valores(['MAIN_INFO_SIREN'])).get('MAIN_INFO_SIREN') ?? '',
    );
    const listado = leerListadoRadian(filas, nitEmpresa);
    if ('error' in listado) throw error(listado.error);
    const { registros, otroGrupo, otrosNit, invalidas } = listado;
    if (!registros.length) {
      if (otrosNit.size) {
        throw error(
          `Este archivo es de otra empresa (NIT ${[...otrosNit.keys()].join(', ')}). El de esta empresa es ${nitEmpresa}.`,
        );
      }
      throw error(
        otroGrupo
          ? 'El archivo no trae documentos recibidos: en la DIAN elige el grupo Recibidos o Todos.'
          : 'El archivo no trae documentos.',
      );
    }

    const actualizados = await this.transacciones.ejecutar(async (tx) => {
      const existentes = await this.repositorio.existentes(
        tx,
        ENTIDAD,
        registros.map((r) => r.cufe),
      );
      for (const r of registros) {
        await this.repositorio.guardar(tx, ENTIDAD, r, existentes.has(r.cufe), nombre, actor.id);
      }
      return existentes.size;
    });
    const nuevos = registros.length - actualizados;
    const omitidos =
      otroGrupo + invalidas + [...otrosNit.values()].reduce((total, n) => total + n, 0);
    await this.transacciones.ejecutar((tx) =>
      this.bloqueos.registrar(tx, {
        entidad: ENTIDAD,
        idBloqueo: null,
        accion: 'radian_carga',
        idUsuario: actor.id,
        origen: ORIGEN,
        detalle: `${nombre}: ${nuevos} nuevos, ${actualizados} actualizados, ${omitidos} omitidos`,
      }),
    );
    const fechas = registros.map((r) => r.fecha).sort();
    return {
      mensaje:
        `Listado cargado: ${nuevos} nuevos y ${actualizados} actualizados` +
        (omitidos ? `; ${omitidos} omitidos (emitidos, de otra empresa o sin fecha válida)` : '') +
        '.',
      nuevos,
      actualizados,
      omitidos,
      desde: fechas[0] ?? '',
      hasta: fechas[fechas.length - 1] ?? '',
    };
  }

  /** integrosRadianResumenMes: documentos del mes con su estado y cuántos hay de cada uno. */
  async resumenMes(mes: string): Promise<ResumenRadian> {
    if (!esMes(mes)) throw error('Elige el mes que quieres revisar.');
    const { desde, hasta } = limitesMes(mes);
    const filas = await this.revision.documentosRadian(desde, hasta);
    const resumen = Object.fromEntries(ESTADOS_RADIAN.map((e) => [e, 0])) as Record<
      EstadoRadian,
      number
    >;
    for (const f of filas) resumen[f.estado]++;
    return { mes, total: filas.length, resumen, filas };
  }

  /**
   * El documento del listado de la DIAN que corresponde a una compra, con el mismo cruce que la
   * revisión del cierre: por CUFE y, si no, por NIT del emisor + número (con prefijo y sin él).
   * null si el listado no la trae (o no se ha cargado).
   */
  async documentoDeCompra(compra: {
    cufe: string | null;
    nit: string | null;
    refProveedor: string | null;
  }): Promise<DocumentoListado | null> {
    const cufe = (compra.cufe ?? '').trim().toLowerCase();
    const nit = normalizarNit(compra.nit ?? '');
    const docs = await this.repositorio.candidatosCompra(ENTIDAD, cufe, nit);
    const numero = normalizarNumero(compra.refProveedor ?? '');
    return (
      (cufe ? docs.find((d) => d.cufe.trim().toLowerCase() === cufe) : undefined) ??
      (numero
        ? docs.find(
            (d) =>
              d.nit === nit &&
              (normalizarNumero(`${d.prefijo}${d.folio}`) === numero ||
                normalizarNumero(d.folio) === numero),
          )
        : undefined) ??
      null
    );
  }

  /** integrosRadianMarcar: está en la DIAN pero no se causa (con su motivo), o quita la marca. */
  async marcar(
    actor: UsuarioAutenticado,
    id: number,
    cuerpo: unknown,
  ): Promise<{ mensaje: string }> {
    const c = cuerpo && typeof cuerpo === 'object' ? (cuerpo as Record<string, unknown>) : {};
    const revisado = c.revisado === true || c.revisado === 1 || c.revisado === '1';
    const motivo = (typeof c.motivo === 'string' ? c.motivo : '').trim();
    if (revisado && motivo === '') throw error('Escribe por qué este documento no se causa.');
    const doc = await this.repositorio.documento(id, ENTIDAD);
    if (!doc) throw new NotFoundException({ error: 'Ese documento ya no existe.' });
    await this.transacciones.ejecutar(async (tx) => {
      await this.repositorio.marcar(
        tx,
        id,
        revisado ? { motivo: [...motivo].slice(0, 255).join(''), idUsuario: actor.id } : null,
      );
      await this.bloqueos.registrar(tx, {
        entidad: ENTIDAD,
        idBloqueo: null,
        accion: 'radian_revision',
        idUsuario: actor.id,
        origen: ORIGEN,
        docRef: `${doc.prefijo}${doc.folio}`,
        detalle: `${revisado ? `No se causa: ${motivo}` : 'Se quitó la marca de revisado'} (${doc.emisor})`,
      });
    });
    return { mensaje: revisado ? 'Documento marcado como revisado.' : 'Se quitó la marca.' };
  }
}
