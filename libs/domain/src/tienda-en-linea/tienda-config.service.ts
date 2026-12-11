import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { ClienteTienda } from './cliente-tienda.js';
import { TiendaConfigRepositorio } from './tienda-config.repositorio.js';

const C = {
  url: 'INTEGROSECOMMERCE_URL',
  clave: 'INTEGROSECOMMERCE_API_KEY',
  habilitado: 'INTEGROSECOMMERCE_HABILITADO',
  pausado: 'INTEGROSECOMMERCE_PAUSADO',
  exigirImagen: 'INTEGROSECOMMERCE_EXIGIR_IMAGEN',
  controlarStock: 'INTEGROSECOMMERCE_CONTROLAR_STOCK',
  contactoDocTercero: 'INTEGROSECOMMERCE_CONTACTO_DOC_TERCERO',
  categoriaRaiz: 'INTEGROSECOMMERCE_CATEGORIA_RAIZ',
  categoriaExcluir: 'INTEGROSECOMMERCE_CATEGORIA_EXCLUIR',
  categoriaDefecto: 'INTEGROSECOMMERCE_CATEGORIA_DEFECTO',
  ivaCero: 'INTEGROSECOMMERCE_IVA_CERO',
  campos: 'INTEGROSECOMMERCE_CAMPOS',
  bodegas: 'INTEGROSECOMMERCE_BODEGAS',
  maxImagenes: 'INTEGROSECOMMERCE_MAX_IMAGENES',
  prefijo: 'INTEGROSECOMMERCE_PREFIJO',
} as const;

/** integrosecommerce_campos_disponibles(). */
export const CAMPOS_TIENDA: ReadonlyArray<{ valor: string; etiqueta: string }> = [
  { valor: 'nombre', etiqueta: 'Nombre' },
  { valor: 'descripcion', etiqueta: 'Descripción' },
  { valor: 'precio', etiqueta: 'Precio de venta (IVA incluido)' },
  { valor: 'iva', etiqueta: 'IVA' },
  { valor: 'categoria', etiqueta: 'Categoría y subcategoría' },
  { valor: 'codigo_barras', etiqueta: 'Código de barras' },
  { valor: 'stock', etiqueta: 'Stock' },
  { valor: 'imagenes', etiqueta: 'Imágenes' },
];
/** Valor por defecto de INTEGROSECOMMERCE_CAMPOS (integrosecommerce_campo). */
const CAMPOS_POR_DEFECTO = 'nombre,descripcion,precio,iva,categoria,codigo_barras,imagenes';
const PREFIJO = /^[A-Za-z0-9_.:-]{1,20}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{0,99}$/;
const CLAVE_API = /^i365_[A-Za-z0-9_-]{20,}$/;
/** Alcances que necesita la sincronización. */
const ALCANCES = ['clientes', 'productos', 'promociones'];

const malo = (error: string) => new BadRequestException({ error });

export interface ConfiguracionTienda {
  url: string;
  /** Hay una clave de API guardada (nunca se devuelve la clave). */
  tieneClave: boolean;
  habilitado: boolean;
  pausado: boolean;
  categoriaRaiz: number | null;
  categoriaExcluir: number | null;
  /** Slug de la categoría de la tienda para productos sin categoría asociada ('' = ninguna). */
  categoriaDefecto: string;
  campos: string[];
  camposDisponibles: Array<{ valor: string; etiqueta: string }>;
  ivaCero: 'exento' | '0';
  /** Vacío = stock total del producto. */
  bodegas: number[];
  controlarStock: boolean;
  exigirImagen: boolean;
  maxImagenes: number;
  prefijo: string;
  /** Ya hay productos en la tienda con este prefijo: no se puede cambiar. */
  prefijoEnUso: boolean;
  contactoDocTercero: boolean;
}

/** Categoría (pasillo) de la tienda con sus subcategorías (GET /categorias de su API). */
export interface CategoriaDeLaTienda {
  slug: string;
  nombre: string;
  subcategorias: Array<{ slug: string; nombre: string }>;
}

export interface PruebaConexionTienda {
  ok: boolean;
  mensaje: string;
  avisos: string[];
}

const idOpcional = z.number().int().positive().nullable().default(null);
const esquema = z.object({
  url: z.string().trim().max(255, 'La dirección es demasiado larga.').default(''),
  /** '' conserva la clave guardada. */
  clave: z.string().trim().max(255, 'La clave es demasiado larga.').default(''),
  habilitado: z.boolean().default(false),
  pausado: z.boolean().default(false),
  categoriaRaiz: idOpcional,
  categoriaExcluir: idOpcional,
  categoriaDefecto: z.string().trim().default(''),
  campos: z.array(z.string()).default([]),
  ivaCero: z.enum(['exento', '0']).default('exento'),
  bodegas: z.array(z.number().int().positive()).max(200).default([]),
  controlarStock: z.boolean().default(false),
  exigirImagen: z.boolean().default(false),
  maxImagenes: z
    .number()
    .int('El máximo de imágenes debe ser un número entero.')
    .min(1, 'El máximo de imágenes va de 1 a 10.')
    .max(10, 'El máximo de imágenes va de 1 a 10.')
    .default(5),
  prefijo: z.string().trim().default('ERP'),
  contactoDocTercero: z.boolean().default(false),
});

const flag = (v: string | undefined) => Number.parseInt(v ?? '', 10) > 0;
const idDe = (v: string | undefined) => {
  const n = Number.parseInt(v ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : null;
};
/** integrosecommerce_prefijo(). */
const prefijoDe = (v: string | undefined) => (v ?? 'ERP').replace(/[^A-Za-z0-9_.:-]/g, '') || 'ERP';
/** Lo que guarda el ERP actual: solo el dominio, sin /api/integracion/v1 ni barra final. */
export const urlTienda = (url: string) =>
  url
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/api\/integracion\/v1\/?$/, '');

/**
 * Tienda en línea · Configuración (custom/integrosecommerce/admin/setup.php): conexión, qué se
 * envía y cómo. Solo administradores, como el ERP actual. "Probar conexión" y la lista de
 * categorías de la tienda solo leen de su API; nada aquí envía datos a la tienda.
 */
@Injectable()
export class TiendaConfigService {
  constructor(
    private readonly repo: TiendaConfigRepositorio,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly cliente: ClienteTienda,
  ) {}

  private exigirAdmin(actor: UsuarioAutenticado): void {
    if (!actor.admin) throw new ForbiddenException({ error: 'No autorizado' });
  }

  async configuracion(actor: UsuarioAutenticado): Promise<ConfiguracionTienda> {
    this.exigirAdmin(actor);
    const [v, enTienda] = await Promise.all([
      this.constantes.valores(Object.values(C)),
      this.repo.productosEnTienda(),
    ]);
    const campos = (v.get(C.campos) ?? CAMPOS_POR_DEFECTO)
      .split(',')
      .map((c) => c.trim())
      .filter((c) => CAMPOS_TIENDA.some((d) => d.valor === c));
    const max = Number.parseInt(v.get(C.maxImagenes) ?? '', 10);
    return {
      url: v.get(C.url) ?? '',
      tieneClave: (v.get(C.clave) ?? '') !== '',
      habilitado: flag(v.get(C.habilitado)),
      pausado: flag(v.get(C.pausado)),
      categoriaRaiz: idDe(v.get(C.categoriaRaiz)),
      categoriaExcluir: idDe(v.get(C.categoriaExcluir)),
      categoriaDefecto: v.get(C.categoriaDefecto) ?? '',
      campos,
      camposDisponibles: CAMPOS_TIENDA.map((c) => ({ ...c })),
      ivaCero: v.get(C.ivaCero) === '0' ? '0' : 'exento',
      bodegas: (v.get(C.bodegas) ?? '')
        .split(',')
        .map((b) => Number.parseInt(b, 10))
        .filter((b) => Number.isFinite(b) && b > 0),
      controlarStock: flag(v.get(C.controlarStock)),
      exigirImagen: flag(v.get(C.exigirImagen)),
      maxImagenes: Number.isFinite(max) && max > 0 ? max : 5,
      prefijo: prefijoDe(v.get(C.prefijo)),
      prefijoEnUso: enTienda > 0,
      contactoDocTercero: flag(v.get(C.contactoDocTercero)),
    };
  }

  /** action=save de admin/setup.php, en una sola transacción. */
  async guardar(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<{ mensaje: string; avisos: string[] }> {
    this.exigirAdmin(actor);
    const r = esquema.safeParse(cuerpo ?? {});
    if (!r.success) throw malo(r.error.issues[0]?.message ?? 'Datos inválidos');
    const d = r.data;
    const url = urlTienda(d.url);
    if (url !== '' && !/^https?:\/\/[^\s/]+[^\s]*$/i.test(url)) {
      throw malo('La dirección de la tienda debe empezar por https:// (o http://).');
    }
    if (!PREFIJO.test(d.prefijo)) {
      // Corrige el ERP actual: quitaba en silencio los caracteres no permitidos.
      throw malo('El prefijo solo puede tener letras, números y _ . : - (hasta 20).');
    }
    if (d.categoriaDefecto !== '' && !SLUG.test(d.categoriaDefecto)) {
      throw malo('La categoría de la tienda por defecto no es válida.');
    }
    const desconocido = d.campos.find((c) => !CAMPOS_TIENDA.some((x) => x.valor === c));
    if (desconocido !== undefined) throw malo(`Campo desconocido: ${desconocido}.`);
    const actual = await this.constantes.valores([C.prefijo]);
    if (
      prefijoDe(actual.get(C.prefijo)) !== d.prefijo &&
      (await this.repo.productosEnTienda()) > 0
    ) {
      // Corrige el ERP actual: solo lo advertía en el texto; cambiarlo duplica los productos en la
      // tienda (los existentes quedan con el externalId viejo).
      throw malo(
        'Ya hay productos en la tienda con el prefijo actual: cambiarlo los duplicaría. Déjalo como está.',
      );
    }
    const avisos: string[] = [];
    if (d.clave !== '' && !CLAVE_API.test(d.clave)) {
      avisos.push('La clave no parece válida: empieza por "i365_".');
    }
    // Mismo orden de los campos que en la pantalla (como array_intersect del ERP actual).
    const campos = CAMPOS_TIENDA.map((c) => c.valor).filter((c) => d.campos.includes(c));
    const bodegas = [...new Set(d.bodegas)];
    await this.transacciones.ejecutar(async (tx) => {
      const g = (nombre: string, valor: string) =>
        this.constantes.guardar(tx, nombre, valor, actor.entity);
      await g(C.url, url);
      // Se guarda cifrada (dolcrypt), igual que dolibarr_set_const con un nombre _KEY.
      if (d.clave !== '') await g(C.clave, d.clave);
      await g(C.habilitado, d.habilitado ? '1' : '0');
      await g(C.pausado, d.pausado ? '1' : '0');
      await g(C.exigirImagen, d.exigirImagen ? '1' : '0');
      await g(C.controlarStock, d.controlarStock ? '1' : '0');
      await g(C.contactoDocTercero, d.contactoDocTercero ? '1' : '0');
      await g(C.categoriaRaiz, d.categoriaRaiz ? String(d.categoriaRaiz) : '');
      await g(C.categoriaExcluir, d.categoriaExcluir ? String(d.categoriaExcluir) : '');
      await g(C.categoriaDefecto, d.categoriaDefecto);
      await g(C.ivaCero, d.ivaCero);
      await g(C.campos, campos.join(','));
      await g(C.bodegas, bodegas.join(','));
      await g(C.maxImagenes, String(d.maxImagenes));
      await g(C.prefijo, d.prefijo);
    });
    return { mensaje: 'Configuración guardada.', avisos };
  }

  /** URL y clave guardadas (descifrada), o un error si falta alguna. */
  private async conexion(): Promise<{ url: string; clave: string }> {
    const v = await this.constantes.valores([C.url, C.clave]);
    const url = v.get(C.url) ?? '';
    const cifrada = v.get(C.clave) ?? '';
    const clave = cifrada === '' ? '' : this.constantes.descifrar(cifrada).trim();
    if (url === '' || clave === '') {
      throw malo('La tienda no está configurada (URL o clave de API).');
    }
    return { url, clave };
  }

  /** URL y clave guardadas (vacías si falta alguna), para el envío en segundo plano. */
  async conexionGuardada(): Promise<{ url: string; clave: string }> {
    const v = await this.constantes.valores([C.url, C.clave]);
    const url = (v.get(C.url) ?? '').trim();
    const cifrada = v.get(C.clave) ?? '';
    const clave = cifrada === '' ? '' : this.constantes.descifrar(cifrada).trim();
    return url === '' || clave === '' ? { url: '', clave: '' } : { url, clave };
  }

  /** action=test: GET a la raíz de la API de integración con la clave guardada. */
  async probarConexion(actor: UsuarioAutenticado): Promise<PruebaConexionTienda> {
    this.exigirAdmin(actor);
    const { url, clave } = await this.conexion();
    const r = await this.cliente.obtener(url, clave, '/');
    if (!r.ok) return { ok: false, mensaje: `No se pudo conectar: ${r.error}`, avisos: [] };
    const nombre = typeof r.datos?.clave === 'string' ? r.datos.clave : '';
    const alcances = Array.isArray(r.datos?.alcances)
      ? (r.datos.alcances as unknown[]).map(String)
      : [];
    return {
      ok: true,
      mensaje: `Conexión correcta${nombre ? ` con la clave "${nombre}"` : ''}. Alcances: ${alcances.join(', ')}.`,
      avisos: ALCANCES.filter((a) => !alcances.includes(a)).map(
        (a) => `La clave no tiene el alcance "${a}": esa parte no se podrá sincronizar.`,
      ),
    };
  }

  /** storeCategories(): categorías de la tienda para elegir la de por defecto. */
  async categoriasTienda(
    actor: UsuarioAutenticado,
  ): Promise<{ categorias: CategoriaDeLaTienda[] | null; error: string | null }> {
    this.exigirAdmin(actor);
    return this.arbolTienda();
  }

  /**
   * Categorías (pasillos) de la tienda con sus subcategorías, o null con el error. Sin revisar el
   * actor: lo usa también CategoriasTiendaService, que ya lo revisó.
   */
  async arbolTienda(): Promise<{ categorias: CategoriaDeLaTienda[] | null; error: string | null }> {
    let conexion: { url: string; clave: string };
    try {
      conexion = await this.conexion();
    } catch {
      return { categorias: null, error: 'falta configurar la dirección y la clave de API' };
    }
    const r = await this.cliente.obtener(conexion.url, conexion.clave, '/categorias', 10000);
    const lista = r.ok ? r.datos?.categorias : undefined;
    if (!Array.isArray(lista)) {
      return { categorias: null, error: r.error || 'La tienda no devolvió las categorías.' };
    }
    const texto = (v: unknown) => (typeof v === 'string' ? v : '');
    const objetos = (v: unknown) =>
      Array.isArray(v)
        ? v.filter((c): c is Record<string, unknown> => !!c && typeof c === 'object')
        : [];
    return {
      categorias: objetos(lista)
        .map((c) => ({
          slug: texto(c.slug),
          nombre: texto(c.nombre) || texto(c.slug),
          subcategorias: objetos(c.subcategorias)
            .map((s) => ({ slug: texto(s.slug), nombre: texto(s.nombre) || texto(s.slug) }))
            .filter((s) => s.slug !== ''),
        }))
        .filter((c) => c.slug !== ''),
      error: null,
    };
  }
}
