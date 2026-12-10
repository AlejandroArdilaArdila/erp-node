import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { ReadStream } from 'node:fs';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { type CarpetaDocumentos, DocumentosService } from '@erp/domain/documentos';
import { AvisosPosService, escaparHtml } from '@erp/domain/tiempo-real';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { FichaProductoRepositorio, type ProductoFicha } from './ficha-producto.repositorio.js';
import {
  type AccionServicio,
  exigirPermisoServicio,
  puedeConServicio,
  type TienePermisoProducto,
} from './permisos-servicio.js';

export type { TienePermisoProducto } from './permisos-servicio.js';

const esquemaNotas = z
  .object({
    publica: z
      .string()
      .max(65000)
      .nullish()
      .transform((v) => (v?.trim() ? v : null)),
    privada: z
      .string()
      .max(65000)
      .nullish()
      .transform((v) => (v?.trim() ? v : null)),
  })
  .strict();

const IMAGEN = /\.(jpe?g|png|gif|webp|avif)$/i;
const corto = (t: string | null) => {
  const s = (t ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > 200 ? `${s.slice(0, 199)}…` : s;
};

/**
 * Pestañas Notas, Documentos y Eventos del producto (product/note.php, document.php y la agenda
 * de integros). Ver con produit.lire; cambiar notas y documentos con produit.creer; eventos con
 * agenda.myactions.read (sin agenda.allactions.read, solo los del usuario). Un servicio exige
 * además service.lire / service.creer, como el ERP clásico (permisos-servicio.ts).
 *
 * Los documentos viven en documents/produit/<ref> (ahí están las fotos que usan el POS y la tienda
 * en línea): subir o borrar una imagen marca la imagen pendiente en la tienda y avisa a los POS
 * (como los triggers ECMFILES_* de integrosecommerce y el aviso "imagen" de integrospos).
 */
@Injectable()
export class PestanasProductoService {
  constructor(
    private readonly productos: FichaProductoRepositorio,
    private readonly documentos: DocumentosService,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly avisos: AvisosPosService,
    private readonly reloj: Reloj,
  ) {}

  /** El producto, con el permiso de servicios si es un servicio (`service.<accion>`). */
  private async producto(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoProducto,
    accion: AccionServicio = 'lire',
  ): Promise<ProductoFicha> {
    const p = await this.productos.ficha(this.productos.ejecutorLectura(), id, actor.entity);
    if (!p) throw new NotFoundException({ error: 'El producto no existe.' });
    if (!actor.admin) exigirPermisoServicio(p.tipo, accion, tiene);
    return p;
  }

  /** produit.creer y, si es un servicio, service.creer. */
  private puedeEditar(
    actor: UsuarioAutenticado,
    tiene: TienePermisoProducto,
    p?: ProductoFicha,
  ): boolean {
    return (
      actor.admin || (tiene('produit.creer') && (!p || puedeConServicio(p.tipo, 'creer', tiene)))
    );
  }

  private exigirEdicion(actor: UsuarioAutenticado, tiene: TienePermisoProducto): void {
    if (!this.puedeEditar(actor, tiene)) {
      throw new ForbiddenException({ error: 'No tiene permiso para esta acción.' });
    }
  }

  // ── Notas ────────────────────────────────────────────────────────────────────────────────

  async notas(actor: UsuarioAutenticado, id: number, tiene: TienePermisoProducto) {
    const p = await this.producto(actor, id, tiene);
    const notas = await this.productos.notas(this.productos.ejecutorLectura(), id);
    return { ...notas, editable: this.puedeEditar(actor, tiene, p) };
  }

  async guardarNotas(
    actor: UsuarioAutenticado,
    id: number,
    entrada: unknown,
    tiene: TienePermisoProducto,
  ) {
    this.exigirEdicion(actor, tiene);
    const r = esquemaNotas.safeParse(entrada ?? {});
    if (!r.success) {
      throw new BadRequestException({ error: 'Notas inválidas (máximo 65.000 caracteres).' });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    const agenda = await this.constantes.valores([
      'MAIN_MODULE_AGENDA',
      'MAIN_AGENDA_ACTIONAUTO_PRODUCT_MODIFY',
    ]);
    await this.transacciones.ejecutar(async (tx) => {
      await this.productos.bloquear(tx, id);
      const p = await this.productos.ficha(tx, id, actor.entity);
      if (!p) throw new NotFoundException({ error: 'El producto no existe.' });
      if (!actor.admin) exigirPermisoServicio(p.tipo, 'creer', tiene);
      const antes = await this.productos.notas(tx, id);
      const cambios = [
        {
          campo: 'note_public',
          etiqueta: 'Nota pública',
          antes: antes.publica,
          despues: r.data.publica,
        },
        {
          campo: 'note_private',
          etiqueta: 'Nota privada',
          antes: antes.privada,
          despues: r.data.privada,
        },
      ]
        .filter((c) => (c.antes ?? '') !== (c.despues ?? ''))
        .map((c) => ({ ...c, antes: corto(c.antes), despues: corto(c.despues) }));
      if (cambios.length === 0) return;
      await this.productos.guardarNotas(tx, id, r.data, actor.id);
      const idEvento =
        agenda.get('MAIN_MODULE_AGENDA') && agenda.get('MAIN_AGENDA_ACTIONAUTO_PRODUCT_MODIFY')
          ? await this.productos.registrarEvento(tx, {
              codigo: 'AC_PRODUCT_MODIFY',
              titulo: `Producto ${p.ref} modificado (Notas)`,
              nota: [`Producto ${p.ref} - ${p.nombre}`, 'Pestaña: Notas (aplicación web)']
                .concat(cambios.map((c) => `${c.etiqueta} modificada`))
                .join('\n'),
              idProducto: id,
              idAutor: actor.id,
              ahora,
              entity: actor.entity,
            })
          : null;
      await this.productos.registrarCambios(tx, {
        idProducto: id,
        idEvento,
        idAutor: actor.id,
        ahora,
        cambios,
        card: '/product/note.php',
      });
    });
    return this.notas(actor, id, tiene);
  }

  // ── Documentos ───────────────────────────────────────────────────────────────────────────

  /** documents/produit/<ref> (como $conf->product->multidir_output de Dolibarr). */
  private carpeta(p: ProductoFicha): CarpetaDocumentos {
    return { modulo: 'produit', id: p.id, subcarpeta: p.ref, tipoObjeto: 'product' };
  }

  async listarDocumentos(actor: UsuarioAutenticado, id: number, tiene: TienePermisoProducto) {
    const p = await this.producto(actor, id, tiene);
    const r = await this.documentos.listar(this.carpeta(p), actor.entity);
    return { ...r, editable: this.puedeEditar(actor, tiene, p) };
  }

  async subirDocumento(
    actor: UsuarioAutenticado,
    id: number,
    archivo: { originalname: string; buffer: Buffer; size: number } | undefined,
    tiene: TienePermisoProducto,
  ) {
    this.exigirEdicion(actor, tiene);
    const p = await this.producto(actor, id, tiene, 'creer');
    await this.documentos.subir(this.carpeta(p), archivo, actor.id, actor.entity);
    if (archivo && IMAGEN.test(archivo.originalname))
      await this.imagenCambiada(p, 'Imagen añadida');
    return this.listarDocumentos(actor, id, tiene);
  }

  async abrirDocumento(
    actor: UsuarioAutenticado,
    id: number,
    nombre: string,
    tiene: TienePermisoProducto,
  ): Promise<{ flujo: ReadStream; nombre: string; tamano: number }> {
    const p = await this.producto(actor, id, tiene);
    return this.documentos.abrir(this.carpeta(p), nombre);
  }

  async eliminarDocumento(
    actor: UsuarioAutenticado,
    id: number,
    nombre: string,
    tiene: TienePermisoProducto,
  ) {
    this.exigirEdicion(actor, tiene);
    const p = await this.producto(actor, id, tiene, 'creer');
    await this.documentos.eliminar(this.carpeta(p), nombre, actor.entity);
    if (IMAGEN.test(nombre)) await this.imagenCambiada(p, 'Imagen eliminada');
    return this.listarDocumentos(actor, id, tiene);
  }

  /** Imagen nueva o borrada: la tienda la reenvía y los POS recargan la foto. */
  private async imagenCambiada(p: ProductoFicha, texto: string): Promise<void> {
    if (p.ecommerce || (await this.productos.enEcommerce(this.productos.ejecutorLectura(), p.id))) {
      await this.transacciones.ejecutar((tx) =>
        this.productos.marcarEcommerce(tx, p.id, p.ref, { imagen: true }),
      );
    }
    if (p.publicado) {
      this.avisos.avisar({
        evento: 'ProductoCambiado',
        tipo: 'imagen',
        entidad: 'producto',
        datos: {
          type: 'imagen',
          // Textos de integrospos (ECMFILES_*), con el nombre escapado.
          mensaje: `${texto}: <b>${escaparHtml(p.ref)}</b> ${escaparHtml(p.nombre)}`,
          producto: { rowid: p.id, ref: p.ref, label: p.nombre },
        },
      });
    }
  }

  // ── Eventos ──────────────────────────────────────────────────────────────────────────────

  async eventos(
    actor: UsuarioAutenticado,
    id: number,
    consulta: { desde?: string; cantidad?: string },
    tiene: TienePermisoProducto,
  ) {
    const todos = actor.admin || tiene('agenda.allactions.read');
    if (!todos && !tiene('agenda.myactions.read')) {
      throw new ForbiddenException({ error: 'No tiene permiso para ver la agenda.' });
    }
    await this.producto(actor, id, tiene);
    const desde = Math.max(0, Number.parseInt(consulta.desde ?? '0', 10) || 0);
    const cantidad = Math.min(
      100,
      Math.max(1, Number.parseInt(consulta.cantidad ?? '25', 10) || 25),
    );
    return this.productos.eventos(id, todos ? null : actor.id, desde, cantidad);
  }
}
