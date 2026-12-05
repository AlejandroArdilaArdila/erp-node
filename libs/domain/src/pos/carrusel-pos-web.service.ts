import { randomInt } from 'node:crypto';
import { chown, mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { CarruselService } from '@erp/domain/carrusel';
import { AvisosPosService } from '@erp/domain/tiempo-real';
import { formatearFecha, formatearFechaHora, Reloj } from '@erp/shared';
import sharp from 'sharp';
import { z } from 'zod';
import { CarruselPosWebRepositorio, type FilaCarrusel } from './carrusel-pos-web.repositorio.js';
import {
  type CambioConfiguracionPos,
  ConfiguracionPosWebRepositorio,
} from './configuracion-pos-web.repositorio.js';
import { sinHtml } from './turnos-pos-web.service.js';

const ENTIDAD = 1;
const CARD = '/custom/integrospos/admin/carruselPos.php';
const LADO = 600;
const MINIMO = 400;
export const MAX_BYTES_IMAGEN_CARRUSEL = 10 * 1024 * 1024;
export const MAX_IMAGENES_CARRUSEL = 20;
const EXTENSIONES = /\.(jpg|jpeg|png|gif|webp)$/i;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

export interface ImagenCarruselWeb {
  id: number | null;
  archivo: string;
  label: string;
  desde: string | null;
  hasta: string | null;
  /** Kilobytes con un decimal; null si el archivo no está. */
  kb: number | null;
  /** active | future | expired | missing (registro sin archivo) | orphan (archivo sin registro). */
  estado: 'active' | 'future' | 'expired' | 'missing' | 'orphan';
}

/** Fecha real 'YYYY-MM-DD' (validateDate de integros). */
function fechaValida(v: string): boolean {
  if (!FECHA.test(v)) return false;
  const d = new Date(`${v}T00:00:00`);
  return !Number.isNaN(d.getTime()) && formatearFecha(d) === v;
}
/** dol_print_date(…, 'day') en es_CO. */
const dia = (v: string) => `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}`;
const textoAuditoria = (o: FilaCarrusel) =>
  `${o.filename}${o.label ? ` - ${o.label}` : ''} · vigente ${dia(o.date_start)} a ${dia(o.date_end)} · ${o.active ? 'activa' : 'inactiva'}`;

const fechas = z.object({
  label: z
    .string()
    .nullish()
    .transform((v) => sinHtml(v ?? '')),
  desde: z.string(),
  hasta: z.string(),
});

/**
 * Carrusel del Price Checker (custom/integrospos/admin/carruselPos.php): imágenes con su vigencia que
 * el Price Checker muestra en rotación. Al subirlas se escalan a 600×600 (sin deformar, fondo blanco) y
 * se guardan en WebP; se exige un mínimo de 400×400. Solo administradores. Cada cambio se audita
 * (config_pos, pestaña carrusel) y llega a las cajas (CarruselCambiado).
 *
 * Corrige integrospos:
 *  - Editar las fechas de una imagen que ya no existe respondía bien; eliminar una que no existe
 *    también ("success"). Ahora 404.
 *  - No había límite de cantidad ni de tamaño por imagen: ahora 20 imágenes de hasta 10 MB.
 *  - Una fecha imposible (2026-02-31) pasaba por strtotime; ahora se valida el día real.
 *  - Registrar una imagen que está en el disco sin registro nunca funcionó (validaba !$rowid antes de
 *    esa rama y respondía "Datos inválidos"): ahora se registra.
 */
@Injectable()
export class CarruselPosWebService {
  constructor(
    private readonly repositorio: CarruselPosWebRepositorio,
    private readonly carrusel: CarruselService,
    private readonly auditoria: ConfiguracionPosWebRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly avisos: AvisosPosService,
    private readonly reloj: Reloj,
  ) {}

  private exigirAdmin(actor: UsuarioAutenticado): void {
    if (!actor.admin)
      throw new ForbiddenException({ error: 'Solo un administrador cambia el carrusel.' });
  }

  private validarFechas(desde: string, hasta: string): void {
    if (!fechaValida(desde) || !fechaValida(hasta)) {
      throw new BadRequestException({
        error: 'Las fechas de vigencia son obligatorias y deben tener formato válido.',
      });
    }
    if (hasta < desde) {
      throw new BadRequestException({
        error: 'La fecha fin no puede ser anterior a la fecha inicio.',
      });
    }
  }

  /** Nombre de archivo seguro dentro de la carpeta (basename con extensión de imagen). */
  private archivoSeguro(nombre: string): string {
    const base = nombre.split(/[\\/]/).pop() ?? '';
    if (!base || base.startsWith('.') || !EXTENSIONES.test(base)) {
      throw new BadRequestException({ error: 'Archivo inválido' });
    }
    return base;
  }

  async listar(actor: UsuarioAutenticado): Promise<ImagenCarruselWeb[]> {
    this.exigirAdmin(actor);
    const carpeta = this.carrusel.carpeta();
    const hoy = formatearFecha(this.reloj.ahora());
    const enDisco = (await readdir(carpeta).catch(() => [] as string[])).filter((f) =>
      EXTENSIONES.test(f),
    );
    const filas = await this.repositorio.todas();
    const kb = async (f: string) => {
      const s = await stat(join(carpeta, f)).catch(() => null);
      return s?.isFile() ? Math.round((s.size / 1024) * 10) / 10 : null;
    };
    const salida: ImagenCarruselWeb[] = [];
    const vistos = new Set<string>();
    for (const o of filas) {
      if (vistos.has(o.filename)) continue; // integros indexa por nombre: el primero gana
      vistos.add(o.filename);
      const tam = await kb(o.filename);
      salida.push({
        id: o.rowid,
        archivo: o.filename,
        label: o.label ?? '',
        desde: o.date_start,
        hasta: o.date_end,
        kb: tam,
        estado:
          tam === null
            ? 'missing'
            : o.date_end < hoy
              ? 'expired'
              : o.date_start > hoy
                ? 'future'
                : 'active',
      });
    }
    for (const f of enDisco) {
      if (!vistos.has(f)) {
        salida.push({
          id: null,
          archivo: f,
          label: '',
          desde: null,
          hasta: null,
          kb: await kb(f),
          estado: 'orphan',
        });
      }
    }
    return salida;
  }

  /** La imagen, para verla en la pantalla. */
  async ruta(actor: UsuarioAutenticado, archivo: string): Promise<{ ruta: string; mime: string }> {
    this.exigirAdmin(actor);
    const base = this.archivoSeguro(archivo);
    const ruta = join(this.carrusel.carpeta(), base);
    if (!(await stat(ruta).catch(() => null))?.isFile())
      throw new NotFoundException({ error: 'Imagen no encontrada.' });
    const ext = base.split('.').pop()!.toLowerCase();
    return { ruta, mime: ext === 'jpg' ? 'image/jpeg' : `image/${ext}` };
  }

  /**
   * Sube imágenes con su vigencia: cada una se escala a 600×600 WebP; las de menos de 400×400 y las
   * que no son imagen se cuentan aparte (como integros, no frenan a las demás).
   */
  async subir(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
    archivos: Array<{ originalname: string; buffer: Buffer; size: number }>,
  ): Promise<{
    subidas: number;
    pequenas: number;
    errores: number;
    mensajes: string[];
    imagenes: ImagenCarruselWeb[];
  }> {
    this.exigirAdmin(actor);
    const p = fechas.safeParse(cuerpo ?? {});
    if (!p.success)
      throw new BadRequestException({
        error: 'Las fechas de vigencia son obligatorias y deben tener formato válido.',
      });
    const { label, desde, hasta } = p.data;
    this.validarFechas(desde, hasta);
    if (archivos.length === 0)
      throw new BadRequestException({ error: 'Seleccione al menos una imagen.' });
    if (archivos.length > MAX_IMAGENES_CARRUSEL) {
      throw new BadRequestException({ error: `Máximo ${MAX_IMAGENES_CARRUSEL} imágenes por vez.` });
    }
    const carpeta = this.carrusel.carpeta();
    if (!(await stat(carpeta).catch(() => null))) {
      // erp-node corre como root: la carpeta nueva toma el dueño de su carpeta superior (apache).
      await mkdir(carpeta, { recursive: true, mode: 0o775 });
      const arriba = await stat(dirname(carpeta));
      await chown(carpeta, arriba.uid, arriba.gid).catch(() => undefined);
    }
    const padre = await stat(carpeta);
    const ahora = formatearFechaHora(this.reloj.ahora());
    let pequenas = 0;
    let errores = 0;
    const nuevos: string[] = [];
    for (const a of archivos) {
      if (a.size > MAX_BYTES_IMAGEN_CARRUSEL) {
        errores++;
        continue;
      }
      let salida: Buffer;
      try {
        const meta = await sharp(a.buffer).metadata();
        if (
          !meta.width ||
          !meta.height ||
          !['jpeg', 'png', 'gif', 'webp'].includes(meta.format ?? '')
        ) {
          errores++;
          continue;
        }
        if (meta.width < MINIMO || meta.height < MINIMO) {
          pequenas++;
          continue;
        }
        // carousel_resize_and_save: escala para caber en 600×600, centrada sobre blanco, WebP 85.
        salida = await sharp(a.buffer)
          .rotate()
          .resize(LADO, LADO, { fit: 'contain', background: '#ffffff' })
          .flatten({ background: '#ffffff' })
          .webp({ quality: 85 })
          .toBuffer();
      } catch {
        errores++;
        continue;
      }
      const original = Buffer.from(a.originalname, 'latin1').toString('utf8');
      const sinExt = (original.split(/[\\/]/).pop() ?? '').replace(/\.[^.]*$/, '');
      const nombre = `carousel_${Math.floor(Date.now() / 1000)}_${randomInt(1000, 10000)}_${sinExt.replace(/[^a-zA-Z0-9_-]/g, '_')}.webp`;
      const destino = join(carpeta, nombre);
      const temporal = `${destino}.subiendo-${process.pid}`;
      await writeFile(temporal, salida, { mode: 0o664 });
      await chown(temporal, padre.uid, padre.gid).catch(() => undefined);
      await rename(temporal, destino);
      nuevos.push(nombre);
    }
    if (nuevos.length > 0) {
      await this.transacciones.ejecutar(async (tx) => {
        const antes = await this.repositorio.todas(tx);
        for (const archivo of nuevos) {
          await this.repositorio.crear(tx, { archivo, label, desde, hasta, idUsuario: actor.id });
        }
        await this.auditar(tx, actor, ahora, antes);
      });
      this.avisar('upload');
    }
    const mensajes: string[] = [];
    if (nuevos.length > 0) mensajes.push(`Se subieron ${nuevos.length} imagen(es) al carrusel.`);
    if (pequenas > 0) {
      mensajes.push(
        `${pequenas} imagen(es) rechazadas: dimensiones insuficientes. Mínimo: ${MINIMO}×${MINIMO} px.`,
      );
    }
    if (errores > 0)
      mensajes.push(
        `${errores} imagen(es) no pudieron procesarse (formato no soportado o más de 10 MB).`,
      );
    return {
      subidas: nuevos.length,
      pequenas,
      errores,
      mensajes,
      imagenes: await this.listar(actor),
    };
  }

  /** Etiqueta y vigencia; con `id` null registra una imagen que está en el disco sin registro. */
  async guardarFechas(
    actor: UsuarioAutenticado,
    id: number | null,
    archivo: string | null,
    cuerpo: unknown,
  ): Promise<ImagenCarruselWeb[]> {
    this.exigirAdmin(actor);
    const p = fechas.safeParse(cuerpo ?? {});
    if (!p.success) throw new BadRequestException({ error: 'Datos inválidos' });
    const { label, desde, hasta } = p.data;
    if (!fechaValida(desde) || !fechaValida(hasta))
      throw new BadRequestException({ error: 'Datos inválidos' });
    if (hasta < desde) {
      throw new BadRequestException({
        error: 'La fecha fin no puede ser anterior a la fecha inicio',
      });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      const antes = await this.repositorio.todas(tx);
      if (id !== null) {
        if (!antes.some((o) => o.rowid === id))
          throw new NotFoundException({ error: 'La imagen ya no existe.' });
        await this.repositorio.actualizar(tx, { id, label, desde, hasta });
      } else {
        const base = this.archivoSeguro(archivo ?? '');
        if (!(await stat(join(this.carrusel.carpeta(), base)).catch(() => null))?.isFile()) {
          throw new NotFoundException({ error: 'La imagen ya no existe.' });
        }
        await this.repositorio.crear(tx, {
          archivo: base,
          label,
          desde,
          hasta,
          idUsuario: actor.id,
        });
      }
      await this.auditar(tx, actor, ahora, antes);
    });
    this.avisar('save_dates');
    return this.listar(actor);
  }

  async eliminar(actor: UsuarioAutenticado, archivo: string): Promise<ImagenCarruselWeb[]> {
    this.exigirAdmin(actor);
    const base = this.archivoSeguro(archivo);
    const ruta = join(this.carrusel.carpeta(), base);
    const habia = (await stat(ruta).catch(() => null))?.isFile() ?? false;
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      const antes = await this.repositorio.todas(tx);
      const n = await this.repositorio.eliminar(tx, base);
      if (n === 0 && !habia) throw new NotFoundException({ error: 'La imagen ya no existe.' });
      await this.auditar(tx, actor, ahora, antes);
    });
    // Primero el registro (con commit) y después el archivo: si falla el borrado queda huérfano, no roto.
    await rm(ruta, { force: true });
    this.avisar('delete');
    return this.listar(actor);
  }

  private avisar(accion: string): void {
    this.avisos.avisar({
      evento: 'CarruselCambiado',
      tipo: accion,
      entidad: 'carrusel',
      datos: { mensaje: 'Carrusel de imagenes actualizado', accion },
    });
  }

  /** Diff de la sección carrusel de la foto de integros (carrusel_<rowid>). */
  private async auditar(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    ahora: string,
    antes: FilaCarrusel[],
  ): Promise<void> {
    const despues = await this.repositorio.todas(tx);
    const porId = (l: FilaCarrusel[]) =>
      new Map([...l].sort((a, b) => a.rowid - b.rowid).map((o) => [o.rowid, o]));
    const a = porId(antes);
    const d = porId(despues);
    const cambios: CambioConfiguracionPos[] = [];
    for (const id of new Set([...a.keys(), ...d.keys()])) {
      const va = a.has(id) ? textoAuditoria(a.get(id)!) : '';
      const vd = d.has(id) ? textoAuditoria(d.get(id)!) : '';
      if (va !== vd)
        cambios.push({
          campo: `carrusel_${id}`,
          etiqueta: `Carrusel: imagen #${id}`,
          antes: va,
          despues: vd,
        });
    }
    if (cambios.length === 0) return;
    await this.auditoria.registrarAuditoria(tx, {
      entidad: ENTIDAD,
      idUsuario: actor.id,
      ahora,
      cambios,
      card: CARD,
    });
  }
}
