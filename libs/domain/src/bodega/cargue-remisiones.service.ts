import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConsultaStockService } from '@erp/domain/inventario';
import { TercerosService } from '@erp/domain/terceros';
import {
  crearXlsx,
  Decimal,
  formatearFecha,
  leerPrimeraHojaXlsx,
  Reloj,
  type ValorXlsx,
} from '@erp/shared';
import { permisoBodega, type TienePermisoBodega } from './bodega.service.js';
import { calcularLineaRemision, RemisionesEdicionService } from './remisiones-edicion.service.js';
import { RemisionesRepositorio } from './remisiones.repositorio.js';

/** Archivo subido (multer). */
export type ArchivoCargue = { originalname: string; buffer: Buffer; size: number } | undefined;

/** Fila de productos: la 7 de la plantilla (índice 6). */
const PRIMERA_FILA = 6;
const MAX_LINEAS = 500;
const MAX_BYTES = 5 * 1024 * 1024;
const CIEN = Decimal.desdeTexto('100');
const NUMERO = /^\d{1,15}([.,]\d{1,8})?$/;

export interface LineaCargue {
  /** Fila del archivo (1, 2, …, como la ve Excel). */
  fila: number;
  referencia: string;
  idProducto: number | null;
  producto: string;
  cantidad: string;
  precio: string;
  descuento: string;
  iva: string;
  totalSinIva: string;
  totalIva: string;
  total: string;
  valida: boolean;
  mensaje: string;
}

export interface VistaCargue {
  archivo: string;
  /** Fecha de la remisión (AAAA-MM-DD) o null si no sirve. */
  fecha: string | null;
  fechaTexto: string;
  mensajeFecha: string;
  tercero: {
    documento: string;
    nombreArchivo: string;
    direccion: string;
    ciudad: string;
    telefono: string;
    id: number | null;
    nombre: string | null;
    idCondicion: number | null;
    idModo: number | null;
    mensaje: string;
  };
  lineas: LineaCargue[];
  validas: number;
  totalSinIva: string;
  totalIva: string;
  total: string;
}

const dos = (n: number) => String(n).padStart(2, '0');

function texto(v: ValorXlsx | undefined): string {
  if (v === null || v === undefined || typeof v === 'boolean') return '';
  return String(v).trim();
}

/** Número de una celda (sin separador de miles, coma o punto decimal), o null. */
function numero(v: ValorXlsx | undefined): string | null {
  const s = texto(v);
  if (s === '') return '0';
  if (!NUMERO.test(s)) return null;
  return Decimal.desdeTexto(s.replace(',', '.')).toString();
}

function fechaValida(a: number, m: number, d: number): boolean {
  const f = new Date(Date.UTC(a, m - 1, d));
  return f.getUTCFullYear() === a && f.getUTCMonth() === m - 1 && f.getUTCDate() === d;
}

/** Fecha de la celda B1: número de serie de Excel, dd/mm/aaaa o aaaa-mm-dd. */
function fechaCelda(v: ValorXlsx | undefined): string | null {
  if (typeof v === 'number') {
    if (v < 20000 || v > 80000) return null;
    return new Date(Math.round((Math.floor(v) - 25569) * 86400) * 1000).toISOString().slice(0, 10);
  }
  const s = texto(v);
  let m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (m && fechaValida(Number(m[3]), Number(m[2]), Number(m[1]))) {
    return `${m[3]}-${dos(Number(m[2]))}-${dos(Number(m[1]))}`;
  }
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m && fechaValida(Number(m[1]), Number(m[2]), Number(m[3]))) {
    return `${m[1]}-${dos(Number(m[2]))}-${dos(Number(m[3]))}`;
  }
  return null;
}

/** Documento tal como se escribe (un número de Excel sin decimales ni notación científica). */
function documentoCelda(v: ValorXlsx | undefined): string {
  if (typeof v === 'number' && Number.isInteger(v)) return v.toFixed(0);
  return texto(v);
}

/**
 * Bodega (EWM) · Cargar remisiones (src/bodega/cargar_remisiones.php y
 * class/procesar_remision_xlsx.php): crea una remisión de salida en borrador desde la plantilla
 * de Excel. Primero se lee el archivo y se muestra la revisión; al confirmar se vuelve a leer
 * en el servidor y se guarda. Exige «Cargue de remisiones».
 *
 * Corrige integros: la cabecera quedaba sin condición ni modo de pago y con la referencia
 * «PROVn» (sin paréntesis, distinta de los demás borradores); el cliente se buscaba solo por
 * NIT, sin revisar que fuera cliente ni que estuviera activo, y tomaba uno cualquiera si había
 * varios; cada línea guardaba como «precio unitario» el subtotal de la línea, sin total sin IVA
 * ni total, con la descripción en la etiqueta y siempre como producto; los productos por lotes
 * quedaban sin lotes; la fecha podía ser futura; y la revisión del contacto (nombre, dirección,
 * ciudad, teléfono) marcaba como error datos que no se usan.
 */
@Injectable()
export class CargueRemisionesService {
  constructor(
    private readonly edicion: RemisionesEdicionService,
    private readonly repositorio: RemisionesRepositorio,
    private readonly terceros: TercerosService,
    private readonly stock: ConsultaStockService,
    private readonly reloj: Reloj,
  ) {}

  private exigir(actor: UsuarioAutenticado, tiene: TienePermisoBodega) {
    if (!actor.admin && !tiene(permisoBodega('cargue_remisiones'))) {
      throw new ForbiddenException({ error: 'No tiene permiso para cargar remisiones.' });
    }
  }

  /** Condiciones y modos de pago activos para la cabecera. */
  async opciones(actor: UsuarioAutenticado, tiene: TienePermisoBodega) {
    this.exigir(actor, tiene);
    return this.repositorio.opciones(actor.entity);
  }

  /** Plantilla vacía con el formato que se lee (el mismo de integros). */
  plantilla(): Buffer {
    return crearXlsx([
      {
        nombre: 'Remisión',
        anchos: [28, 16, 28, 22, 16],
        filas: [
          ['Fecha Rem.', formatearFecha(this.reloj.ahora()).split('-').reverse().join('/')],
          ['Emisor:'],
          [],
          [
            'Receptor: nombre, NIT o cédula (sin dígito de verificación), dirección, ciudad, teléfono',
          ],
          ['CLIENTE DE EJEMPLO', '900123456', 'Calle 1 # 2-3', 'Bogotá', '3000000000'],
          ['Producto', 'Cantidad', 'Valor Bruto', '% Descuento', '% Impuestos'],
          ['REF-001', 1, 1000, 0, 19],
        ].map((f, i) => ({
          celdas: f.map((v) => ({
            v,
            ...(i === 0 || i === 1 || i === 3 || i === 5 ? { estilo: 'encabezado' as const } : {}),
          })),
        })),
      },
    ]);
  }

  /** Lee el archivo y devuelve la revisión: fecha, cliente y líneas con su cálculo. */
  async leer(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    archivo: ArchivoCargue,
  ): Promise<VistaCargue> {
    this.exigir(actor, tiene);
    if (!archivo?.buffer.length) throw new BadRequestException({ error: 'Elija el archivo.' });
    if (!/\.xlsx$/i.test(archivo.originalname)) {
      throw new BadRequestException({ error: 'El archivo debe ser de Excel (.xlsx).' });
    }
    if (archivo.size > MAX_BYTES) {
      throw new BadRequestException({ error: 'El archivo pasa de 5 MB.' });
    }
    let filas: ValorXlsx[][];
    try {
      filas = leerPrimeraHojaXlsx(archivo.buffer);
    } catch {
      throw new BadRequestException({ error: 'No se pudo leer el archivo de Excel.' });
    }
    const celda = (f: number, c: number) => filas[f]?.[c];

    const fecha = fechaCelda(celda(0, 1));
    const hoy = formatearFecha(this.reloj.ahora());
    const mensajeFecha =
      fecha === null
        ? 'La celda B1 debe tener la fecha (dd/mm/aaaa).'
        : fecha > hoy
          ? 'La fecha no puede ser futura.'
          : '';

    const documento = documentoCelda(celda(4, 1));
    const encontrados = await this.terceros.porDocumentoParaDocumento(
      documento,
      'cliente',
      actor.entity,
    );
    const tercero = encontrados.length === 1 ? encontrados[0] : null;
    const mensajeTercero =
      documento === ''
        ? 'La celda B5 debe tener el NIT o la cédula del cliente.'
        : encontrados.length === 0
          ? `No hay un cliente activo con el documento ${documento}. Créelo o revise el número.`
          : encontrados.length > 1
            ? `Hay ${encontrados.length} clientes con el documento ${documento}.`
            : '';

    const crudas: Array<{ fila: number; valores: ValorXlsx[] }> = [];
    for (let i = PRIMERA_FILA; i < filas.length; i++) {
      const valores = filas[i] ?? [];
      if (valores.slice(0, 5).every((v) => texto(v) === '')) continue;
      crudas.push({ fila: i + 1, valores });
    }
    if (crudas.length > MAX_LINEAS) {
      throw new BadRequestException({
        error: `El archivo tiene ${crudas.length} productos; máximo ${MAX_LINEAS} por remisión.`,
      });
    }
    const productos = await this.stock.productosPorRefsParaDocumento(
      actor.entity,
      crudas.map((c) => texto(c.valores[0])),
    );
    const porRef = new Map(productos.map((p) => [p.ref, p]));
    const conLotes = new Set<number>();
    for (const p of productos) {
      if (p.porLotes === 1 && (await this.stock.lotesDeProducto(p.id, actor.entity)).length > 0) {
        conLotes.add(p.id);
      }
    }

    const lineas = crudas.map(({ fila, valores }): LineaCargue => {
      const referencia = texto(valores[0]);
      const producto = porRef.get(referencia);
      const cantidad = numero(valores[1]);
      const precio = numero(valores[2]);
      const descuento = numero(valores[3]);
      const iva = numero(valores[4]);
      let mensaje = '';
      if (referencia === '') mensaje = 'Falta la referencia del producto.';
      else if (!producto) mensaje = `No existe un producto con la referencia ${referencia}.`;
      else if (cantidad === null || !Decimal.desdeTexto(cantidad).mayorQue(Decimal.CERO)) {
        mensaje = 'La cantidad debe ser un número mayor que cero.';
      } else if (precio === null) mensaje = 'El valor bruto no es un número.';
      else if (descuento === null || Decimal.desdeTexto(descuento).mayorQue(CIEN)) {
        mensaje = 'El descuento debe ser un porcentaje de 0 a 100.';
      } else if (iva === null || Decimal.desdeTexto(iva).mayorQue(CIEN)) {
        mensaje = 'El impuesto debe ser un porcentaje de 0 a 100.';
      } else if (conLotes.has(producto.id)) {
        mensaje = 'Se maneja por lotes: agréguelo desde la ficha de la remisión.';
      }
      const valida = mensaje === '';
      const importes = valida
        ? calcularLineaRemision({
            cantidad: cantidad ?? '0',
            precio: precio ?? '0',
            iva: iva ?? '0',
            descuento,
          })
        : null;
      return {
        fila,
        referencia,
        idProducto: producto?.id ?? null,
        producto: producto?.nombre ?? '',
        cantidad: cantidad ?? texto(valores[1]),
        precio: precio ?? texto(valores[2]),
        descuento: descuento ?? texto(valores[3]),
        iva: iva ?? texto(valores[4]),
        totalSinIva: importes?.totalSinIva ?? '0',
        totalIva: importes?.totalIva ?? '0',
        total: importes?.total ?? '0',
        valida,
        mensaje,
      };
    });

    const suma = (campo: 'totalSinIva' | 'totalIva' | 'total') =>
      lineas
        .filter((l) => l.valida)
        .reduce((a, l) => a.sumar(Decimal.desdeTexto(l[campo])), Decimal.CERO)
        .toString();
    return {
      archivo: archivo.originalname,
      fecha: mensajeFecha === '' ? fecha : null,
      fechaTexto: texto(celda(0, 1)),
      mensajeFecha,
      tercero: {
        documento,
        nombreArchivo: texto(celda(4, 0)),
        direccion: texto(celda(4, 2)),
        ciudad: texto(celda(4, 3)),
        telefono: texto(celda(4, 4)),
        id: tercero?.id ?? null,
        nombre: tercero?.nombre ?? null,
        idCondicion: tercero?.idCondicion ?? null,
        idModo: tercero?.idModo ?? null,
        mensaje: mensajeTercero,
      },
      lineas,
      validas: lineas.filter((l) => l.valida).length,
      totalSinIva: suma('totalSinIva'),
      totalIva: suma('totalIva'),
      total: suma('total'),
    };
  }

  /**
   * Vuelve a leer el archivo y crea el borrador con las líneas válidas (las demás se omiten, como
   * integros). `cuerpo` trae la condición y el modo de pago, y opcionalmente la ref. y la nota.
   */
  async guardar(
    actor: UsuarioAutenticado,
    tiene: TienePermisoBodega,
    archivo: ArchivoCargue,
    cuerpo: Record<string, unknown> | undefined,
  ): Promise<{ id: number; ref: string; lineas: number; omitidas: number }> {
    const vista = await this.leer(actor, tiene, archivo);
    if (!vista.fecha) throw new BadRequestException({ error: vista.mensajeFecha });
    if (!vista.tercero.id) throw new BadRequestException({ error: vista.tercero.mensaje });
    const validas = vista.lineas.filter((l) => l.valida && l.idProducto);
    if (validas.length === 0) {
      throw new BadRequestException({ error: 'El archivo no tiene productos válidos.' });
    }
    const entero = (v: unknown) => {
      const n = Number(typeof v === 'string' || typeof v === 'number' ? v : NaN);
      return Number.isInteger(n) && n > 0 ? n : null;
    };
    const textoCuerpo = (v: unknown) => (typeof v === 'string' ? v : null);
    const creada = await this.edicion.crearConLineas(
      actor,
      'salida',
      {
        idTercero: vista.tercero.id,
        fecha: vista.fecha,
        idCondicion: entero(cuerpo?.idCondicion),
        idModo: entero(cuerpo?.idModo),
        refTercero: textoCuerpo(cuerpo?.refTercero),
        notaPublica: textoCuerpo(cuerpo?.notaPublica),
      },
      validas.map((l) => ({
        idProducto: l.idProducto ?? 0,
        cantidad: l.cantidad,
        precio: l.precio,
        iva: l.iva,
        descuento: l.descuento,
      })),
    );
    return { ...creada, lineas: validas.length, omitidas: vista.lineas.length - validas.length };
  }
}
