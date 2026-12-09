import { inflateRawSync } from 'node:zlib';
import { XMLParser, XMLValidator } from 'fast-xml-parser';

/**
 * Lectura de los documentos UBL de la DIAN (factura de proveedor) con fast-xml-parser, convertida a
 * un árbol simple de nodos. Los prefijos de espacio de nombres se quitan (`cbc:ID` → `ID`): en UBL
 * no hay dos elementos con el mismo nombre local y distinto significado en un mismo nivel. Sin DTD
 * (un DOCTYPE se rechaza: los documentos de la DIAN no lo traen y así no hay entidades declaradas).
 */
export interface NodoXml {
  nombre: string;
  attrs: Record<string, string>;
  hijos: NodoXml[];
  texto: string;
}

export class XmlInvalido extends Error {}

/** Elemento de `preserveOrder`: `{ nombre: hijos[], ':@': atributos }` o `{ '#text': texto }`. */
type ElementoFxp = Record<string, unknown>;

const ATRIBUTOS = ':@';
const TEXTO = '#text';
/** DOCTYPE en el prólogo (tras la declaración, comentarios o instrucciones de proceso). */
const CON_DOCTYPE = /^\uFEFF?\s*(?:(?:<\?[\s\S]*?\?>|<!--[\s\S]*?-->)\s*)*<!DOCTYPE/i;

const lector = new XMLParser({
  preserveOrder: true,
  removeNSPrefix: true,
  ignoreAttributes: false,
  attributeNamePrefix: '',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  processEntities: true,
  htmlEntities: true,
  ignoreDeclaration: true,
  ignorePiTags: true,
});

function aNodo(e: ElementoFxp): NodoXml | null {
  const nombre = Object.keys(e).find((k) => k !== ATRIBUTOS && k !== TEXTO);
  if (nombre === undefined) return null;
  const nodo: NodoXml = { nombre, attrs: {}, hijos: [], texto: '' };
  for (const [k, v] of Object.entries((e[ATRIBUTOS] ?? {}) as Record<string, unknown>)) {
    nodo.attrs[k] = String(v);
  }
  for (const h of (e[nombre] ?? []) as ElementoFxp[]) {
    if (TEXTO in h) nodo.texto += String(h[TEXTO]);
    else {
      const n = aNodo(h);
      if (n) nodo.hijos.push(n);
    }
  }
  return nodo;
}

export function leerXml(xml: string): NodoXml {
  if (CON_DOCTYPE.test(xml)) throw new XmlInvalido('El XML trae DOCTYPE');
  const valido = XMLValidator.validate(xml);
  if (valido !== true) {
    const { line, col } = valido.err;
    throw new XmlInvalido(`El XML está mal formado (línea ${line}, columna ${col}).`);
  }
  const elementos = lector.parse(xml) as ElementoFxp[];
  for (const e of elementos) {
    const nodo = aNodo(e);
    if (nodo) return nodo;
  }
  throw new XmlInvalido('El archivo no tiene contenido XML');
}

/** Hijo directo por nombre local (o por ruta `A/B/C`). */
export function hijo(n: NodoXml | undefined, ruta: string): NodoXml | undefined {
  let actual = n;
  for (const parte of ruta.split('/')) {
    actual = actual?.hijos.find((h) => h.nombre === parte);
    if (!actual) return undefined;
  }
  return actual;
}

/** Todos los hijos directos con ese nombre. */
export const hijos = (n: NodoXml | undefined, nombre: string): NodoXml[] =>
  n ? n.hijos.filter((h) => h.nombre === nombre) : [];

/** Texto (recortado) del hijo por ruta; '' si no está. */
export const textoDe = (n: NodoXml | undefined, ruta: string): string =>
  hijo(n, ruta)?.texto.trim() ?? '';

/** Primer descendiente (en profundidad) con ese nombre. */
export function buscar(n: NodoXml | undefined, nombre: string): NodoXml | undefined {
  if (!n) return undefined;
  for (const h of n.hijos) {
    if (h.nombre === nombre) return h;
    const r = buscar(h, nombre);
    if (r) return r;
  }
  return undefined;
}

/**
 * Archivos de un ZIP (directorio central; métodos 0 sin compresión y 8 deflate), para el ZIP que
 * entrega la DIAN con el XML y el PDF. Solo los nombres que cumplan `filtro`; con tope de tamaño
 * descomprimido para no inflar un archivo malicioso.
 */
export function leerZip(
  zip: Buffer,
  filtro: (nombre: string) => boolean,
  maximoBytes = 20 * 1024 * 1024,
): Array<{ nombre: string; datos: Buffer }> {
  let fin = -1;
  for (let k = zip.length - 22; k >= Math.max(0, zip.length - 65557); k--) {
    if (zip.readUInt32LE(k) === 0x06054b50) {
      fin = k;
      break;
    }
  }
  if (fin < 0) throw new XmlInvalido('El ZIP no es válido');
  const total = zip.readUInt16LE(fin + 10);
  let p = zip.readUInt32LE(fin + 16);
  const salida: Array<{ nombre: string; datos: Buffer }> = [];
  for (let k = 0; k < total; k++) {
    if (p + 46 > zip.length || zip.readUInt32LE(p) !== 0x02014b50) {
      throw new XmlInvalido('El ZIP no es válido');
    }
    const metodo = zip.readUInt16LE(p + 10);
    const comprimido = zip.readUInt32LE(p + 20);
    const largoNombre = zip.readUInt16LE(p + 28);
    const largoExtra = zip.readUInt16LE(p + 30);
    const largoComentario = zip.readUInt16LE(p + 32);
    const local = zip.readUInt32LE(p + 42);
    const nombre = zip.subarray(p + 46, p + 46 + largoNombre).toString('utf8');
    p += 46 + largoNombre + largoExtra + largoComentario;
    if (nombre.endsWith('/') || !filtro(nombre)) continue;
    if (local + 30 > zip.length || zip.readUInt32LE(local) !== 0x04034b50) {
      throw new XmlInvalido('El ZIP no es válido');
    }
    const inicio = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const datos = zip.subarray(inicio, inicio + comprimido);
    if (metodo === 0) salida.push({ nombre, datos: Buffer.from(datos) });
    else if (metodo === 8) {
      salida.push({ nombre, datos: inflateRawSync(datos, { maxOutputLength: maximoBytes }) });
    } else throw new XmlInvalido(`El ZIP usa una compresión no admitida (${metodo})`);
  }
  return salida;
}
