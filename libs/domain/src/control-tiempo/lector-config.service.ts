import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { z } from 'zod';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { LectorRepositorio } from './lector.repositorio.js';

/** Comandos de diagnóstico y de mensajes (IntegrosTimeDispositivo::TIPO_*). */
export const TEST_PING = 'test_ping';
export const TEST_CONEXION = 'test_conexion';
export const CONFIGURAR_PROMPT = 'configurar_prompt';

const C = {
  host: 'INTEGROSTIME_HIKVISION_HOST',
  puerto: 'INTEGROSTIME_HIKVISION_PORT',
  https: 'INTEGROSTIME_HIKVISION_HTTPS',
  usuario: 'INTEGROSTIME_HIKVISION_USUARIO',
  clave: 'INTEGROSTIME_HIKVISION_PASSWORD',
  fdid: 'INTEGROSTIME_HIKVISION_FDID_ROSTRO',
  modo: 'INTEGROSTIME_HIKVISION_VERIFY_MODE',
  huella: 'INTEGROSTIME_HIKVISION_SOPORTA_HUELLA',
  guardarImagen: 'INTEGROSTIME_HIKVISION_GUARDAR_IMAGEN',
  intervalo: 'INTEGROSTIME_HIKVISION_MINUTOS_INTERVALO',
  horasExtra: 'INTEGROSTIME_HIKVISION_REGISTRAR_HORAS_EXTRA',
  emailExito: 'INTEGROSTIME_HIKVISION_ENVIAR_EMAIL_EXITO',
  emailFallo: 'INTEGROSTIME_HIKVISION_ENVIAR_EMAIL_FALLO',
  mensajesActivos: 'INTEGROSTIME_HIKVISION_PROMPT_ENABLED',
  mensajeExito: 'INTEGROSTIME_HIKVISION_PROMPT_SUCCESS',
  mensajeFallo: 'INTEGROSTIME_HIKVISION_PROMPT_FAILED',
  mensajeDesconocido: 'INTEGROSTIME_HIKVISION_PROMPT_STRANGER',
} as const;

/** IntegrosTimeDispositivo::$modosVerificacion (valores que acepta el firmware del lector). */
export const MODOS_VERIFICACION: ReadonlyArray<{ valor: string; etiqueta: string }> = [
  { valor: 'cardAndPw', etiqueta: 'Tarjeta y Contraseña' },
  { valor: 'card', etiqueta: 'Tarjeta' },
  { valor: 'fp', etiqueta: 'Huella digital' },
  { valor: 'fpOrCard', etiqueta: 'Huella Digital o Tarjeta' },
  { valor: 'fpAndCard', etiqueta: 'Huella Digital y Tarjeta' },
  { valor: 'faceOrFpOrCardOrPw', etiqueta: 'Rostro o Huella Digital o Tarjeta o Contraseña' },
  { valor: 'faceAndPw', etiqueta: 'Rostro y Contraseña' },
  { valor: 'faceAndCard', etiqueta: 'Rostro y Tarjeta' },
  { valor: 'face', etiqueta: 'Rostro' },
  { valor: 'cardOrfaceOrPw', etiqueta: 'Tarjeta o Rostro o Contraseña' },
  { valor: 'cardOrFace', etiqueta: 'Tarjeta o Rostro' },
  { valor: 'cardOrFpOrPw', etiqueta: 'Tarjeta o Huella Digital o Contraseña' },
];
/** Modos que dependen solo de la huella: sin sensor dejan al empleado sin cómo autenticarse. */
const SOLO_HUELLA = ['fp', 'fpOrCard', 'fpAndCard'];
const MODO_POR_DEFECTO = 'faceOrFpOrCardOrPw';
/** IP o nombre de equipo (sin esquema, ruta ni puerto). */
const HOST = /^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/;

const malo = (error: string) => new BadRequestException({ error });

export interface ConfiguracionLector {
  conexion: {
    host: string;
    puerto: number;
    https: boolean;
    usuario: string;
    /** Hay una clave guardada (nunca se devuelve la clave). */
    tieneClave: boolean;
    fdidRostro: number;
    modoVerificacion: string;
  };
  /** Modos que se pueden elegir (sin los de solo huella si el equipo no tiene sensor). */
  modos: Array<{ valor: string; etiqueta: string }>;
  soportaHuella: boolean;
  reglas: {
    guardarImagen: boolean;
    minutosIntervalo: number;
    registrarHorasExtra: boolean;
    emailExito: boolean;
    emailFallo: boolean;
  };
  mensajes: { activos: boolean; exito: string; fallo: string; desconocido: string };
  /** Vinculados sin permiso de administrador en el lector (los que borra "Eliminar empleados"). */
  empleadosNoAdmin: number;
}

const esquemaConexion = z.object({
  host: z.string().trim().default(''),
  puerto: z.number().int().min(1, 'Puerto inválido.').max(65535, 'Puerto inválido.').default(80),
  https: z.boolean().default(false),
  usuario: z.string().trim().max(64, 'Usuario demasiado largo.').default(''),
  /** '' conserva la clave guardada. */
  clave: z.string().max(128, 'Clave demasiado larga.').default(''),
  fdidRostro: z.number().int().min(1, 'El FDID debe ser 1 o más.').max(9999).default(1),
  modoVerificacion: z.string().default(MODO_POR_DEFECTO),
});
const esquemaReglas = z.object({
  guardarImagen: z.boolean().default(false),
  minutosIntervalo: z
    .number()
    .int('Los minutos deben ser un número entero.')
    .min(0, 'Los minutos no pueden ser negativos.')
    .max(1440, 'Máximo 1440 minutos (un día).')
    .default(0),
  registrarHorasExtra: z.boolean().default(false),
  emailExito: z.boolean().default(false),
  emailFallo: z.boolean().default(false),
});
const mensaje = (nombre: string) =>
  z
    .string()
    .trim()
    .default('')
    .refine(
      (v) => [...v].length <= 16,
      `El mensaje "${nombre}" no puede tener más de 16 caracteres.`,
    )
    .refine((v) => !/[<>]/.test(v), `El mensaje "${nombre}" no puede llevar < ni >.`);
const esquemaMensajes = z.object({
  activos: z.boolean().default(false),
  exito: mensaje('Autenticación exitosa'),
  fallo: mensaje('Autenticación fallida'),
  desconocido: mensaje('Desconocido'),
});
const esquemaPrueba = z.object({ tipo: z.enum([TEST_PING, TEST_CONEXION]) });

const flag = (v: string | undefined, porDefecto: boolean) =>
  v === undefined || v === '' ? porDefecto : Number(v) !== 0;
const entero = (v: string | undefined, porDefecto: number) => {
  const x = Number.parseInt(v ?? '', 10);
  return Number.isFinite(x) ? x : porDefecto;
};

/**
 * Control de tiempo · Configuración del lector (custom/integrostime/admin/dispositivo.php y
 * dispositivo_ajax.php): conexión, reglas de marcación, mensajes en pantalla y diagnóstico. Solo
 * administradores, como el ERP actual. Las pruebas y los mensajes se encolan para el agente local:
 * nada aquí habla con el lector.
 */
@Injectable()
export class LectorConfigService {
  constructor(
    private readonly repo: LectorRepositorio,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private exigirAdmin(actor: UsuarioAutenticado): void {
    if (!actor.admin) throw new ForbiddenException({ error: 'No autorizado' });
  }

  async configuracion(actor: UsuarioAutenticado): Promise<ConfiguracionLector> {
    this.exigirAdmin(actor);
    const [v, noAdmin] = await Promise.all([
      this.constantes.valores(Object.values(C)),
      this.repo.mapeosNoAdmin(null),
    ]);
    const soportaHuella = flag(v.get(C.huella), true);
    const modos = MODOS_VERIFICACION.filter((m) => soportaHuella || !SOLO_HUELLA.includes(m.valor));
    let modo = v.get(C.modo) || MODO_POR_DEFECTO;
    if (!modos.some((m) => m.valor === modo)) modo = MODO_POR_DEFECTO;
    return {
      conexion: {
        host: v.get(C.host) ?? '',
        puerto: entero(v.get(C.puerto), 80) || 80,
        https: flag(v.get(C.https), false),
        usuario: v.get(C.usuario) || 'admin',
        tieneClave: (v.get(C.clave) ?? '') !== '',
        fdidRostro: entero(v.get(C.fdid), 1) || 1,
        modoVerificacion: modo,
      },
      modos: modos.map((m) => ({ ...m })),
      soportaHuella,
      reglas: {
        guardarImagen: flag(v.get(C.guardarImagen), true),
        minutosIntervalo: Math.max(0, entero(v.get(C.intervalo), 0)),
        registrarHorasExtra: flag(v.get(C.horasExtra), false),
        emailExito: flag(v.get(C.emailExito), false),
        emailFallo: flag(v.get(C.emailFallo), false),
      },
      mensajes: {
        activos: flag(v.get(C.mensajesActivos), false),
        exito: v.get(C.mensajeExito) ?? '',
        fallo: v.get(C.mensajeFallo) ?? '',
        desconocido: v.get(C.mensajeDesconocido) ?? '',
      },
      empleadosNoAdmin: noAdmin.length,
    };
  }

  /** action=guardar: conexión y método de verificación. La clave solo cambia si llega una. */
  async guardarConexion(actor: UsuarioAutenticado, cuerpo: unknown): Promise<{ mensaje: string }> {
    this.exigirAdmin(actor);
    const r = esquemaConexion.safeParse(cuerpo ?? {});
    if (!r.success) throw malo(r.error.issues[0]?.message ?? 'Datos inválidos');
    const d = r.data;
    // Corrige el ERP actual: aceptaba cualquier texto como IP (con http://, espacios o ruta) y el
    // agente fallaba después al conectar.
    if (d.host !== '' && !HOST.test(d.host)) {
      throw malo(
        'La IP o host del lector no es válida (sin http:// ni rutas, solo 192.168.1.100).',
      );
    }
    if (!MODOS_VERIFICACION.some((m) => m.valor === d.modoVerificacion)) {
      throw malo('Método de verificación inválido.');
    }
    const v = await this.constantes.valores([C.huella]);
    if (!flag(v.get(C.huella), true) && SOLO_HUELLA.includes(d.modoVerificacion)) {
      throw malo(
        'Este equipo no tiene sensor de huella: ese modo dejaría a los empleados sin forma de autenticarse.',
      );
    }
    await this.transacciones.ejecutar(async (tx) => {
      const g = (nombre: string, valor: string) =>
        this.constantes.guardar(tx, nombre, valor, actor.entity);
      await g(C.host, d.host);
      await g(C.puerto, String(d.puerto));
      await g(C.usuario, d.usuario || 'admin');
      await g(C.https, d.https ? '1' : '0');
      await g(C.fdid, String(d.fdidRostro));
      await g(C.modo, d.modoVerificacion);
      // Se guarda cifrada (dolcrypt), igual que dolibarr_set_const con un nombre _PASSWORD.
      if (d.clave !== '') await g(C.clave, d.clave);
    });
    return { mensaje: 'Configuración guardada' };
  }

  /** action=guardar_reglas. */
  async guardarReglas(actor: UsuarioAutenticado, cuerpo: unknown): Promise<{ mensaje: string }> {
    this.exigirAdmin(actor);
    const r = esquemaReglas.safeParse(cuerpo ?? {});
    if (!r.success) throw malo(r.error.issues[0]?.message ?? 'Datos inválidos');
    const d = r.data;
    await this.transacciones.ejecutar(async (tx) => {
      const g = (nombre: string, valor: boolean | number) =>
        this.constantes.guardar(tx, nombre, String(Number(valor)), actor.entity);
      await g(C.guardarImagen, d.guardarImagen);
      await g(C.intervalo, d.minutosIntervalo);
      await g(C.horasExtra, d.registrarHorasExtra);
      await g(C.emailExito, d.emailExito);
      await g(C.emailFallo, d.emailFallo);
    });
    return { mensaje: 'Reglas guardadas' };
  }

  /**
   * action=guardar_prompt: encola configurar_prompt para el lector y guarda los textos para que la
   * página los recuerde. Va en una sola transacción (el ERP actual encolaba y guardaba por separado).
   */
  async guardarMensajes(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<{ idComando: number; mensaje: string }> {
    this.exigirAdmin(actor);
    const r = esquemaMensajes.safeParse(cuerpo ?? {});
    if (!r.success) throw malo(r.error.issues[0]?.message ?? 'Datos inválidos');
    const d = r.data;
    const idComando = await this.transacciones.ejecutar(async (tx) => {
      const id = await this.repo.crearComando(tx, {
        tipo: CONFIGURAR_PROMPT,
        idUsuario: actor.id,
        numero: null,
        parametros: {
          enabled: d.activos ? 1 : 0,
          stranger: d.desconocido,
          authenticationSuccess: d.exito,
          authenticationFailed: d.fallo,
        },
        ahora: formatearFechaHora(this.reloj.ahora()),
        actor: actor.id,
      });
      const g = (nombre: string, valor: string) =>
        this.constantes.guardar(tx, nombre, valor, actor.entity);
      await g(C.mensajesActivos, d.activos ? '1' : '0');
      await g(C.mensajeExito, d.exito);
      await g(C.mensajeFallo, d.fallo);
      await g(C.mensajeDesconocido, d.desconocido);
      return id;
    });
    return { idComando, mensaje: `Comando #${idComando} encolado.` };
  }

  /** action=crear: encola "Probar ping" o "Probar comunicación (ISAPI)". */
  async probar(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<{ idComando: number; mensaje: string }> {
    this.exigirAdmin(actor);
    const r = esquemaPrueba.safeParse(cuerpo ?? {});
    if (!r.success) throw malo('Tipo de prueba inválido');
    const idComando = await this.transacciones.ejecutar((tx) =>
      this.repo.crearComando(tx, {
        tipo: r.data.tipo,
        idUsuario: actor.id,
        numero: null,
        parametros: {},
        ahora: formatearFechaHora(this.reloj.ahora()),
        actor: actor.id,
      }),
    );
    return { idComando, mensaje: `Comando #${idComando} encolado.` };
  }
}
