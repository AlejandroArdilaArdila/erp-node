import {
  BadRequestException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { type ArchivoGenerado } from '@erp/domain/contabilidad';
import { crearXlsx, crearZip, formatearFechaHora, Reloj } from '@erp/shared';
import { NominasConsultasService } from '../liquidacion/nominas-consultas.service.js';
import { PerfilNominaRepositorio } from '../perfil/perfil-nomina.repositorio.js';
import {
  hojaDetalleNomina,
  idsNominas,
  MAXIMO_FILAS_XLSX,
  MAXIMO_NOMINAS,
  nombreSeguro,
  type NominaPdf,
  nominaPdf,
} from './exportaciones.js';
import { dibujarListadoNomina } from './listado-nomina-pdf.js';

const TIPO_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const obj = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** idNomina del cuerpo (exportXlsx / exportPdf): entero positivo o null. */
function idNomina(cuerpo: unknown): number | null {
  const v = obj(cuerpo).idNomina;
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.trim()) : NaN;
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * Exportaciones del listado / consulta de nómina (api_nomina exportXlsx, exportPdf,
 * exportZipNominas y exportMergeNominas). Lee el detalle con NominasConsultasService, el mismo
 * de la consulta, así el archivo trae exactamente lo que se ve en pantalla.
 *
 * Los desprendibles por empleado (exportZipEmpleados, exportDesprendibles) son de
 * nomina/desprendibles.
 */
@Injectable()
export class ExportacionesNominaService {
  constructor(
    private readonly consultas: NominasConsultasService,
    private readonly perfil: PerfilNominaRepositorio,
    private readonly reloj: Reloj,
  ) {}

  private ahora(): string {
    return formatearFechaHora(this.reloj.ahora());
  }

  private async detalle(cuerpo: unknown) {
    const id = idNomina(cuerpo);
    if (id === null) throw new BadRequestException({ error: 'Falta el id de la nómina.' });
    const d = await this.consultas.detalleCompleto(id);
    if (!d) throw new NotFoundException({ error: 'La nómina no existe.' });
    return d;
  }

  /** exportXlsx: hoja "Detalle de Nomina" con la fila TOTALES; 413 por encima de 4500 filas. */
  async xlsx(cuerpo: unknown): Promise<ArchivoGenerado> {
    const { filas } = await this.detalle(cuerpo);
    if (filas.length > MAXIMO_FILAS_XLSX) {
      throw new PayloadTooLargeException({
        error: `La exportación excede el límite permitido (${MAXIMO_FILAS_XLSX} registros).`,
      });
    }
    return {
      nombre: `nomina_${this.ahora().replace(/\D/g, '')}.xlsx`,
      tipo: TIPO_XLSX,
      contenido: crearXlsx([hojaDetalleNomina(filas)]),
    };
  }

  /** exportPdf → getPdfListPayRoll, con su línea en el log de nómina (addUserAction). */
  async pdf(actor: UsuarioAutenticado, cuerpo: unknown): Promise<ArchivoGenerado> {
    const { liquidacion, filas } = await this.detalle(cuerpo);
    const n = nominaPdf(liquidacion, filas);
    const contenido = await dibujarListadoNomina([n]);
    await this.registrar(actor, n);
    return {
      nombre: `Nomina_${nombreSeguro(n.inicio, 'inicio')}_${nombreSeguro(n.fin, 'fin')}.pdf`,
      tipo: 'application/pdf',
      contenido,
    };
  }

  /** exportZipNominas: un `Nomina_{ref}.pdf` por liquidación en `nominas.zip`. */
  async zip(actor: UsuarioAutenticado, cuerpo: unknown): Promise<ArchivoGenerado> {
    const nominas = await this.varias(cuerpo, 'No se encontraron nóminas para exportar.');
    const usados = new Set<string>();
    const archivos: Array<{ nombre: string; datos: Buffer }> = [];
    for (const { id, n } of nominas) {
      // Corrige Dolibarr: dos liquidaciones sin ref (o con la misma) se pisaban en el ZIP.
      let nombre = `Nomina_${nombreSeguro(n.ref, String(id))}.pdf`;
      if (usados.has(nombre)) nombre = `Nomina_${nombreSeguro(n.ref, 'nomina')}_${id}.pdf`;
      usados.add(nombre);
      archivos.push({ nombre, datos: await dibujarListadoNomina([n]) });
      await this.registrar(actor, n);
    }
    return { nombre: 'nominas.zip', tipo: 'application/zip', contenido: crearZip(archivos) };
  }

  /**
   * exportMergeNominas: un solo PDF con todas las liquidaciones, cada una desde página nueva.
   * El PHP generaba un PDF por liquidación y los fusionaba con TCPDI; aquí se dibujan todas en
   * el mismo documento (no hay librería para fusionar PDF), con el mismo resultado.
   */
  async combinado(actor: UsuarioAutenticado, cuerpo: unknown): Promise<ArchivoGenerado> {
    const nominas = await this.varias(cuerpo, 'No se encontraron PDFs para fusionar');
    const contenido = await dibujarListadoNomina(nominas.map((x) => x.n));
    for (const { n } of nominas) await this.registrar(actor, n);
    return { nombre: 'nominas_merged.pdf', tipo: 'application/pdf', contenido };
  }

  /** Liquidaciones pedidas en `ids` que existen; 400 sin ids, 404 si no existe ninguna. */
  private async varias(
    cuerpo: unknown,
    errorVacio: string,
  ): Promise<Array<{ id: number; n: NominaPdf }>> {
    const ids = idsNominas(obj(cuerpo).ids);
    if (!ids) throw new BadRequestException({ error: 'No se recibieron IDs' });
    if (ids.length > MAXIMO_NOMINAS) {
      throw new BadRequestException({
        error: `Se pueden exportar máximo ${MAXIMO_NOMINAS} nóminas a la vez.`,
      });
    }
    const salida: Array<{ id: number; n: NominaPdf }> = [];
    for (const id of ids) {
      const d = await this.consultas.detalleCompleto(id);
      if (d) salida.push({ id, n: nominaPdf(d.liquidacion, d.filas) });
    }
    if (salida.length === 0) throw new NotFoundException({ error: errorVacio });
    return salida;
  }

  /**
   * Liquidador::addUserAction de getPdfListPayRoll, con su mismo texto.
   * Corrige Dolibarr: guardaba la hora en formato de 12 horas; aquí, hora local de 24 horas.
   */
  private async registrar(actor: UsuarioAutenticado, n: NominaPdf): Promise<void> {
    await this.perfil.registrarHistorial(this.perfil.ejecutorLectura(), {
      idAutor: actor.id,
      idUsuario: actor.id,
      descripcion: `El usuario ${actor.id} presionó el botón para generar PDF de liquidaciones de nómina entre ${n.inicio} - ${n.fin}`,
      ahora: this.ahora(),
    });
  }
}
