import { inflateRawSync } from 'node:zlib';

/**
 * Lector mínimo de XML para los documentos UBL de la DIAN (factura de proveedor): elementos,
 * atributos, texto, CDATA y entidades. Los prefijos de espacio de nombres se quitan (`cbc:ID` →
 * `ID`): en UBL no hay dos elementos con el mismo nombre local y distinto significado en un mismo
 * nivel. Sin DTD ni entidades externas (no se resuelven: no hay XXE).
 */
export interface NodoXml {
  nombre: string;
  attrs: Record<string, string>;
  hijos: NodoXml[];
  texto: string;
}

const ENTIDADES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const sinPrefijo = (n: string) => n.slice(n.indexOf(':') + 1);

function decodificar(t: string): string {
  return t.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, e: string) => {
    if (e.startsWith('#x')) return String.fromCodePoint(Number.parseInt(e.slice(2), 16));
    if (e.startsWith('#')) return String.fromCodePoint(Number.parseInt(e.slice(1), 10));
    return ENTIDADES[e] ?? m;
  });
}

export class XmlInvalido extends Error {}

export function leerXml(xml: string): NodoXml {
  const raiz: NodoXml = { nombre: '#raiz', attrs: {}, hijos: [], texto: '' };
  const pila: NodoXml[] = [raiz];
  let i = xml.charCodeAt(0) === 0xfeff ? 1 : 0;
  const n = xml.length;
  while (i < n) {
    const lt = xml.indexOf('<', i);
    const actual = pila[pila.length - 1];
    if (lt === -1) {
      actual.texto += decodificar(xml.slice(i));
      break;
    }
    if (lt > i) actual.texto += decodificar(xml.slice(i, lt));
    if (xml.startsWith('<!--', lt)) {
      const fin = xml.indexOf('-->', lt + 4);
      if (fin === -1) throw new XmlInvalido('Comentario sin cerrar');
      i = fin + 3;
    } else if (xml.startsWith('<![CDATA[', lt)) {
      const fin = xml.indexOf(']]>', lt + 9);
      if (fin === -1) throw new XmlInvalido('CDATA sin cerrar');
      actual.texto += xml.slice(lt + 9, fin);
      i = fin + 3;
    } else if (xml.startsWith('<?', lt)) {
      const fin = xml.indexOf('?>', lt + 2);
      if (fin === -1) throw new XmlInvalido('Declaración sin cerrar');
      i = fin + 2;
    } else if (xml.startsWith('<!', lt)) {
      // DOCTYPE: no se admite (los documentos de la DIAN no lo traen).
      throw new XmlInvalido('El XML trae DOCTYPE');
    } else if (xml[lt + 1] === '/') {
      const fin = xml.indexOf('>', lt);
      if (fin === -1) throw new XmlInvalido('Etiqueta sin cerrar');
      const nombre = sinPrefijo(xml.slice(lt + 2, fin).trim());
      const cerrado = pila.pop();
      if (!cerrado || cerrado === raiz || cerrado.nombre !== nombre) {
        throw new XmlInvalido(`Cierre inesperado de ${nombre}`);
      }
      i = fin + 1;
    } else {
      // Etiqueta de apertura: el fin es el primer '>' fuera de comillas.
      let j = lt + 1;
      let comilla = '';
      while (j < n) {
        const c = xml[j];
        if (comilla) {
          if (c === comilla) comilla = '';
        } else if (c === '"' || c === "'") comilla = c;
        else if (c === '>') break;
        j++;
      }
      if (j >= n) throw new XmlInvalido('Etiqueta sin cerrar');
      let cuerpo = xml.slice(lt + 1, j);
      const vacia = cuerpo.endsWith('/');
      if (vacia) cuerpo = cuerpo.slice(0, -1);
      const m = /^([^\s/>]+)/.exec(cuerpo);
      if (!m) throw new XmlInvalido('Etiqueta sin nombre');
      const nodo: NodoXml = { nombre: sinPrefijo(m[1]), attrs: {}, hijos: [], texto: '' };
      for (const a of cuerpo
        .slice(m[0].length)
        .matchAll(/([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
        nodo.attrs[sinPrefijo(a[1])] = decodificar(a[3] ?? a[4] ?? '');
      }
      actual.hijos.push(nodo);
      if (!vacia) pila.push(nodo);
      i = j + 1;
    }
  }
  if (pila.length !== 1) throw new XmlInvalido('Faltan cierres de etiquetas');
  const doc = raiz.hijos[0];
  if (!doc) throw new XmlInvalido('El archivo no tiene contenido XML');
  return doc;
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
