import { createHash } from 'node:crypto';
import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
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
import { mimeImagen } from './imagenes-pos-web.service.js';
import { sinHtml } from './turnos-pos-web.service.js';
import { type DatosWompi, type FilaWompi, WompiWebRepositorio } from './wompi-web.repositorio.js';

const ENTIDAD = 1;
const CARD = '/custom/integrospos/admin/wompi.php';
const MAX_BYTES_QR = 1024 * 1024;

export const AMBIENTES_WOMPI = { sandbox: 'Sandbox (pruebas)', produccion: 'Producción' } as const;
type Ambiente = keyof typeof AMBIENTES_WOMPI;
type Llave = 'llave_publica' | 'llave_privada' | 'secreto_eventos' | 'secreto_integridad';
const SECRETOS = ['llave_privada', 'secreto_eventos', 'secreto_integridad'] as const;
/** Prefijos de Wompi por ambiente (avisa si una llave es del ambiente equivocado). */
const PREFIJOS: Record<Llave, Record<Ambiente, string>> = {
  llave_publica: { sandbox: 'pub_test_', produccion: 'pub_prod_' },
  llave_privada: { sandbox: 'prv_test_', produccion: 'prv_prod_' },
  secreto_eventos: { sandbox: 'test_events_', produccion: 'prod_events_' },
  secreto_integridad: { sandbox: 'test_integrity_', produccion: 'prod_integrity_' },
};
const ETIQUETAS: Record<Llave, string> = {
  llave_publica: 'Llave pública',
  llave_privada: 'Llave privada',
  secreto_eventos: 'Secreto de eventos',
  secreto_integridad: 'Secreto de integridad',
};
export const MODOS_QR = {
  DINAMICO: 'Dinámico (un QR por cobro)',
  FIJO: 'Fijo (QR estático del comercio)',
};
export const MODOS_IMPRESION = { NO: 'No imprimir', BOTON: 'Con botón', AUTO: 'Automática' };
/** Campos enteros del QR y la impresión: etiqueta, defecto y rango (camposQr de wompi.php). */
const ENTEROS = {
  tolerancia_qr_fijo: {
    etiqueta: 'Tolerancia del QR fijo (pesos)',
    defecto: 2,
    min: 0,
    max: 1_000_000,
  },
  impresion_tamano_qr: { etiqueta: 'Tamaño del QR impreso', defecto: 3, min: 3, max: 8 },
  impresion_lineas_arriba: { etiqueta: 'Líneas en blanco arriba', defecto: 3, min: 0, max: 10 },
  impresion_lineas_final: { etiqueta: 'Líneas en blanco al final', defecto: 3, min: 0, max: 10 },
} as const;
/** Métodos de pago Wompi (cuentas bancarias del POS en la categoría WOMPI). */
export const METODOS_WOMPI = ['WOMPI_QR', 'WOMPI_NEQUI', 'WOMPI_TARJ'];

/** Configuración para la pantalla: nunca devuelve los secretos, solo si están guardados. */
export interface ConfiguracionWompiWeb {
  sucursal: number;
  existe: boolean;
  ambiente: string;
  llavePublica: string;
  guardadas: Record<(typeof SECRETOS)[number], boolean>;
  activo: boolean;
  modo_qr: string;
  /** Imagen (data URI) o texto del QR fijo. */
  qrFijo: string;
  tolerancia_qr_fijo: number;
  impresion_modo: string;
  impresion_tamano_qr: number;
  impresion_lineas_arriba: number;
  impresion_lineas_final: number;
  impresion_mostrar_cliente: boolean;
  impresion_mostrar_total: boolean;
  impresion_texto_pie: string;
}

export interface PantallaWompi {
  sucursalesActivas: boolean;
  sucursales: Array<{
    id: number;
    nombre: string;
    ambiente: string | null;
    completas: boolean;
    activo: boolean;
  }>;
  configuracion: ConfiguracionWompiWeb;
  metodos: Array<{
    ref: string;
    nombre: string;
    categorias: string;
    medioPagoDian: string | null;
    cuentaContable: string;
    cerrada: boolean;
  }>;
  /** Métodos que faltan o no están en la categoría WOMPI (se registran en el ERP actual). */
  faltantes: string[];
  sinCategoria: string[];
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
  llavePublica: texto,
  llavePrivada: texto,
  secretoEventos: texto,
  secretoIntegridad: texto,
  modo_qr: texto,
  tolerancia_qr_fijo: texto,
  impresion_modo: texto,
  impresion_tamano_qr: texto,
  impresion_lineas_arriba: texto,
  impresion_lineas_final: texto,
  impresion_mostrar_cliente: z.boolean().optional().default(false),
  impresion_mostrar_total: z.boolean().optional().default(false),
  impresion_texto_pie: texto,
  qrFijoTexto: texto,
  qrFijoQuitar: z.boolean().optional().default(false),
});

const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

/**
 * Wompi / NEQUI del POS (custom/integrospos/admin/wompi.php): llaves y secretos (cifrados con
 * dolEncrypt; vacío = se conserva), ambiente, activo, modo del QR (dinámico o fijo, con la imagen o el
 * texto del QR estático) e impresión de la tirilla, global o por sucursal (SUCURSALES y stock). Solo
 * administradores; auditoría config_pos (pestaña wompi). El POS la toma al arrancar (wompiConfig).
 *
 * Corrige integrospos:
 *  - La imagen del QR fijo se aceptaba por el tipo que declara el navegador (mime_content_type del
 *    temporal): ahora se verifica su contenido (PNG, JPG, GIF o WebP).
 *  - Un secreto que no se cambia ya no se vuelve a cifrar en cada guardado (el texto cifrado cambiaba
 *    siempre aunque el valor fuera el mismo).
 * Pendiente: "Registrar métodos de pago Wompi" (crea las cuentas bancarias y categorías con las clases
 * de Dolibarr) sigue en el ERP actual; si faltan, la pantalla lo avisa.
 */
@Injectable()
export class WompiWebService {
  constructor(
    private readonly repositorio: WompiWebRepositorio,
    private readonly auditoria: ConfiguracionPosWebRepositorio,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly config: AppConfig,
    private readonly reloj: Reloj,
  ) {}

  private exigirAdmin(actor: UsuarioAutenticado): void {
    if (!actor.admin) {
      throw new ForbiddenException({ error: 'Solo un administrador configura Wompi.' });
    }
  }

  private descifrar(v: string | null): string {
    return v ? (descifrarDolibarr(v, this.config.dolibarrInstanceKey) ?? '') : '';
  }

  /** SUCURSALES con stock activo; la sucursal pedida o la primera (0 = global). */
  private async contexto(sucursal: number | undefined) {
    const v = await this.constantes.valores([
      'SUCURSALES',
      'MAIN_MODULE_STOCK',
      'MAIN_INFO_SOCIETE_NOM',
    ]);
    const activo = (k: string) => !['', '0'].includes((v.get(k) ?? '').trim());
    const sucursalesActivas = activo('SUCURSALES') && activo('MAIN_MODULE_STOCK');
    const sucursales = sucursalesActivas ? await this.repositorio.sucursales(ENTIDAD) : [];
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

  async pantalla(actor: UsuarioAutenticado, sucursal?: number): Promise<PantallaWompi> {
    this.exigirAdmin(actor);
    const c = await this.contexto(sucursal);
    const filas = await this.repositorio.todas(ENTIDAD);
    const de = (id: number) => filas.find((w) => w.fk_sucursal === id) ?? null;
    const w = de(c.elegida);
    const registrados = await this.repositorio.metodosRegistrados(ENTIDAD, METODOS_WOMPI);
    return {
      sucursalesActivas: c.sucursalesActivas,
      sucursales: c.sucursales.map((x) => {
        const f = de(x.id);
        return {
          id: x.id,
          nombre: x.nombre,
          ambiente: f ? (AMBIENTES_WOMPI[f.ambiente as Ambiente] ?? f.ambiente) : null,
          completas: !!(
            f?.llave_publica &&
            f.llave_privada &&
            f.secreto_eventos &&
            f.secreto_integridad
          ),
          activo: f?.activo === 1,
        };
      }),
      configuracion: {
        sucursal: c.elegida,
        existe: w !== null,
        ambiente: w?.ambiente ?? 'sandbox',
        llavePublica: w?.llave_publica ?? '',
        guardadas: {
          llave_privada: !!w?.llave_privada,
          secreto_eventos: !!w?.secreto_eventos,
          secreto_integridad: !!w?.secreto_integridad,
        },
        activo: w?.activo === 1,
        modo_qr: w?.modo_qr ?? 'DINAMICO',
        qrFijo: w?.qr_fijo ?? '',
        tolerancia_qr_fijo: w?.tolerancia_qr_fijo ?? ENTEROS.tolerancia_qr_fijo.defecto,
        impresion_modo: w?.impresion_modo ?? 'BOTON',
        impresion_tamano_qr: w?.impresion_tamano_qr ?? ENTEROS.impresion_tamano_qr.defecto,
        impresion_lineas_arriba:
          w?.impresion_lineas_arriba ?? ENTEROS.impresion_lineas_arriba.defecto,
        impresion_lineas_final: w?.impresion_lineas_final ?? ENTEROS.impresion_lineas_final.defecto,
        impresion_mostrar_cliente: (w?.impresion_mostrar_cliente ?? 1) === 1,
        impresion_mostrar_total: (w?.impresion_mostrar_total ?? 1) === 1,
        impresion_texto_pie: w?.impresion_texto_pie ?? '',
      },
      metodos: registrados.map(({ id: _id, ...m }) => m),
      faltantes: METODOS_WOMPI.filter((r) => !registrados.some((m) => m.ref === r)),
      sinCategoria: METODOS_WOMPI.filter((r) => {
        const m = registrados.find((x) => x.ref === r);
        return (
          m !== undefined &&
          !m.categorias
            .split(',')
            .map((x) => x.trim())
            .includes('WOMPI')
        );
      }),
      nombreEmpresa: c.empresa,
    };
  }

  async guardar(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
    imagen?: { buffer: Buffer; size: number },
  ): Promise<PantallaWompi & { avisos: string[] }> {
    this.exigirAdmin(actor);
    const p = esquema.safeParse(cuerpo ?? {});
    if (!p.success) throw new BadRequestException({ error: 'Datos de Wompi incompletos.' });
    const b = p.data;
    const c = await this.contexto(b.sucursal);
    const ambiente: Ambiente = b.ambiente in AMBIENTES_WOMPI ? (b.ambiente as Ambiente) : 'sandbox';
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
    const modoQr = b.modo_qr in MODOS_QR ? b.modo_qr : 'DINAMICO';
    const impresionModo = b.impresion_modo in MODOS_IMPRESION ? b.impresion_modo : 'BOTON';
    const pie = [...sinHtml(b.impresion_texto_pie)].slice(0, 255).join('');
    const ahora = formatearFechaHora(this.reloj.ahora());

    const resultado = await this.transacciones.ejecutar(async (tx) => {
      const actual = await this.repositorio.deSucursal(tx, ENTIDAD, c.elegida);
      // QR fijo: imagen (data URI) o texto; sin nada enviado se conserva el guardado.
      let qrFijo = actual?.qr_fijo ?? '';
      if (b.qrFijoQuitar) qrFijo = '';
      if (b.qrFijoTexto.trim() !== '') qrFijo = b.qrFijoTexto.trim();
      if (imagen && imagen.size > 0) {
        const mime = mimeImagen(imagen.buffer);
        if (!mime) errores.push('La imagen del QR fijo debe ser PNG, JPG, GIF o WEBP.');
        else if (imagen.size > MAX_BYTES_QR)
          errores.push('La imagen del QR fijo no puede pasar de 1 MB.');
        else qrFijo = `data:${mime};base64,${imagen.buffer.toString('base64')}`;
      }
      if (modoQr === 'FIJO' && qrFijo === '') {
        errores.push(
          'Con el modo del QR Fijo hay que cargar la imagen o el texto del QR estático del comercio.',
        );
      }
      // Llaves: lo enviado o, en los secretos vacíos, lo guardado.
      const enviados: Record<Llave, string> = {
        llave_publica: sinHtml(b.llavePublica),
        llave_privada: b.llavePrivada.trim(),
        secreto_eventos: b.secretoEventos.trim(),
        secreto_integridad: b.secretoIntegridad.trim(),
      };
      const finales = { ...enviados };
      for (const k of SECRETOS) {
        if (finales[k] === '') finales[k] = this.descifrar(actual?.[k] ?? null);
      }
      for (const k of Object.keys(finales) as Llave[]) {
        if (finales[k] === '') {
          if (b.activo) errores.push(`${ETIQUETAS[k]} es obligatoria para activar Wompi / NEQUI.`);
          continue;
        }
        if (!finales[k].startsWith(PREFIJOS[k][ambiente])) {
          errores.push(
            `${ETIQUETAS[k]} no corresponde al ambiente ${AMBIENTES_WOMPI[ambiente]} (debe empezar por ${PREFIJOS[k][ambiente]}).`,
          );
        }
      }
      if (errores.length > 0) throw new BadRequestException({ error: errores.join(' '), errores });
      const secreto = (k: (typeof SECRETOS)[number]) =>
        enviados[k] === '' && actual?.[k]
          ? actual[k] // sin cambio: se conserva el texto cifrado
          : finales[k] === ''
            ? null
            : cifrarDolibarr(finales[k], this.config.dolibarrInstanceKey);
      const datos: DatosWompi = {
        ambiente,
        llave_publica: finales.llave_publica === '' ? null : finales.llave_publica,
        llave_privada: secreto('llave_privada'),
        secreto_eventos: secreto('secreto_eventos'),
        secreto_integridad: secreto('secreto_integridad'),
        activo: b.activo ? 1 : 0,
        modo_qr: modoQr,
        qr_fijo: qrFijo === '' ? null : qrFijo,
        ...enteros,
        impresion_modo: impresionModo,
        impresion_mostrar_cliente: b.impresion_mostrar_cliente ? 1 : 0,
        impresion_mostrar_total: b.impresion_mostrar_total ? 1 : 0,
        impresion_texto_pie: pie,
      };
      await this.repositorio.guardar(tx, {
        entidad: ENTIDAD,
        sucursal: c.elegida,
        rowid: actual?.rowid ?? null,
        datos,
        idUsuario: actor.id,
      });
      const despues = await this.repositorio.deSucursal(tx, ENTIDAD, c.elegida);
      await this.auditar(tx, actor, ahora, actual, despues);
      return datos;
    });
    const pantalla = await this.pantalla(actor, c.elegida);
    const avisos: string[] = [];
    if (
      resultado.activo === 1 &&
      (pantalla.faltantes.length > 0 || pantalla.sinCategoria.length > 0)
    ) {
      avisos.push(
        `Faltan los métodos de pago Wompi en caja (${[...pantalla.faltantes, ...pantalla.sinCategoria].join(', ')}): regístrelos en el ERP actual (Wompi / NEQUI → Registrar métodos de pago Wompi).`,
      );
    }
    return { ...pantalla, avisos };
  }

  /** Campos de la foto de integros (integrosConfigPosTabsFoto, sección Wompi) de una configuración. */
  private foto(w: FilaWompi): Array<{ campo: string; etiqueta: string; valor: string }> {
    const pre = `Wompi / NEQUI${w.fk_sucursal > 0 ? ` (${w.sucursal_ref || `#${w.fk_sucursal}`})` : ''} - `;
    const k = `wompi_${w.fk_sucursal}_`;
    const sn = (v: number) => (v ? 'Sí' : 'No');
    const huella = (v: string | null) =>
      !v ? '(vacía)' : `guardada ·${sha256(this.descifrar(v)).slice(0, 8)}`;
    const qr = w.qr_fijo ?? '';
    const f: Array<[string, string, string | number]> = [
      ['ambiente', 'Ambiente', w.ambiente === 'produccion' ? 'Producción' : 'Sandbox'],
      ['llave_publica', 'Llave pública', w.llave_publica ?? ''],
      ['llave_privada', 'Llave privada', huella(w.llave_privada)],
      ['secreto_eventos', 'Secreto de eventos', huella(w.secreto_eventos)],
      ['secreto_integridad', 'Secreto de integridad', huella(w.secreto_integridad)],
      ['activo', 'Activo', sn(w.activo)],
      ['modo_qr', 'Modo del QR', w.modo_qr === 'FIJO' ? 'Fijo' : 'Dinámico'],
      [
        'qr_fijo',
        'QR fijo',
        qr === ''
          ? '(vacío)'
          : qr.startsWith('data:image/')
            ? `imagen ·${sha256(qr).slice(0, 8)}`
            : qr,
      ],
      ['tolerancia_qr_fijo', 'Tolerancia del QR fijo', w.tolerancia_qr_fijo],
      [
        'impresion_modo',
        'Impresión de la tirilla',
        MODOS_IMPRESION[w.impresion_modo as keyof typeof MODOS_IMPRESION] ?? w.impresion_modo,
      ],
      ['impresion_tamano_qr', 'Impresión: tamaño del QR', w.impresion_tamano_qr],
      ['impresion_lineas_arriba', 'Impresión: líneas arriba', w.impresion_lineas_arriba],
      ['impresion_lineas_final', 'Impresión: líneas al final', w.impresion_lineas_final],
      [
        'impresion_mostrar_cliente',
        'Impresión: mostrar el cliente',
        sn(w.impresion_mostrar_cliente),
      ],
      ['impresion_mostrar_total', 'Impresión: mostrar el total', sn(w.impresion_mostrar_total)],
      ['impresion_texto_pie', 'Impresión: texto al pie', w.impresion_texto_pie ?? ''],
    ];
    return f.map(([c, e, v]) => ({ campo: k + c, etiqueta: pre + e, valor: String(v).trim() }));
  }

  private async auditar(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    ahora: string,
    antes: FilaWompi | null,
    despues: FilaWompi | null,
  ): Promise<void> {
    const fa = new Map((antes ? this.foto(antes) : []).map((x) => [x.campo, x]));
    const fd = despues ? this.foto(despues) : [];
    const cambios: CambioConfiguracionPos[] = [];
    for (const d of fd) {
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
