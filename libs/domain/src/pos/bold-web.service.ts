import { createHash } from 'node:crypto';
import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { cifrarDolibarr, descifrarDolibarr } from '@erp/dolibarr';
import { AppConfig, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  type CambioConfiguracionPos,
  ConfiguracionPosWebRepositorio,
} from './configuracion-pos-web.repositorio.js';
import { BoldWebRepositorio, type DatosBold, type FilaBold } from './bold-web.repositorio.js';
import { sinHtml } from './turnos-pos-web.service.js';
import { MODOS_IMPRESION } from './wompi-web.service.js';
import { WompiWebRepositorio } from './wompi-web.repositorio.js';

const ENTIDAD = 1;
const CARD = '/custom/integrospos/admin/bold.php';
const URL_API_BOLD = 'https://integrations.api.bold.co';

export const AMBIENTES_BOLD = {
  pruebas: 'Pruebas (llaves de pruebas)',
  produccion: 'Producción',
} as const;
type Ambiente = keyof typeof AMBIENTES_BOLD;
/** Métodos de pago de la API Datáfono; vacío = el datáfono muestra la pantalla para elegir. */
export const METODOS_PAGO_BOLD: Record<string, string> = {
  '': 'Elegir en el datáfono',
  POS: 'Tarjeta (POS)',
  NEQUI: 'Nequi',
  DAVIPLATA: 'Daviplata',
  PAY_BY_QR_BOLD: 'QR Bold',
  PAY_BY_LINK: 'Link de pago',
};
/** Llaves: columna → cifrada (la identidad del botón va en claro, como en integros). */
const LLAVES = {
  llave_identidad_datafono: true,
  llave_secreta_datafono: true,
  llave_identidad_boton: false,
  llave_secreta_boton: true,
  llave_identidad_pagos: true,
  llave_secreta_pagos: true,
} as const;
type Llave = keyof typeof LLAVES;
const CAMPO_LLAVE: Record<Llave, string> = {
  llave_identidad_datafono: 'identidadDatafono',
  llave_secreta_datafono: 'secretaDatafono',
  llave_identidad_boton: 'identidadBoton',
  llave_secreta_boton: 'secretaBoton',
  llave_identidad_pagos: 'identidadPagos',
  llave_secreta_pagos: 'secretaPagos',
};
const ENTEROS = {
  impresion_tamano_qr: { etiqueta: 'Tamaño del QR impreso', defecto: 3, min: 3, max: 8 },
  impresion_lineas_arriba: { etiqueta: 'Líneas en blanco arriba', defecto: 3, min: 0, max: 10 },
  impresion_lineas_final: { etiqueta: 'Líneas en blanco al final', defecto: 3, min: 0, max: 10 },
} as const;
/** Métodos de pago Bold (cuentas bancarias del POS, cada una en su categoría bajo POS). */
export const METODOS_BOLD = ['BOLD_QR', 'BOLD_TARJETA'];
/** Correo como lo acepta isValidEmail de Dolibarr (filter_var FILTER_VALIDATE_EMAIL, simplificado). */
const CORREO =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export interface ConfiguracionBoldWeb {
  sucursal: number;
  existe: boolean;
  ambiente: string;
  /** La llave de identidad del botón (va en claro); las demás solo si están guardadas. */
  identidadBoton: string;
  guardadas: Record<Exclude<Llave, 'llave_identidad_boton'>, boolean>;
  user_email: string;
  terminal_model: string;
  terminal_serial: string;
  metodo_pago: string;
  impresion_modo: string;
  impresion_tamano_qr: number;
  impresion_lineas_arriba: number;
  impresion_lineas_final: number;
  impresion_mostrar_cliente: boolean;
  impresion_mostrar_total: boolean;
  impresion_texto_pie: string;
  activo: boolean;
}
export interface PantallaBold {
  sucursalesActivas: boolean;
  sucursales: Array<{
    id: number;
    nombre: string;
    ambiente: string | null;
    datafono: string;
    activo: boolean;
  }>;
  configuracion: ConfiguracionBoldWeb;
  metodos: Array<{
    ref: string;
    nombre: string;
    categorias: string;
    medioPagoDian: string | null;
    cuentaContable: string;
    cerrada: boolean;
  }>;
  faltantes: string[];
  nombreEmpresa: string;
}

const texto = z
  .union([z.string(), z.number()])
  .nullish()
  .transform((v) => String(v ?? ''));
const esquema = z.object({
  sucursal: z.coerce.number().int().optional(),
  ambiente: texto,
  activo: z.boolean().optional().default(false),
  metodo_pago: texto,
  user_email: texto,
  terminal_model: texto,
  terminal_serial: texto,
  identidadDatafono: texto,
  secretaDatafono: texto,
  identidadBoton: texto,
  secretaBoton: texto,
  identidadPagos: texto,
  secretaPagos: texto,
  quitarDatafono: z.boolean().optional().default(false),
  quitarBoton: z.boolean().optional().default(false),
  quitarPagos: z.boolean().optional().default(false),
  impresion_modo: texto,
  impresion_tamano_qr: texto,
  impresion_lineas_arriba: texto,
  impresion_lineas_final: texto,
  impresion_mostrar_cliente: z.boolean().optional().default(false),
  impresion_mostrar_total: z.boolean().optional().default(false),
  impresion_texto_pie: texto,
});

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');
const opcional = (v: string) => (v === '' ? null : v);

/**
 * Bold del POS (custom/integrospos/admin/bold.php): llaves del API Datáfono, del Botón / Link de pagos
 * y del API Pagos en línea (cifradas con dolEncrypt salvo la identidad del botón; vacías = se
 * conservan; "quitar" las borra), ambiente, correo del usuario Bold, datáfono (modelo y serial,
 * consultables en la API de Bold), método de pago predeterminado e impresión de la tirilla del QR,
 * global o por sucursal. Solo administradores; auditoría config_pos (pestaña bold).
 *
 * Corrige integrospos: una llave secreta que no se cambia ya no se vuelve a cifrar en cada guardado.
 * Pendiente: "Registrar métodos de pago Bold" (crea cuentas bancarias y categorías con las clases de
 * Dolibarr) sigue en el ERP actual; la pantalla avisa si faltan.
 */
@Injectable()
export class BoldWebService {
  private readonly logger = new Logger(BoldWebService.name);

  constructor(
    private readonly repositorio: BoldWebRepositorio,
    private readonly comun: WompiWebRepositorio,
    private readonly auditoria: ConfiguracionPosWebRepositorio,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly config: AppConfig,
    private readonly reloj: Reloj,
  ) {}

  private exigirAdmin(actor: UsuarioAutenticado): void {
    if (!actor.admin)
      throw new ForbiddenException({ error: 'Solo un administrador configura Bold.' });
  }

  private descifrar(v: string | null): string {
    return v ? (descifrarDolibarr(v, this.config.dolibarrInstanceKey) ?? '') : '';
  }

  private async contexto(sucursal: number | undefined) {
    const v = await this.constantes.valores([
      'SUCURSALES',
      'MAIN_MODULE_STOCK',
      'MAIN_INFO_SOCIETE_NOM',
    ]);
    const activo = (k: string) => !['', '0'].includes((v.get(k) ?? '').trim());
    const sucursalesActivas = activo('SUCURSALES') && activo('MAIN_MODULE_STOCK');
    const sucursales = sucursalesActivas ? await this.comun.sucursales(ENTIDAD) : [];
    let elegida = 0;
    if (sucursalesActivas) {
      elegida = sucursales.some((x) => x.id === sucursal)
        ? (sucursal ?? 0)
        : (sucursales[0]?.id ?? 0);
    }
    return {
      sucursalesActivas,
      sucursales,
      elegida,
      empresa: v.get('MAIN_INFO_SOCIETE_NOM') ?? '',
    };
  }

  async pantalla(actor: UsuarioAutenticado, sucursal?: number): Promise<PantallaBold> {
    this.exigirAdmin(actor);
    const c = await this.contexto(sucursal);
    const filas = await this.repositorio.todas(ENTIDAD);
    const de = (id: number) => filas.find((b) => b.fk_sucursal === id) ?? null;
    const b = de(c.elegida);
    const registrados = await this.comun.metodosRegistrados(ENTIDAD, METODOS_BOLD, 'BOLD');
    return {
      sucursalesActivas: c.sucursalesActivas,
      sucursales: c.sucursales.map((x) => {
        const f = de(x.id);
        return {
          id: x.id,
          nombre: x.nombre,
          ambiente: f ? (AMBIENTES_BOLD[f.ambiente as Ambiente] ?? f.ambiente) : null,
          datafono: f?.terminal_serial
            ? `${f.terminal_model ?? ''} ${f.terminal_serial}`.trim()
            : '',
          activo: f?.activo === 1,
        };
      }),
      configuracion: {
        sucursal: c.elegida,
        existe: b !== null,
        ambiente: b?.ambiente ?? 'pruebas',
        identidadBoton: b?.llave_identidad_boton ?? '',
        guardadas: {
          llave_identidad_datafono: !!b?.llave_identidad_datafono,
          llave_secreta_datafono: !!b?.llave_secreta_datafono,
          llave_secreta_boton: !!b?.llave_secreta_boton,
          llave_identidad_pagos: !!b?.llave_identidad_pagos,
          llave_secreta_pagos: !!b?.llave_secreta_pagos,
        },
        user_email: b?.user_email ?? '',
        terminal_model: b?.terminal_model ?? '',
        terminal_serial: b?.terminal_serial ?? '',
        metodo_pago: b?.metodo_pago ?? '',
        impresion_modo: b?.impresion_modo ?? 'BOTON',
        impresion_tamano_qr: b?.impresion_tamano_qr ?? 3,
        impresion_lineas_arriba: b?.impresion_lineas_arriba ?? 3,
        impresion_lineas_final: b?.impresion_lineas_final ?? 3,
        impresion_mostrar_cliente: (b?.impresion_mostrar_cliente ?? 1) === 1,
        impresion_mostrar_total: (b?.impresion_mostrar_total ?? 1) === 1,
        impresion_texto_pie: b?.impresion_texto_pie ?? '',
        activo: b?.activo === 1,
      },
      metodos: registrados.map(({ id: _id, ...m }) => m),
      faltantes: METODOS_BOLD.filter((r) => !registrados.some((m) => m.ref === r)),
      nombreEmpresa: c.empresa,
    };
  }

  async guardar(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<PantallaBold & { avisos: string[] }> {
    this.exigirAdmin(actor);
    const p = esquema.safeParse(cuerpo ?? {});
    if (!p.success) throw new BadRequestException({ error: 'Datos de Bold incompletos.' });
    const b = p.data;
    const c = await this.contexto(b.sucursal);
    const ambiente: Ambiente = b.ambiente in AMBIENTES_BOLD ? (b.ambiente as Ambiente) : 'pruebas';
    const metodo = b.metodo_pago in METODOS_PAGO_BOLD ? b.metodo_pago : '';
    const email = sinHtml(b.user_email);
    const modelo = sinHtml(b.terminal_model);
    const serial = sinHtml(b.terminal_serial);
    const errores: string[] = [];
    const enteros = {} as Record<keyof typeof ENTEROS, number>;
    for (const [col, def] of Object.entries(ENTEROS) as Array<
      [keyof typeof ENTEROS, (typeof ENTEROS)[keyof typeof ENTEROS]]
    >) {
      const v = b[col].trim() === '' ? String(def.defecto) : b[col].trim();
      if (!/^\d+$/.test(v) || Number(v) < def.min || Number(v) > def.max) {
        errores.push(`${def.etiqueta} debe ser un número entre ${def.min} y ${def.max}.`);
      }
      enteros[col] = Number.parseInt(v, 10) || 0;
    }
    const impresionModo = b.impresion_modo in MODOS_IMPRESION ? b.impresion_modo : 'BOTON';
    const pie = [...sinHtml(b.impresion_texto_pie)].slice(0, 255).join('');
    if (email !== '' && !CORREO.test(email))
      errores.push('El correo del usuario Bold no es válido.');
    const ahora = formatearFechaHora(this.reloj.ahora());

    await this.transacciones.ejecutar(async (tx) => {
      const actual = await this.repositorio.deSucursal(tx, ENTIDAD, c.elegida);
      // Llaves finales: lo enviado o, en las cifradas vacías, lo guardado.
      const enviados = {} as Record<Llave, string>;
      const finales = {} as Record<Llave, string>;
      for (const k of Object.keys(LLAVES) as Llave[]) {
        const v = String(b[CAMPO_LLAVE[k] as keyof typeof b] ?? '');
        enviados[k] = LLAVES[k] ? v.trim() : sinHtml(v);
        finales[k] =
          LLAVES[k] && enviados[k] === '' ? this.descifrar(actual?.[k] ?? null) : enviados[k];
      }
      const quitar = (ks: Llave[]) => ks.forEach((k) => ((finales[k] = ''), (enviados[k] = '')));
      if (b.quitarDatafono) quitar(['llave_identidad_datafono', 'llave_secreta_datafono']);
      if (b.quitarPagos) quitar(['llave_identidad_pagos', 'llave_secreta_pagos']);
      if (b.quitarBoton) quitar(['llave_identidad_boton', 'llave_secreta_boton']);
      if (b.activo) {
        const conDatafono = finales.llave_identidad_datafono !== '';
        const conBoton = finales.llave_identidad_boton !== '';
        const conPagos = finales.llave_identidad_pagos !== '';
        const prod = ambiente === 'produccion';
        if (!conDatafono && !conBoton && !conPagos) {
          errores.push(
            'Para activar Bold hay que configurar las llaves del API Datáfono, las del Botón / Link de pagos o las del API Pagos en línea.',
          );
        }
        if (conPagos && finales.llave_secreta_pagos === '' && prod) {
          errores.push('En producción hace falta la llave secreta del API Pagos en línea.');
        }
        if (conDatafono) {
          if (email === '')
            errores.push(
              'El API Datáfono necesita el correo del usuario Bold que cobra (user_email).',
            );
          if (modelo === '' || serial === '') {
            errores.push(
              'El API Datáfono necesita el modelo y el serial del datáfono (botón "Consultar datáfonos").',
            );
          }
          if (finales.llave_secreta_datafono === '' && prod) {
            errores.push(
              'En producción hace falta la llave secreta del API Datáfono (valida las notificaciones de Bold).',
            );
          }
        }
        if (conBoton && finales.llave_secreta_boton === '' && prod) {
          errores.push('En producción hace falta la llave secreta del Botón / Link de pagos.');
        }
      }
      if (errores.length > 0) throw new BadRequestException({ error: errores.join(' '), errores });
      const guardado = (k: Llave): string | null => {
        if (!LLAVES[k]) return opcional(finales[k]);
        if (finales[k] === '') return null;
        // Sin cambio: se conserva el texto cifrado (integros lo volvía a cifrar en cada guardado).
        if (enviados[k] === '' && actual?.[k]) return actual[k];
        return cifrarDolibarr(finales[k], this.config.dolibarrInstanceKey);
      };
      const datos: DatosBold = {
        ambiente,
        llave_identidad_datafono: guardado('llave_identidad_datafono'),
        llave_secreta_datafono: guardado('llave_secreta_datafono'),
        llave_identidad_boton: guardado('llave_identidad_boton'),
        llave_secreta_boton: guardado('llave_secreta_boton'),
        llave_identidad_pagos: guardado('llave_identidad_pagos'),
        llave_secreta_pagos: guardado('llave_secreta_pagos'),
        user_email: opcional(email),
        terminal_model: opcional(modelo),
        terminal_serial: opcional(serial),
        metodo_pago: metodo,
        impresion_modo: impresionModo,
        ...enteros,
        impresion_mostrar_cliente: b.impresion_mostrar_cliente ? 1 : 0,
        impresion_mostrar_total: b.impresion_mostrar_total ? 1 : 0,
        impresion_texto_pie: pie,
        activo: b.activo ? 1 : 0,
      };
      await this.repositorio.guardar(tx, {
        entidad: ENTIDAD,
        sucursal: c.elegida,
        rowid: actual?.rowid ?? null,
        datos,
        idUsuario: actor.id,
      });
      await this.auditar(
        tx,
        actor,
        ahora,
        actual,
        await this.repositorio.deSucursal(tx, ENTIDAD, c.elegida),
      );
    });
    const pantalla = await this.pantalla(actor, c.elegida);
    const avisos =
      b.activo && pantalla.faltantes.length > 0
        ? [
            `Faltan los métodos de pago Bold en caja (${pantalla.faltantes.join(', ')}): regístrelos en el ERP actual (Bold → Registrar métodos de pago Bold).`,
          ]
        : [];
    return { ...pantalla, avisos };
  }

  /**
   * Datáfonos vinculados y métodos de pago de la cuenta (API Datáfono de Bold) con la llave escrita o,
   * si viene vacía, la guardada. La llamada externa va fuera de cualquier transacción.
   */
  async datafonos(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<{ terminales: unknown[]; metodos: unknown[] }> {
    this.exigirAdmin(actor);
    const p = z
      .object({ sucursal: z.coerce.number().int().optional(), llave: texto })
      .safeParse(cuerpo ?? {});
    if (!p.success) throw new BadRequestException({ error: 'Datos incompletos.' });
    let llave = p.data.llave.trim();
    if (llave === '') {
      const c = await this.contexto(p.data.sucursal);
      llave = this.descifrar(
        (await this.repositorio.leer(ENTIDAD, c.elegida))?.llave_identidad_datafono ?? null,
      );
    }
    if (llave === '') {
      throw new BadRequestException({
        error: 'Escriba o guarde primero la llave de identidad del API Datáfono.',
      });
    }
    const consultar = async (
      ruta: string,
    ): Promise<{ codigo: number; cuerpo: unknown; error: string }> => {
      try {
        const r = await fetch(`${URL_API_BOLD}${ruta}`, {
          headers: { Authorization: `x-api-key ${llave}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(15_000),
        });
        const t = await r.text();
        let cuerpo: unknown = null;
        try {
          cuerpo = JSON.parse(t);
        } catch {
          cuerpo = null;
        }
        return { codigo: r.status, cuerpo, error: '' };
      } catch (e) {
        return { codigo: 0, cuerpo: null, error: (e as Error).message };
      }
    };
    const t = await consultar('/payments/binded-terminals');
    if (t.codigo !== 200) {
      this.logger.warn(`Bold binded-terminals respondió ${t.codigo || 'sin conexión'}`);
      const errs = (t.cuerpo as { errors?: unknown } | null)?.errors;
      throw new BadRequestException({
        error:
          `Bold respondió ${t.codigo || 'sin conexión'}${t.error ? ` (${t.error})` : ''}` +
          `${errs ? `: ${JSON.stringify(errs)}` : ''}` +
          `${t.codigo === 401 || t.codigo === 403 ? ' (llave no autorizada)' : ''}` +
          '. Revise la llave y que las Conexiones API estén habilitadas en Bold.',
      });
    }
    const m = await consultar('/payments/payment-methods');
    const lista = (v: unknown): unknown[] => {
      const x = (v as { payload?: unknown } | null)?.payload ?? v;
      return Array.isArray(x) ? x : x && typeof x === 'object' ? Object.values(x) : [];
    };
    return { terminales: lista(t.cuerpo), metodos: lista(m.cuerpo) };
  }

  /** Campos de la foto de integros (sección Bold). */
  private foto(o: FilaBold): Array<{ campo: string; etiqueta: string; valor: string }> {
    const pre = `Bold${o.fk_sucursal > 0 ? ` (${o.sucursal_ref || `#${o.fk_sucursal}`})` : ''} - `;
    const k = `bold_${o.fk_sucursal}_`;
    const huella = (v: string | null) =>
      !v ? '(vacía)' : `guardada ·${sha256(this.descifrar(v)).slice(0, 8)}`;
    const sn = (v: number) => (v ? 'Sí' : 'No');
    const f: Array<[string, string, string | number]> = [
      ['ambiente', 'Ambiente', o.ambiente === 'produccion' ? 'Producción' : 'Pruebas'],
      [
        'llave_identidad_datafono',
        'API Datáfono: llave de identidad',
        huella(o.llave_identidad_datafono),
      ],
      ['llave_secreta_datafono', 'API Datáfono: llave secreta', huella(o.llave_secreta_datafono)],
      ['llave_secreta_boton', 'Botón / Link: llave secreta', huella(o.llave_secreta_boton)],
      [
        'llave_identidad_pagos',
        'API Pagos en línea: llave de identidad',
        huella(o.llave_identidad_pagos),
      ],
      ['llave_secreta_pagos', 'API Pagos en línea: llave secreta', huella(o.llave_secreta_pagos)],
      ['llave_identidad_boton', 'Botón / Link: llave de identidad', o.llave_identidad_boton ?? ''],
      ['user_email', 'Correo del usuario Bold', o.user_email ?? ''],
      ['terminal', 'Datáfono', `${o.terminal_model ?? ''} ${o.terminal_serial ?? ''}`.trim()],
      [
        'metodo_pago',
        'Método de pago predeterminado',
        METODOS_PAGO_BOLD[o.metodo_pago] ?? o.metodo_pago,
      ],
      [
        'impresion_modo',
        'Impresión de la tirilla',
        MODOS_IMPRESION[o.impresion_modo as keyof typeof MODOS_IMPRESION] ?? o.impresion_modo,
      ],
      ['impresion_tamano_qr', 'Impresión: tamaño del QR', o.impresion_tamano_qr],
      ['impresion_lineas_arriba', 'Impresión: líneas arriba', o.impresion_lineas_arriba],
      ['impresion_lineas_final', 'Impresión: líneas al final', o.impresion_lineas_final],
      [
        'impresion_mostrar_cliente',
        'Impresión: mostrar el cliente',
        sn(o.impresion_mostrar_cliente),
      ],
      ['impresion_mostrar_total', 'Impresión: mostrar el total', sn(o.impresion_mostrar_total)],
      ['impresion_texto_pie', 'Impresión: texto al pie', o.impresion_texto_pie ?? ''],
      ['activo', 'Activo', sn(o.activo)],
    ];
    return f.map(([c, e, v]) => ({ campo: k + c, etiqueta: pre + e, valor: String(v).trim() }));
  }

  private async auditar(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    ahora: string,
    antes: FilaBold | null,
    despues: FilaBold | null,
  ): Promise<void> {
    const fa = new Map((antes ? this.foto(antes) : []).map((x) => [x.campo, x]));
    const cambios: CambioConfiguracionPos[] = [];
    for (const d of despues ? this.foto(despues) : []) {
      const a = fa.get(d.campo)?.valor ?? '';
      if (a === d.valor || (['', '0'].includes(a) && ['', '0'].includes(d.valor))) continue;
      cambios.push({ campo: d.campo, etiqueta: d.etiqueta, antes: a, despues: d.valor });
    }
    if (cambios.length === 0) return;
    await this.auditoria.registrarAuditoria(tx, {
      entidad: ENTIDAD,
      idUsuario: actor.id,
      ahora,
      cambios,
      card: CARD,
    });
  }
}
