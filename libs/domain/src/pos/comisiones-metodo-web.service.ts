import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { esClaveDuplicada, type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { AvisosPosService } from '@erp/domain/tiempo-real';
import { Decimal, formatearFechaHora, phpNumberFormat, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  type ColumnaSiNoComision,
  ComisionesMetodoWebRepositorio,
  type DatosComisionMetodo,
  type FilaComisionMetodo,
} from './comisiones-metodo-web.repositorio.js';
import {
  type CambioConfiguracionPos,
  ConfiguracionPosWebRepositorio,
} from './configuracion-pos-web.repositorio.js';

const ENTIDAD = 1;
const CARD = '/custom/integrospos/admin/comisionMetodo.php';

/** Una comisión para la pantalla (montos en texto exacto). */
export interface ComisionMetodoWeb {
  id: number;
  idMetodo: number;
  codeMetodo: string;
  metodo: string;
  idServicio: number;
  servicio: string;
  porcentaje: string;
  montoFijo: string;
  agregarAutomatico: boolean;
  pedirPin: boolean;
  activo: boolean;
}

export interface PantallaComisionesMetodo {
  comisiones: ComisionMetodoWeb[];
  metodos: Array<{ id: number; code: string; metodo: string }>;
  servicios: Array<{ id: number; label: string }>;
}

/** Interruptores de la lista: nombre en la API → columna. */
const SI_NO: Record<string, ColumnaSiNoComision> = {
  agregarAutomatico: 'agregar_automatico',
  pedirPin: 'pedir_pin',
  activo: 'active',
};

const esquema = z.object({
  fkAccount: z.coerce.number().int(),
  fkProduct: z.coerce.number().int(),
  porcentaje: z.union([z.string(), z.number()]).optional(),
  montoFijo: z.union([z.string(), z.number()]).optional(),
  agregarAutomatico: z.boolean().optional(),
  pedirPin: z.boolean().optional(),
});

/** trim($texto, ' -') de PHP. */
const recortar = (v: string) => v.replace(/^[ -]+|[ -]+$/g, '');
const siNo = (v: number) => (v === 1 ? 'Sí' : 'No');

/** Texto de la auditoría de una comisión (integrosConfigPosTabsFoto, más "pedir PIN"). */
function textoAuditoria(o: FilaComisionMetodo): string {
  return (
    `servicio: ${recortar(`${o.p_ref ?? ''} - ${o.p_label ?? ''}`)} · ` +
    `${Decimal.desdeTexto(o.porcentaje).toString()} % + $ ` +
    `${phpNumberFormat(Number(o.monto_fijo), 0, ',', '.')} · ` +
    `agregar automáticamente: ${siNo(o.agregar_automatico)} · pedir PIN: ${siNo(o.pedir_pin)} · ` +
    `${o.active === 1 ? 'activa' : 'inactiva'}`
  );
}
const etiquetaAuditoria = (o: FilaComisionMetodo) =>
  `Comisión por método: ${o.ba_label || `#${o.fk_account}`}`;

/** Número del formulario (acepta coma decimal); vacío = 0. */
function numero(v: string | number | undefined, campo: string, nombre: string): Decimal {
  const t = String(v ?? '')
    .trim()
    .replace(',', '.');
  try {
    return t === '' ? Decimal.CERO : Decimal.desdeTexto(t);
  } catch {
    throw new BadRequestException({ error: `${nombre} no es un número válido.`, campo });
  }
}

/**
 * Comisión por método de pago (custom/integrospos/admin/comisionMetodo.php): por cada método de pago
 * con la etiqueta POS, el servicio que el POS agrega a la venta, el porcentaje, el monto fijo y si se
 * agrega automáticamente o pide PIN. Solo administradores. Cada cambio se audita (config_pos, pestaña
 * comision_metodo) y llega a las cajas (ConfiguracionPOSCambiada con config.comisionesMetodo, como
 * integrospos_wss_emit_comision_metodo).
 *
 * Corrige integrospos:
 *  - Porcentaje y monto en float: ahora decimal exacto; un texto que no es número era 0 y ahora es error.
 *  - Editar, cambiar o eliminar una comisión que ya no existe respondía "actualizada" / "eliminada" y
 *    avisaba a las cajas: ahora es 404.
 *  - Los interruptores invertían el valor (1 - valor): dos clics simultáneos se anulaban. Ahora se
 *    guarda el valor pedido.
 *  - La auditoría no mostraba "Pedir PIN": cambiarlo no dejaba rastro.
 *  - El chequeo de método repetido no estaba en una transacción; ahora se bloquea y la clave única
 *    responde con el mismo mensaje.
 */
@Injectable()
export class ComisionesMetodoWebService {
  constructor(
    private readonly repositorio: ComisionesMetodoWebRepositorio,
    private readonly auditoria: ConfiguracionPosWebRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly avisos: AvisosPosService,
    private readonly reloj: Reloj,
  ) {}

  private exigirAdmin(actor: UsuarioAutenticado): void {
    if (!actor.admin) {
      throw new ForbiddenException({
        error: 'Solo un administrador cambia las comisiones por método de pago.',
      });
    }
  }

  async pantalla(actor: UsuarioAutenticado): Promise<PantallaComisionesMetodo> {
    this.exigirAdmin(actor);
    const [filas, metodos, servicios] = await Promise.all([
      this.repositorio.listar(ENTIDAD, false),
      this.repositorio.metodosPos(ENTIDAD),
      this.repositorio.servicios(ENTIDAD),
    ]);
    return {
      comisiones: filas.map((o) => ({
        id: o.rowid,
        idMetodo: o.fk_account,
        codeMetodo: o.ba_ref ?? '',
        metodo: o.ba_label ?? '',
        idServicio: o.fk_product,
        servicio: recortar(`${o.p_ref ?? ''} - ${o.p_label ?? ''}`),
        porcentaje: Decimal.desdeTexto(o.porcentaje).toString(),
        montoFijo: Decimal.desdeTexto(o.monto_fijo).toString(),
        agregarAutomatico: o.agregar_automatico === 1,
        pedirPin: o.pedir_pin === 1,
        activo: o.active === 1,
      })),
      metodos,
      servicios,
    };
  }

  /** Crea (id null) o edita una comisión. */
  async guardar(
    actor: UsuarioAutenticado,
    id: number | null,
    cuerpo: unknown,
  ): Promise<PantallaComisionesMetodo & { mensaje: string }> {
    this.exigirAdmin(actor);
    const p = esquema.safeParse(cuerpo);
    if (!p.success) throw new BadRequestException({ error: 'Datos incompletos.' });
    const b = p.data;
    const metodos = await this.repositorio.metodosPos(ENTIDAD);
    const metodo = metodos.find((m) => m.id === b.fkAccount);
    if (!metodo) {
      throw new BadRequestException({
        error: 'Seleccione un método de pago con etiqueta POS.',
        campo: 'fkAccount',
      });
    }
    if (!(await this.repositorio.servicios(ENTIDAD)).some((s) => s.id === b.fkProduct)) {
      throw new BadRequestException({
        error: 'Seleccione el servicio que se agrega a la venta.',
        campo: 'fkProduct',
      });
    }
    const porcentaje = numero(b.porcentaje, 'porcentaje', 'El porcentaje').redondear(4);
    const monto = numero(b.montoFijo, 'montoFijo', 'El monto fijo').redondear(2);
    if (porcentaje.mayorQue(Decimal.desdeTexto('100')) || Decimal.CERO.mayorQue(porcentaje)) {
      throw new BadRequestException({
        error: 'El porcentaje debe estar entre 0 y 100.',
        campo: 'porcentaje',
      });
    }
    if (Decimal.CERO.mayorQue(monto)) {
      throw new BadRequestException({
        error: 'El monto fijo no puede ser negativo.',
        campo: 'montoFijo',
      });
    }
    if (!porcentaje.mayorQue(Decimal.CERO) && !monto.mayorQue(Decimal.CERO)) {
      throw new BadRequestException({
        error: 'Indique un porcentaje, un monto fijo o ambos.',
        campo: 'porcentaje',
      });
    }
    const datos: DatosComisionMetodo = {
      fkAccount: b.fkAccount,
      fkProduct: b.fkProduct,
      porcentaje: porcentaje.toString(),
      montoFijo: monto.toString(),
      agregarAutomatico: b.agregarAutomatico ?? false,
      pedirPin: b.pedirPin ?? false,
    };
    const repetido = new BadRequestException({
      error: `El método de pago ${metodo.metodo} ya tiene una comisión configurada. Edítela en la lista.`,
      campo: 'fkAccount',
    });
    const ahora = formatearFechaHora(this.reloj.ahora());
    try {
      await this.transacciones.ejecutar(async (tx) => {
        let antes: FilaComisionMetodo | null = null;
        if (id !== null) {
          antes = await this.repositorio.unaParaCambiar(tx, ENTIDAD, id);
          if (!antes) throw new NotFoundException({ error: 'La comisión ya no existe.' });
        }
        if (await this.repositorio.otraDelMetodo(tx, ENTIDAD, datos.fkAccount, id ?? 0)) {
          throw repetido;
        }
        let nuevoId = id ?? 0;
        if (id === null) {
          nuevoId = await this.repositorio.crear(tx, {
            entidad: ENTIDAD,
            idUsuario: actor.id,
            ahora,
            datos,
          });
        } else {
          await this.repositorio.actualizar(tx, {
            entidad: ENTIDAD,
            id,
            idUsuario: actor.id,
            datos,
          });
        }
        await this.auditar(tx, actor, ahora, antes, nuevoId);
      });
    } catch (e) {
      if (esClaveDuplicada(e)) throw repetido;
      throw e;
    }
    const tipo = id === null ? 'create' : 'modify';
    const accion = id === null ? 'agregada' : 'actualizada';
    await this.avisarCajas(tipo, `Comisión por método de pago ${accion}: ${metodo.metodo}.`);
    return {
      ...(await this.pantalla(actor)),
      mensaje: id === null ? 'Comisión agregada.' : 'Comisión actualizada.',
    };
  }

  /** Activa / desactiva, agregar automáticamente o pedir PIN. */
  async cambiarSiNo(
    actor: UsuarioAutenticado,
    id: number,
    campo: string,
    cuerpo: unknown,
  ): Promise<PantallaComisionesMetodo & { mensaje: string }> {
    this.exigirAdmin(actor);
    const columna = SI_NO[campo];
    const p = z.object({ valor: z.boolean() }).safeParse(cuerpo);
    if (!columna || !p.success) throw new BadRequestException({ error: 'Datos incompletos.' });
    const valor = p.data.valor;
    const ahora = formatearFechaHora(this.reloj.ahora());
    const cambio = await this.transacciones.ejecutar(async (tx) => {
      const antes = await this.repositorio.unaParaCambiar(tx, ENTIDAD, id);
      if (!antes) throw new NotFoundException({ error: 'La comisión ya no existe.' });
      if ((antes[columna] === 1) === valor) return false;
      await this.repositorio.ponerSiNo(tx, {
        entidad: ENTIDAD,
        id,
        idUsuario: actor.id,
        columna,
        valor,
      });
      await this.auditar(tx, actor, ahora, antes, id);
      return true;
    });
    const txt =
      columna === 'active'
        ? valor
          ? 'activada'
          : 'desactivada'
        : columna === 'pedir_pin'
          ? valor
            ? 'pedirá PIN'
            : 'ya no pedirá PIN'
          : valor
            ? 'se agregará automáticamente'
            : 'ya no se agregará automáticamente';
    if (cambio) await this.avisarCajas('modify', `Comisión por método de pago ${txt}.`);
    return { ...(await this.pantalla(actor)), mensaje: `Comisión ${txt}.` };
  }

  async eliminar(
    actor: UsuarioAutenticado,
    id: number,
  ): Promise<PantallaComisionesMetodo & { mensaje: string }> {
    this.exigirAdmin(actor);
    const ahora = formatearFechaHora(this.reloj.ahora());
    await this.transacciones.ejecutar(async (tx) => {
      const antes = await this.repositorio.unaParaCambiar(tx, ENTIDAD, id);
      if (!antes) throw new NotFoundException({ error: 'La comisión ya no existe.' });
      await this.repositorio.eliminar(tx, ENTIDAD, id);
      await this.auditar(tx, actor, ahora, antes, null);
    });
    await this.avisarCajas('delete', 'Comisión por método de pago eliminada.');
    return { ...(await this.pantalla(actor)), mensaje: 'Comisión eliminada.' };
  }

  /** Antes / después de la fila tocada (null = no existe), como el diff de la foto de integros. */
  private async auditar(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    ahora: string,
    antes: FilaComisionMetodo | null,
    idDespues: number | null,
  ): Promise<void> {
    const despues =
      idDespues === null
        ? null
        : ((await this.repositorio.listar(ENTIDAD, false, tx)).find((c) => c.rowid === idDespues) ??
          null);
    const fila = despues ?? antes;
    if (!fila) return;
    const a = antes ? textoAuditoria(antes) : '';
    const d = despues ? textoAuditoria(despues) : '';
    if (a === d) return;
    const cambios: CambioConfiguracionPos[] = [
      {
        campo: `comision_metodo_${fila.rowid}`,
        etiqueta: etiquetaAuditoria(fila),
        antes: a,
        despues: d,
      },
    ];
    await this.auditoria.registrarAuditoria(tx, {
      entidad: ENTIDAD,
      idUsuario: actor.id,
      ahora,
      cambios,
      card: CARD,
    });
  }

  /** integrospos_wss_emit_comision_metodo: las comisiones activas, con montos en número. */
  private async avisarCajas(tipo: string, mensaje: string): Promise<void> {
    const activas = await this.repositorio.listar(ENTIDAD, true);
    const comisionesMetodo = activas.map((o) => {
      const iva = Number(o.tva_tx ?? 0);
      return {
        rowid: o.rowid,
        idMetodo: o.fk_account,
        codeMetodo: o.ba_ref ?? '',
        metodo: o.ba_label ?? '',
        idprod: o.fk_product,
        referencia: o.p_ref ?? '',
        label: o.p_label ?? '',
        precio: Number(o.price ?? 0),
        precioTTC: Number(o.price_ttc ?? 0),
        iva,
        tieneIva: iva > 0,
        porcentaje: Number(o.porcentaje),
        montoFijo: Number(o.monto_fijo),
        agregarAutomatico: o.agregar_automatico === 1,
        pedirPin: o.pedir_pin === 1,
        activo: o.active === 1,
      };
    });
    this.avisos.avisar({
      evento: 'ConfiguracionPOSCambiada',
      tipo,
      entidad: 'config',
      datos: { type: tipo, mensaje, config: { comisionesMetodo } },
    });
  }
}
