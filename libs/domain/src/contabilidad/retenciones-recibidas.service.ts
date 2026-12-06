import type { ReadStream } from 'node:fs';
import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import {
  type CarpetaDocumentos,
  DocumentosService,
  nombreArchivoSeguro,
} from '@erp/domain/documentos';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  armarConciliacion,
  ciudadRetencion,
  clavePeriodo,
  ESTADOS_MANUALES,
  estadoMarcableEnAnio,
  type FilaConciliacion,
  type Periodicidad,
  periodoCertificado,
  periodoValido,
  TIPOS_RETENCION,
} from './retenciones-recibidas.reglas.js';
import {
  type Certificado,
  type DatosCertificado,
  type MovimientoRetencion,
  RetencionesRecibidasRepositorio,
} from './retenciones-recibidas.repositorio.js';

const fecha = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida');
const fechaOpcional = z.preprocess(
  (v) => (v === '' || v === undefined ? null : v),
  fecha.nullable().default(null),
);
const monto = z.preprocess(
  (v) => (v === '' || v === null || v === undefined ? '0' : typeof v === 'number' ? String(v) : v),
  z
    .string()
    .trim()
    .regex(/^\d{1,15}(\.\d{1,2})?$/, 'Monto inválido (use punto decimal y hasta 2 decimales)'),
);
const textoOpcional = (max: number) =>
  z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? null : v),
    z.string().trim().max(max).nullable().default(null),
  );
const tipo = z.enum(TIPOS_RETENCION, { error: 'Elija el tipo de retención' });
const anio = z.coerce
  .number({ error: 'Año inválido' })
  .int({ error: 'Año inválido' })
  .min(2000, { error: 'Año inválido' })
  .max(2100, { error: 'Año inválido' });
const agrupar = z.enum(['periodo', 'anio']).default('periodo');

const ESQUEMA_CONSULTA = z.object({
  anio,
  agrupar,
  tipo: z.preprocess((v) => (v === '' ? undefined : v), tipo.optional()),
});
const ESQUEMA_DETALLE = z.object({
  anio,
  agrupar,
  idTercero: z.coerce.number().int().min(0),
  tipo,
  idCiudad: z.coerce.number().int().min(0).default(0),
  periodo: z.string().max(16).default(''),
});
const ESQUEMA_CERTIFICADO = z
  .object({
    idTercero: z.coerce.number().int().positive('Elija el agente retenedor (cliente, banco o red)'),
    tipo,
    idCiudad: z.preprocess(
      (v) => (v === '' || v === null || v === undefined || v === 0 || v === '0' ? null : v),
      z.coerce.number().int().positive().nullable().default(null),
    ),
    fechaDesde: fecha,
    fechaHasta: fecha,
    base: monto,
    valor: monto,
    numero: textoOpcional(64),
    fechaExpedicion: fechaOpcional,
    fechaRecibido: fechaOpcional,
    nota: textoOpcional(5000),
  })
  .strict();
const ESQUEMA_ESTADO = z
  .object({
    idTercero: z.coerce.number().int().positive('Fila de conciliación no válida'),
    tipo,
    idCiudad: z.coerce.number().int().min(0).default(0),
    periodo: z.string().trim().max(16),
    agrupar,
    estado: z.union([z.enum(ESTADOS_MANUALES), z.literal('')], { error: 'Estado no válido' }),
    nota: textoOpcional(5000),
  })
  .strict();

function validar<T>(esquema: z.ZodType<T>, entrada: unknown): T {
  const r = esquema.safeParse(entrada ?? {});
  if (!r.success) {
    const p = r.error.issues[0];
    throw new BadRequestException({
      error: p ? `${p.path.join('.') || 'Datos'}: ${p.message}.` : 'Datos inválidos.',
    });
  }
  return r.data;
}

const fechaReal = (f: string) => {
  const d = new Date(`${f}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === f;
};

/** Firma de los soportes aceptados (integros validaba con mime_content_type). */
const FIRMAS: Record<string, (b: Buffer) => boolean> = {
  pdf: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-',
  png: (b) =>
    b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  jpg: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  jpeg: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
};

type ArchivoSubido = { originalname: string; buffer: Buffer; size: number };

export interface DetalleRetencion {
  movimientos: MovimientoRetencion[];
  certificados: Certificado[];
}

/**
 * Retenciones que le practicaron a la empresa (Contabilidad › Retenciones que me practicaron de
 * integros), fase 1: conciliación de lo registrado en el libro contra los certificados de los
 * agentes, detalle de cada fila, certificados con su soporte y el estado manual de la fila. La
 * consolidación, el ajuste, el cargue desde Excel, las solicitudes por correo y las tarjetas siguen
 * en integros (sus datos sí se leen: lo consolidado y la última solicitud).
 *
 * Corrige integros: todo por la entidad del usuario; montos exactos; el agente y el municipio deben
 * existir; el periodo del estado manual se valida según el tipo y la periodicidad; en la vista por
 * año solo se marcan filas cuya clave es la misma que en la vista por periodo; el soporte se valida
 * por su contenido; la carpeta del soporte solo se borra si el certificado existía.
 */
@Injectable()
export class RetencionesRecibidasService {
  private readonly log = new Logger(RetencionesRecibidasService.name);

  constructor(
    private readonly repositorio: RetencionesRecibidasRepositorio,
    private readonly constantes: ConstantesService,
    private readonly documentos: DocumentosService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private carpeta(id: number): CarpetaDocumentos {
    return {
      modulo: 'integros/retenciones_certificados',
      id,
      tipoObjeto: 'integros_ret_certificado',
    };
  }

  private async periodicidad(): Promise<Periodicidad> {
    const v = await this.constantes.valores(['PERIODICIDAD_IVA', 'PERIODICIDAD_ICA']);
    return {
      iva: v.get('PERIODICIDAD_IVA') === '2' ? 'cuatrimestral' : 'bimestral',
      ica: v.get('PERIODICIDAD_ICA') === '2' ? 'anual' : 'bimestral',
    };
  }

  private hoy(): string {
    return formatearFechaHora(this.reloj.ahora()).slice(0, 10);
  }

  async inicio(
    actor: UsuarioAutenticado,
  ): Promise<{ anios: number[]; periodicidad: Periodicidad }> {
    const anios = new Set(await this.repositorio.anios(actor.entity));
    anios.add(Number(this.hoy().slice(0, 4)));
    return { anios: [...anios].sort((a, b) => b - a), periodicidad: await this.periodicidad() };
  }

  async conciliacion(actor: UsuarioAutenticado, entrada: unknown): Promise<FilaConciliacion[]> {
    const d = validar(ESQUEMA_CONSULTA, entrada);
    const t = d.tipo ?? null;
    const e = actor.entity;
    const [periodicidad, fechaSI, registrado, municipios, consolidado, manuales, solicitudes] =
      await Promise.all([
        this.periodicidad(),
        this.repositorio.fechaSaldoInicial(e, d.anio),
        this.repositorio.registrado(e, d.anio, t),
        this.repositorio.municipiosPorCuenta(),
        this.repositorio.consolidado(e, d.anio, t),
        this.repositorio.estadosManuales(e),
        this.repositorio.solicitudes(e, d.anio),
      ]);
    const certificados = await this.repositorio.certificados(e, d.anio, fechaSI, { tipo: t });
    const porClave = new Map<string, string>();
    const porAgente = new Map<string, string>();
    for (const s of solicitudes) {
      let claves: unknown;
      try {
        claves = JSON.parse(s.claves);
      } catch {
        continue;
      }
      for (const k of Array.isArray(claves) ? claves : []) {
        const partes = String(k).split('|');
        if (partes.length < 4) continue;
        porClave.set(String(k), s.fecha);
        porAgente.set(partes.slice(0, 3).join('|'), s.fecha);
      }
    }
    const ids = [...registrado.map((r) => r.idTercero), ...certificados.map((c) => c.idTercero)];
    const ciudadesIds = [
      ...certificados.map((c) => c.idCiudad),
      ...registrado.map((r) => r.idCiudadDocumento),
      ...municipios.values(),
    ];
    const [terceros, ciudades] = await Promise.all([
      this.repositorio.terceros(ids),
      this.repositorio.ciudades(ciudadesIds),
    ]);
    return armarConciliacion({
      anio: d.anio,
      agrupar: d.agrupar,
      periodicidad,
      fechaSaldoInicial: fechaSI,
      registrado,
      certificados,
      municipiosPorCuenta: municipios,
      consolidado,
      manuales,
      solicitado: { porClave, porAgente },
      terceros,
      ciudades,
    });
  }

  async detalle(actor: UsuarioAutenticado, entrada: unknown): Promise<DetalleRetencion> {
    const d = validar(ESQUEMA_DETALLE, entrada);
    const e = actor.entity;
    const [periodicidad, municipios, fechaSI] = await Promise.all([
      this.periodicidad(),
      this.repositorio.municipiosPorCuenta(),
      this.repositorio.fechaSaldoInicial(e, d.anio),
    ]);
    const movs = await this.repositorio.movimientos(e, d.anio, d.idTercero, d.tipo);
    const movimientos = movs.filter((m) => {
      const ciudad = ciudadRetencion(d.tipo, m.idCiudadDocumento, m.cuenta, municipios);
      const per =
        m.docType === 'saldo_inicial'
          ? `SI-${d.anio}`
          : clavePeriodo(d.tipo, m.fecha, d.agrupar, periodicidad);
      return ciudad === d.idCiudad && (d.periodo === '' || per === d.periodo);
    });
    const certs = await this.repositorio.certificados(e, d.anio, fechaSI, {
      tipo: d.tipo,
      idTercero: d.idTercero,
      idCiudad: d.idCiudad,
    });
    const certificados = certs
      .filter(
        (c) =>
          d.periodo === '' ||
          periodoCertificado(d.tipo, c.fechaHasta, d.agrupar, d.anio, fechaSI, periodicidad) ===
            d.periodo,
      )
      .sort((a, b) => a.fechaHasta.localeCompare(b.fechaHasta));
    return { movimientos, certificados };
  }

  async certificados(actor: UsuarioAutenticado, entrada: unknown): Promise<Certificado[]> {
    const { anio: a } = validar(z.object({ anio }), entrada);
    const fechaSI = await this.repositorio.fechaSaldoInicial(actor.entity, a);
    return this.repositorio.certificados(actor.entity, a, fechaSI);
  }

  buscarTerceros(q: unknown) {
    const texto = typeof q === 'string' ? q.trim() : '';
    return texto.length < 2 ? Promise.resolve([]) : this.repositorio.buscarTerceros(texto);
  }

  buscarCiudades(q: unknown) {
    const texto = typeof q === 'string' ? q.trim() : '';
    return texto.length < 2 ? Promise.resolve([]) : this.repositorio.buscarCiudades(texto);
  }

  private revisarArchivo(archivo: ArchivoSubido): void {
    const ext = archivo.originalname.includes('.')
      ? (archivo.originalname.split('.').pop()?.toLowerCase() ?? '')
      : '';
    const firma = FIRMAS[ext];
    if (!firma || archivo.size === 0 || !firma(archivo.buffer)) {
      throw new BadRequestException({ error: 'El soporte debe ser PDF o imagen (PNG o JPG).' });
    }
  }

  /** Crea (id null) o actualiza un certificado; el soporte reemplaza al anterior. */
  async guardarCertificado(
    actor: UsuarioAutenticado,
    id: number | null,
    entrada: unknown,
    archivo?: ArchivoSubido,
  ): Promise<Certificado> {
    const d = validar(ESQUEMA_CERTIFICADO, entrada);
    for (const f of [d.fechaDesde, d.fechaHasta, d.fechaExpedicion, d.fechaRecibido]) {
      if (f !== null && !fechaReal(f)) throw new BadRequestException({ error: 'Fecha inválida.' });
    }
    if (d.fechaDesde > d.fechaHasta) {
      throw new BadRequestException({ error: 'El periodo del certificado no es válido.' });
    }
    if (!(Number(d.valor) > 0)) {
      throw new BadRequestException({ error: 'El valor retenido debe ser mayor que cero.' });
    }
    if (!(await this.repositorio.terceroExiste(d.idTercero))) {
      throw new BadRequestException({ error: 'El agente retenedor no existe.' });
    }
    const idCiudad = d.tipo === 'ica' ? d.idCiudad : null;
    if (idCiudad !== null && !(await this.repositorio.ciudadExiste(idCiudad))) {
      throw new BadRequestException({ error: 'El municipio no existe o está inactivo.' });
    }
    if (archivo) this.revisarArchivo(archivo);
    const datos: DatosCertificado = { ...d, idCiudad };
    const ahora = formatearFechaHora(this.reloj.ahora());
    const e = actor.entity;

    const anterior = id === null ? null : await this.repositorio.certificadoPorId(id, e);
    if (id !== null && !anterior) {
      throw new NotFoundException({ error: 'El certificado no existe.' });
    }
    const idCert = await this.transacciones.ejecutar(async (tx) => {
      if (id === null) return this.repositorio.insertarCertificado(tx, e, datos, actor.id, ahora);
      await this.repositorio.actualizarCertificado(tx, id, e, datos, actor.id);
      return id;
    });

    // El soporte va después del commit (nada externo dentro de la transacción).
    if (archivo) {
      const c = this.carpeta(idCert);
      if (anterior?.archivo) {
        await this.documentos.eliminar(c, anterior.archivo, e).catch(() => undefined);
      }
      try {
        await this.documentos.subir(c, archivo, actor.id, e);
      } catch (err) {
        if (anterior?.archivo) await this.repositorio.ponerArchivo(idCert, e, null);
        throw err;
      }
      // El mismo nombre que guarda DocumentosService (multer lo entrega en latin1).
      const nombre = nombreArchivoSeguro(
        Buffer.from(archivo.originalname, 'latin1').toString('utf8'),
      );
      await this.repositorio.ponerArchivo(idCert, e, nombre);
    }
    const c = await this.repositorio.certificadoPorId(idCert, e);
    if (!c) throw new NotFoundException({ error: 'El certificado no existe.' });
    return c;
  }

  async eliminarCertificado(actor: UsuarioAutenticado, id: number): Promise<void> {
    if (!(await this.repositorio.eliminarCertificado(id, actor.entity))) {
      throw new NotFoundException({ error: 'El certificado no existe.' });
    }
    // Solo si existía (integros borraba la carpeta de cualquier id).
    await this.documentos.eliminarCarpeta(this.carpeta(id), actor.entity).catch((err: unknown) => {
      this.log.warn(`No se pudo borrar la carpeta del certificado ${id}: ${String(err)}`);
    });
  }

  async abrirSoporte(
    actor: UsuarioAutenticado,
    id: number,
  ): Promise<{ flujo: ReadStream; nombre: string; tamano: number }> {
    const c = await this.repositorio.certificadoPorId(id, actor.entity);
    if (!c?.archivo) throw new NotFoundException({ error: 'El certificado no tiene soporte.' });
    return this.documentos.abrir(this.carpeta(id), c.archivo);
  }

  /** Estado manual de una fila de la conciliación ('' lo quita). */
  async marcarEstado(actor: UsuarioAutenticado, entrada: unknown): Promise<void> {
    const d = validar(ESQUEMA_ESTADO, entrada);
    const p = await this.periodicidad();
    if (!periodoValido(d.tipo, d.periodo, p)) {
      throw new BadRequestException({ error: 'Periodo de la fila no válido.' });
    }
    if (d.agrupar === 'anio' && !estadoMarcableEnAnio(d.tipo, d.periodo, p)) {
      throw new BadRequestException({
        error: 'Esta fila agrupa varios periodos: marque el estado en la vista por periodo.',
      });
    }
    const fila = {
      idTercero: d.idTercero,
      tipo: d.tipo,
      idCiudad: d.idCiudad,
      periodo: d.periodo,
    };
    if (d.estado === '') {
      await this.repositorio.quitarEstado(actor.entity, fila);
      return;
    }
    await this.repositorio.guardarEstado(actor.entity, fila, d.estado, d.nota, actor.id);
  }
}
