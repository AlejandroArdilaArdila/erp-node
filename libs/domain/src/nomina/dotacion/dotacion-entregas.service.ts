import { BadRequestException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { type LegacyEjecutor, type LegacyTx, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import type { ArchivoGenerado } from '@erp/domain/contabilidad';
import { Decimal, mbSubstr, phpString, phpTrim } from '@erp/shared';
import { esFecha } from '../comun/fechas.js';
import { ActasDotacionArchivos } from './actas-dotacion.archivos.js';
import { AvisosDotacion } from './avisos-dotacion.js';
import {
  en,
  FORMAS,
  lista,
  MAX_ACTA_FIRMADA,
  MOTIVOS_DEVOLUCION,
  nombrePeriodo,
  normalizarMedida,
} from './dotacion.js';
import {
  datosActa,
  type Entrega,
  extensionActa,
  resumenPazYSalvo,
} from './dotacion-actas.reglas.js';
import {
  planRegistro,
  claveStock,
  productoPara,
  type ProductoElemento,
} from './dotacion-entregas.reglas.js';
import { formaDe } from './dotacion-empleados.reglas.js';
import {
  fechasSugeridas,
  type ConfigDotacion,
  inventarioActivo,
} from './dotacion-config.reglas.js';
import { DotacionEntregasRepositorio } from './dotacion-entregas.repositorio.js';
import { DotacionRepositorio } from './dotacion.repositorio.js';
import { DotacionService } from './dotacion.service.js';
import { InventarioDotacion } from './inventario-dotacion.js';

const objeto = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const id = (v: unknown): number => Math.trunc(Number(v ?? 0)) || 0;
const bad = (error: string) => new BadRequestException({ error });
const MIME: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  png: 'image/png',
};

/**
 * Entregas de dotación por periodo (reemplaza la mitad de entregas de
 * custom/nomina/class/api_dotacion.class.php y nomina_dotacion_entregas.class.php): periodos por
 * fecha límite con la lista de quién tiene derecho, registro de la entrega (física con inventario
 * por talla, vale o tarjeta), devoluciones, datos del acta y del paz y salvo, acta firmada y
 * avisos. Los permisos nomina.dotacion.read / write los revisa el controlador.
 *
 * Corrige Dolibarr (concurrencia): el PHP leía el periodo y la entrega sin bloquear y movía el
 * inventario en la misma transacción sin candados; dos registros a la vez de la misma entrega
 * podían descontar el inventario dos veces. Ahora el periodo y la entrega se bloquean
 * (`FOR UPDATE`, en ese orden) y lo movido se concilia dentro de la transacción.
 */
@Injectable()
export class DotacionEntregasService {
  constructor(
    private readonly repo: DotacionEntregasRepositorio,
    private readonly config: DotacionRepositorio,
    private readonly dotacion: DotacionService,
    private readonly inventario: InventarioDotacion,
    private readonly avisos: AvisosDotacion,
    private readonly archivos: ActasDotacionArchivos,
    private readonly transacciones: TransaccionesLegado,
  ) {}

  private lectura(): LegacyEjecutor {
    return this.repo.ejecutorLectura();
  }

  /* ─────────────────────────── Periodos ─────────────────────────── */

  /** Tipo de documento del acta: el elegido, el de fábrica (ACTA_DOTACION) o el primero. */
  private async tipoActa(entidad: number, cfg: ConfigDotacion) {
    const tipos = await this.config.actasDisponibles(this.config.ejecutorLectura(), entidad);
    return (
      tipos.find((t) => t.id === cfg.acta_tipo) ??
      tipos.find((t) => t.code === 'ACTA_DOTACION') ??
      tipos[0] ??
      null
    );
  }

  /** GET periodos: periodos, fechas sugeridas, emisores, formas e inventario. */
  async periodos(actor: UsuarioAutenticado, puedeRegistrar: boolean) {
    await this.dotacion.exigirTablas();
    const cfg = await this.dotacion.leerConfig();
    const [periodos, emisores, acta, bodegas] = await Promise.all([
      this.repo.periodos(this.lectura(), actor.entity),
      this.dotacion.listaEmisores(actor.entity),
      this.tipoActa(actor.entity, cfg),
      inventarioActivo(cfg) ? this.inventario.bodegas(actor.entity) : Promise.resolve(null),
    ]);
    return {
      periodos,
      sugeridas: fechasSugeridas(
        cfg.fechas,
        periodos.map((p) => p.fecha_limite),
        this.dotacion.hoy(),
      ),
      emisores: emisores.map((e) => ({ id: e.rowid, label: e.label, tipo: e.tipo })),
      formas: lista(FORMAS),
      activa: cfg.activa,
      puede_registrar: actor.admin || puedeRegistrar,
      acta: acta ? { label: acta.label, disenado: acta.disenado } : null,
      inventario: bodegas ? { fk_entrepot: cfg.inventario.fk_entrepot, bodegas } : null,
      motivos_devolucion: lista(MOTIVOS_DEVOLUCION),
    };
  }

  private async periodo(entidad: number, periodo: number) {
    const [p] = await this.repo.periodos(this.lectura(), entidad, periodo);
    return p ?? null;
  }

  /** Periodo bloqueado en `tx`; con `abierto`, exige que lo esté. */
  private async periodoEditable(tx: LegacyTx, periodo: number, entidad: number, abierto: boolean) {
    const p = await this.repo.bloquearPeriodo(tx, periodo, entidad);
    if (!p) throw new NotFoundException({ error: 'El periodo no existe.' });
    if (abierto && p.estado !== 'ABIERTO') {
      throw bad('El periodo está cerrado; reábrelo para hacer cambios.');
    }
    return p;
  }

  /**
   * Arma o actualiza la lista del periodo con quienes tienen derecho a su fecha límite: las
   * pendientes se rehacen con la configuración actual (grupo, forma, elementos y tallas) y se
   * quitan las de quienes ya no tienen derecho; lo entregado o no entregado no se toca.
   */
  private async sincronizar(
    tx: LegacyTx,
    p: { rowid: number; fecha_limite: string; valor_defecto: string },
    actor: UsuarioAutenticado,
    cfg: ConfigDotacion,
  ) {
    const entidad = actor.entity;
    const [empleados, grupos, emisores, medidas] = await Promise.all([
      this.dotacion.empleadosEvaluados(entidad, p.fecha_limite, null, cfg),
      this.dotacion.grupos(entidad),
      this.dotacion.listaEmisores(entidad),
      this.config.medidas(this.config.ejecutorLectura(), entidad, null),
    ]);
    const porGrupo = new Map(grupos.map((g) => [g.rowid, g]));
    // Emisor que se propone por forma: el predeterminado si es de ese tipo; si no, el único.
    const porTipo = new Map<string, number[]>();
    for (const e of emisores) porTipo.set(e.tipo, [...(porTipo.get(e.tipo) ?? []), e.rowid]);
    const emisorPorForma = new Map<string, number>();
    for (const [tipo, ids] of porTipo) {
      if (cfg.emisor_predeterminado && ids.includes(cfg.emisor_predeterminado)) {
        emisorPorForma.set(tipo, cfg.emisor_predeterminado);
      } else if (ids.length === 1 && ids[0]) emisorPorForma.set(tipo, ids[0]);
    }
    const actuales = await this.repo.entregasDePeriodo(tx, p.rowid);
    const ahora = this.dotacion.ahora();
    const cont = { agregados: 0, actualizados: 0, quitados: 0 };
    const vistos = new Set<number>();
    for (const emp of empleados) {
      vistos.add(emp.fk_user);
      const actual = actuales.get(emp.fk_user);
      if (actual && actual.estado !== 'PENDIENTE') continue;
      if (!emp.aplica) {
        if (actual) {
          await this.repo.borrarEntrega(tx, actual.rowid);
          cont.quitados++;
        }
        continue;
      }
      const g = emp.fk_grupo ? (porGrupo.get(emp.fk_grupo) ?? null) : null;
      const { forma } = formaDe(emp, g, cfg.forma);
      const conValor = forma !== 'FISICA';
      const foto = {
        cargo: emp.cargo,
        fkGrupo: g?.rowid ?? null,
        grupo: g?.label ?? null,
        forma,
        fkEmisor: conValor ? (emisorPorForma.get(forma) ?? null) : null,
        valor: conValor ? p.valor_defecto : '0',
      };
      let idEntrega: number;
      if (actual) {
        idEntrega = actual.rowid;
        await this.repo.rehacerEntrega(tx, idEntrega, foto, actor.id);
        cont.actualizados++;
      } else {
        idEntrega = await this.repo.crearEntrega(
          tx,
          entidad,
          p.rowid,
          emp.fk_user,
          foto,
          actor.id,
          ahora,
        );
        cont.agregados++;
      }
      for (const el of g?.elementos ?? []) {
        const med =
          el.tipo_medida !== 'NINGUNA' ? (medidas.get(emp.fk_user)?.get(el.tipo_medida) ?? '') : '';
        await this.repo.crearDetalle(tx, idEntrega, {
          fkElemento: el.fk_elemento,
          label: el.label,
          tipoMedida: el.tipo_medida,
          medida: med === '' ? null : med,
          cantidad: el.cantidad,
        });
      }
    }
    // Pendientes de empleados que ya no están activos (retirados o sin salario).
    for (const [fk, a] of actuales) {
      if (a.estado === 'PENDIENTE' && !vistos.has(fk)) {
        await this.repo.borrarEntrega(tx, a.rowid);
        cont.quitados++;
      }
    }
    return cont;
  }

  /** POST periodos/abrir: crea el periodo y arma la lista; avisa a quienes entregan. */
  async abrirPeriodo(actor: UsuarioAutenticado, cuerpo: unknown) {
    await this.dotacion.exigirTablas();
    const d = objeto(cuerpo);
    const fecha = phpString(d.fecha_limite);
    if (!esFecha(fecha)) throw bad('Elige la fecha límite del periodo.');
    const valor = this.valorNoNegativo(d.valor_defecto);
    const label = mbSubstr(phpTrim(phpString(d.label)), 100) || nombrePeriodo(fecha);
    const cfg = await this.dotacion.leerConfig();
    const r = await this.transacciones.ejecutar(async (tx) => {
      if (await this.repo.periodoConFecha(tx, actor.entity, fecha)) {
        throw bad('Ya existe un periodo con esa fecha límite.');
      }
      const idP = await this.repo.crearPeriodo(
        tx,
        actor.entity,
        { fecha, label, valor },
        actor.id,
        this.dotacion.ahora(),
      );
      const p = await this.periodoEditable(tx, idP, actor.entity, false);
      return { rowid: idP, ...(await this.sincronizar(tx, p, actor, cfg)) };
    });
    await this.avisos.periodoAbierto(
      cfg,
      actor.entity,
      { rowid: r.rowid, label, fecha_limite: fecha },
      r.agregados,
    );
    return r;
  }

  private valorNoNegativo(v: unknown): string {
    let x: Decimal;
    try {
      x = Decimal.desdeValorPhp(v ?? 0).redondear(2);
    } catch {
      x = Decimal.CERO;
    }
    return x.mayorQue(Decimal.CERO) ? x.toString() : '0';
  }

  /** POST periodos/guardar: nombre, valor por persona y nota. */
  async guardarPeriodo(actor: UsuarioAutenticado, cuerpo: unknown) {
    await this.dotacion.exigirTablas();
    const d = objeto(cuerpo);
    const label = mbSubstr(phpTrim(phpString(d.label)), 100);
    if (label === '') throw bad('Escribe el nombre del periodo.');
    const note = phpTrim(phpString(d.note));
    await this.transacciones.ejecutar(async (tx) => {
      // Como el PHP (periodoEditable exige siempre el periodo abierto).
      const p = await this.periodoEditable(tx, id(d.rowid), actor.entity, true);
      await this.repo.actualizarPeriodo(
        tx,
        p.rowid,
        {
          label,
          valor: this.valorNoNegativo(d.valor_defecto),
          note: note === '' ? null : mbSubstr(note, 255),
        },
        actor.id,
      );
    });
    return { status: 1 };
  }

  /** POST periodos/actualizar: rehace la lista con la configuración actual (solo pendientes). */
  async actualizarPeriodo(actor: UsuarioAutenticado, cuerpo: unknown) {
    await this.dotacion.exigirTablas();
    const cfg = await this.dotacion.leerConfig();
    return this.transacciones.ejecutar(async (tx) => {
      const p = await this.periodoEditable(tx, id(objeto(cuerpo).rowid), actor.entity, true);
      return this.sincronizar(tx, p, actor, cfg);
    });
  }

  /** POST periodos/estado: cierra (solo consulta) o reabre un periodo. */
  async estadoPeriodo(actor: UsuarioAutenticado, cuerpo: unknown) {
    await this.dotacion.exigirTablas();
    const d = objeto(cuerpo);
    const estado = phpString(d.estado);
    if (estado !== 'ABIERTO' && estado !== 'CERRADO') throw bad('Estado no válido.');
    await this.transacciones.ejecutar(async (tx) => {
      const p = await this.periodoEditable(tx, id(d.rowid), actor.entity, false);
      await this.repo.estadoPeriodo(tx, p.rowid, estado, actor.id, this.dotacion.ahora());
    });
    return { status: 1 };
  }

  /** POST periodos/eliminar: solo sin nada entregado ni marcado como no entregado. */
  async eliminarPeriodo(actor: UsuarioAutenticado, cuerpo: unknown) {
    await this.dotacion.exigirTablas();
    await this.transacciones.ejecutar(async (tx) => {
      const p = await this.periodoEditable(tx, id(objeto(cuerpo).rowid), actor.entity, false);
      await this.repo.entregasDePeriodo(tx, p.rowid);
      if ((await this.repo.registradasDePeriodo(tx, p.rowid)) > 0) {
        throw bad('El periodo ya tiene entregas registradas; ciérralo en lugar de eliminarlo.');
      }
      await this.repo.borrarPeriodo(tx, p.rowid);
    });
    return { status: 1 };
  }

  /* ─────────────────────────── Entregas ─────────────────────────── */

  /** GET periodos/{id}/entregas. */
  async entregas(actor: UsuarioAutenticado, periodo: number) {
    await this.dotacion.exigirTablas();
    const p = await this.periodo(actor.entity, periodo);
    if (!p) throw new NotFoundException({ error: 'El periodo no existe.' });
    return {
      periodo: p,
      entregas: await this.repo.entregasPeriodo(this.lectura(), periodo, actor.entity),
    };
  }

  private async entregaCompleta(ej: LegacyEjecutor, idEntrega: number, entidad: number) {
    const e = await this.repo.entregaPorId(ej, idEntrega, entidad);
    if (!e) throw new NotFoundException({ error: 'La entrega no existe.' });
    return { ...e, detalle: await this.repo.detalle(ej, e.rowid) };
  }

  /** GET entregas/{id}: una entrega con sus elementos. */
  async entrega(actor: UsuarioAutenticado, idEntrega: number) {
    await this.dotacion.exigirTablas();
    return this.entregaCompleta(this.lectura(), idEntrega, actor.entity);
  }

  /**
   * POST entregas/registrar: entregada (física, vale o tarjeta), no entregada con motivo o de
   * nuevo pendiente. La física con inventario activo saca de la bodega el producto de cada talla
   * (código DOTE-<id>); al guardar se concilia lo movido, así que volver a guardar no duplica y
   * deshacer devuelve. Avisa al empleado cuando pasa a entregada.
   */
  async registrar(actor: UsuarioAutenticado, cuerpo: unknown) {
    await this.dotacion.exigirTablas();
    const d = objeto(cuerpo);
    const idEntrega = id(d.rowid);
    const cfg = await this.dotacion.leerConfig();
    const previa = await this.entregaCompleta(this.lectura(), idEntrega, actor.entity);
    const [emisores, bodegas, productos] = await Promise.all([
      this.dotacion.listaEmisores(actor.entity),
      inventarioActivo(cfg) ? this.inventario.bodegas(actor.entity) : Promise.resolve([]),
      this.config.productosPorElemento(this.config.ejecutorLectura(), actor.entity),
    ]);
    const codigo = `DOTE-${idEntrega}`;
    const antes = await this.transacciones.ejecutar(async (tx) => {
      await this.periodoEditable(tx, previa.fk_periodo, actor.entity, true);
      await this.repo.bloquearEntrega(tx, idEntrega, actor.entity);
      const e = await this.entregaCompleta(tx, idEntrega, actor.entity);
      const plan = planRegistro(d, {
        entrega: e,
        detalle: e.detalle,
        hoy: this.dotacion.hoy(),
        idAutor: actor.id,
        yaMovida: await this.inventario.tieneMovimientos(tx, codigo),
        inventario: {
          activo: inventarioActivo(cfg),
          bodegaDefecto: cfg.inventario.fk_entrepot,
          bodegas: bodegas.map((b) => b.id),
          productos,
        },
        emisores: emisores.map((x) => x.rowid),
      });
      if (!plan.ok) throw bad(plan.error);
      const pl = plan.valor;
      await this.repo.actualizarEntrega(tx, idEntrega, pl.cambios, actor.id);
      for (const x of pl.detalle) {
        await this.repo.actualizarDetalle(tx, idEntrega, x.det, x);
      }
      if (pl.limpiarProductos) await this.repo.quitarProductosDetalle(tx, idEntrega);
      for (const [tipo, valor] of pl.medidas) {
        await this.config.guardarMedida(tx, actor.entity, e.fk_user, tipo, valor, actor.id);
      }
      if (pl.deseado !== null) {
        const p = await this.repo.bloquearPeriodo(tx, e.fk_periodo, actor.entity);
        await this.inventario.conciliar(tx, {
          codigo,
          deseado: pl.deseado,
          etiqueta: `Dotación ${p?.label ?? ''}: ${e.nombre}`,
          idAutor: actor.id,
          causa: cfg.inventario.causa,
          ahora: this.dotacion.ahora(),
          contabilizarAuto: cfg.contabilizarAuto,
        });
      }
      return e;
    });
    const nueva = await this.entregaCompleta(this.lectura(), idEntrega, actor.entity);
    if (nueva.estado === 'ENTREGADO' && antes.estado !== 'ENTREGADO') {
      const p = await this.periodo(actor.entity, nueva.fk_periodo);
      await this.avisos.entregaRegistrada(cfg, actor.entity, nueva, p?.label ?? '');
    }
    return nueva;
  }

  /**
   * POST entregas/registrar-varias: marca como entregadas varias pendientes con la misma fecha
   * (física con todos sus elementos y tallas; vale o tarjeta con el emisor y valor que tienen).
   * Las que no se pueden vuelven con el porqué.
   */
  async registrarVarias(actor: UsuarioAutenticado, cuerpo: unknown) {
    await this.dotacion.exigirTablas();
    const b = objeto(cuerpo);
    const fecha = phpString(b.fecha_entrega);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw bad('Escribe la fecha de entrega.');
    const ids = [...new Set((Array.isArray(b.ids) ? b.ids : []).map((x) => id(x)))].filter(
      (x) => x > 0,
    );
    let hechas = 0;
    const omitidas: Array<{ nombre: string; motivo: string }> = [];
    for (const idEntrega of ids) {
      const e = await this.repo.entregaPorId(this.lectura(), idEntrega, actor.entity);
      if (!e || e.estado !== 'PENDIENTE') continue;
      try {
        await this.registrar(actor, {
          rowid: idEntrega,
          estado: 'ENTREGADO',
          fecha_entrega: fecha,
          forma_entrega: e.forma_entrega,
          fk_emisor: e.fk_emisor,
          valor: e.valor,
          referencia: e.referencia,
        });
        hechas++;
      } catch (err) {
        if (!(err instanceof HttpException) || err.getStatus() >= 500) throw err;
        const r = err.getResponse();
        omitidas.push({
          nombre: e.nombre,
          motivo:
            typeof r === 'object' && r !== null
              ? phpString((r as { error?: unknown }).error)
              : err.message,
        });
      }
    }
    return { hechas, omitidas, alerta: '' };
  }

  /**
   * POST entregas/inventario: lo que sale de la bodega en una entrega física (producto según la
   * talla del formulario y su existencia en la bodega elegida).
   */
  async inventarioEntrega(actor: UsuarioAutenticado, cuerpo: unknown) {
    await this.dotacion.exigirTablas();
    const b = objeto(cuerpo);
    const e = await this.entregaCompleta(this.lectura(), id(b.rowid), actor.entity);
    const mapa = await this.config.productosPorElemento(
      this.config.ejecutorLectura(),
      actor.entity,
    );
    const bodega = id(b.fk_entrepot);
    const tallas = objeto(b.tallas);
    const productos = new Map<number, number>();
    for (const det of e.detalle) {
      const talla = Object.hasOwn(tallas, String(det.rowid))
        ? phpString(tallas[String(det.rowid)])
        : det.medida;
      productos.set(det.rowid, productoPara(mapa.get(det.fk_elemento ?? 0), talla));
    }
    const ids = [...productos.values()].filter((p) => p > 0);
    const { refs, existencias } = await this.inventario.existencias(actor.entity, ids, bodega);
    const out: Record<string, { fk_product: number; ref: string; existencia: string | null }> = {};
    for (const [det, p] of productos) {
      out[String(det)] = {
        fk_product: p,
        ref: p > 0 ? (refs.get(p) ?? '') : '',
        existencia: p > 0 ? (existencias.get(p) ?? '0') : null,
      };
    }
    return out;
  }

  /* ─────────────────────────── Devoluciones ─────────────────────────── */

  /** GET entregas/{id}/devoluciones. */
  async devoluciones(actor: UsuarioAutenticado, idEntrega: number) {
    await this.dotacion.exigirTablas();
    return this.repo.devoluciones(this.lectura(), idEntrega, actor.entity);
  }

  private async conDevoluciones(entidad: number, idEntrega: number) {
    return {
      entrega: await this.entregaCompleta(this.lectura(), idEntrega, entidad),
      devoluciones: await this.repo.devoluciones(this.lectura(), idEntrega, entidad),
      alerta: '',
    };
  }

  /**
   * POST entregas/devolucion: devolución de elementos de una entrega física (cambio de talla,
   * retiro, defecto u otro). Cada fila es una devolución propia (código DOTD-<id>); en un cambio
   * de talla sale el producto de la talla nueva y la ficha queda con ella. No exige el periodo
   * abierto. Corrige Dolibarr: lo disponible por devolver se revisaba sin bloquear la entrega y
   * sin sumar dos filas del mismo elemento; ahora la entrega se bloquea y se acumula.
   */
  async registrarDevolucion(actor: UsuarioAutenticado, cuerpo: unknown) {
    await this.dotacion.exigirTablas();
    const d = objeto(cuerpo);
    const idEntrega = id(d.fk_entrega);
    const cfg = await this.dotacion.leerConfig();
    const conInv = inventarioActivo(cfg);
    const [bodegas, mapa] = await Promise.all([
      conInv ? this.inventario.bodegas(actor.entity) : Promise.resolve([]),
      conInv
        ? this.config.productosPorElemento(this.config.ejecutorLectura(), actor.entity)
        : Promise.resolve(new Map<number, ProductoElemento[]>()),
    ]);
    const hoy = this.dotacion.hoy();
    await this.transacciones.ejecutar(async (tx) => {
      if (!(await this.repo.bloquearEntrega(tx, idEntrega, actor.entity))) {
        throw new NotFoundException({ error: 'La entrega no existe.' });
      }
      const e = await this.entregaCompleta(tx, idEntrega, actor.entity);
      if (e.estado !== 'ENTREGADO' || e.forma_entrega !== 'FISICA') {
        throw bad('Solo se puede devolver lo de una entrega física ya entregada.');
      }
      const fecha = phpString(d.fecha);
      if (!esFecha(fecha)) throw bad('Escribe la fecha de la devolución.');
      if (fecha > hoy) throw bad('La fecha de la devolución no puede ser futura.');
      if (e.fecha_entrega && fecha < e.fecha_entrega) {
        throw bad('La devolución no puede ser anterior a la entrega.');
      }
      const motivo = phpString(d.motivo);
      if (!en(MOTIVOS_DEVOLUCION, motivo)) throw bad('Elige el motivo de la devolución.');
      const reingresa = !!d.reingresa && d.reingresa !== '0';
      const obs = phpTrim(phpString(d.observaciones));
      if (motivo === 'OTRO' && [...obs].length < 5) {
        throw bad('Escribe en las observaciones por qué se devuelve.');
      }
      const bodega = id(d.fk_entrepot) || e.fk_entrepot || cfg.inventario.fk_entrepot || 0;
      const porDet = new Map(e.detalle.map((x) => [x.rowid, x]));
      const usado = new Map<number, number>();
      const filas: Array<{
        det: (typeof e.detalle)[number];
        cantidad: number;
        nueva: string;
        prod: number;
        prodNuevo: number;
      }> = [];
      for (const x of Array.isArray(d.filas) ? d.filas : []) {
        const f = objeto(x);
        const det = porDet.get(id(f.fk_det));
        const cant = Math.trunc(Number(f.cantidad ?? 0)) || 0;
        if (!det || !det.entregado || cant < 1) continue;
        const disp = det.cantidad - det.devuelto - (usado.get(det.rowid) ?? 0);
        if (cant > disp) throw bad(`De ${det.label} solo quedan ${disp} por devolver.`);
        usado.set(det.rowid, (usado.get(det.rowid) ?? 0) + cant);
        let nueva = normalizarMedida(f.medida_nueva);
        if (motivo === 'TALLA') {
          if (det.tipo_medida === 'NINGUNA')
            throw bad(`${det.label} no tiene talla: elige otro motivo.`);
          if (nueva === '') throw bad(`Escribe la talla nueva de ${det.label}.`);
          if (nueva === det.medida.toUpperCase()) {
            throw bad(`La talla nueva de ${det.label} es la misma que se entregó.`);
          }
          if ([...nueva].length > 20) throw bad(`La talla de ${det.label} es muy larga.`);
        } else nueva = '';
        let prod = 0;
        let prodNuevo = 0;
        if (conInv) {
          if (reingresa) {
            prod =
              det.fk_product ||
              Math.max(0, productoPara(mapa.get(det.fk_elemento ?? 0), det.medida));
          }
          if (nueva !== '') {
            prodNuevo = productoPara(mapa.get(det.fk_elemento ?? 0), nueva);
            if (prodNuevo === -1) {
              throw bad(
                `No hay producto del inventario para ${det.label} talla ${nueva}: agrégalo en Configuración › Dotación › Elementos.`,
              );
            }
          }
          if ((prod || prodNuevo) && !bodega) throw bad('Elige la bodega.');
        }
        filas.push({ det, cantidad: cant, nueva, prod, prodNuevo });
      }
      if (filas.length === 0) throw bad('Marca al menos un elemento y la cantidad que devuelve.');
      if (bodega && conInv && !bodegas.some((b) => b.id === bodega)) {
        throw bad('La bodega elegida no existe o está cerrada.');
      }
      const etiqueta = `Devolución de dotación: ${e.nombre}`;
      const ahora = this.dotacion.ahora();
      for (const f of filas) {
        const idDev = await this.repo.crearDevolucion(
          tx,
          actor.entity,
          {
            fkEntrega: e.rowid,
            fkDet: f.det.rowid,
            fkUser: e.fk_user,
            fecha,
            cantidad: f.cantidad,
            motivo,
            reingresa,
            fkEntrepot: f.prod || f.prodNuevo ? bodega : null,
            fkProduct: f.prod || null,
            medidaNueva: f.nueva === '' ? null : f.nueva,
            fkProductNuevo: f.prodNuevo || null,
            observaciones: obs === '' ? null : mbSubstr(obs, 255),
          },
          actor.id,
          ahora,
        );
        const deseado = new Map<string, Decimal>();
        const cant = Decimal.desdeTexto(String(f.cantidad));
        if (f.prod) deseado.set(claveStock(f.prod, bodega), cant);
        if (f.prodNuevo) {
          const k = claveStock(f.prodNuevo, bodega);
          deseado.set(k, (deseado.get(k) ?? Decimal.CERO).restar(cant));
        }
        if (deseado.size > 0) {
          await this.inventario.conciliar(tx, {
            codigo: `DOTD-${idDev}`,
            deseado,
            etiqueta,
            idAutor: actor.id,
            causa: cfg.inventario.causa,
            ahora,
            contabilizarAuto: cfg.contabilizarAuto,
          });
        }
        // Cambio de talla: la ficha queda con la talla nueva.
        if (f.nueva !== '' && f.det.tipo_medida) {
          await this.config.guardarMedida(
            tx,
            actor.entity,
            e.fk_user,
            f.det.tipo_medida,
            f.nueva,
            actor.id,
          );
        }
      }
    });
    return this.conDevoluciones(actor.entity, idEntrega);
  }

  /** POST devoluciones/anular: revierte su inventario (la talla de la ficha no se toca). */
  async anularDevolucion(actor: UsuarioAutenticado, cuerpo: unknown) {
    await this.dotacion.exigirTablas();
    const idDev = id(objeto(cuerpo).rowid);
    const dv = await this.repo.devolucion(this.lectura(), idDev, actor.entity);
    if (!dv) throw new NotFoundException({ error: 'La devolución no existe.' });
    const cfg = await this.dotacion.leerConfig();
    await this.transacciones.ejecutar(async (tx) => {
      await this.repo.bloquearEntrega(tx, dv.fkEntrega, actor.entity);
      if ((await this.repo.estadoDevolucionBloqueada(tx, idDev)) !== 'ACTIVA') {
        throw bad('La devolución ya estaba anulada.');
      }
      const ahora = this.dotacion.ahora();
      await this.inventario.conciliar(tx, {
        codigo: `DOTD-${idDev}`,
        deseado: new Map(),
        etiqueta: `Anulación de devolución de dotación: ${dv.nombre}`,
        idAutor: actor.id,
        causa: cfg.inventario.causa,
        ahora,
        contabilizarAuto: cfg.contabilizarAuto,
      });
      await this.repo.anularDevolucion(tx, idDev, actor.id, ahora);
    });
    return this.conDevoluciones(actor.entity, dv.fkEntrega);
  }

  /* ─────────────────────────── Acta y paz y salvo ─────────────────────────── */

  /**
   * GET entregas/{id}/acta: variables y filas del acta ([PERIODO], [FECHA_ENTREGA]…, filas EL_*)
   * para generar el documento. El PDF lo sigue generando Dolibarr (documentos del empleado).
   */
  async datosActa(actor: UsuarioAutenticado, idEntrega: number) {
    await this.dotacion.exigirTablas();
    const e = await this.entregaCompleta(this.lectura(), idEntrega, actor.entity);
    const p = await this.periodo(actor.entity, e.fk_periodo);
    return datosActa(e, e.detalle, p ? { label: p.label, fecha_limite: p.fecha_limite } : null);
  }

  /** POST entregas/acta-firmada: guarda el acta firmada (PDF, JPG o PNG en base64, ≤ 10 MB). */
  async actaFirmada(actor: UsuarioAutenticado, cuerpo: unknown) {
    await this.dotacion.exigirTablas();
    const b = objeto(cuerpo);
    const idEntrega = id(b.rowid);
    const e = await this.entregaCompleta(this.lectura(), idEntrega, actor.entity);
    if (e.estado !== 'ENTREGADO')
      throw bad('Solo se sube el acta firmada de una entrega registrada.');
    const b64 = phpString(b.base64).replace(/^data:[^,]*,/, '');
    const bin = /^[A-Za-z0-9+/\s]*={0,2}\s*$/.test(b64)
      ? Buffer.from(b64, 'base64')
      : Buffer.alloc(0);
    if (bin.length === 0) throw bad('El archivo llegó dañado.');
    if (bin.length > MAX_ACTA_FIRMADA) throw bad('El archivo pesa más de 10 MB.');
    const ext = extensionActa(bin);
    if (!ext) throw bad('Sube el acta en PDF, JPG o PNG.');
    const archivo = `acta_dotacion_firmada_${e.fk_periodo}_${e.rowid}.${ext}`;
    await this.archivos.guardar(e.fk_user, archivo, bin);
    await this.transacciones.ejecutar((tx) =>
      this.repo.guardarActaFirmada(tx, e.rowid, archivo, actor.id),
    );
    return this.entregaCompleta(this.lectura(), idEntrega, actor.entity);
  }

  /** GET entregas/{id}/archivo?cual=acta|firmada: el acta generada o la firmada. */
  async archivo(
    actor: UsuarioAutenticado,
    idEntrega: number,
    cual: unknown,
  ): Promise<ArchivoGenerado> {
    await this.dotacion.exigirTablas();
    const firmada = cual === 'firmada';
    const conDocs = !firmada && (await this.repo.documentosGenerados());
    const a = await this.repo.archivosActa(this.lectura(), idEntrega, actor.entity, conDocs);
    const nombre = a ? (firmada ? a.firmada : a.acta) : null;
    if (!a || !nombre) {
      throw bad(firmada ? 'No se ha subido el acta firmada.' : 'No se ha generado el acta.');
    }
    const contenido = await this.archivos.leer(a.fkUser, nombre);
    if (!contenido) throw new NotFoundException({ error: 'El archivo ya no está en el servidor.' });
    const base = nombre.split(/[\\/]/).pop() ?? nombre;
    const ext = base.slice(base.lastIndexOf('.') + 1).toLowerCase();
    return { nombre: base, tipo: MIME[ext] ?? 'application/octet-stream', contenido };
  }

  /**
   * GET empleado/{id}/paz-y-salvo?hasta=AAAA-MM-DD: estado de la dotación del empleado para el paz
   * y salvo ([DOTACION_RESUMEN], [DOTACION_ESTADO]… y filas DT_*); vacío con la dotación apagada.
   */
  async pazYSalvo(actor: UsuarioAutenticado, idUsuario: number, hasta: unknown) {
    await this.dotacion.exigirTablas();
    const cfg = await this.dotacion.leerConfig();
    if (!cfg.activa) return resumenPazYSalvo(false, []);
    const h = typeof hasta === 'string' && esFecha(hasta) ? hasta : null;
    const entregas: Array<{ periodo: string; entrega: Entrega }> = await this.repo.entregasEmpleado(
      this.lectura(),
      idUsuario,
      actor.entity,
      h,
    );
    return resumenPazYSalvo(true, entregas);
  }
}
