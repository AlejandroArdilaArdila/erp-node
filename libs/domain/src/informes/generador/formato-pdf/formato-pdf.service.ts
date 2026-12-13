import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { ConstantesService } from '@erp/domain/configuracion';
import { logoEmpresaPdf } from '@erp/dolibarr';
import { AppConfig } from '@erp/shared';
import { z } from 'zod';
import { FONDOS_INCLUIDOS } from './fondos-incluidos.js';
import { type DatosFormatoPdf, type EmpresaFormatoPdf, pdfConFormato } from './formato-pdf.js';
import { formatoEstandar, formatoVacio, normalizarFormato } from './normalizar-formato.js';

/** Filas como máximo en el PDF (las mismas que trae una ejecución del generador). */
export const MAX_FILAS_FORMATO_PDF = 5000;
/** Imágenes y fondos subidos: hasta 4 MB. */
export const MAX_BYTES_IMAGEN_FORMATO = 4 * 1024 * 1024;

const texto = (max: number) => z.string().max(max);
const esquema = z
  .object({
    titulo: texto(200),
    columnas: z
      .array(
        z.object({
          nombre: texto(200),
          titulo: texto(200),
          alinea: z.enum(['L', 'C', 'R']),
          ancho: z.number().positive().max(10000).optional(),
        }),
      )
      .min(1)
      .max(80),
    filas: z.array(z.array(texto(2000)).max(80)).max(MAX_FILAS_FORMATO_PDF),
    totales: z.array(texto(200)).max(80).default([]),
    estilos: z
      .array(
        z.object({
          fila: z.number().int().min(0),
          columna: z.number().int().min(0),
          fondo: texto(7).optional(),
          texto: texto(7).optional(),
        }),
      )
      .max(100000)
      .default([]),
    variables: z.record(z.string().max(120), texto(2000)).default({}),
    formato: z.unknown(),
    graficas: z
      .array(
        z.object({
          titulo: texto(200),
          imagen: z
            .string()
            .max(3_000_000)
            .regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/),
        }),
      )
      .max(10)
      .default([]),
  })
  .strict()
  .refine((d) => d.filas.every((f) => f.length === d.columnas.length), {
    message: 'cada fila lleva un valor por columna',
  })
  .refine((d) => Object.keys(d.variables).length <= 300, { message: 'demasiadas variables' });

/** Claves sin `$_` y en minúscula, «Sin filtros aplicados» por defecto y las de la empresa. */
function variablesConEmpresa(
  entrada: Record<string, string>,
  empresa: EmpresaFormatoPdf,
): Record<string, string> {
  const variables: Record<string, string> = {};
  for (const [k, v] of Object.entries(entrada)) variables[k.replace(/^\$_/, '').toLowerCase()] = v;
  if (!variables.filtros_aplicados) variables.filtros_aplicados = 'Sin filtros aplicados';
  variables.empresa_nombre = empresa.nombre;
  variables.empresa_direccion = empresa.direccion;
  variables.empresa_nit = empresa.nit;
  variables.empresa_correo = empresa.correo;
  return variables;
}

const IMAGEN = /^img:([a-f0-9]{32}\.(?:png|jpg))$/;
const FONDO_PROPIO = /^custom:([a-f0-9]{32}\.png)$/;

export interface FondoFormato {
  valor: string;
  nombre: string;
  /** data:image/png;base64,… para la miniatura y el lienzo. */
  imagen: string;
  propio: boolean;
}

function error(status: HttpStatus, mensaje: string): HttpException {
  return new HttpException({ error: mensaje }, status);
}

function tipoImagen(b: Buffer): 'png' | 'jpg' | null {
  if (b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'png';
  if (b.subarray(0, 3).toString('hex') === 'ffd8ff') return 'jpg';
  return null;
}

/**
 * «Formato PDF» del generador de informes: el PDF con el diseño del lienzo, los fondos de página
 * y las imágenes subidas (en la carpeta de documentos de Dolibarr, informes/pdf_imagenes y
 * informes/pdf_fondos, como el módulo original). El navegador manda las filas que ve: el usuario
 * ya las pudo ver, aquí solo se maquetan.
 */
@Injectable()
export class FormatoPdfInformesService {
  constructor(
    private readonly constantes: ConstantesService,
    private readonly config: AppConfig,
  ) {}

  private carpeta(sub: 'pdf_imagenes' | 'pdf_fondos'): string | null {
    const raiz = this.config.dolibarrDocumentsRoot.replace(/\/+$/, '');
    return raiz === '' ? null : join(raiz, 'informes', sub);
  }

  /** Lee una imagen guardada (`img:…`, `builtin:…`, `custom:…`); null si no existe. */
  async imagen(valor: string): Promise<{ datos: Buffer; tipo: 'png' | 'jpg' } | null> {
    if (valor.startsWith('builtin:')) {
      const f = FONDOS_INCLUIDOS.find((x) => x.slug === valor.slice(8));
      return f ? { datos: Buffer.from(f.png, 'base64'), tipo: 'png' } : null;
    }
    const img = IMAGEN.exec(valor);
    const fondo = FONDO_PROPIO.exec(valor);
    const carpeta = img ? this.carpeta('pdf_imagenes') : fondo ? this.carpeta('pdf_fondos') : null;
    const archivo = img?.[1] ?? fondo?.[1];
    if (!carpeta || !archivo) return null;
    try {
      const datos = await readFile(join(carpeta, basename(archivo)));
      const tipo = tipoImagen(datos);
      return tipo ? { datos, tipo } : null;
    } catch {
      return null;
    }
  }

  /** Fondos para elegir: los tres incluidos y los subidos. */
  async fondos(): Promise<FondoFormato[]> {
    const r: FondoFormato[] = FONDOS_INCLUIDOS.map((f) => ({
      valor: `builtin:${f.slug}`,
      nombre: f.nombre,
      imagen: `data:image/png;base64,${f.png}`,
      propio: false,
    }));
    const carpeta = this.carpeta('pdf_fondos');
    if (!carpeta) return r;
    let archivos: string[];
    try {
      archivos = (await readdir(carpeta)).filter((a) => /^[a-f0-9]{32}\.png$/.test(a)).sort();
    } catch {
      return r;
    }
    for (const [i, a] of archivos.slice(0, 50).entries()) {
      const img = await this.imagen(`custom:${a}`);
      if (img) {
        r.push({
          valor: `custom:${a}`,
          nombre: `Propio ${i + 1}`,
          imagen: `data:image/png;base64,${img.datos.toString('base64')}`,
          propio: true,
        });
      }
    }
    return r;
  }

  /** Guarda una imagen (PNG o JPG) o un fondo (PNG) y devuelve el valor para el formato. */
  async subir(destino: 'imagen' | 'fondo', datos: Buffer | undefined): Promise<{ valor: string }> {
    if (!datos || datos.length === 0) throw error(HttpStatus.BAD_REQUEST, 'Falta el archivo.');
    if (datos.length > MAX_BYTES_IMAGEN_FORMATO) {
      throw error(HttpStatus.BAD_REQUEST, 'La imagen pesa más de 4 MB.');
    }
    const tipo = tipoImagen(datos);
    if (!tipo || (destino === 'fondo' && tipo !== 'png')) {
      throw error(
        HttpStatus.BAD_REQUEST,
        destino === 'fondo' ? 'El fondo debe ser una imagen PNG.' : 'La imagen debe ser PNG o JPG.',
      );
    }
    const carpeta = this.carpeta(destino === 'fondo' ? 'pdf_fondos' : 'pdf_imagenes');
    if (!carpeta) {
      throw error(
        HttpStatus.SERVICE_UNAVAILABLE,
        'Este servidor no tiene configurada la carpeta de documentos.',
      );
    }
    const archivo = `${randomBytes(16).toString('hex')}.${tipo}`;
    try {
      await mkdir(carpeta, { recursive: true });
      await writeFile(join(carpeta, archivo), datos, { flag: 'wx' });
    } catch {
      throw error(HttpStatus.SERVICE_UNAVAILABLE, 'No se pudo guardar la imagen en el servidor.');
    }
    return { valor: `${destino === 'fondo' ? 'custom' : 'img'}:${archivo}` };
  }

  /** Las variables `$_xxx` del informe con las de la empresa (para el asunto y cuerpo del correo). */
  async variablesInforme(entrada: Record<string, string>): Promise<Record<string, string>> {
    return variablesConEmpresa(entrada, await this.empresa());
  }

  /** Nombre, dirección, NIT, correo y logo de la empresa (también para el Reporte IA). */
  async empresa(): Promise<EmpresaFormatoPdf> {
    const v = await this.constantes.valores([
      'MAIN_INFO_SOCIETE_NOM',
      'MAIN_INFO_SIREN',
      'MAIN_INFO_SOCIETE_ADDRESS',
      'MAIN_INFO_SOCIETE_ZIP',
      'MAIN_INFO_SOCIETE_TOWN',
      'MAIN_INFO_SOCIETE_MAIL',
      'MAIN_INFO_SOCIETE_LOGO',
    ]);
    const dato = (k: string) => (v.get(k) ?? '').trim();
    const direccion = [
      dato('MAIN_INFO_SOCIETE_ADDRESS').replace(/\s*\n\s*/g, ', '),
      [dato('MAIN_INFO_SOCIETE_ZIP'), dato('MAIN_INFO_SOCIETE_TOWN')].filter(Boolean).join(' '),
    ]
      .filter(Boolean)
      .join(', ');
    return {
      nombre: dato('MAIN_INFO_SOCIETE_NOM'),
      direccion,
      nit: dato('MAIN_INFO_SIREN'),
      correo: dato('MAIN_INFO_SOCIETE_MAIL'),
      logo: await logoEmpresaPdf(
        this.config.dolibarrDocumentsRoot,
        dato('MAIN_INFO_SOCIETE_LOGO'),
        null,
      ),
    };
  }

  async pdf(cuerpo: unknown): Promise<{ contenido: Buffer; nombre: string }> {
    const r = esquema.safeParse(cuerpo);
    if (!r.success) {
      const i = r.error.issues[0];
      throw error(
        HttpStatus.BAD_REQUEST,
        `PDF inválido (${i?.path.join('.') || 'cuerpo'}: ${i?.message ?? 'datos'}).`,
      );
    }
    const d = r.data;
    let formato = normalizarFormato(d.formato);
    if (formatoVacio(formato)) formato = formatoEstandar(formato, d.titulo, d.columnas.length);

    const empresa = await this.empresa();
    const variables = variablesConEmpresa(d.variables, empresa);

    const valores = new Set<string>([formato.fondoPrimera, formato.fondoResto]);
    for (const k of ['header', 'body', 'footer'] as const) {
      for (const e of formato.regiones[k].elementos) if (e.archivo) valores.add(e.archivo);
    }
    const imagenes = new Map<string, Buffer>();
    for (const v of valores) {
      if (v === '') continue;
      const img = await this.imagen(v);
      if (img) imagenes.set(v, img.datos);
    }

    const datos: DatosFormatoPdf = {
      titulo: d.titulo || 'Informe',
      columnas: d.columnas,
      filas: d.filas,
      totales: d.totales,
      estilos: d.estilos,
      variables,
      formato,
      graficas: d.graficas.map((g) => ({
        titulo: g.titulo,
        png: Buffer.from(g.imagen.slice(g.imagen.indexOf(',') + 1), 'base64'),
      })),
    };
    const contenido = await pdfConFormato(datos, empresa, imagenes);
    const ahora = new Date();
    const dos = (n: number) => String(n).padStart(2, '0');
    const sello = `${ahora.getFullYear()}-${dos(ahora.getMonth() + 1)}-${dos(ahora.getDate())}_${dos(ahora.getHours())}${dos(ahora.getMinutes())}`;
    return { contenido, nombre: `informe_consulta_${sello}.pdf` };
  }
}
