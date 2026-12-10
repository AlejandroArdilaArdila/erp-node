import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { unzipSync } from 'fflate';
import { z } from 'zod';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { esDiaValido, formatearFecha, formatearFechaHora, Reloj } from '@erp/shared';
import { FotosLector, reducirFotoLector } from './lector-fotos.archivos.js';
import {
  type ComandoLectorFila,
  type EmpleadoLectorFila,
  LectorRepositorio,
  type MapeoLector,
} from './lector.repositorio.js';
import type {
  IntentoTiempoFila,
  RegistroTiempoFila,
  TipoMarcacion,
} from './registros-tiempo.repositorio.js';
import { RegistrosTiempoService } from './registros-tiempo.service.js';

/** Tipos de comando que encola esta pantalla (IntegrosTimeDispositivo::TIPO_*). */
export const SYNC_USUARIO = 'sync_usuario';
export const ELIMINAR_USUARIO = 'eliminar_usuario';
export const ENROLL_HUELLA = 'enroll_huella';
export const ENROLL_ROSTRO = 'enroll_rostro';

const BLOQUEO = 'tiempo-lector';
const NUMERO = /^[A-Za-z0-9]{1,32}$/;
const PIN = /^\d{4,8}$/;
const EXTENSIONES_FOTO = ['jpg', 'jpeg', 'png'];
/** Fotos por lote: tope de lo que se descomprime (el .zip ya llega limitado por la API). */
const MAXIMO_DESCOMPRIMIDO = 200 * 1024 * 1024;

const malo = (error: string) => new BadRequestException({ error });

export interface EmpleadoLector extends EmpleadoLectorFila {
  tieneFoto: boolean;
}

export interface ListadoLector {
  empleados: EmpleadoLector[];
  /** INTEGROSTIME_HIKVISION_SOPORTA_HUELLA (lo detecta el agente con "Probar conexión"). */
  soportaHuella: boolean;
}

export interface ComandoLector extends Omit<ComandoLectorFila, 'resultado'> {
  /** Resumen del resultado del agente, sin fotos (o el error traducido). */
  resultado: string | null;
}

export interface EncolarResultado {
  idComando: number;
  mensaje: string;
}

export interface ResultadoFotoLote {
  archivo: string;
  numero: string;
  ok: boolean;
  error?: string;
  idUsuario?: number;
  idComando?: number | null;
  /** La foto quedó guardada y se envía al sincronizar al empleado. */
  pendienteSync?: boolean;
}

/** Mensaje entendible de un error del lector (traducirError del ERP actual). */
export function traducirErrorLector(mensaje: string | null | undefined): string {
  if (!mensaje) return 'Ocurrió un error desconocido.';
  if (mensaje.includes('Empty reply from server')) {
    return 'El lector cerró la conexión al recibir la foto (suele pasar cuando la imagen es muy pesada). El sistema ya la reduce automáticamente; si sigue pasando, intenta de nuevo con otra foto.';
  }
  if (mensaje.includes('employeeNoNotExist')) {
    return 'Este empleado todavía no existe en el lector. Sincronízalo primero y luego intenta subir la foto.';
  }
  const minusculas = mensaje.toLowerCase();
  if (
    mensaje.includes('Timed out') ||
    minusculas.includes('timeout') ||
    mensaje.includes('Connection refused') ||
    mensaje.includes('Error de conexión') ||
    mensaje.includes('No route to host')
  ) {
    return 'No se pudo conectar con el lector biométrico. Verifica que esté encendido y conectado a la red, y que el agente local esté corriendo.';
  }
  if (mensaje.includes('401') || minusculas.includes('unauthorized')) {
    return 'El usuario o la clave configurados para el lector son incorrectos. Revísalos en la configuración del lector biométrico.';
  }
  return mensaje;
}

/** Resumen legible del JSON de resultado, sin las fotos que trae el agente. */
export function resumenResultado(estado: string, resultado: string | null): string | null {
  if (resultado === null || resultado === '') return null;
  let datos: unknown;
  try {
    datos = JSON.parse(resultado);
  } catch {
    return resultado.slice(0, 300);
  }
  if (datos && typeof datos === 'object' && !Array.isArray(datos)) {
    const o = datos as Record<string, unknown>;
    if (estado === 'error' && typeof o.error === 'string') return traducirErrorLector(o.error);
    const limpio = Object.fromEntries(
      Object.entries(o).filter(([k]) => !/base64|imagen|foto/i.test(k)),
    );
    return JSON.stringify(limpio).slice(0, 300);
  }
  return JSON.stringify(datos).slice(0, 300);
}

const aComando = (c: ComandoLectorFila): ComandoLector => ({
  ...c,
  resultado: resumenResultado(c.estado, c.resultado),
});

const esquemaVincular = z.object({ numero: z.string().trim().default('') });
const esquemaAcceso = z.object({
  /** null: deja el PIN como está; '' lo quita. */
  pin: z.string().trim().nullable().default(null),
  esAdmin: z.boolean().optional(),
});
const esquemaHuella = z.object({
  dedo: z.number().int().min(1).max(10).default(1),
  segundos: z.number().int().min(5).max(120).default(30),
});
const esquemaIds = z.object({
  ids: z.array(z.number().int().positive()).min(1, 'Elige al menos un empleado.').max(1000),
});

/**
 * Control de tiempo · Lector biométrico (custom/integrostime/dispositivo_list.php y su AJAX): el
 * vínculo de cada empleado con el lector, la cola de comandos para el agente local (sincronizar,
 * huella, rostro, desvincular) y el historial del día. Nada habla con el lector: lo hace el
 * agente que corre en la red del local y lee la cola por la API REST del ERP actual.
 */
@Injectable()
export class LectorService {
  constructor(
    private readonly repo: LectorRepositorio,
    private readonly fotos: FotosLector,
    private readonly registros: RegistrosTiempoService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
    private readonly constantes: ConstantesService,
  ) {}

  private ahora(): string {
    return formatearFechaHora(this.reloj.ahora());
  }

  async listado(entity: number): Promise<ListadoLector> {
    const [empleados, constantes] = await Promise.all([
      this.repo.empleados(entity),
      this.constantes.valores(['INTEGROSTIME_HIKVISION_SOPORTA_HUELLA']),
    ]);
    const conFoto = await this.fotos.conFoto(empleados.map((e) => e.idUsuario));
    const huella = constantes.get('INTEGROSTIME_HIKVISION_SOPORTA_HUELLA');
    return {
      empleados: empleados.map((e) => ({ ...e, tieneFoto: conFoto.has(e.idUsuario) })),
      soportaHuella: huella === undefined || huella === '' ? true : Number(huella) === 1,
    };
  }

  async foto(idUsuario: number): Promise<Buffer> {
    const datos = await this.fotos.leer(idUsuario);
    if (!datos) throw new NotFoundException({ error: 'Este empleado no tiene foto.' });
    return datos;
  }

  async comandos(limite: number): Promise<ComandoLector[]> {
    const tope = Number.isFinite(limite) && limite > 0 ? Math.min(Math.trunc(limite), 500) : 30;
    return (await this.repo.comandos(tope)).map(aComando);
  }

  async comando(id: number): Promise<ComandoLector> {
    const c = await this.repo.comando(id);
    if (!c) throw new NotFoundException({ error: 'Comando no encontrado' });
    return aComando(c);
  }

  /** Marcaciones e intentos del empleado ese día (por defecto hoy). */
  async historial(
    idUsuario: number,
    fecha: string | undefined,
    entity: number,
  ): Promise<{
    fecha: string;
    tipos: TipoMarcacion[];
    marcaciones: RegistroTiempoFila[];
    intentos: IntentoTiempoFila[];
  }> {
    const dia = fecha && fecha !== '' ? fecha : formatearFecha(this.reloj.ahora());
    if (!esDiaValido(dia)) throw malo('Fecha inválida.');
    const p = { desde: dia, hasta: dia, idUsuario, rotativo: null };
    const [tipos, m, i] = await Promise.all([
      this.registros.tipos(),
      this.registros.registros(p, entity, { cantidad: 200 }),
      this.registros.intentos(p, entity, { cantidad: 200 }),
    ]);
    return { fecha: dia, tipos, marcaciones: m.filas, intentos: i.filas };
  }

  private async empleado(
    tx: Parameters<LectorRepositorio['empleadoActivo']>[0],
    idUsuario: number,
    entity: number,
  ): Promise<{ nombre: string }> {
    const e = await this.repo.empleadoActivo(tx, idUsuario, entity);
    if (!e) throw malo('Empleado inválido');
    return e;
  }

  /**
   * guardar_mapeo: asigna el Nro Empleado del lector (vacío = el siguiente libre). No cambia el
   * número de alguien que ya está en el lector (corrige el ERP actual: el lector se quedaba con el
   * número viejo).
   */
  async vincular(
    actor: UsuarioAutenticado,
    idUsuario: number,
    cuerpo: unknown,
  ): Promise<{ numero: string; mensaje: string }> {
    const r = esquemaVincular.safeParse(cuerpo ?? {});
    if (!r.success) throw malo(r.error.issues[0]?.message ?? 'Datos inválidos');
    const pedido = r.data.numero;
    if (pedido !== '' && !NUMERO.test(pedido)) {
      throw malo('El Nro Empleado solo puede tener letras y números (hasta 32).');
    }
    const numero = await this.transacciones.ejecutarConBloqueo(BLOQUEO, async (tx) => {
      await this.empleado(tx, idUsuario, actor.entity);
      const actual = await this.repo.mapeoPorUsuario(tx, idUsuario);
      const numero =
        pedido === '' ? actual?.numero || String(await this.repo.siguienteNumero(tx)) : pedido;
      if (actual?.sincronizado && actual.numero !== numero) {
        throw malo('Para cambiar el Nro Empleado primero desvincula al empleado del lector.');
      }
      const otro = await this.repo.mapeoPorNumero(tx, numero);
      if (otro && otro.idUsuario !== idUsuario) {
        throw malo(`El número '${numero}' ya está asignado a otro empleado.`);
      }
      await this.guardarMapeo(tx, actor, idUsuario, {
        numero,
        pin: actual?.pin ?? '',
        esAdmin: actual?.esAdmin ?? false,
      });
      return numero;
    });
    return {
      numero,
      mensaje: `Datos guardados (employeeNo: ${numero}). Encola "Sincronizar" para aplicarlos en el lector.`,
    };
  }

  private async guardarMapeo(
    tx: Parameters<LectorRepositorio['existeFila']>[0],
    actor: UsuarioAutenticado,
    idUsuario: number,
    m: { numero: string; pin: string; esAdmin: boolean },
  ): Promise<void> {
    if (await this.repo.existeFila(tx, idUsuario)) {
      await this.repo.actualizarMapeo(tx, { idUsuario, ...m });
    } else {
      await this.repo.insertarMapeo(tx, {
        idUsuario,
        ...m,
        ahora: this.ahora(),
        actor: actor.id,
      });
    }
  }

  /** Encola la sincronización del empleado (con su foto guardada, si tiene). */
  private async encolarSync(
    tx: Parameters<LectorRepositorio['crearComando']>[0],
    actor: UsuarioAutenticado,
    idUsuario: number,
    nombre: string,
    mapeo: Pick<MapeoLector, 'numero' | 'pin' | 'esAdmin'>,
  ): Promise<number> {
    const parametros: Record<string, unknown> = {
      nombre,
      pin: mapeo.pin,
      es_admin: mapeo.esAdmin,
    };
    const foto = await this.fotos.leer(idUsuario);
    if (foto) parametros.imagen_base64 = foto.toString('base64');
    return this.repo.crearComando(tx, {
      tipo: SYNC_USUARIO,
      idUsuario,
      numero: mapeo.numero,
      parametros,
      ahora: this.ahora(),
      actor: actor.id,
    });
  }

  /** Cambia el PIN o el permiso de administrador en el lector y sincroniza de una vez. */
  async acceso(
    actor: UsuarioAutenticado,
    idUsuario: number,
    cuerpo: unknown,
  ): Promise<EncolarResultado> {
    const r = esquemaAcceso.safeParse(cuerpo ?? {});
    if (!r.success) throw malo(r.error.issues[0]?.message ?? 'Datos inválidos');
    const { pin, esAdmin } = r.data;
    if (pin !== null && pin !== '' && !PIN.test(pin)) {
      throw malo('El PIN debe tener entre 4 y 8 dígitos numéricos');
    }
    const idComando = await this.transacciones.ejecutarConBloqueo(BLOQUEO, async (tx) => {
      const { nombre } = await this.empleado(tx, idUsuario, actor.entity);
      const actual = await this.repo.mapeoPorUsuario(tx, idUsuario);
      if (!actual) throw malo('Este empleado no tiene employeeNo asignado todavía.');
      const nuevo = {
        numero: actual.numero,
        pin: pin ?? actual.pin,
        esAdmin: esAdmin ?? actual.esAdmin,
      };
      await this.repo.actualizarMapeo(tx, { idUsuario, ...nuevo });
      return this.encolarSync(tx, actor, idUsuario, nombre, nuevo);
    });
    return { idComando, mensaje: `Comando #${idComando} encolado.` };
  }

  /** crear_comando sync_usuario. */
  async sincronizar(actor: UsuarioAutenticado, idUsuario: number): Promise<EncolarResultado> {
    const idComando = await this.transacciones.ejecutarConBloqueo(BLOQUEO, async (tx) => {
      const { nombre } = await this.empleado(tx, idUsuario, actor.entity);
      const mapeo = await this.repo.mapeoPorUsuario(tx, idUsuario);
      // Corrige el ERP actual: encolaba la sincronización sin employeeNo.
      if (!mapeo) throw malo('Este empleado no tiene employeeNo asignado todavía.');
      return this.encolarSync(tx, actor, idUsuario, nombre, mapeo);
    });
    return { idComando, mensaje: `Comando #${idComando} encolado.` };
  }

  /**
   * "Sincronizar todos": vincula con el siguiente número a quien no tenga y encola la
   * sincronización de cada uno, en una sola transacción.
   */
  async sincronizarVarios(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<{ encolados: number; mensaje: string }> {
    const r = esquemaIds.safeParse(cuerpo ?? {});
    if (!r.success) throw malo(r.error.issues[0]?.message ?? 'Datos inválidos');
    const ids = [...new Set(r.data.ids)].sort((a, b) => a - b);
    const encolados = await this.transacciones.ejecutarConBloqueo(BLOQUEO, async (tx) => {
      let total = 0;
      for (const id of ids) {
        const e = await this.repo.empleadoActivo(tx, id, actor.entity);
        if (!e) continue;
        let mapeo = await this.repo.mapeoPorUsuario(tx, id);
        if (!mapeo) {
          const numero = String(await this.repo.siguienteNumero(tx));
          await this.guardarMapeo(tx, actor, id, { numero, pin: '', esAdmin: false });
          mapeo = { idUsuario: id, numero, sincronizado: false, esAdmin: false, pin: '' };
        }
        await this.encolarSync(tx, actor, id, e.nombre, mapeo);
        total++;
      }
      return total;
    });
    if (encolados === 0) throw malo('Ninguno de los empleados elegidos está activo.');
    return {
      encolados,
      mensaje: `${encolados} ${encolados === 1 ? 'sincronización encolada' : 'sincronizaciones encoladas'}. El agente local las aplica en el lector.`,
    };
  }

  /** crear_comando enroll_huella: el empleado pone el dedo en el lector cuando lo pida. */
  async huella(
    actor: UsuarioAutenticado,
    idUsuario: number,
    cuerpo: unknown,
  ): Promise<EncolarResultado> {
    const r = esquemaHuella.safeParse(cuerpo ?? {});
    if (!r.success) throw malo(r.error.issues[0]?.message ?? 'Datos inválidos');
    const idComando = await this.transacciones.ejecutarConBloqueo(BLOQUEO, async (tx) => {
      await this.empleado(tx, idUsuario, actor.entity);
      const mapeo = await this.repo.mapeoPorUsuario(tx, idUsuario);
      if (!mapeo) throw malo('Este empleado no tiene employeeNo asignado todavía.');
      return this.repo.crearComando(tx, {
        tipo: ENROLL_HUELLA,
        idUsuario,
        numero: mapeo.numero,
        parametros: { fingerPrintID: r.data.dedo, collectTimeout: r.data.segundos },
        ahora: this.ahora(),
        actor: actor.id,
      });
    });
    return { idComando, mensaje: `Comando #${idComando} encolado.` };
  }

  /** subir_rostro: reduce la foto, la guarda y encola el enrolamiento del rostro. */
  async rostro(
    actor: UsuarioAutenticado,
    idUsuario: number,
    archivo: Buffer | undefined,
  ): Promise<EncolarResultado> {
    if (!archivo || archivo.length === 0) {
      throw malo('Debes adjuntar una foto (JPEG) para enrolar el rostro.');
    }
    await this.empleado(null, idUsuario, actor.entity);
    const mapeo = await this.repo.mapeoPorUsuario(null, idUsuario);
    if (!mapeo) throw malo('Este empleado no tiene employeeNo asignado todavía.');
    if (!mapeo.sincronizado) {
      throw malo(
        'Primero debes sincronizar a este empleado con el lector antes de subirle una foto.',
      );
    }
    const foto = await reducirFotoLector(archivo);
    if (!foto) throw malo('La foto debe ser una imagen JPEG o PNG.');
    await this.fotos.guardar(idUsuario, foto);
    const idComando = await this.transacciones.ejecutar((tx) =>
      this.repo.crearComando(tx, {
        tipo: ENROLL_ROSTRO,
        idUsuario,
        numero: mapeo.numero,
        parametros: { imagen_base64: foto.toString('base64') },
        ahora: this.ahora(),
        actor: actor.id,
      }),
    );
    return { idComando, mensaje: `Comando #${idComando} encolado.` };
  }

  /**
   * subir_fotos_lote: un .zip con una foto por empleado nombrada por su Nro Empleado
   * (123.jpg). Guarda cada foto y, si el empleado ya está en el lector, encola su rostro.
   */
  async fotosLote(
    actor: UsuarioAutenticado,
    zip: Buffer | undefined,
  ): Promise<{ resultados: ResultadoFotoLote[] }> {
    if (!zip || zip.length === 0) throw malo('Debes adjuntar un archivo .zip.');
    let archivos: Record<string, Uint8Array>;
    let descomprimido = 0;
    try {
      archivos = unzipSync(new Uint8Array(zip), {
        filter: (f) => {
          descomprimido += f.originalSize;
          if (descomprimido > MAXIMO_DESCOMPRIMIDO) throw new Error('demasiado grande');
          return !f.name.endsWith('/');
        },
      });
    } catch {
      throw malo('No se pudo abrir el archivo .zip.');
    }
    const resultados: ResultadoFotoLote[] = [];
    for (const [nombreEnZip, datos] of Object.entries(archivos)) {
      const base = nombreEnZip.split('/').pop() ?? '';
      // Carpetas y archivos ocultos (__MACOSX, .DS_Store) se ignoran.
      if (base === '' || base.startsWith('.') || nombreEnZip.startsWith('__MACOSX/')) continue;
      const punto = base.lastIndexOf('.');
      if (punto <= 0) continue;
      const numero = base.slice(0, punto);
      if (!EXTENSIONES_FOTO.includes(base.slice(punto + 1).toLowerCase())) continue;
      const mapeo = await this.repo.mapeoPorNumero(null, numero);
      if (!mapeo) {
        resultados.push({
          archivo: base,
          numero,
          ok: false,
          error: 'No hay ningún empleado vinculado con ese Nro Empleado.',
        });
        continue;
      }
      const foto = await reducirFotoLector(Buffer.from(datos));
      if (!foto) {
        resultados.push({ archivo: base, numero, ok: false, error: 'No es una imagen válida.' });
        continue;
      }
      await this.fotos.guardar(mapeo.idUsuario, foto);
      let idComando: number | null = null;
      if (mapeo.sincronizado) {
        idComando = await this.transacciones.ejecutar((tx) =>
          this.repo.crearComando(tx, {
            tipo: ENROLL_ROSTRO,
            idUsuario: mapeo.idUsuario,
            numero,
            parametros: { imagen_base64: foto.toString('base64') },
            ahora: this.ahora(),
            actor: actor.id,
          }),
        );
      }
      resultados.push({
        archivo: base,
        numero,
        ok: true,
        idUsuario: mapeo.idUsuario,
        idComando,
        pendienteSync: !mapeo.sincronizado,
      });
    }
    return { resultados };
  }

  /**
   * "Eliminar empleados" de la configuración del lector: desvincula a todos los vinculados que no
   * son administradores del equipo. El ERP actual lo hacía desde el navegador, uno por uno; aquí va
   * en una sola transacción (si algo falla no queda la mitad hecha).
   */
  async desvincularTodos(
    actor: UsuarioAutenticado,
  ): Promise<{ desvinculados: number; encolados: number; mensaje: string }> {
    if (!actor.admin) throw new ForbiddenException({ error: 'No autorizado' });
    const r = await this.transacciones.ejecutarConBloqueo(BLOQUEO, async (tx) => {
      const mapeos = await this.repo.mapeosNoAdmin(tx);
      const borrados: number[] = [];
      let encolados = 0;
      for (const m of mapeos) {
        if (!m.sincronizado) {
          await this.repo.borrarMapeo(tx, m.idUsuario);
          borrados.push(m.idUsuario);
          continue;
        }
        await this.repo.crearComando(tx, {
          tipo: ELIMINAR_USUARIO,
          idUsuario: m.idUsuario,
          numero: m.numero,
          parametros: {},
          ahora: this.ahora(),
          actor: actor.id,
        });
        encolados++;
      }
      return { borrados, encolados };
    });
    for (const id of r.borrados) await this.fotos.borrar(id);
    const total = r.borrados.length + r.encolados;
    if (total === 0) {
      return {
        desvinculados: 0,
        encolados: 0,
        mensaje: 'No hay empleados para eliminar (los administradores del lector se conservan).',
      };
    }
    const partes = [];
    if (r.borrados.length > 0) partes.push(`${r.borrados.length} desvinculados de una vez`);
    if (r.encolados > 0) partes.push(`${r.encolados} encolados para eliminar del lector`);
    return {
      desvinculados: r.borrados.length,
      encolados: r.encolados,
      mensaje: `${total} ${total === 1 ? 'empleado' : 'empleados'}: ${partes.join(' y ')}.`,
    };
  }

  /**
   * eliminar_mapeo (iniciarDesvinculacion): si nunca llegó al lector se borra el vínculo y la
   * foto de una vez; si ya está en el lector se encola el borrado y el vínculo se borra cuando el
   * agente lo confirme.
   */
  async desvincular(
    actor: UsuarioAutenticado,
    idUsuario: number,
  ): Promise<{ mensaje: string; idComando: number | null }> {
    const r = await this.transacciones.ejecutarConBloqueo(BLOQUEO, async (tx) => {
      const mapeo = await this.repo.mapeoPorUsuario(tx, idUsuario);
      if (!mapeo) throw malo('Este empleado no tiene datos del lector para eliminar.');
      if (!mapeo.sincronizado) {
        await this.repo.borrarMapeo(tx, idUsuario);
        return { idComando: null, borrarFoto: true };
      }
      const idComando = await this.repo.crearComando(tx, {
        tipo: ELIMINAR_USUARIO,
        idUsuario,
        numero: mapeo.numero,
        parametros: {},
        ahora: this.ahora(),
        actor: actor.id,
      });
      return { idComando, borrarFoto: false };
    });
    if (r.borrarFoto) await this.fotos.borrar(idUsuario);
    return r.idComando === null
      ? { idComando: null, mensaje: 'Empleado desvinculado del lector.' }
      : {
          idComando: r.idComando,
          mensaje: `Comando #${r.idComando} encolado para eliminar del lector.`,
        };
  }
}
