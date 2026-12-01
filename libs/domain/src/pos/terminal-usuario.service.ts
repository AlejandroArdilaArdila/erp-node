import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import { DirectorioUsuariosService, type UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { type AvisoPos, AvisosPosService, escaparHtml } from '@erp/domain/tiempo-real';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  type DatosTerminal,
  type OpcionCatalogo,
  type TerminalUsuario,
  TerminalUsuarioRepositorio,
} from './terminal-usuario.repositorio.js';

/**
 * Cómo trabaja integrospos según su configuración: 'simple' (bodega, resoluciones y datáfono en la
 * terminal), 'sucursales' (SUCURSALES: por sucursal) o 'seleccionarCaja' (SELECCIONAR_CAJA: el cajero
 * elige caja en el POS). Por ahora la aplicación web edita solo el modo simple, el de mercaboy.
 */
export type ModoTerminal = 'simple' | 'sucursales' | 'seleccionarCaja';

export interface VistaTerminal {
  modo: ModoTerminal;
  terminal: TerminalUsuario | null;
  /** Código que tendrá si se crea ahora. */
  codigoSugerido: string;
  nombreSugerido: string;
  bodegaObligatoria: boolean;
  catalogo: {
    bodegas: OpcionCatalogo[];
    resolucionesFactura: OpcionCatalogo[];
    resolucionesPos: OpcionCatalogo[];
    resolucionesBorrador: OpcionCatalogo[];
  };
}

type TipoEvento = 'create' | 'modify' | 'block' | 'free' | 'delete';
const ETIQUETA_EVENTO: Record<TipoEvento, string> = {
  create: 'Terminal creada',
  modify: 'Terminal modificada',
  block: 'Terminal en uso',
  free: 'Terminal disponible',
  delete: 'Terminal eliminada',
};

const opcional = (max: number, etiqueta: string) =>
  z
    .string()
    .trim()
    .max(max, `${etiqueta}: máximo ${max} caracteres`)
    .nullish()
    .transform((v) => (v ? v : null));
const idOpcional = z
  .number()
  .int()
  .positive()
  .nullish()
  .transform((v) => v ?? null);

const esquema = z
  .object({
    nombre: z
      .string()
      .trim()
      .min(1, 'El nombre es obligatorio')
      .max(30, 'Nombre: máximo 30 caracteres'),
    idBodega: idOpcional,
    datafonoCodigoTerminal: opcional(30, 'Código de terminal del datáfono'),
    datafonoIdCajero: opcional(30, 'ID del cajero en el datáfono'),
    datafonoNumeroCaja: opcional(10, 'Número de caja del datáfono'),
    idResolucionFactura: idOpcional,
    idResolucionPos: idOpcional,
    idResolucionBorrador: idOpcional,
  })
  .strict();

/**
 * Pestaña Terminal POS de la ficha de usuario (integrospos/backend/terminal/fiche.php): la terminal
 * del usuario en llx_pos_cash. Crear (con el id y el nombre del usuario y el código siguiente),
 * editar, marcar en uso o liberar, y eliminar si no tiene tickets, facturas, cierres ni movimientos.
 * Cada cambio avisa a los POS por el WSS (`TerminalCambiada`) y, si el destinatario no está
 * conectado, queda en la cola de eventos, como los triggers TERMINAL_* de integrospos.
 *
 * Corrige integrospos: el aviso se emitía con la api_key de quien editaba y se perdía si no tenía;
 * aquí se emite con la de INTEGROSPOS_WSS_API_KEY (la del destinatario configurado).
 */
@Injectable()
export class TerminalUsuarioService {
  constructor(
    private readonly repositorio: TerminalUsuarioRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly directorio: DirectorioUsuariosService,
    private readonly constantes: ConstantesService,
    private readonly avisos: AvisosPosService,
    private readonly reloj: Reloj,
  ) {}

  private async nombreUsuario(id: number): Promise<string> {
    const u = (await this.directorio.nombresPorIds([id])).get(id);
    if (!u) throw new NotFoundException({ error: 'El usuario no existe.' });
    return [u.nombre, u.apellido].filter(Boolean).join(' ') || u.login;
  }

  private async configuracion(): Promise<{ modo: ModoTerminal; conStock: boolean }> {
    const v = await this.constantes.valores([
      'SUCURSALES',
      'SELECCIONAR_CAJA',
      'MAIN_MODULE_STOCK',
    ]);
    const activo = (k: string) => !['', '0'].includes((v.get(k) ?? '').trim());
    return {
      modo: activo('SELECCIONAR_CAJA')
        ? 'seleccionarCaja'
        : activo('SUCURSALES')
          ? 'sucursales'
          : 'simple',
      conStock: activo('MAIN_MODULE_STOCK'),
    };
  }

  async consultar(actor: UsuarioAutenticado, idUsuario: number): Promise<VistaTerminal> {
    const nombre = await this.nombreUsuario(idUsuario);
    const ej = this.repositorio.ejecutorLectura();
    const [{ modo, conStock }, terminal, codigo, bodegas, rf, rp, rb] = await Promise.all([
      this.configuracion(),
      this.repositorio.deUsuario(ej, idUsuario, actor.entity),
      this.repositorio.siguienteCodigo(ej, actor.entity),
      this.repositorio.bodegas(actor.entity),
      this.repositorio.resoluciones('invoice'),
      this.repositorio.resoluciones('invoice_pos'),
      this.repositorio.resoluciones('invoice_borrador'),
    ]);
    return {
      modo,
      terminal,
      codigoSugerido: codigo,
      nombreSugerido: nombre.slice(0, 30),
      bodegaObligatoria: modo === 'simple' && conStock,
      catalogo: { bodegas, resolucionesFactura: rf, resolucionesPos: rp, resolucionesBorrador: rb },
    };
  }

  /** Crea la terminal si el usuario no tiene; si tiene, la actualiza. */
  async guardar(
    actor: UsuarioAutenticado,
    idUsuario: number,
    entrada: unknown,
  ): Promise<VistaTerminal> {
    const r = esquema.safeParse(entrada ?? {});
    if (!r.success) {
      const p = r.error.issues[0];
      throw new BadRequestException({
        error:
          !p || p.code === 'invalid_type' || p.code === 'unrecognized_keys'
            ? `Dato inválido (${p?.path.join('.') || 'cuerpo'}).`
            : `${p.message}.`,
      });
    }
    const datos: DatosTerminal = r.data;
    const vista = await this.consultar(actor, idUsuario);
    if (vista.modo !== 'simple') {
      throw new ConflictException({
        error:
          'Con sucursales o selección de caja activas, la terminal se configura en el ERP actual.',
      });
    }
    this.validarCatalogo(datos, vista);
    const ahora = formatearFechaHora(this.reloj.ahora());
    // El código se calcula y se inserta bajo un candado: dos altas a la vez no toman el mismo.
    const resultado = await this.transacciones.ejecutarConBloqueo(
      'erp_pos_cash_codigo',
      async (tx) => {
        const actual = await this.repositorio.deUsuario(tx, idUsuario, actor.entity);
        if (actual) {
          await this.repositorio.bloquearFila(tx, actual.id);
          if (actual.enUso) {
            throw new ConflictException({
              error: 'La terminal está en uso: desbloquéela antes de modificarla.',
            });
          }
          await this.repositorio.actualizar(tx, actual.id, datos, actor.id, ahora);
          return { tipo: 'modify' as const, id: actual.id, codigo: actual.codigo };
        }
        if (await this.repositorio.idOcupado(tx, idUsuario)) {
          throw new ConflictException({
            error: `Ya existe una terminal con el número ${idUsuario} asignada a otro usuario. Revísela en el ERP actual.`,
          });
        }
        const codigo = await this.repositorio.siguienteCodigo(tx, actor.entity);
        if (await this.repositorio.codigoEnUso(tx, codigo)) {
          throw new ConflictException({
            error: `El código ${codigo} ya existe. Intente de nuevo.`,
          });
        }
        await this.repositorio.crear(tx, {
          idUsuario,
          codigo,
          datos,
          entity: actor.entity,
          idAutor: actor.id,
          ahora,
        });
        return { tipo: 'create' as const, id: idUsuario, codigo };
      },
    );
    this.avisar(resultado.tipo, resultado.id, resultado.codigo, datos.nombre, idUsuario);
    return this.consultar(actor, idUsuario);
  }

  /** Marcar en uso (bloquear) o liberar. */
  async cambiarUso(
    actor: UsuarioAutenticado,
    idUsuario: number,
    enUso: boolean,
  ): Promise<VistaTerminal> {
    const t = await this.transacciones.ejecutar(async (tx) => {
      const actual = await this.repositorio.deUsuario(tx, idUsuario, actor.entity);
      if (!actual) throw new NotFoundException({ error: 'El usuario no tiene terminal.' });
      await this.repositorio.bloquearFila(tx, actual.id);
      if (actual.enUso === enUso) return null;
      await this.repositorio.cambiarUso(tx, actual.id, enUso, actor.id);
      return actual;
    });
    if (t) this.avisar(enUso ? 'block' : 'free', t.id, t.codigo, t.nombre, idUsuario);
    return this.consultar(actor, idUsuario);
  }

  async eliminar(actor: UsuarioAutenticado, idUsuario: number): Promise<VistaTerminal> {
    const t = await this.transacciones.ejecutar(async (tx) => {
      const actual = await this.repositorio.deUsuario(tx, idUsuario, actor.entity);
      if (!actual) throw new NotFoundException({ error: 'El usuario no tiene terminal.' });
      await this.repositorio.bloquearFila(tx, actual.id);
      if (actual.enUso) {
        throw new ConflictException({
          error: 'La terminal está en uso: desbloquéela antes de eliminarla.',
        });
      }
      const hijos = await this.repositorio.registrosHijos(tx, actual.id);
      if (hijos > 0) {
        throw new ConflictException({
          error: `La terminal tiene ${hijos} registros (tickets, facturas, cierres o movimientos) y no se puede eliminar.`,
        });
      }
      await this.repositorio.eliminar(tx, actual.id);
      return actual;
    });
    this.avisar('delete', t.id, t.codigo, t.nombre, idUsuario);
    return this.consultar(actor, idUsuario);
  }

  private validarCatalogo(d: DatosTerminal, v: VistaTerminal): void {
    const en = (lista: OpcionCatalogo[], id: number | null) =>
      id === null || lista.some((o) => o.id === id);
    if (v.bodegaObligatoria && d.idBodega === null) {
      throw new BadRequestException({ error: 'La bodega por defecto es obligatoria.' });
    }
    if (!en(v.catalogo.bodegas, d.idBodega)) {
      throw new BadRequestException({ error: 'La bodega no existe o está inactiva.' });
    }
    if (
      !en(v.catalogo.resolucionesFactura, d.idResolucionFactura) ||
      !en(v.catalogo.resolucionesPos, d.idResolucionPos) ||
      !en(v.catalogo.resolucionesBorrador, d.idResolucionBorrador)
    ) {
      throw new BadRequestException({ error: 'La resolución elegida no existe o no está activa.' });
    }
  }

  /** Aviso a los POS después del commit; nunca hace fallar la operación. */
  private avisar(
    tipo: TipoEvento,
    id: number,
    codigo: string,
    nombre: string,
    idUsuario: number,
  ): void {
    this.avisos.avisar(() => this.aviso(tipo, id, codigo, nombre, idUsuario));
  }

  /** Datos de integrospos_wss_emit_terminal. */
  private async aviso(
    tipo: TipoEvento,
    id: number,
    codigo: string,
    nombre: string,
    idUsuario: number,
  ): Promise<AvisoPos> {
    const cajero = await this.nombreUsuario(idUsuario).catch(() => '');
    const mensaje =
      `${ETIQUETA_EVENTO[tipo]}: <b>${escaparHtml(nombre)}</b> — <i>${escaparHtml(codigo)}</i>` +
      (cajero ? ` — Cajero: ${escaparHtml(cajero)}` : '');
    const terminal = tipo === 'delete' ? null : await this.repositorio.paraPos(id);
    return {
      evento: 'TerminalCambiada',
      tipo,
      entidad: 'terminal',
      datos: {
        type: tipo,
        mensaje,
        idusuario: idUsuario,
        terminal: terminal ?? { rowid: id, code: codigo },
      },
    };
  }
}
