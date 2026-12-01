import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { ReadStream } from 'node:fs';
import { validarConsulta } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { type CarpetaDocumentos, DocumentosService } from '@erp/domain/documentos';
import { DocumentoDianService } from './documento-dian.service.js';
import {
  CAMPOS_FACTURA,
  type FacturaFila,
  FacturasWebRepositorio,
  type FichaFactura,
} from './facturas-web.repositorio.js';

/** Quien consulta: permiso de Dolibarr `modulo.permiso[.subpermiso]` (o el administrador). */
export type TienePermisoFactura = (permiso: string) => boolean;

type Repo = FacturasWebRepositorio;
export interface FichaFacturaWeb extends FichaFactura {
  lineas: Awaited<ReturnType<Repo['lineas']>>;
  pagos: Awaited<ReturnType<Repo['pagos']>>;
  creditos: Awaited<ReturnType<Repo['creditosAplicados']>>;
  relacionadas: Awaited<ReturnType<Repo['relacionadas']>>;
  dian: Awaited<ReturnType<Repo['dian']>>;
}

/**
 * Facturas de venta de la aplicación web, en consulta (reemplaza compta/facture/list.php, la
 * ficha de integros custom/integros/facture/card.php en lectura y la agenda de la factura):
 * listado, ficha con líneas, pagos, notas crédito, estado DIAN, PDF, documentos y eventos.
 * Permisos: facture.lire (el controlador); eventos con agenda.myactions.read y, sin
 * agenda.allactions.read, solo los propios. Crear, validar, pagar y anular siguen en Dolibarr.
 */
@Injectable()
export class FacturasWebService {
  constructor(
    private readonly repositorio: FacturasWebRepositorio,
    private readonly documentosDian: DocumentoDianService,
    private readonly documentos: DocumentosService,
  ) {}

  consultar(entity: number, entrada: unknown): Promise<{ filas: FacturaFila[]; total: number }> {
    return this.repositorio.consultar(validarConsulta(CAMPOS_FACTURA, entrada), entity);
  }

  private async factura(actor: UsuarioAutenticado, id: number): Promise<FichaFactura> {
    const f = await this.repositorio.ficha(id, actor.entity);
    if (!f) throw new NotFoundException({ error: 'La factura no existe.' });
    return f;
  }

  async ficha(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoFactura,
  ): Promise<FichaFacturaWeb> {
    const f = await this.factura(actor, id);
    const [lineas, pagos, creditos, relacionadas, dian] = await Promise.all([
      this.repositorio.lineas(id),
      this.repositorio.pagos(id),
      this.repositorio.creditosAplicados(id),
      this.repositorio.relacionadas(id),
      this.repositorio.dian(id),
    ]);
    // La nota privada es interna: como en Dolibarr, solo con permiso de editar facturas.
    const privada = actor.admin || tiene('facture.creer') ? f.notaPrivada : null;
    return { ...f, notaPrivada: privada, lineas, pagos, creditos, relacionadas, dian };
  }

  /** PDF de la factura validada (el mismo que entrega el POS y el link público). */
  async pdf(actor: UsuarioAutenticado, id: number): Promise<{ nombre: string; contenido: Buffer }> {
    const f = await this.factura(actor, id);
    if (f.estado === 'borrador') {
      throw new ConflictException({
        error: 'La factura está en borrador: valídela para ver su PDF.',
      });
    }
    const r = await this.documentosDian.pdf(id);
    return { nombre: r.nombreArchivo, contenido: r.contenido };
  }

  // ── Documentos (documents/facture/<ref>) ────────────────────────────────────────────────

  private carpeta(f: FichaFactura): CarpetaDocumentos {
    return { modulo: 'facture', id: f.id, subcarpeta: f.ref, tipoObjeto: 'facture' };
  }

  async listarDocumentos(actor: UsuarioAutenticado, id: number) {
    const f = await this.factura(actor, id);
    const r = await this.documentos.listar(this.carpeta(f), actor.entity);
    // Solo consulta por ahora: subir y borrar siguen en Dolibarr.
    return { ...r, editable: false };
  }

  async abrirDocumento(
    actor: UsuarioAutenticado,
    id: number,
    nombre: string,
  ): Promise<{ flujo: ReadStream; nombre: string; tamano: number }> {
    const f = await this.factura(actor, id);
    return this.documentos.abrir(this.carpeta(f), nombre);
  }

  // ── Eventos ─────────────────────────────────────────────────────────────────────────────

  async eventos(
    actor: UsuarioAutenticado,
    id: number,
    consulta: { desde?: string; cantidad?: string },
    tiene: TienePermisoFactura,
  ) {
    const todos = actor.admin || tiene('agenda.allactions.read');
    if (!todos && !tiene('agenda.myactions.read')) {
      throw new ForbiddenException({ error: 'No tiene permiso para ver la agenda.' });
    }
    await this.factura(actor, id);
    const desde = Math.max(0, Number.parseInt(consulta.desde ?? '0', 10) || 0);
    const cantidad = Math.min(
      100,
      Math.max(1, Number.parseInt(consulta.cantidad ?? '25', 10) || 25),
    );
    return this.repositorio.eventos(id, todos ? null : actor.id, desde, cantidad);
  }
}
