import { randomUUID } from 'node:crypto';
import {
  chmod,
  chown,
  copyFile,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { AppConfig, formatearFechaHora, Reloj } from '@erp/shared';
import { ActualizacionPosWebRepositorio } from './actualizacion-pos-web.repositorio.js';
import { ConfiguracionPosWebRepositorio } from './configuracion-pos-web.repositorio.js';

const ENTIDAD = 1;
const CARD = '/custom/integrospos/admin/actualizacionPos.php';
/** Tamaño de cada parte: por debajo del límite de 20 MB de Apache, con margen para el multipart. */
export const TAMANO_PARTE_INSTALADOR = 8 * 1024 * 1024;
const MINIMO = 1024 * 1024;
const MAXIMO = 500 * 1024 * 1024;
const VIGENCIA_MS = 3 * 3_600_000;
const CARPETA_TEMPORAL = join(tmpdir(), 'erp-instaladores-pos');

export const INSTALADORES_POS = {
  exe: { archivo: 'pos.exe', etiqueta: 'Instalador Windows (.exe)' },
  deb: { archivo: 'pos.deb', etiqueta: 'Paquete Linux (.deb)' },
} as const;
export type TipoInstalador = keyof typeof INSTALADORES_POS;

interface Subida {
  id: string;
  tipo: TipoInstalador;
  tamano: number;
  partes: number;
  recibidas: number[];
  idUsuario: number;
  creada: number;
}

const mb = (n: number) =>
  (n / 1_048_576).toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** iposValidateExe: ejecutable PE de Windows íntegro (cabecera MZ y firma PE), de al menos 1 MB. */
export async function validarExe(ruta: string): Promise<string | null> {
  const { size } = await stat(ruta);
  if (size < MINIMO)
    return `El archivo es demasiado pequeño (${size} bytes) para ser un instalador válido.`;
  const f = await open(ruta, 'r');
  try {
    const b = Buffer.alloc(64);
    await f.read(b, 0, 64, 0);
    if (b.subarray(0, 2).toString('latin1') !== 'MZ') {
      return 'No tiene la cabecera MZ de un ejecutable de Windows (archivo corrupto o no es un .exe).';
    }
    const lfanew = b.readUInt32LE(0x3c);
    if (lfanew <= 0 || lfanew > size - 4)
      return 'El offset a la cabecera PE es inválido — archivo corrupto.';
    const pe = Buffer.alloc(24);
    await f.read(pe, 0, 24, lfanew);
    if (!pe.subarray(0, 4).equals(Buffer.from('PE\0\0', 'latin1'))) {
      return 'No se encontró la firma PE esperada — archivo corrupto.';
    }
    // Corrige integrospos: las secciones del ejecutable deben estar completas (un .exe cortado
    // conservaba sus cabeceras y pasaba la validación).
    const secciones = pe.readUInt16LE(6);
    const opcional = pe.readUInt16LE(20);
    const tabla = Buffer.alloc(40 * secciones);
    await f.read(tabla, 0, tabla.length, lfanew + 24 + opcional);
    for (let i = 0; i < secciones; i++) {
      const tam = tabla.readUInt32LE(i * 40 + 16);
      const inicio = tabla.readUInt32LE(i * 40 + 20);
      if (tam > 0 && inicio + tam > size) {
        return 'El ejecutable está incompleto (una sección termina después del final del archivo).';
      }
    }
    return null;
  } finally {
    await f.close();
  }
}

/** iposValidateDeb: archivo ar de Debian íntegro, con debian-binary, control.tar* y data.tar*. */
export async function validarDeb(ruta: string): Promise<string | null> {
  const { size } = await stat(ruta);
  if (size < MINIMO)
    return `El archivo es demasiado pequeño (${size} bytes) para ser un paquete válido.`;
  const f = await open(ruta, 'r');
  try {
    const magia = Buffer.alloc(8);
    await f.read(magia, 0, 8, 0);
    if (magia.toString('latin1') !== '!<arch>\n') {
      return 'No tiene la firma "!<arch>" de un paquete ar/.deb (archivo corrupto o no es un .deb).';
    }
    const miembros: string[] = [];
    let pos = 8;
    const cab = Buffer.alloc(60);
    while (pos + 60 <= size) {
      const { bytesRead } = await f.read(cab, 0, 60, pos);
      if (bytesRead < 60) break;
      if (cab.subarray(58, 60).toString('latin1') !== '`\n') {
        return 'Cabecera de miembro ar inválida — archivo corrupto.';
      }
      miembros.push(cab.subarray(0, 16).toString('latin1').trim().replace(/\/+$/, ''));
      const tam = Number.parseInt(cab.subarray(48, 58).toString('latin1').trim(), 10) || 0;
      // Corrige integrospos: un miembro que no cabe en el archivo es un .deb cortado.
      if (pos + 60 + tam > size) {
        return 'El paquete está incompleto (un miembro termina después del final del archivo).';
      }
      pos += 60 + tam + (tam % 2);
    }
    const ok =
      miembros.includes('debian-binary') &&
      miembros.some((m) => m.startsWith('control.tar')) &&
      miembros.some((m) => m.startsWith('data.tar'));
    return ok
      ? null
      : 'Faltan miembros esperados del paquete (debian-binary/control.tar/data.tar) — archivo incompleto o corrupto.';
  } finally {
    await f.close();
  }
}

/** integrosConfigPosTabsArchivo: "pos.exe (36 Mb, 12/09/2026 08:47 PM)". */
function textoArchivo(nombre: string, s: { size: number; mtime: Date } | null): string {
  if (!s) return '';
  const tam = s.size < 10240 ? `${s.size} b.` : `${Math.round(s.size / 1024)} Kb`;
  const d = s.mtime;
  const p = (n: number) => String(n).padStart(2, '0');
  const h = d.getHours() % 12 === 0 ? 12 : d.getHours() % 12;
  return `${nombre} (${tam}, ${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(h)}:${p(d.getMinutes())} ${d.getHours() < 12 ? 'AM' : 'PM'})`;
}

/**
 * Subida por partes de los instaladores del POS de escritorio (pos.exe / pos.deb) a la carpeta que
 * publica POS_ACTUALIZACION_URL_BASE (POS_INSTALADORES_DIR), en reemplazo de la subida de
 * integrospos/admin/actualizacionPos.php. Por partes de 8 MB porque Apache limita las peticiones a 20
 * MB; el estado vive en disco (sobrevive a un reinicio). Al terminar se valida el archivo completo
 * (iposValidateExe / iposValidateDeb) y solo entonces reemplaza al vigente, con un cambio de nombre
 * atómico: el POS nunca descarga un instalador a medias o corrupto. Deja constancia en el historial
 * y en la auditoría.
 *
 * Corrige integrospos: escribía los instaladores en la raíz de htdocs, pero el POS los descarga de
 * POS_ACTUALIZACION_URL_BASE (apipos/public): lo subido no llegaba a las cajas.
 */
@Injectable()
export class InstaladoresPosWebService {
  constructor(
    private readonly historial: ActualizacionPosWebRepositorio,
    private readonly auditoria: ConfiguracionPosWebRepositorio,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly config: AppConfig,
    private readonly reloj: Reloj,
  ) {}

  private exigirAdmin(actor: UsuarioAutenticado): void {
    if (!actor.admin)
      throw new ForbiddenException({ error: 'Solo un administrador sube instaladores del POS.' });
  }

  private carpeta(): string {
    const c = this.config.carpetaInstaladoresPos.replace(/\/+$/, '');
    if (!c) {
      throw new ServiceUnavailableException({
        error: 'No está configurada la carpeta de los instaladores (POS_INSTALADORES_DIR).',
      });
    }
    return c;
  }

  private rutas(id: string) {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new NotFoundException({ error: 'La subida no existe.' });
    return {
      meta: join(CARPETA_TEMPORAL, `${id}.json`),
      datos: join(CARPETA_TEMPORAL, `${id}.part`),
    };
  }

  private async leer(id: string, actor: UsuarioAutenticado): Promise<Subida> {
    const r = this.rutas(id);
    const texto = await readFile(r.meta, 'utf8').catch(() => null);
    if (!texto) throw new NotFoundException({ error: 'La subida no existe o venció.' });
    const s = JSON.parse(texto) as Subida;
    if (s.idUsuario !== actor.id)
      throw new ForbiddenException({ error: 'La subida es de otro usuario.' });
    return s;
  }

  /** Estado de los instaladores publicados. */
  async estado(actor: UsuarioAutenticado) {
    this.exigirAdmin(actor);
    const c = this.config.carpetaInstaladoresPos.replace(/\/+$/, '');
    const salida = [];
    for (const [tipo, x] of Object.entries(INSTALADORES_POS)) {
      const s = c ? await stat(join(c, x.archivo)).catch(() => null) : null;
      salida.push({
        tipo,
        etiqueta: x.etiqueta,
        archivo: x.archivo,
        tamano: s?.size ?? null,
        modificado: s ? formatearFechaHora(s.mtime) : null,
      });
    }
    return { disponible: c !== '', tamanoParte: TAMANO_PARTE_INSTALADOR, instaladores: salida };
  }

  async iniciar(
    actor: UsuarioAutenticado,
    tipo: string,
    cuerpo: unknown,
  ): Promise<{ id: string; partes: number; tamanoParte: number }> {
    this.exigirAdmin(actor);
    this.carpeta();
    const x = INSTALADORES_POS[tipo as TipoInstalador];
    if (!x) throw new NotFoundException({ error: 'Tipo de instalador desconocido.' });
    const b = (cuerpo ?? {}) as { nombre?: unknown; tamano?: unknown };
    const nombre = typeof b.nombre === 'string' ? b.nombre : '';
    const tamano = Number(b.tamano);
    const ext = nombre.split('.').pop()?.toLowerCase() ?? '';
    if (!['exe', 'deb'].includes(ext)) {
      throw new BadRequestException({
        error: `Extensión de archivo no permitida para ${x.etiqueta} (solo .exe o .deb).`,
      });
    }
    if (ext !== tipo)
      throw new BadRequestException({ error: `${x.etiqueta} debe tener extensión .${tipo}.` });
    if (!Number.isInteger(tamano) || tamano < MINIMO || tamano > MAXIMO) {
      throw new BadRequestException({
        error: `El archivo debe pesar entre 1 MB y ${MAXIMO / 1_048_576} MB (pesa ${mb(tamano || 0)} MB).`,
      });
    }
    await mkdir(CARPETA_TEMPORAL, { recursive: true, mode: 0o700 });
    await this.limpiarVencidas();
    const s: Subida = {
      id: randomUUID(),
      tipo: tipo as TipoInstalador,
      tamano,
      partes: Math.ceil(tamano / TAMANO_PARTE_INSTALADOR),
      recibidas: [],
      idUsuario: actor.id,
      creada: Date.now(),
    };
    const r = this.rutas(s.id);
    await writeFile(r.datos, Buffer.alloc(0), { mode: 0o600 });
    await writeFile(r.meta, JSON.stringify(s), { mode: 0o600 });
    return { id: s.id, partes: s.partes, tamanoParte: TAMANO_PARTE_INSTALADOR };
  }

  /** Escribe una parte en su posición (reintentar la misma parte es seguro). */
  async parte(
    actor: UsuarioAutenticado,
    id: string,
    indice: number,
    datos: { buffer: Buffer; size: number } | undefined,
  ): Promise<{ recibidas: number; partes: number }> {
    this.exigirAdmin(actor);
    const s = await this.leer(id, actor);
    if (!Number.isInteger(indice) || indice < 0 || indice >= s.partes) {
      throw new BadRequestException({ error: 'Número de parte inválido.' });
    }
    const esperado =
      indice === s.partes - 1
        ? s.tamano - indice * TAMANO_PARTE_INSTALADOR
        : TAMANO_PARTE_INSTALADOR;
    if (!datos || datos.size !== esperado) {
      throw new BadRequestException({
        error: `La parte ${indice + 1} debe pesar ${esperado} bytes.`,
      });
    }
    const r = this.rutas(id);
    const f = await open(r.datos, 'r+');
    try {
      await f.write(datos.buffer, 0, datos.size, indice * TAMANO_PARTE_INSTALADOR);
    } finally {
      await f.close();
    }
    if (!s.recibidas.includes(indice)) s.recibidas.push(indice);
    await writeFile(r.meta, JSON.stringify(s), { mode: 0o600 });
    return { recibidas: s.recibidas.length, partes: s.partes };
  }

  /** Valida el archivo completo y, si está bien, reemplaza el instalador publicado. */
  async terminar(actor: UsuarioAutenticado, id: string) {
    this.exigirAdmin(actor);
    const s = await this.leer(id, actor);
    const carpeta = this.carpeta();
    const x = INSTALADORES_POS[s.tipo];
    const r = this.rutas(id);
    try {
      if (s.recibidas.length !== s.partes) {
        throw new ConflictException({
          error: `Faltan partes por subir (${s.recibidas.length} de ${s.partes}).`,
        });
      }
      if ((await stat(r.datos)).size !== s.tamano) {
        throw new ConflictException({
          error: 'El archivo recibido no tiene el tamaño esperado. Súbalo de nuevo.',
        });
      }
      // Se valida ANTES de reemplazar el vigente: un archivo corrupto nunca pisa el que funciona.
      const error = s.tipo === 'exe' ? await validarExe(r.datos) : await validarDeb(r.datos);
      if (error) throw new BadRequestException({ error: `${x.etiqueta}: ${error}` });
      const destino = join(carpeta, x.archivo);
      const antes = await stat(destino).catch(() => null);
      // Temporal en la misma carpeta (.tmp: Apache no lo sirve) y cambio de nombre atómico.
      const temporal = join(carpeta, `.${x.archivo}.${id}.tmp`);
      await copyFile(r.datos, temporal);
      const padre = await stat(carpeta);
      await chown(temporal, padre.uid, padre.gid).catch(() => undefined);
      await chmod(temporal, 0o755);
      await rename(temporal, destino).catch(async (e: unknown) => {
        await rm(temporal, { force: true });
        throw e;
      });
      const despues = await stat(destino);
      await this.registrar(actor, x, antes, despues);
      return { ok: true, mensaje: `Archivo actualizado: ${x.etiqueta} (${mb(despues.size)} MB).` };
    } finally {
      await rm(r.datos, { force: true });
      await rm(r.meta, { force: true });
    }
  }

  /** Historial (con la versión vigente) y auditoría, como integros al reemplazar un instalador. */
  private async registrar(
    actor: UsuarioAutenticado,
    x: (typeof INSTALADORES_POS)[TipoInstalador],
    antes: { size: number; mtime: Date } | null,
    despues: { size: number; mtime: Date },
  ): Promise<void> {
    const v = await this.constantes.valores([
      'POS_UPDATE_VERSION',
      'POS_UPDATE_BUILD',
      'POS_UPDATE_CHANGELOG',
      'POS_UPDATE_FORZAR',
    ]);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const version = v.get('POS_UPDATE_VERSION') ?? '';
    const build = Number.parseInt(v.get('POS_UPDATE_BUILD') ?? '0', 10) || 0;
    const forzar = !['', '0'].includes(v.get('POS_UPDATE_FORZAR') ?? '');
    await this.transacciones.ejecutar(async (tx) => {
      const id = await this.historial.publicar(tx, {
        entidad: ENTIDAD,
        version,
        build,
        changelog: v.get('POS_UPDATE_CHANGELOG') ?? '',
        forzar,
        idUsuario: actor.id,
        ahora,
        archivos: x.etiqueta,
      });
      await this.auditoria.registrarAuditoria(tx, {
        entidad: ENTIDAD,
        idUsuario: actor.id,
        ahora,
        card: CARD,
        cambios: [
          {
            campo: `actualizacion_${id}`,
            etiqueta: `Actualización POS #${id}`,
            antes: '',
            despues: `versión ${version} (build ${build})${forzar ? ' · forzada' : ''} · archivos: ${x.etiqueta}`,
          },
          {
            campo: `instalador_${x.archivo}`,
            etiqueta: `Actualización POS: ${x.etiqueta}`,
            antes: textoArchivo(x.archivo, antes),
            despues: textoArchivo(x.archivo, despues),
          },
        ],
      });
    });
  }

  /** Borra las subidas que quedaron a medias hace más de 3 horas. */
  private async limpiarVencidas(): Promise<void> {
    const limite = Date.now() - VIGENCIA_MS;
    for (const f of await readdir(CARPETA_TEMPORAL).catch(() => [] as string[])) {
      const ruta = join(CARPETA_TEMPORAL, f);
      const s = await stat(ruta).catch(() => null);
      if (s && s.mtimeMs < limite) await rm(ruta, { force: true });
    }
  }
}
