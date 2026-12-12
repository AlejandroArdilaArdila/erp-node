import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { PreferenciasUsuarioRepositorio } from './preferencias-usuario.repositorio.js';
import type { UsuarioAutenticado } from './usuario-autenticado.js';

/** Columna de una grilla tal como se guarda: el orden del arreglo es el orden en pantalla. */
export interface ColumnaGrilla {
  campo: string;
  visible: boolean;
  /** px; null = el ancho del código. */
  ancho: number | null;
  fijar: 'izquierda' | 'derecha' | null;
}

export interface ConfigGrilla {
  columnas: ColumnaGrilla[];
  /** null = el del código. */
  tamanoPagina: number | null;
  /** ¿Ver los indicadores (KPI) del listado? null o ausente = sí (lo del código). */
  indicadores?: boolean | null;
}

export interface VistaConfigGrilla {
  /** La que definió un administrador para todos (o null). */
  predeterminada: ConfigGrilla | null;
  /** La propia del usuario (o null: usa la predeterminada). */
  usuario: ConfigGrilla | null;
  /** Puede guardar o quitar la predeterminada (administradores). */
  puedeAdministrar: boolean;
}

const CLAVE = /^[a-z0-9-]{1,40}$/;

const esquema = z
  .object({
    columnas: z
      .array(
        z
          .object({
            campo: z.string().regex(/^[A-Za-z0-9_.]{1,60}$/),
            visible: z.boolean(),
            ancho: z.number().int().min(30).max(2000).nullable(),
            fijar: z.enum(['izquierda', 'derecha']).nullable(),
          })
          .strict(),
      )
      .max(100),
    tamanoPagina: z.number().int().min(5).max(1000).nullable(),
    indicadores: z.boolean().nullable().optional(),
  })
  .strict();

/**
 * Configuración de las grillas de la aplicación web (columnas visibles, orden, ancho, columnas
 * fijas a la izquierda o la derecha y tamaño de página):
 *  - por usuario: `llx_user_param` del usuario, clave ERP_WEB_GRILLA_<clave>;
 *  - predeterminada para todos (solo administradores): `llx_user_param` con fk_user = 0 (registro
 *    global de la aplicación web; Dolibarr no lee claves ERP_WEB_ ni borra el usuario 0).
 * El usuario sin configuración propia ve la predeterminada; si no hay, la del código.
 */
@Injectable()
export class ConfigGrillasService {
  constructor(private readonly repositorio: PreferenciasUsuarioRepositorio) {}

  async leer(actor: UsuarioAutenticado, clave: string): Promise<VistaConfigGrilla> {
    const [predeterminada, usuario] = await Promise.all([
      this.repositorio.leer(0, actor.entity, paramPredeterminada(clave)),
      this.repositorio.leer(actor.id, actor.entity, paramUsuario(clave)),
    ]);
    return {
      predeterminada: aConfig(predeterminada),
      usuario: aConfig(usuario),
      puedeAdministrar: actor.admin,
    };
  }

  async guardarUsuario(actor: UsuarioAutenticado, clave: string, entrada: unknown) {
    const config = validar(entrada);
    await this.repositorio.guardar(
      actor.id,
      actor.entity,
      paramUsuario(clave),
      JSON.stringify(config),
    );
    return this.leer(actor, clave);
  }

  /** Restablecer: el usuario vuelve a la predeterminada. */
  async borrarUsuario(actor: UsuarioAutenticado, clave: string) {
    await this.repositorio.borrar(actor.id, actor.entity, paramUsuario(clave));
    return this.leer(actor, clave);
  }

  async guardarPredeterminada(actor: UsuarioAutenticado, clave: string, entrada: unknown) {
    exigirAdmin(actor);
    const config = validar(entrada);
    await this.repositorio.guardar(
      0,
      actor.entity,
      paramPredeterminada(clave),
      JSON.stringify(config),
    );
    return this.leer(actor, clave);
  }

  async borrarPredeterminada(actor: UsuarioAutenticado, clave: string) {
    exigirAdmin(actor);
    await this.repositorio.borrar(0, actor.entity, paramPredeterminada(clave));
    return this.leer(actor, clave);
  }
}

function exigirAdmin(actor: UsuarioAutenticado): void {
  if (!actor.admin) {
    throw new ForbiddenException({
      error: 'Solo un administrador define la configuración predeterminada de las grillas.',
    });
  }
}

function claveValida(clave: string): string {
  if (!CLAVE.test(clave)) throw new BadRequestException({ error: 'Grilla inválida.' });
  return clave.toUpperCase().replace(/-/g, '_');
}

const paramUsuario = (clave: string) => `ERP_WEB_GRILLA_${claveValida(clave)}`;
const paramPredeterminada = (clave: string) => `ERP_WEB_GRILLA_DEF_${claveValida(clave)}`;

function validar(entrada: unknown): ConfigGrilla {
  const r = esquema.safeParse(entrada);
  if (!r.success) throw new BadRequestException({ error: 'Configuración de grilla inválida.' });
  const campos = r.data.columnas.map((c) => c.campo);
  if (new Set(campos).size !== campos.length) {
    throw new BadRequestException({
      error: 'Configuración de grilla inválida (columnas repetidas).',
    });
  }
  return r.data;
}

/** Lo guardado → configuración; un valor dañado se ignora (se usa la siguiente). */
function aConfig(valor: string | null): ConfigGrilla | null {
  if (!valor) return null;
  try {
    const r = esquema.safeParse(JSON.parse(valor));
    return r.success ? r.data : null;
  } catch {
    return null;
  }
}
