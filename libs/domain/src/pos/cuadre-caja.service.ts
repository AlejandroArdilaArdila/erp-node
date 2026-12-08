import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado, type LegacyEjecutor } from '@erp/database';
import { DirectorioUsuariosService, type UsuarioAutenticado } from '@erp/domain/auth';
import { FacturasPosService } from '@erp/domain/facturacion';
import { Decimal, formatearFechaHora, leerFechaHora, phpTrim, Reloj } from '@erp/shared';
import {
  cuadreNuevo,
  diffAuditoria,
  ErrorCuadre,
  type EstadoCuadre,
  estadoParaHistorial,
  fotoCuadre,
  type ItemCuadre,
  itemsGuardados,
  type MedioCuadre,
  mismoCuadre,
  validarCuadre,
} from './cuadre-caja.reglas.js';
import { CuadreCajaRepositorio, type SesionCuadre } from './cuadre-caja.repositorio.js';
import { ESTADO_ABIERTA } from './aperturas-web.reglas.js';

/** El cuadre de la sesión para la pantalla. */
export interface CuadreSesion {
  id: number;
  cerrado: boolean;
  medios: ItemCuadre[];
  contado: string | null;
  efectivo: string | null;
}

/** Estado del cuadre en una fila del historial. */
export interface EstadoHistorial {
  medios: ItemCuadre[];
  contado: string | null;
  efectivo: string | null;
  /** Solo en cerrar y abrir. */
  cerrado: boolean | null;
}

export interface CambioHistorial {
  id: number;
  accion: string;
  fecha: string;
  usuario: string;
  anteriores: EstadoHistorial | null;
  nuevos: EstadoHistorial | null;
}

export interface FacturaPosterior {
  id: number;
  ref: string;
  tipo: string;
  fechaCreacion: string | null;
  /** Hora local de la sincronización. */
  sincronizada: string;
  total: string;
  estado: number;
}

export interface FacturasPosteriores {
  cuadreCerrado: boolean;
  /** Último cierre (cerrado) o último registro del historial; null sin historial. */
  referencia: string | null;
  facturas: FacturaPosterior[];
  total: string;
}

const TIPOS_FAC: Record<string, string> = { '1': 'Electrónica', '2': 'POS', '3': 'Borrador' };

/** 'Y-m-d H:i:s' local → la misma hora en UTC (la columna fechas la llena MySQL, que está en UTC). */
const localAUtc = (f: string) => leerFechaHora(f).toISOString().slice(0, 19).replace('T', ' ');
/** 'Y-m-d H:i:s' en UTC → hora local. */
const utcALocal = (f: string) => (f ? formatearFechaHora(new Date(`${f.replace(' ', 'T')}Z`)) : f);

/**
 * Cuadre de caja de una sesión del POS (guardarCuadre, cerrarCuadre, abrirCuadre, getLogCuadre y
 * getFacturasPostCuadre de CierresApi en integrospos). Cada acción deja su fila en el historial
 * (integrospos_cuadre_log) y en la auditoría global de integros (módulo pos_sesiones), como
 * integros.
 *
 * Corrige integros (ver docs/pendientes-equipo.md):
 * - la sesión se bloquea (FOR UPDATE) y todo va en una transacción;
 * - con la caja abierta no se guarda ni se cierra el cuadre (integros solo lo impedía en la
 *   pantalla);
 * - cerrar con lo escrito guarda y cierra a la vez (integros hacía dos llamadas: si la segunda
 *   fallaba quedaba guardado y abierto);
 * - el nombre de cada medio sale de la cuenta, no de lo que manda la pantalla;
 * - historial y auditoría en hora local (integros los escribía en UTC).
 */
@Injectable()
export class CuadreCajaService {
  constructor(
    private readonly repositorio: CuadreCajaRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly facturas: FacturasPosService,
    private readonly directorio: DirectorioUsuariosService,
    private readonly reloj: Reloj,
  ) {}

  /** Cuentas que pueden ir en el cuadre: todas, la de caja ('LIQ') primero (getMetodosPago). */
  async medios(): Promise<MedioCuadre[]> {
    return this.facturas.todasLasCuentas();
  }

  async cuadre(id: number): Promise<CuadreSesion> {
    const s = await this.repositorio.sesion(id);
    if (!s) throw new NotFoundException({ error: 'Sesión no encontrada' });
    return CuadreCajaService.paraPantalla(s);
  }

  private static paraPantalla(s: SesionCuadre): CuadreSesion {
    return {
      id: s.id,
      cerrado: s.cerrado,
      medios: itemsGuardados(s.cuadreJson),
      contado: s.contado === null ? null : Decimal.desdeTexto(s.contado).toString(),
      efectivo: s.efectivo === null ? null : Decimal.desdeTexto(s.efectivo).toString(),
    };
  }

  private async validar(cuerpo: unknown): Promise<ItemCuadre[]> {
    const medios = await this.medios();
    try {
      return validarCuadre(cuerpo, medios);
    } catch (e) {
      if (e instanceof ErrorCuadre) throw new BadRequestException({ error: e.message });
      throw e;
    }
  }

  /** guardarCuadre: el cuadre queda abierto, editable. */
  async guardar(actor: UsuarioAutenticado, id: number, cuerpo: unknown): Promise<CuadreSesion> {
    const items = await this.validar(cuerpo);
    return this.transacciones.ejecutar(async (tx) => {
      const ahora = formatearFechaHora(this.reloj.ahora());
      const s = await this.bloquear(tx, id);
      if (s.cerrado) {
        throw new ConflictException({
          error: 'El cuadre está cerrado. Debe reabrirse para poder editarlo.',
        });
      }
      return CuadreCajaService.paraPantalla(await this.escribir(tx, actor, ahora, s, items));
    });
  }

  /**
   * cerrarCuadre: ya no se edita hasta que alguien con permiso lo reabra. Si llega `cuadre`, se
   * guarda antes de cerrar, en la misma transacción.
   */
  async cerrar(actor: UsuarioAutenticado, id: number, cuerpo: unknown): Promise<CuadreSesion> {
    const conCuadre = (cuerpo as { cuadre?: unknown } | null)?.cuadre !== undefined;
    const items = conCuadre ? await this.validar(cuerpo) : null;
    return this.transacciones.ejecutar(async (tx) => {
      const ahora = formatearFechaHora(this.reloj.ahora());
      let s = await this.bloquear(tx, id);
      if (s.cerrado) throw new ConflictException({ error: 'El cuadre ya está cerrado.' });
      if (items) s = await this.escribir(tx, actor, ahora, s, items);
      return CuadreCajaService.paraPantalla(await this.cambiarEstado(tx, actor, ahora, s, true));
    });
  }

  /** abrirCuadre: el permiso integrospos.reabrirCuadre.write lo exige el controlador. */
  async abrir(actor: UsuarioAutenticado, id: number): Promise<CuadreSesion> {
    return this.transacciones.ejecutar(async (tx) => {
      const ahora = formatearFechaHora(this.reloj.ahora());
      const s = await this.repositorio.paraActualizar(tx, id);
      if (!s) throw new NotFoundException({ error: 'Sesión no encontrada' });
      if (!s.cerrado) throw new ConflictException({ error: 'El cuadre ya está abierto.' });
      return CuadreCajaService.paraPantalla(await this.cambiarEstado(tx, actor, ahora, s, false));
    });
  }

  /** La sesión bloqueada; con la caja abierta todavía no hay cuadre. */
  private async bloquear(tx: LegacyEjecutor, id: number): Promise<SesionCuadre> {
    const s = await this.repositorio.paraActualizar(tx, id);
    if (!s) throw new NotFoundException({ error: 'Sesión no encontrada' });
    // Corrige integros: la API dejaba cuadrar una caja abierta (solo la pantalla lo impedía).
    if (s.estado === ESTADO_ABIERTA) {
      throw new ConflictException({
        error: 'La caja está abierta: el cuadre se registra cuando se cierre.',
      });
    }
    return s;
  }

  private async escribir(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    ahora: string,
    antes: SesionCuadre,
    items: ItemCuadre[],
  ): Promise<SesionCuadre> {
    await this.repositorio.guardar(tx, antes.id, cuadreNuevo(items));
    const despues = (await this.repositorio.releer(tx, antes.id))!;
    // Guardar sin cambios no ensucia el historial (ni la auditoría, que solo guarda diferencias).
    if (!mismoCuadre(antes, despues)) {
      await this.repositorio.registrarHistorial(tx, {
        id: antes.id,
        accion: 'editar',
        anteriores: estadoParaHistorial(antes, false),
        nuevos: estadoParaHistorial(despues, false),
        idUsuario: actor.id,
        fecha: ahora,
      });
    }
    await this.auditar(tx, actor, ahora, antes, despues);
    return despues;
  }

  private async cambiarEstado(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    ahora: string,
    antes: SesionCuadre,
    cerrado: boolean,
  ): Promise<SesionCuadre> {
    await this.repositorio.cambiarEstado(tx, antes.id, cerrado);
    const despues = { ...antes, cerrado };
    await this.repositorio.registrarHistorial(tx, {
      id: antes.id,
      accion: cerrado ? 'cerrar' : 'abrir',
      anteriores: estadoParaHistorial(antes, true),
      nuevos: estadoParaHistorial(despues, true),
      idUsuario: actor.id,
      fecha: ahora,
    });
    await this.auditar(tx, actor, ahora, antes, despues);
    return despues;
  }

  private async auditar(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    ahora: string,
    antes: SesionCuadre,
    despues: EstadoCuadre,
  ): Promise<void> {
    const cambios = diffAuditoria(fotoCuadre(antes), fotoCuadre(despues));
    if (cambios.length === 0) return;
    await this.repositorio.registrarAuditoria(tx, {
      id: antes.id,
      idUsuario: actor.id,
      fecha: ahora,
      cambios,
    });
  }

  /** getLogCuadre: quién, cuándo y el antes y después, lo más reciente primero. */
  async historial(id: number): Promise<CambioHistorial[]> {
    const filas = await this.repositorio.historial(id);
    const nombres = await this.directorio.nombresPorIds(
      filas.map((f) => f.idUsuario).filter((x): x is number => x !== null),
    );
    return filas.map((f) => {
      const u = f.idUsuario === null ? undefined : nombres.get(f.idUsuario);
      return {
        id: f.id,
        accion: f.accion,
        fecha: f.fecha,
        usuario: u ? phpTrim(`${u.nombre ?? ''} ${u.apellido ?? ''}`) || u.login : '',
        anteriores: estadoHistorial(f.anteriores),
        nuevos: estadoHistorial(f.nuevos),
      };
    });
  }

  /**
   * getFacturasPostCuadre: facturas y notas de la sesión que llegaron (extrafield fechas) después
   * del último cierre del cuadre, o del último registro del historial si está abierto.
   *
   * La columna fechas la llena MySQL en UTC: la referencia (hora local) se pasa a UTC para
   * comparar y la hora de sincronización se muestra en hora local.
   * Corrige integros: las notas crédito son las de la apertura (fk_apertura), como en la lista.
   */
  async facturasPosteriores(id: number): Promise<FacturasPosteriores> {
    const s = await this.repositorio.sesion(id);
    if (!s) throw new NotFoundException({ error: 'Sesión no encontrada' });
    const referencia = await this.repositorio.referencia(id, s.cerrado);
    const facturas = referencia
      ? await this.facturas.sincronizadasDespuesDe(id, localAUtc(referencia))
      : [];
    let total = Decimal.CERO;
    const lista = facturas.map((f) => {
      total = total.sumar(Decimal.desdeTexto(f.total));
      return {
        id: f.id,
        ref: f.ref,
        tipo: f.tipo === 2 ? 'Nota crédito' : (TIPOS_FAC[f.tipoFac ?? ''] ?? 'Factura'),
        fechaCreacion: f.datec,
        sincronizada: utcALocal(f.fechas),
        total: Decimal.desdeTexto(f.total).redondear(2).toString(),
        estado: f.estado,
      };
    });
    return {
      cuadreCerrado: s.cerrado,
      referencia,
      facturas: lista,
      total: total.redondear(2).toString(),
    };
  }
}

/** Un estado del historial (JSON de integros o de erp-node) para la pantalla. */
function estadoHistorial(json: string | null): EstadoHistorial | null {
  if (!json) return null;
  let o: unknown;
  try {
    o = JSON.parse(json);
  } catch {
    return null;
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const r = o as Record<string, unknown>;
  const monto = (v: unknown) =>
    v === null || v === undefined ? null : Decimal.desdeValorPhp(v).toString();
  return {
    medios: itemsGuardados(JSON.stringify(r.cuadre ?? [])),
    contado: monto(r.monto_contado_cajero),
    efectivo: monto(r.efectivo_entregado),
    cerrado: r.cuadre_estado === undefined ? null : Number(r.cuadre_estado) === 1,
  };
}
