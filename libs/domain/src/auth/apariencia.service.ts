import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { createReadStream, type ReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename, extname, resolve } from 'node:path';
import { ConstantesService } from '@erp/domain/configuracion';
import { AppConfig } from '@erp/shared';
import { z } from 'zod';
import { PreferenciasUsuarioRepositorio } from './preferencias-usuario.repositorio.js';
import type { UsuarioAutenticado } from './usuario-autenticado.js';

const HEX = /^#[0-9a-f]{6}$/;
const color = z.string().trim().toLowerCase().regex(HEX, 'Color inválido (formato #rrggbb).');

const esquema = z
  .object({
    primario: color,
    secundario: color.nullish().transform((v) => v ?? null),
    terciario: color.nullish().transform((v) => v ?? null),
  })
  .strict();

/** Colores de la interfaz: el principal y, si se eligen, el secundario y el terciario. */
export type PaletaInterfaz = z.infer<typeof esquema>;

export interface Apariencia {
  /** null = la paleta de fábrica de la aplicación. */
  paleta: PaletaInterfaz | null;
  /** Hay logo de la empresa cargado en Dolibarr (Configuración > Empresa). */
  hayLogo: boolean;
}

/** Registro global de la aplicación web (fk_user 0, como la vista predeterminada de las grillas). */
const PARAM = 'ERP_WEB_APARIENCIA';
const IMAGEN = /^\.(png|jpe?g|gif|webp|svg)$/i;
const TIPOS: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

/**
 * Apariencia de la aplicación web: paleta de colores de la empresa, sugerida desde su logo (el de
 * Configuración > Empresa de Dolibarr, MAIN_INFO_SOCIETE_LOGO) y ajustable por un administrador.
 * La extracción de colores y el esquema completo de Material 3 se calculan en el navegador; aquí
 * solo se guarda la elección y se entrega el logo.
 */
@Injectable()
export class AparienciaService {
  constructor(
    private readonly preferencias: PreferenciasUsuarioRepositorio,
    private readonly constantes: ConstantesService,
    private readonly config: AppConfig,
  ) {}

  async leer(entity: number): Promise<Apariencia> {
    const [valor, logo] = await Promise.all([
      this.preferencias.leer(0, entity, PARAM),
      this.rutaLogo(entity),
    ]);
    return { paleta: aPaleta(valor), hayLogo: logo !== null };
  }

  async guardar(actor: UsuarioAutenticado, entrada: unknown): Promise<Apariencia> {
    exigirAdmin(actor);
    const r = esquema.safeParse(entrada);
    if (!r.success) {
      throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Paleta inválida.' });
    }
    await this.preferencias.guardar(0, actor.entity, PARAM, JSON.stringify(r.data));
    return this.leer(actor.entity);
  }

  /** Vuelve a la paleta de fábrica. */
  async restablecer(actor: UsuarioAutenticado): Promise<Apariencia> {
    exigirAdmin(actor);
    await this.preferencias.borrar(0, actor.entity, PARAM);
    return this.leer(actor.entity);
  }

  /** El logo de la empresa (documents/mycompany/logos/<MAIN_INFO_SOCIETE_LOGO>) o null. */
  async logo(entity: number): Promise<{ flujo: ReadStream; tipo: string; tamano: number } | null> {
    const ruta = await this.rutaLogo(entity);
    if (!ruta) return null;
    return {
      flujo: createReadStream(ruta.absoluta),
      tipo: TIPOS[extname(ruta.absoluta).toLowerCase()] ?? 'application/octet-stream',
      tamano: ruta.tamano,
    };
  }

  private async rutaLogo(entity: number): Promise<{ absoluta: string; tamano: number } | null> {
    const raiz = this.config.dolibarrDocumentsRoot;
    const nombre = await this.constantes.valorDeEntidad('MAIN_INFO_SOCIETE_LOGO', entity);
    if (!raiz || !nombre) return null;
    // Solo un nombre de imagen, nunca una ruta (la constante la escribe Dolibarr, pero se valida).
    const archivo = basename(nombre);
    if (archivo !== nombre || !IMAGEN.test(extname(archivo))) return null;
    // $conf->mycompany->dir_output: documents/mycompany o documents/<entity>/mycompany.
    const carpeta =
      entity > 1 ? resolve(raiz, String(entity), 'mycompany') : resolve(raiz, 'mycompany');
    const absoluta = resolve(carpeta, 'logos', archivo);
    try {
      const s = await stat(absoluta);
      return s.isFile() ? { absoluta, tamano: s.size } : null;
    } catch {
      return null;
    }
  }
}

function exigirAdmin(actor: UsuarioAutenticado): void {
  if (!actor.admin) {
    throw new ForbiddenException({ error: 'Solo un administrador cambia la apariencia.' });
  }
}

/** Lo guardado → paleta; un valor dañado se ignora (paleta de fábrica). */
function aPaleta(valor: string | null): PaletaInterfaz | null {
  if (!valor) return null;
  try {
    const r = esquema.safeParse(JSON.parse(valor));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}
