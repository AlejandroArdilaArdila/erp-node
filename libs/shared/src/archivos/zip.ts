import { crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

/** Archivo dentro de un .zip. */
export interface EntradaZip {
  nombre: string;
  /** Tamaño descomprimido declarado en el directorio central. */
  tamano: number;
  /** Descomprime el archivo (lanza si el .zip está dañado o declara un tamaño falso). */
  leer(): Buffer;
}

const FIRMA_FIN = 0x06054b50;
const FIRMA_CENTRAL = 0x02014b50;
const FIRMA_LOCAL = 0x04034b50;
/** Fecha DOS fija (1980-01-01 00:00): el contenido no depende de la hora en que se generó. */
const FECHA_DOS = (0 << 9) | (1 << 5) | 1;

/**
 * Lee el directorio central de un .zip (sin zip64 ni cifrado; métodos guardado y deflate), que es
 * lo que entregan el portal de la DIAN y Excel. No descomprime nada hasta que se pide `leer()`.
 */
export function leerZip(datos: Buffer): EntradaZip[] {
  // El registro de fin está en los últimos 22 bytes más el comentario (hasta 65535)
  let fin = -1;
  for (let i = datos.length - 22; i >= Math.max(0, datos.length - 22 - 65535); i--) {
    if (datos.readUInt32LE(i) === FIRMA_FIN) {
      fin = i;
      break;
    }
  }
  if (fin < 0) throw new Error('No es un archivo .zip');
  const total = datos.readUInt16LE(fin + 10);
  let p = datos.readUInt32LE(fin + 16);
  const entradas: EntradaZip[] = [];
  for (let i = 0; i < total; i++) {
    if (p + 46 > datos.length || datos.readUInt32LE(p) !== FIRMA_CENTRAL) {
      throw new Error('El directorio del .zip está dañado');
    }
    const banderas = datos.readUInt16LE(p + 8);
    const metodo = datos.readUInt16LE(p + 10);
    const comprimido = datos.readUInt32LE(p + 20);
    const tamano = datos.readUInt32LE(p + 24);
    const largoNombre = datos.readUInt16LE(p + 28);
    const largoExtra = datos.readUInt16LE(p + 30);
    const largoComentario = datos.readUInt16LE(p + 32);
    const local = datos.readUInt32LE(p + 42);
    const crudo = datos.subarray(p + 46, p + 46 + largoNombre);
    // Bit 11: nombre en UTF-8; si no, CP437 (latin1 es suficiente para los nombres que se buscan)
    const nombre = crudo.toString(banderas & 0x800 ? 'utf8' : 'latin1');
    p += 46 + largoNombre + largoExtra + largoComentario;
    entradas.push({
      nombre,
      tamano,
      leer: () => {
        if (banderas & 0x1) throw new Error('El .zip está cifrado');
        if (local + 30 > datos.length || datos.readUInt32LE(local) !== FIRMA_LOCAL) {
          throw new Error('El .zip está dañado');
        }
        const inicio = local + 30 + datos.readUInt16LE(local + 26) + datos.readUInt16LE(local + 28);
        const bloque = datos.subarray(inicio, inicio + comprimido);
        if (metodo === 0) return Buffer.from(bloque);
        if (metodo !== 8) throw new Error(`Método de compresión ${metodo} no soportado`);
        // maxOutputLength: un tamaño declarado falso no puede llenar la memoria
        const salida = inflateRawSync(bloque, { maxOutputLength: Math.max(tamano, 1) });
        if (salida.length !== tamano) throw new Error('El .zip está dañado');
        return salida;
      },
    });
  }
  return entradas;
}

/** Crea un .zip con los archivos dados (deflate), en ese orden. */
export function crearZip(archivos: ReadonlyArray<{ nombre: string; datos: Buffer }>): Buffer {
  const locales: Buffer[] = [];
  const centrales: Buffer[] = [];
  let desplazamiento = 0;
  for (const a of archivos) {
    const nombre = Buffer.from(a.nombre, 'utf8');
    const comprimido = deflateRawSync(a.datos);
    const crc = crc32(a.datos);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(FIRMA_LOCAL, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(FECHA_DOS, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comprimido.length, 18);
    local.writeUInt32LE(a.datos.length, 22);
    local.writeUInt16LE(nombre.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(FIRMA_CENTRAL, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(FECHA_DOS, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(comprimido.length, 20);
    central.writeUInt32LE(a.datos.length, 24);
    central.writeUInt16LE(nombre.length, 28);
    central.writeUInt32LE(desplazamiento, 42);
    locales.push(local, nombre, comprimido);
    centrales.push(central, nombre);
    desplazamiento += 30 + nombre.length + comprimido.length;
  }
  const directorio = Buffer.concat(centrales);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(FIRMA_FIN, 0);
  fin.writeUInt16LE(archivos.length, 8);
  fin.writeUInt16LE(archivos.length, 10);
  fin.writeUInt32LE(directorio.length, 12);
  fin.writeUInt32LE(desplazamiento, 16);
  return Buffer.concat([...locales, directorio, fin]);
}
