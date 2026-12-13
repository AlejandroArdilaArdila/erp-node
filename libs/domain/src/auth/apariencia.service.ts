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

const opcional = color.nullish().transform((v) => v ?? null);

/** Listados que tienen indicadores (KPI) encima de la grilla. */
export const LISTADOS_CON_KPI = [
  'facturas-proveedor',
  'facturas-venta',
  'ordenes-compra',
  'pedidos',
  'presupuestos',
  'recibos',
  'egresos',
  'viaticos',
] as const;
const umbral = z
  .number({ message: 'Umbral inválido.' })
  .min(-100, 'Umbral inválido.')
  .max(1000, 'Umbral inválido.')
  .nullish()
  .transform((v) => v ?? null);

const esquema = z
  .object({
    primario: color,
    secundario: opcional,
    terciario: opcional,
    // Zonas y estados (null = el de fábrica): fondo del menú lateral, de la barra superior, de la
    // fila seleccionada en las grillas, de la insignia del rol; botón principal y valores negativos.
    menu: opcional,
    barra: opcional,
    seleccion: opcional,
    insignia: opcional,
    accion: opcional,
    negativo: opcional,
    // Indicadores (null = el de fábrica): semáforo del costo (fondos), salud del margen (texto) y
    // enlaces a documentos; umbrales del margen en %.
    sube: opcional,
    baja: opcional,
    igual: opcional,
    margenAlto: opcional,
    margenMedio: opcional,
    margenBajo: opcional,
    enlace: opcional,
    umbralMargenAlto: umbral,
    umbralMargenBajo: umbral,
    // Color representativo de cada tipo de documento.
    docFacturaVenta: opcional,
    docFacturaCompra: opcional,
    docNotaCredito: opcional,
    docSoporte: opcional,
    docAnticipo: opcional,
    // Listados con los indicadores (KPI) apagados por el administrador; los demás los muestran.
    kpisApagados: z
      .array(z.enum(LISTADOS_CON_KPI, { message: 'Listado desconocido.' }))
      .max(20)
      .nullish()
      .transform((v) => (v ? [...new Set(v)].sort() : [])),
  })
  .strict()
  .refine(
    (p) =>
      p.umbralMargenAlto === null ||
      p.umbralMargenBajo === null ||
      p.umbralMargenBajo <= p.umbralMargenAlto,
    { message: 'El margen bajo no puede ser mayor que el alto.' },
  );

/**
 * Colores de la interfaz: el principal y, si se eligen, el secundario, el terciario y los de cada
 * zona (menú, barra, selección, insignia del rol, botón principal y negativos).
 */
export type PaletaInterfaz = z.infer<typeof esquema>;

export interface Apariencia {
  /** null = la paleta de fábrica de la aplicación. */
  paleta: PaletaInterfaz | null;
  /** Hay logo de la empresa cargado en Dolibarr (Configuración > Empresa). */
  hayLogo: boolean;
  /** Hay logotipo cuadrado (Configuración > Empresa, "Logotipo (cuadriculado)"): favicon y encabezado. */
  hayLogoCuadrado: boolean;
  /**
   * Separadores del filtro "contiene" de las grillas, como en Dolibarr (Integros > Configuración):
   * `y` = SEPARADOR_BUSQUEDA (por defecto "/", todas las partes), `o` = SEPARADOR_BUSQUEDA_O (por
   * defecto ";", cualquiera de las opciones). Vacío = apagado.
   */
  separadoresBusqueda: { y: string; o: string };
}

/**
 * Tamaños del logotipo cuadrado, como los guarda Dolibarr: el original y sus miniaturas en
 * logos/thumbs (MAIN_INFO_SOCIETE_LOGO_SQUARRED, _SMALL y _MINI). Dolibarr usa la mini de favicon.
 */
export type TamanoLogoCuadrado = 'grande' | 'pequeno' | 'mini';
const CONSTANTE_CUADRADO: Record<TamanoLogoCuadrado, { nombre: string; enMiniaturas: boolean }> = {
  grande: { nombre: 'MAIN_INFO_SOCIETE_LOGO_SQUARRED', enMiniaturas: false },
  pequeno: { nombre: 'MAIN_INFO_SOCIETE_LOGO_SQUARRED_SMALL', enMiniaturas: true },
  mini: { nombre: 'MAIN_INFO_SOCIETE_LOGO_SQUARRED_MINI', enMiniaturas: true },
};

interface ImagenLogo {
  flujo: ReadStream;
  tipo: string;
  tamano: number;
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
    const [valor, logo, cuadrado, constantes] = await Promise.all([
      this.preferencias.leer(0, entity, PARAM),
      this.rutaLogo(entity, 'MAIN_INFO_SOCIETE_LOGO', false),
      this.rutaLogoCuadrado(entity, 'grande'),
      this.constantes.valores(['SEPARADOR_BUSQUEDA', 'SEPARADOR_BUSQUEDA_O']),
    ]);
    return {
      paleta: aPaleta(valor),
      hayLogo: logo !== null,
      hayLogoCuadrado: cuadrado !== null,
      // Sin la constante, el valor por defecto de Dolibarr; definida y vacía, apagado.
      separadoresBusqueda: {
        y: constantes.get('SEPARADOR_BUSQUEDA') ?? '/',
        o: constantes.get('SEPARADOR_BUSQUEDA_O') ?? ';',
      },
    };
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
  async logo(entity: number): Promise<ImagenLogo | null> {
    return abrir(await this.rutaLogo(entity, 'MAIN_INFO_SOCIETE_LOGO', false));
  }

  /** El logotipo cuadrado en el tamaño pedido (si falta la miniatura, el original) o null. */
  async logoCuadrado(entity: number, tamano: TamanoLogoCuadrado): Promise<ImagenLogo | null> {
    return abrir(await this.rutaLogoCuadrado(entity, tamano));
  }

  private async rutaLogoCuadrado(
    entity: number,
    tamano: TamanoLogoCuadrado,
  ): Promise<{ absoluta: string; tamano: number } | null> {
    const c = CONSTANTE_CUADRADO[tamano];
    const ruta = await this.rutaLogo(entity, c.nombre, c.enMiniaturas);
    if (ruta || tamano === 'grande') return ruta;
    return this.rutaLogo(entity, CONSTANTE_CUADRADO.grande.nombre, false);
  }

  private async rutaLogo(
    entity: number,
    constante: string,
    enMiniaturas: boolean,
  ): Promise<{ absoluta: string; tamano: number } | null> {
    const raiz = this.config.dolibarrDocumentsRoot;
    const nombre = await this.constantes.valorDeEntidad(constante, entity);
    if (!raiz || !nombre) return null;
    // Solo un nombre de imagen, nunca una ruta (la constante la escribe Dolibarr, pero se valida).
    const archivo = basename(nombre);
    if (archivo !== nombre || !IMAGEN.test(extname(archivo))) return null;
    // $conf->mycompany->dir_output: documents/mycompany o documents/<entity>/mycompany.
    const carpeta =
      entity > 1 ? resolve(raiz, String(entity), 'mycompany') : resolve(raiz, 'mycompany');
    const absoluta = enMiniaturas
      ? resolve(carpeta, 'logos', 'thumbs', archivo)
      : resolve(carpeta, 'logos', archivo);
    try {
      const s = await stat(absoluta);
      return s.isFile() ? { absoluta, tamano: s.size } : null;
    } catch {
      return null;
    }
  }
}

function abrir(ruta: { absoluta: string; tamano: number } | null): ImagenLogo | null {
  if (!ruta) return null;
  return {
    flujo: createReadStream(ruta.absoluta),
    tipo: TIPOS[extname(ruta.absoluta).toLowerCase()] ?? 'application/octet-stream',
    tamano: ruta.tamano,
  };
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
