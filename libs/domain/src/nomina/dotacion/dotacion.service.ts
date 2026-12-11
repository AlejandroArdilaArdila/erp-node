import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { esClaveDuplicada, type LegacyTx, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import {
  Decimal,
  formatearFecha,
  formatearFechaHora,
  mbSubstr,
  phpString,
  phpTrim,
  Reloj,
} from '@erp/shared';
import {
  CANALES_AVISO,
  catalogos,
  CONSTANTES_DOTACION,
  en,
  FORMAS,
  FORMATOS_CARGA,
  lista,
  normalizarCargo,
  SUGERENCIAS_MEDIDA,
  TIPOS_ELEMENTO,
  TIPOS_EMISOR,
  TIPOS_MEDIDA,
} from './dotacion.js';
import { productosTexto } from './dotacion-entregas.reglas.js';
import {
  type EmpleadoEvaluado,
  evaluarEmpleado,
  formaDe,
  type Grupo,
  medidasFicha,
  validarFichaEmpleado,
} from './dotacion-empleados.reglas.js';
import {
  proximaFechaLimite,
  validarConfig,
  type ConfigDotacion,
  contratosConDerecho,
  leerConfig,
} from './dotacion-config.reglas.js';
import { type DatosEmisor, DotacionRepositorio } from './dotacion.repositorio.js';
import { InventarioDotacion } from './inventario-dotacion.js';

/** Mensaje cuando Dolibarr aún no creó las tablas (módulo nómina sin actualizar). */
export const MENSAJE_DOTACION_SIN_TABLAS =
  'La dotación aún no está disponible: falta actualizar el módulo de Nómina.';

/** Entidad de las constantes del módulo (dolibarr_set_const con conf->entity). */
const ENTIDAD_CONST = 1;

const objeto = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const id = (v: unknown): number => Math.trunc(Number(v ?? 0)) || 0;
const bad = (error: string) => new BadRequestException({ error });

/**
 * Dotación de ley: configuración general, emisores, elementos, grupos por cargo y ficha del
 * empleado (reemplaza la mitad de configuración de custom/nomina/class/api_dotacion.class.php y
 * nomina_dotacion.class.php). La configuración es solo de administradores (lo revisa aquí, como
 * el PHP); la ficha del empleado exige nomina.liquidador.write (lo revisa el controlador).
 */
@Injectable()
export class DotacionService {
  constructor(
    private readonly repo: DotacionRepositorio,
    private readonly constantes: ConstantesService,
    private readonly inventario: InventarioDotacion,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  hoy(): string {
    return formatearFecha(this.reloj.ahora());
  }

  ahora(): string {
    return formatearFechaHora(this.reloj.ahora());
  }

  /** 503 si el módulo nómina de Dolibarr aún no creó las tablas de dotación. */
  async exigirTablas(): Promise<void> {
    if (!(await this.repo.instalada())) {
      throw new ServiceUnavailableException({ error: MENSAJE_DOTACION_SIN_TABLAS });
    }
  }

  private exigirAdmin(actor: UsuarioAutenticado): void {
    if (!actor.admin) {
      throw new ForbiddenException({
        error: 'Solo un administrador puede cambiar la configuración de dotación.',
      });
    }
  }

  private async antesDeConfigurar(actor: UsuarioAutenticado): Promise<void> {
    this.exigirAdmin(actor);
    await this.exigirTablas();
  }

  /** Configuración de llx_const. */
  async leerConfig(): Promise<ConfigDotacion> {
    return leerConfig(await this.constantes.valores([...CONSTANTES_DOTACION]));
  }

  /* ─────────────────────────── Evaluación ─────────────────────────── */

  /**
   * Empleados evaluados a una fecha límite (cargarEmpleados): todos los activos con salario, o
   * solo `idUsuario` (aunque esté retirado).
   */
  async empleadosEvaluados(
    entidad: number,
    fecha: string,
    idUsuario: number | null = null,
    config?: ConfigDotacion,
  ): Promise<EmpleadoEvaluado[]> {
    const ej = this.repo.ejecutorLectura();
    const cfg = config ?? (await this.leerConfig());
    const [contratos, smmlv, cargos, empleados] = await Promise.all([
      this.repo.contratos(ej),
      this.repo.smmlv(ej, Number(fecha.slice(0, 4))),
      this.repo.cargosAsignados(ej, entidad),
      this.repo.empleados(ej, entidad, idUsuario),
    ]);
    const cx = {
      config: cfg,
      contratos: contratosConDerecho(contratos, cfg.contratos),
      smmlv,
      gruposCargo: new Map(cargos.map((c) => [c.cargo, c.fk_grupo])),
      fecha,
    };
    return empleados.map((e) => evaluarEmpleado(e, cx));
  }

  /** Grupos activos con elementos, cargos y cuántos empleados activos caen en cada uno. */
  async grupos(entidad: number, empleados?: readonly EmpleadoEvaluado[]): Promise<Grupo[]> {
    const ej = this.repo.ejecutorLectura();
    const filas = await this.repo.grupos(ej, entidad);
    if (filas.length === 0) return [];
    const ids = filas.map((g) => g.rowid);
    const [elementos, cargos, emps] = await Promise.all([
      this.repo.elementosDeGrupos(ej, ids),
      this.repo.cargosAsignados(ej, entidad),
      empleados
        ? Promise.resolve(empleados)
        : this.leerConfig().then((c) =>
            this.empleadosEvaluados(entidad, proximaFechaLimite(c.fechas, this.hoy()), null, c),
          ),
    ]);
    return filas.map((g) => ({
      rowid: g.rowid,
      label: g.label,
      forma_entrega: g.forma_entrega,
      forma_label: g.forma_entrega
        ? en(FORMAS, g.forma_entrega)
          ? FORMAS[g.forma_entrega]
          : g.forma_entrega
        : 'Predeterminada',
      note: g.note,
      elementos: elementos.filter((e) => e.fk_grupo === g.rowid).map(({ fk_grupo: _g, ...e }) => e),
      cargos: cargos.filter((c) => c.fk_grupo === g.rowid).map((c) => c.cargo),
      empleados: emps.filter((e) => e.fk_grupo === g.rowid).length,
    }));
  }

  /* ─────────────────────────── Configuración general ─────────────────────────── */

  private async configPublica(entidad: number, cfg: ConfigDotacion) {
    const ej = this.repo.ejecutorLectura();
    const [contratos, usuarios, actas, bodegas, causas] = await Promise.all([
      this.repo.contratos(ej),
      this.repo.usuariosActivos(ej, entidad),
      this.repo.actasDisponibles(ej, entidad),
      this.inventario.bodegas(entidad),
      this.inventario.causas(),
    ]);
    return {
      activa: cfg.activa,
      forma: cfg.forma,
      tope_smmlv: cfg.tope_smmlv,
      meses_minimos: cfg.meses_minimos,
      fechas: cfg.fechas,
      emisor_predeterminado: cfg.emisor_predeterminado,
      acta_tipo: cfg.acta_tipo,
      avisos: cfg.avisos,
      canales_aviso: lista(CANALES_AVISO),
      usuarios,
      actas: actas.map((a) => ({ id: a.id, label: a.label })),
      inventario: { ...cfg.inventario, modulo: cfg.moduloStock ? 1 : 0, bodegas, causas },
      contratos: contratosConDerecho(contratos, cfg.contratos),
      formas: lista(FORMAS),
    };
  }

  /** GET config: configuración general, catálogos y próxima fecha límite. */
  async config(actor: UsuarioAutenticado) {
    await this.antesDeConfigurar(actor);
    const cfg = await this.leerConfig();
    return {
      config: await this.configPublica(actor.entity, cfg),
      catalogos: catalogos(),
      proxima_fecha: proximaFechaLimite(cfg.fechas, this.hoy()),
    };
  }

  /**
   * POST config/guardar. Corrige Dolibarr: el PHP escribía constante por constante y validaba el
   * acta y el inventario después de haber guardado las demás (un error dejaba la configuración a
   * medias); ahora se valida todo antes y se escribe en una sola transacción.
   */
  async guardarConfig(actor: UsuarioAutenticado, cuerpo: unknown) {
    await this.antesDeConfigurar(actor);
    const v = validarConfig(objeto(cuerpo));
    if (!v.ok) throw bad(v.error);
    const { cambios, emisor, acta, inventario } = v.valor;
    const ej = this.repo.ejecutorLectura();
    if (
      emisor &&
      !(await this.repo.activoExiste(ej, 'nomina_dotacion_emisor', emisor, actor.entity))
    ) {
      throw bad('El emisor elegido no existe.');
    }
    if (acta && !(await this.repo.actasDisponibles(ej, actor.entity)).some((a) => a.id === acta)) {
      throw bad('El formato de acta elegido no existe.');
    }
    if (inventario) {
      const cfg = await this.leerConfig();
      const [bodegas, causas] = await Promise.all([
        this.inventario.bodegas(actor.entity),
        this.inventario.causas(),
      ]);
      if (inventario.bodega && !bodegas.some((b) => b.id === inventario.bodega)) {
        throw bad('La bodega elegida no existe o está cerrada.');
      }
      if (inventario.activo && !inventario.bodega) {
        throw bad('Elige la bodega de donde sale la dotación.');
      }
      if (inventario.causa !== '' && !causas.some((c) => c.id === inventario.causa)) {
        throw bad('La causa elegida no existe.');
      }
      if (inventario.activo && causas.length > 0 && inventario.causa === '') {
        throw bad('Elige la causa del movimiento: su cuenta es la del gasto de dotación.');
      }
      if (inventario.activo && !cfg.moduloStock) {
        throw bad('El módulo de inventario no está activo en esta empresa.');
      }
      cambios.push(
        ['NOMINA_DOTACION_STOCK', inventario.activo ? '1' : '0'],
        ['NOMINA_DOTACION_BODEGA', inventario.bodega ? String(inventario.bodega) : ''],
        ['NOMINA_DOTACION_CAUSA_STOCK', inventario.causa],
      );
    }
    await this.transacciones.ejecutar(async (tx) => {
      for (const [k, val] of cambios) await this.constantes.guardar(tx, k, val, ENTIDAD_CONST);
    });
    const cfg = await this.leerConfig();
    return {
      status: 1,
      config: await this.configPublica(actor.entity, cfg),
      proxima_fecha: proximaFechaLimite(cfg.fechas, this.hoy()),
    };
  }

  /* ─────────────────────────── Emisores ─────────────────────────── */

  /** Emisores activos con sus etiquetas (getEmisores). */
  async listaEmisores(entidad: number) {
    return (await this.repo.emisores(this.repo.ejecutorLectura(), entidad)).map((e) => ({
      ...e,
      tipo_label: en(TIPOS_EMISOR, e.tipo) ? TIPOS_EMISOR[e.tipo] : e.tipo,
      formato_label: en(FORMATOS_CARGA, e.formato_carga)
        ? FORMATOS_CARGA[e.formato_carga]
        : e.formato_carga,
    }));
  }

  async emisores(actor: UsuarioAutenticado) {
    await this.antesDeConfigurar(actor);
    return this.listaEmisores(actor.entity);
  }

  /** POST emisores/guardar (saveEmisor). */
  async guardarEmisor(actor: UsuarioAutenticado, cuerpo: unknown) {
    await this.antesDeConfigurar(actor);
    const d = objeto(cuerpo);
    const rowid = id(d.rowid);
    const label = phpTrim(phpString(d.label));
    const fkSoc = id(d.fk_soc);
    const tipo = d.tipo === undefined ? 'TARJETA' : phpString(d.tipo);
    const formato = d.formato_carga === undefined ? 'GENERICO' : phpString(d.formato_carga);
    const meses =
      d.meses_inactividad === undefined ||
      d.meses_inactividad === null ||
      d.meses_inactividad === ''
        ? null
        : Math.trunc(Number(d.meses_inactividad));
    const dinero = (v: unknown) => {
      const x = Decimal.desdeValorPhp(v ?? 0).redondear(2);
      return x.mayorQue(Decimal.CERO) ? x.toString() : '0';
    };
    if (label === '') throw bad('Escribe el nombre del emisor.');
    if ([...label].length > 100) throw bad('El nombre del emisor es muy largo.');
    const ej = this.repo.ejecutorLectura();
    if (!fkSoc || !(await this.repo.existeTercero(ej, fkSoc, actor.entity))) {
      throw bad('Elige el tercero del emisor.');
    }
    if (!en(TIPOS_EMISOR, tipo)) throw bad('Tipo de emisor no válido.');
    if (!en(FORMATOS_CARGA, formato)) throw bad('Formato de carga no válido.');
    if (meses !== null && (!Number.isFinite(meses) || meses < 1 || meses > 60)) {
      throw bad('Los meses de inactividad deben estar entre 1 y 60.');
    }
    const datos: DatosEmisor = {
      label,
      fkSoc,
      tipo,
      formato,
      meses,
      saldoMinimo: dinero(d.saldo_minimo),
      costoReposicion: dinero(d.costo_reposicion),
      sinEfectivo: !!d.sin_efectivo && d.sin_efectivo !== '0',
    };
    const nuevo = await this.transacciones.ejecutar(async (tx) => {
      if (
        rowid &&
        !(await this.repo.activoExiste(tx, 'nomina_dotacion_emisor', rowid, actor.entity))
      ) {
        throw new NotFoundException({ error: 'El emisor no existe.' });
      }
      if (
        await this.repo.nombreUsado(tx, 'nomina_dotacion_emisor', label, rowid, actor.entity, true)
      ) {
        throw bad(`Ya existe un emisor llamado '${label}'.`);
      }
      if (rowid) {
        await this.repo.actualizarEmisor(tx, rowid, actor.entity, datos, actor.id);
        return rowid;
      }
      return this.repo.crearEmisor(tx, actor.entity, datos, actor.id, this.ahora());
    });
    return { status: 1, rowid: nuevo, emisores: await this.listaEmisores(actor.entity) };
  }

  /** POST emisores/eliminar: borrado lógico; si era el predeterminado, se quita. */
  async eliminarEmisor(actor: UsuarioAutenticado, cuerpo: unknown) {
    await this.antesDeConfigurar(actor);
    const rowid = id(objeto(cuerpo).rowid);
    const cfg = await this.leerConfig();
    await this.transacciones.ejecutar(async (tx) => {
      await this.repo.desactivarEmisor(tx, rowid, actor.entity, actor.id);
      if (cfg.emisor_predeterminado === rowid) {
        await this.constantes.guardar(tx, 'NOMINA_DOTACION_EMISOR', '', ENTIDAD_CONST);
      }
    });
    return { status: 1, emisores: await this.listaEmisores(actor.entity) };
  }

  /** GET terceros: para elegir el emisor. */
  async terceros(actor: UsuarioAutenticado, q: unknown, incluir: unknown) {
    await this.antesDeConfigurar(actor);
    return this.repo.buscarTerceros(
      this.repo.ejecutorLectura(),
      mbSubstr(phpTrim(phpString(q)), 100),
      id(incluir),
      actor.entity,
    );
  }

  /** GET productos: del inventario, para ligar a un elemento. */
  async productos(actor: UsuarioAutenticado, q: unknown, ids: unknown) {
    await this.antesDeConfigurar(actor);
    const incluir = phpString(ids)
      .split(',')
      .map((x) => id(x))
      .filter((x) => x > 0);
    return this.inventario.buscarProductos(actor.entity, phpString(q), incluir);
  }

  /* ─────────────────────────── Elementos ─────────────────────────── */

  async listaElementos(entidad: number) {
    const ej = this.repo.ejecutorLectura();
    const [filas, productos] = await Promise.all([
      this.repo.elementos(ej, entidad),
      this.repo.productosPorElemento(ej, entidad),
    ]);
    return filas.map((o) => {
      const prods = productos.get(o.rowid) ?? [];
      return {
        rowid: o.rowid,
        label: o.label,
        productos: prods,
        productos_txt: productosTexto(prods),
        tipo: o.tipo,
        tipo_label: en(TIPOS_ELEMENTO, o.tipo) ? TIPOS_ELEMENTO[o.tipo] : o.tipo,
        tipo_medida: o.tipo_medida,
        tipo_medida_label: en(TIPOS_MEDIDA, o.tipo_medida)
          ? TIPOS_MEDIDA[o.tipo_medida]
          : o.tipo_medida,
        grupos: o.grupos,
      };
    });
  }

  async elementos(actor: UsuarioAutenticado) {
    await this.antesDeConfigurar(actor);
    return this.listaElementos(actor.entity);
  }

  /**
   * POST elementos/guardar (saveElemento con sus productos por talla). Corrige Dolibarr: elemento
   * y productos se guardaban en dos pasos; un producto inválido dejaba el elemento guardado a
   * medias. Ahora se valida todo y se guarda en una transacción.
   */
  async guardarElemento(actor: UsuarioAutenticado, cuerpo: unknown) {
    await this.antesDeConfigurar(actor);
    const d = objeto(cuerpo);
    const rowid = id(d.rowid);
    const label = phpTrim(phpString(d.label));
    const tipo = d.tipo === undefined ? 'LEY' : phpString(d.tipo);
    const tipoMedida = d.tipo_medida === undefined ? 'NINGUNA' : phpString(d.tipo_medida);
    if (label === '') throw bad('Escribe el nombre del elemento.');
    if ([...label].length > 100) throw bad('El nombre del elemento es muy largo.');
    if (!en(TIPOS_ELEMENTO, tipo)) throw bad('Tipo de elemento no válido.');
    if (!en(TIPOS_MEDIDA, tipoMedida)) throw bad('Tipo de medida no válido.');
    let productos: Array<[string, number]> | null = null;
    if (d.productos !== undefined) {
      const p = await this.inventario.validarProductos(actor.entity, d.productos);
      if (!p.ok) throw bad(p.error);
      productos = p.valor;
    }
    const datos = { label, tipo, tipoMedida };
    const nuevo = await this.duplicadoComo400(`Ya existe un elemento llamado '${label}'.`, (tx) =>
      this.guardarElementoTx(tx, actor, rowid, datos, productos, label),
    );
    return { status: 1, rowid: nuevo, elementos: await this.listaElementos(actor.entity) };
  }

  private async guardarElementoTx(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    rowid: number,
    datos: { label: string; tipo: string; tipoMedida: string },
    productos: Array<[string, number]> | null,
    label: string,
  ): Promise<number> {
    if (
      rowid &&
      !(await this.repo.activoExiste(tx, 'nomina_dotacion_elemento', rowid, actor.entity))
    ) {
      throw new NotFoundException({ error: 'El elemento no existe.' });
    }
    if (
      await this.repo.nombreUsado(tx, 'nomina_dotacion_elemento', label, rowid, actor.entity, false)
    ) {
      throw bad(`Ya existe un elemento llamado '${label}'.`);
    }
    let elId = rowid;
    if (rowid) await this.repo.actualizarElemento(tx, rowid, actor.entity, datos, actor.id);
    else elId = await this.repo.crearElemento(tx, actor.entity, datos, actor.id, this.ahora());
    if (productos) await this.repo.guardarProductos(tx, actor.entity, elId, productos);
    return elId;
  }

  /** Transacción en la que una clave única repetida (nombre o cargo) responde 400. */
  private async duplicadoComo400<T>(mensaje: string, fn: (tx: LegacyTx) => Promise<T>): Promise<T> {
    try {
      return await this.transacciones.ejecutar(fn);
    } catch (e) {
      if (esClaveDuplicada(e)) throw bad(mensaje);
      throw e;
    }
  }

  /** POST elementos/eliminar: solo si no está en ningún grupo; libera el nombre. */
  async eliminarElemento(actor: UsuarioAutenticado, cuerpo: unknown) {
    await this.antesDeConfigurar(actor);
    const rowid = id(objeto(cuerpo).rowid);
    await this.transacciones.ejecutar(async (tx) => {
      const grupos = await this.repo.gruposDeElemento(tx, rowid);
      if (grupos.length > 0) {
        throw bad(
          `El elemento está en los grupos: ${grupos.join(', ')}. Quítalo de ellos primero.`,
        );
      }
      await this.repo.desactivarElemento(tx, rowid, actor.entity, actor.id);
    });
    return { status: 1, elementos: await this.listaElementos(actor.entity) };
  }

  /* ─────────────────────────── Grupos ─────────────────────────── */

  /** Cargos de los empleados activos con su grupo, más los asignados sin empleados (getCargos). */
  private async cargos(entidad: number, empleados: readonly EmpleadoEvaluado[]) {
    const asignados = await this.repo.cargosAsignados(this.repo.ejecutorLectura(), entidad);
    const porCargo = new Map(asignados.map((a) => [a.cargo, a]));
    const out = new Map<
      string,
      {
        cargo: string;
        empleados: number;
        con_derecho: number;
        fk_grupo: number | null;
        grupo: string | null;
      }
    >();
    for (const e of empleados) {
      const a = porCargo.get(e.cargo);
      const c = out.get(e.cargo) ?? {
        cargo: e.cargo,
        empleados: 0,
        con_derecho: 0,
        fk_grupo: a?.fk_grupo ?? null,
        grupo: a?.grupo ?? null,
      };
      c.empleados++;
      if (e.aplica) c.con_derecho++;
      out.set(e.cargo, c);
    }
    for (const a of asignados) {
      if (!out.has(a.cargo)) {
        out.set(a.cargo, {
          cargo: a.cargo,
          empleados: 0,
          con_derecho: 0,
          fk_grupo: a.fk_grupo,
          grupo: a.grupo,
        });
      }
    }
    return [...out.values()].sort((a, b) => (a.cargo < b.cargo ? -1 : a.cargo > b.cargo ? 1 : 0));
  }

  private async gruposYCargos(entidad: number) {
    const cfg = await this.leerConfig();
    const empleados = await this.empleadosEvaluados(
      entidad,
      proximaFechaLimite(cfg.fechas, this.hoy()),
      null,
      cfg,
    );
    const [grupos, cargos] = await Promise.all([
      this.grupos(entidad, empleados),
      this.cargos(entidad, empleados),
    ]);
    return { grupos, cargos };
  }

  /** GET grupos: con elementos, cargos y empleados, más los cargos de los empleados activos. */
  async listaGrupos(actor: UsuarioAutenticado) {
    await this.antesDeConfigurar(actor);
    return this.gruposYCargos(actor.entity);
  }

  private async guardarGrupoInterno(
    actor: UsuarioAutenticado,
    d: Record<string, unknown>,
  ): Promise<number> {
    const rowid = id(d.rowid);
    const label = phpTrim(phpString(d.label));
    const formaTxt = phpString(d.forma_entrega);
    const note = phpTrim(phpString(d.note));
    if (label === '') throw bad('Escribe el nombre del grupo.');
    if ([...label].length > 100) throw bad('El nombre del grupo es muy largo.');
    if (formaTxt !== '' && !en(FORMAS, formaTxt)) throw bad('Forma de entrega no válida.');
    const elementos = new Map<number, number>();
    for (const x of Array.isArray(d.elementos) ? d.elementos : []) {
      const el = objeto(x);
      const fk = id(el.fk_elemento);
      const cant = el.cantidad === undefined ? 1 : Math.trunc(Number(el.cantidad));
      if (!fk) continue;
      if (!Number.isFinite(cant) || cant < 1 || cant > 99) {
        throw bad('Las cantidades deben estar entre 1 y 99.');
      }
      elementos.set(fk, cant);
    }
    const cargos = new Set<string>();
    for (const c of Array.isArray(d.cargos) ? d.cargos : []) {
      const n = normalizarCargo(c);
      if (n !== '') {
        if ([...n].length > 128) throw bad(`El cargo '${n}' es muy largo.`);
        cargos.add(n);
      }
    }
    const datos = {
      label,
      forma: formaTxt === '' ? null : formaTxt,
      note: note === '' ? null : note,
    };
    return this.duplicadoComo400(
      `Ya existe un grupo llamado '${label}' o uno de los cargos ya está en otro grupo.`,
      async (tx) => {
        if (
          rowid &&
          !(await this.repo.activoExiste(tx, 'nomina_dotacion_grupo', rowid, actor.entity))
        ) {
          throw new NotFoundException({ error: 'El grupo no existe.' });
        }
        if (
          await this.repo.nombreUsado(
            tx,
            'nomina_dotacion_grupo',
            label,
            rowid,
            actor.entity,
            false,
          )
        ) {
          throw bad(`Ya existe un grupo llamado '${label}'.`);
        }
        for (const el of elementos.keys()) {
          if (!(await this.repo.activoExiste(tx, 'nomina_dotacion_elemento', el, actor.entity))) {
            throw bad('Uno de los elementos no existe.');
          }
        }
        // Un cargo solo puede estar en un grupo.
        const choques = await this.repo.cargosEnOtroGrupo(tx, actor.entity, [...cargos], rowid);
        if (choques.length > 0) {
          throw bad(`Estos cargos ya están en otro grupo: ${choques.join(', ')}.`);
        }
        let gid = rowid;
        if (rowid) await this.repo.actualizarGrupo(tx, rowid, actor.entity, datos, actor.id);
        else gid = await this.repo.crearGrupo(tx, actor.entity, datos, actor.id, this.ahora());
        await this.repo.reemplazarContenidoGrupo(
          tx,
          gid,
          actor.entity,
          [...elementos],
          [...cargos],
        );
        return gid;
      },
    );
  }

  /** POST grupos/guardar (saveGrupo): elementos y cantidades, y los cargos que lo reciben. */
  async guardarGrupo(actor: UsuarioAutenticado, cuerpo: unknown) {
    await this.antesDeConfigurar(actor);
    const rowid = await this.guardarGrupoInterno(actor, objeto(cuerpo));
    return { status: 1, rowid, ...(await this.gruposYCargos(actor.entity)) };
  }

  /** POST grupos/copiar: elementos y forma (los cargos no: un cargo va en un solo grupo). */
  async copiarGrupo(actor: UsuarioAutenticado, cuerpo: unknown) {
    await this.antesDeConfigurar(actor);
    const d = objeto(cuerpo);
    const g = await this.repo.grupoParaCopiar(
      this.repo.ejecutorLectura(),
      id(d.rowid),
      actor.entity,
    );
    if (!g) throw bad('El grupo a copiar no existe.');
    const rowid = await this.guardarGrupoInterno(actor, {
      label: d.label,
      forma_entrega: g.forma ?? '',
      note: g.note ?? '',
      elementos: g.elementos.map(([fk_elemento, cantidad]) => ({ fk_elemento, cantidad })),
      cargos: [],
    });
    return { status: 1, rowid, ...(await this.gruposYCargos(actor.entity)) };
  }

  /** POST grupos/eliminar: borrado lógico; quita sus cargos y las excepciones que lo usan. */
  async eliminarGrupo(actor: UsuarioAutenticado, cuerpo: unknown) {
    await this.antesDeConfigurar(actor);
    const rowid = id(objeto(cuerpo).rowid);
    await this.transacciones.ejecutar((tx) =>
      this.repo.desactivarGrupo(tx, rowid, actor.entity, actor.id),
    );
    return { status: 1, ...(await this.gruposYCargos(actor.entity)) };
  }

  /* ─────────────────────────── Ficha del empleado ─────────────────────────── */

  /**
   * GET empleado/{id}: evaluación, grupo, forma, medidas y listas de la pestaña Dotación del
   * Perfil de Nómina. Corrige Dolibarr: no revisaba la entidad del empleado.
   */
  async empleado(actor: UsuarioAutenticado, idUsuario: number) {
    await this.exigirTablas();
    const cfg = await this.leerConfig();
    const fecha = proximaFechaLimite(cfg.fechas, this.hoy());
    const [emp] = await this.empleadosEvaluados(actor.entity, fecha, idUsuario, cfg);
    if (!emp) throw new NotFoundException({ error: 'El empleado no existe.' });
    const grupos = await this.grupos(actor.entity);
    const grupo = grupos.find((g) => g.rowid === emp.fk_grupo) ?? null;
    const { forma, origen } = formaDe(emp, grupo, cfg.forma);
    const medidas =
      (await this.repo.medidas(this.repo.ejecutorLectura(), actor.entity, idUsuario)).get(
        idUsuario,
      ) ?? new Map<string, string>();
    return {
      activa: cfg.activa,
      fecha_limite: fecha,
      empleado: emp,
      grupo,
      origen_grupo: emp.fk_grupo_manual ? 'empleado' : emp.fk_grupo_cargo ? 'cargo' : null,
      forma,
      forma_label: FORMAS[forma],
      origen_forma: origen,
      medidas: medidasFicha(grupo, medidas),
      grupos: grupos.map((g) => ({ id: g.rowid, label: g.label })),
      formas: lista(FORMAS),
      sugerencias_medida: SUGERENCIAS_MEDIDA,
    };
  }

  /**
   * POST empleado/guardar: grupo, forma, decisión manual con motivo y medidas. Corrige Dolibarr:
   * aceptaba un empleado de otra entidad.
   */
  async guardarEmpleado(actor: UsuarioAutenticado, cuerpo: unknown) {
    await this.exigirTablas();
    const v = validarFichaEmpleado(objeto(cuerpo));
    if (!v.ok) throw bad(v.error);
    const d = v.valor;
    await this.transacciones.ejecutar(async (tx) => {
      if (!(await this.repo.existeUsuario(tx, d.fkUser, actor.entity, true))) {
        throw new NotFoundException({ error: 'El empleado no existe.' });
      }
      if (
        d.fkGrupo &&
        !(await this.repo.activoExiste(tx, 'nomina_dotacion_grupo', d.fkGrupo, actor.entity))
      ) {
        throw bad('El grupo elegido no existe.');
      }
      await this.repo.guardarExcepcion(tx, actor.entity, d, actor.id);
      for (const [tipo, valor] of d.medidas) {
        await this.repo.guardarMedida(tx, actor.entity, d.fkUser, tipo, valor, actor.id);
      }
    });
    return { status: 1, ...(await this.empleado(actor, d.fkUser)) };
  }
}
