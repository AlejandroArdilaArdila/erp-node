import { createHash } from 'node:crypto';
import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { formatearFechaHora, PhpDecimal, phpJsonEncode, phpRound, Reloj } from '@erp/shared';
import { z } from 'zod';
import { ConfiguracionPosWebRepositorio } from './configuracion-pos-web.repositorio.js';

const ENTIDAD = 1;
const CONSTANTE = 'INTEGROSPOS_TARIFAS_PASARELAS';
const NOTA = 'Tarifas Wompi / Bold (JSON)';
const CARD = '/custom/integrospos/admin/comisiones.php';
const ETIQUETA = `Tarifas y comisiones Wompi / Bold (${CONSTANTE})`;

export const GRUPOS_MEDIO = ['tarjeta', 'billetera', 'transferencia', 'qr'] as const;
export type GrupoMedio = (typeof GRUPOS_MEDIO)[number];
export type Plataforma = 'wompi' | 'bold';

export interface MedioPasarela {
  id: string;
  nombre: string;
  grupo: GrupoMedio;
  /** Porcentaje de la venta. */
  pct: number;
  /** Pesos por transacción. */
  fijo: number;
  nota: string;
}

export interface TarifasPasarelas {
  wompi: MedioPasarela[];
  bold: MedioPasarela[];
  iva_comision: number;
  retefuente: number;
  reteiva: number;
  /** Por mil. */
  reteica: number;
  iva_venta: number;
  gmf: number;
}

/** Tarifas de referencia 2026, antes de IVA (integrosposTarifasPasarelasDefecto). */
export function tarifasDeReferencia(): TarifasPasarelas {
  const m = (
    id: string,
    nombre: string,
    grupo: GrupoMedio,
    pct: number,
    fijo: number,
    nota: string,
  ): MedioPasarela => ({ id, nombre, grupo, pct, fijo, nota });
  return {
    wompi: [
      m('w_debito', 'Tarjeta débito', 'tarjeta', 2.65, 700, 'Visa, Mastercard, Amex nacionales'),
      m('w_credito', 'Tarjeta crédito', 'tarjeta', 2.65, 700, 'Misma tarifa que débito'),
      m('w_nequi', 'Nequi', 'billetera', 2.65, 700, 'Pago con notificación en la app'),
      m('w_pse', 'PSE', 'transferencia', 2.65, 700, 'Débito desde cualquier banco'),
      m('w_boton', 'Botón Bancolombia', 'transferencia', 2.65, 700, ''),
      m('w_qr', 'QR Bancolombia (presencial)', 'qr', 1.0, 0, 'QR en tienda, el más económico'),
    ],
    bold: [
      m(
        'b_debito',
        'Datáfono · Tarjeta débito',
        'tarjeta',
        2.69,
        300,
        'Visa / Mastercard, sin mensualidad',
      ),
      m('b_credito', 'Datáfono · Tarjeta crédito', 'tarjeta', 2.69, 300, 'Visa / Mastercard'),
      m('b_otras', 'Datáfono · Otras franquicias', 'tarjeta', 2.99, 300, 'Amex, Diners, Codensa…'),
      m('b_link', 'Link de pagos · Tarjeta', 'tarjeta', 2.99, 900, 'Internacionales: +1 %'),
      m('b_pse', 'Link de pagos · PSE', 'transferencia', 2.89, 900, ''),
      m('b_nequi', 'Link de pagos · Nequi', 'billetera', 2.99, 900, 'Verificar con el contrato'),
      m('b_qr', 'QR Bold estándar', 'qr', 0, 0, 'Sin comisión'),
      m('b_qrpro', 'QR Bold Pro', 'qr', 1.5, 0, 'Incluye el 4x1000'),
    ],
    iva_comision: 19,
    retefuente: 1.5,
    reteiva: 15,
    reteica: 9.66,
    iva_venta: 19,
    gmf: 0.4,
  };
}

const numero = z.union([z.number(), z.string()]).transform((v, ctx) => {
  const t = String(v).trim().replace(',', '.');
  const n = t === '' ? 0 : Number(t);
  if (!Number.isFinite(n)) {
    ctx.addIssue({ code: 'custom', message: `"${String(v)}" no es un número` });
    return z.NEVER;
  }
  return n;
});
const medio = z.object({
  nombre: z.string().nullish(),
  grupo: z.string().nullish(),
  pct: numero.optional(),
  fijo: numero.optional(),
  nota: z.string().nullish(),
});
const esquema = z.object({
  wompi: z.array(medio).max(50),
  bold: z.array(medio).max(50),
  iva_comision: numero,
  retefuente: numero,
  reteiva: numero,
  reteica: numero,
  iva_venta: numero,
  gmf: numero,
});

/** dol_string_nohtmltag + trim (texto plano, sin etiquetas). */
const sinEtiquetas = (v: string) => v.replace(/<[^>]*>/g, '').trim();
const entre = (v: number, min: number, max: number) => Math.max(min, Math.min(max, v));

/**
 * json_encode($t, JSON_UNESCAPED_UNICODE) como lo guarda integros: números de PHP y la
 * barra escapada (\/). Fuera de los textos un JSON no tiene barras, así que se reemplazan todas.
 */
function jsonPhp(t: TarifasPasarelas): string {
  const dec = (n: number) => new PhpDecimal(n);
  const filas = (l: MedioPasarela[]) =>
    l.map((f) => ({
      id: f.id,
      nombre: f.nombre,
      grupo: f.grupo,
      pct: dec(f.pct),
      fijo: dec(f.fijo),
      nota: f.nota,
    }));
  return phpJsonEncode({
    wompi: filas(t.wompi),
    bold: filas(t.bold),
    iva_comision: dec(t.iva_comision),
    retefuente: dec(t.retefuente),
    reteiva: dec(t.reteiva),
    reteica: dec(t.reteica),
    iva_venta: dec(t.iva_venta),
    gmf: dec(t.gmf),
  }).replace(/\//g, '\\/');
}

/**
 * Comisiones Wompi / Bold (custom/integrospos/admin/comisiones.php): las tarifas de cada medio de pago
 * y los impuestos y retenciones con que la calculadora estima lo que cobra la plataforma y lo que le
 * llega al comercio (el cálculo es de la pantalla). Se guardan en INTEGROSPOS_TARIFAS_PASARELAS;
 * restaurar borra la constante y vuelven las de referencia. Solo administradores; auditoría
 * config_pos (pestaña comisiones).
 *
 * Corrige integrospos: un porcentaje o valor que no es número se guardaba como 0; ahora es error.
 */
@Injectable()
export class TarifasPasarelasWebService {
  constructor(
    private readonly constantes: ConstantesService,
    private readonly auditoria: ConfiguracionPosWebRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private exigirAdmin(actor: UsuarioAutenticado): void {
    if (!actor.admin) {
      throw new ForbiddenException({ error: 'Solo un administrador cambia las tarifas.' });
    }
  }

  private async guardado(): Promise<string> {
    return (await this.constantes.valores([CONSTANTE])).get(CONSTANTE) ?? '';
  }

  /** integrosposTarifasPasarelas: las guardadas, completando lo que falte con las de referencia. */
  async obtener(
    actor: UsuarioAutenticado,
  ): Promise<{ tarifas: TarifasPasarelas; personalizadas: boolean }> {
    this.exigirAdmin(actor);
    const g = await this.guardado();
    const ref = tarifasDeReferencia();
    let leidas: Partial<TarifasPasarelas> | null = null;
    try {
      const v: unknown = JSON.parse(g);
      if (v && typeof v === 'object' && !Array.isArray(v)) leidas = v;
    } catch {
      leidas = null;
    }
    return { tarifas: { ...ref, ...(leidas ?? {}) }, personalizadas: g !== '' };
  }

  async guardar(
    actor: UsuarioAutenticado,
    cuerpo: unknown,
  ): Promise<{ tarifas: TarifasPasarelas; personalizadas: boolean }> {
    this.exigirAdmin(actor);
    const p = esquema.safeParse(cuerpo ?? {});
    if (!p.success) {
      const e = p.error.issues[0];
      throw new BadRequestException({
        error: e?.code === 'custom' ? `${e.message}.` : 'Datos de tarifas incompletos.',
      });
    }
    const b = p.data;
    const t = tarifasDeReferencia();
    for (const pl of ['wompi', 'bold'] as const) {
      const filas: MedioPasarela[] = [];
      b[pl].forEach((f, idx) => {
        const nombre = sinEtiquetas(f.nombre ?? '');
        if (nombre === '') return;
        const grupo = (GRUPOS_MEDIO as readonly string[]).includes(f.grupo ?? '')
          ? (f.grupo as GrupoMedio)
          : 'tarjeta';
        filas.push({
          id: `${pl[0]}_${createHash('md5').update(`${nombre}${idx}`).digest('hex').slice(0, 8)}`,
          nombre: [...nombre].slice(0, 60).join(''),
          grupo,
          pct: phpRound(entre(f.pct ?? 0, 0, 100), 4),
          fijo: phpRound(entre(f.fijo ?? 0, 0, 1_000_000), 2),
          nota: [...sinEtiquetas(f.nota ?? '')].slice(0, 120).join(''),
        });
      });
      if (filas.length === 0) {
        throw new BadRequestException({
          error: `Debe quedar al menos un medio de pago en ${pl === 'wompi' ? 'Wompi' : 'Bold'}.`,
        });
      }
      t[pl] = filas;
    }
    t.iva_comision = phpRound(entre(b.iva_comision, 0, 100), 2);
    t.retefuente = phpRound(entre(b.retefuente, 0, 100), 3);
    t.reteiva = phpRound(entre(b.reteiva, 0, 100), 3);
    t.reteica = phpRound(entre(b.reteica, 0, 100), 3);
    t.iva_venta = phpRound(entre(b.iva_venta, 0, 100), 2);
    t.gmf = phpRound(entre(b.gmf, 0, 10), 3);
    await this.escribir(actor, jsonPhp(t));
    return this.obtener(actor);
  }

  /** Vuelve a las tarifas de referencia (dolibarr_del_const). */
  async restaurar(
    actor: UsuarioAutenticado,
  ): Promise<{ tarifas: TarifasPasarelas; personalizadas: boolean }> {
    this.exigirAdmin(actor);
    await this.escribir(actor, '');
    return this.obtener(actor);
  }

  private async escribir(actor: UsuarioAutenticado, valor: string): Promise<void> {
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      const antes = await this.guardado();
      if (antes === valor) return;
      await this.constantes.guardar(tx, CONSTANTE, valor, ENTIDAD, NOTA);
      await this.auditoria.registrarAuditoria(tx, {
        entidad: ENTIDAD,
        idUsuario: actor.id,
        ahora,
        cambios: [{ campo: `const_${CONSTANTE}`, etiqueta: ETIQUETA, antes, despues: valor }],
        card: CARD,
      });
    });
  }
}
