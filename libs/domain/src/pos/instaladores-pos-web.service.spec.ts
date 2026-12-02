import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { validarDeb, validarExe } from './instaladores-pos-web.service.js';

const MB = 1024 * 1024;
let dir: string;
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'validar-instaladores-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const archivo = (nombre: string, b: Buffer) => {
  const ruta = join(dir, nombre);
  writeFileSync(ruta, b);
  return ruta;
};

/** .exe mínimo: MZ, e_lfanew = 0x80, PE\0\0 con una sección de `tam` bytes en `inicio`. */
function exe(total: number, inicio: number, tam: number): Buffer {
  const b = Buffer.alloc(total);
  b.write('MZ', 0, 'latin1');
  b.writeUInt32LE(0x80, 0x3c);
  b.write('PE\0\0', 0x80, 'latin1');
  b.writeUInt16LE(1, 0x80 + 6); // una sección
  b.writeUInt16LE(0, 0x80 + 20); // sin cabecera opcional
  const sec = 0x80 + 24;
  b.writeUInt32LE(tam, sec + 16);
  b.writeUInt32LE(inicio, sec + 20);
  return b;
}

/** .deb mínimo: !<arch> con debian-binary, control.tar.gz y data.tar.xz (este de `tamData`). */
function deb(tamData: number, cortarEn?: number): Buffer {
  const miembro = (nombre: string, datos: Buffer) => {
    const cab = Buffer.alloc(60, ' ');
    cab.write(nombre, 0, 'latin1');
    cab.write(String(datos.length), 48, 'latin1');
    cab.write('`\n', 58, 'latin1');
    return Buffer.concat([cab, datos, datos.length % 2 ? Buffer.from('\n') : Buffer.alloc(0)]);
  };
  const todo = Buffer.concat([
    Buffer.from('!<arch>\n', 'latin1'),
    miembro('debian-binary', Buffer.from('2.0\n')),
    miembro('control.tar.gz', Buffer.alloc(100)),
    miembro('data.tar.xz', Buffer.alloc(tamData)),
  ]);
  return cortarEn ? todo.subarray(0, cortarEn) : todo;
}

describe('validación de instaladores (iposValidateExe / iposValidateDeb)', () => {
  it('.exe válido, sin MZ, demasiado pequeño', async () => {
    expect(await validarExe(archivo('ok.exe', exe(2 * MB, 0x400, MB)))).toBeNull();
    const sinMz = exe(2 * MB, 0x400, MB);
    sinMz.write('XX', 0, 'latin1');
    expect(await validarExe(archivo('mal.exe', sinMz))).toMatch(/cabecera MZ/);
    expect(await validarExe(archivo('chico.exe', exe(1000, 0x200, 10)))).toMatch(
      /demasiado pequeño/,
    );
  });

  it('Corrige integrospos: un .exe con una sección cortada se rechaza', async () => {
    expect(await validarExe(archivo('corto.exe', exe(2 * MB, MB, 2 * MB)))).toMatch(/incompleto/);
  });

  it('.deb válido; sin firma; sin data.tar', async () => {
    expect(await validarDeb(archivo('ok.deb', deb(2 * MB)))).toBeNull();
    const sinFirma = deb(2 * MB);
    sinFirma.write('XXXXXXXX', 0, 'latin1');
    expect(await validarDeb(archivo('mal.deb', sinFirma))).toMatch(/!<arch>/);
  });

  it('Corrige integrospos: un .deb cortado se rechaza', async () => {
    expect(await validarDeb(archivo('corto.deb', deb(3 * MB, 2 * MB)))).toMatch(/incompleto/);
  });
});
