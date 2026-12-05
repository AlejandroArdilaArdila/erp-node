import { Injectable, Logger } from '@nestjs/common';
import { ConstantesService } from '@erp/domain/configuracion';
import { formatearFecha, phpEntero, phpEsFalso, phpTrim, Reloj } from '@erp/shared';
import { UsuariosPosRepositorio } from './usuarios-pos.repositorio.js';
import type { UsuarioAutenticado } from './usuario-autenticado.js';
import { ProveedoresParaAuth } from './fuentes-auth.js';

type Fila = Record<string, unknown>;
const texto = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'bigint' ? String(v) : '';
const o = (v: unknown, defecto: unknown) => (v === null || v === undefined ? defecto : v);
const nombre = (u: Fila) => phpTrim(`${texto(u.firstname)} ${texto(u.lastname)}`);

/** Permisos que entrega getUsersPos: clave → [perms, subperms] del módulo integrospos. */
const PERMISOS_POS: [string, string, string][] = [
  ['pinCajon', 'pinCajon', 'write'],
  ['pinRimprimir', 'pinReimprimir', 'write'],
  ['pinDevoluciones', 'pinDevoluciones', 'write'],
  ['pinSumarRestar', 'pinSumarRestar', 'write'],
  ['pinEliminar', 'pinEliminar', 'write'],
  ['pedidosProvisionales', 'pedidosProvisionales', 'write'],
  ['aplicaDevoluciones', 'devoluciones', 'write'],
  ['nivelPrecioPinUsuario', 'pinNivelPrecios', 'write'],
  ['devoluciones', 'devoluciones', 'write'],
  ['entradasSalidas', 'entradasSalidas', 'read'],
  ['eliminarCotizacion', 'eliminarCotizacion', 'write'],
  ['descuentoGlobal', 'descuentos', 'write'],
  ['abonoFacturas', 'abonoFacturas', 'write'],
  ['redencionPuntos', 'redencionPuntos', 'read'],
  ['aperturaCaja', 'aperturaCaja', 'read'],
  ['aperturas', 'aperturas', 'read'],
  ['backend', 'backend', 'read'],
  ['crearCierres', 'cierre', 'write'],
  ['verCierres', 'cierre', 'read'],
  ['domicilios', 'domicilios', 'read'],
  ['domiciliosAsignados', 'domiciliosAsignados', 'read'],
  ['exportarEntradasSalidas', 'entradasSalidas', 'export'],
  ['facturas', 'facturas', 'read'],
  ['frontend', 'frontend', ''],
  ['impresionF8', 'impresionF8', 'write'],
  ['informeVentas', 'informeVentas', 'read'],
  ['logUsuarios', 'logUsuarios', 'read'],
  ['pinDescuentoGlobal', 'pinDescuentoGlobal', 'write'],
  ['pinEliminarCotizacion', 'pinEliminarCotizacion', 'write'],
  ['pinEditarCliente', 'pinEditarCliente', 'write'],
  ['pinEditarProductos', 'pinEditarProductos', 'write'],
  ['corregirPrecio', 'corregirPrecio', 'write'],
  ['productosRedimidos', 'productosRedimidos', 'read'],
  ['promo', 'promo', 'read'],
  ['terminal', 'terminal', 'write'],
  ['ticketVariables', 'ticketVariables', 'write'],
];
const COLUMNA_RESOLUCION: Record<number, string> = {
  1: 'fk_resolucion_factura',
  2: 'fk_resolucion_pos',
  3: 'fk_resolucion_borrador',
};

/** Agrupa conservando el orden. */
function agrupar(filas: Fila[], clave: string): Map<number, Fila[]> {
  const mapa = new Map<number, Fila[]>();
  for (const f of filas) {
    const k = phpEntero(f[clave]);
    mapa.set(k, [...(mapa.get(k) ?? []), f]);
  }
  return mapa;
}

/** Permisos (perms|subperms) por usuario; subperms NULL cuenta como '' (B1). */
function permisosPorUsuario(filas: Fila[]): Map<number, Set<string>> {
  const mapa = new Map<number, Set<string>>();
  for (const f of filas) {
    const k = phpEntero(f.fk_user);
    const set = mapa.get(k) ?? new Set<string>();
    set.add(`${texto(f.perms)}|${texto(f.subperms)}`);
    mapa.set(k, set);
  }
  return mapa;
}

/**
 * getUsersPos y getUsersONE de apipos: los usuarios activos con lo que el POS
 * (y la app integrosone) necesitan para trabajar sin conexión.
 *
 * Contrato sin cambios (ver S9 y S1 en docs/pendientes-equipo.md): incluye el
 * hash de la clave, la api_key guardada y el PIN de supervisor de cada usuario,
 * y en las resoluciones la clave técnica y el PIN DIAN, porque el POS valida el
 * ingreso y calcula el CUFE/CUDE sin conexión. Mitigaciones de erp-node: límite
 * de solicitudes, registro de cada descarga (quién, cuántos usuarios) y
 * `Cache-Control: no-store` en el controlador.
 */
@Injectable()
export class UsuariosPosService {
  private readonly logger = new Logger(UsuariosPosService.name);

  constructor(
    private readonly repositorio: UsuariosPosRepositorio,
    private readonly constantes: ConstantesService,
    private readonly proveedores: ProveedoresParaAuth,
    private readonly reloj: Reloj,
  ) {}

  /**
   * GET integrospos/user/getUsersPos (opcional `idUsuario`).
   *
   * Corrige apipos:
   * - B1: un permiso con subperms NULL cuenta como '' (`frontend` nunca era true);
   * - el estado de caja compara con el día local (apipos: UTC).
   */
  async listarPos(entrada: Record<string, unknown>, actual: UsuarioAutenticado) {
    const idUsuario = phpEntero(entrada.idUsuario ?? 0);
    const c = await this.constantes.valores(['CLIENTE_PREDETERMINADO', 'CORREGIR_PRECIO_POS']);
    let idCliente: unknown = 'SIN CLIENTE PREDETERMINADO';
    let documentoCliente: unknown = 'SIN CLIENTE PREDETERMINADO';
    let nombreCliente: unknown = 'SIN CLIENTE PREDETERMINADO';
    const predeterminado = c.get('CLIENTE_PREDETERMINADO');
    if (predeterminado !== undefined && predeterminado !== '') {
      const cliente = await this.repositorio.cliente(phpEntero(predeterminado));
      if (cliente) {
        idCliente = phpEntero(cliente.rowid);
        documentoCliente = phpEntero(cliente.siren ?? 0);
        nombreCliente = cliente.nom;
      }
    }
    const corregirPrecioPos = (c.get('CORREGIR_PRECIO_POS') ?? '') === '1';

    const usuarios = await this.repositorio.usuariosActivos(idUsuario);
    const ids = usuarios.map((u) => phpEntero(u.rowid));
    const [terminalesFilas, permisosFilas, almacenesFilas] = await Promise.all([
      this.repositorio.terminales(ids),
      this.repositorio.permisos(ids, 'integrospos'),
      this.repositorio.almacenes(),
    ]);
    // hasOne: la primera terminal de cada usuario (pos_cash.fk_soc = usuario).
    const terminales = new Map<number, Fila>();
    for (const t of terminalesFilas) {
      const k = phpEntero(t.fk_soc);
      if (!terminales.has(k)) terminales.set(k, t);
    }
    const sucursalesFilas = await this.repositorio.sucursales(
      [...terminales.values()].map((t) => phpEntero(t.rowid)),
    );
    const almacenesSucursal = agrupar(
      await this.repositorio.almacenesDeSucursales(sucursalesFilas.map((s) => phpEntero(s.rowid))),
      'fk_cash_sucursal',
    );
    const sucursalesPorTerminal = agrupar(sucursalesFilas, 'fk_cash');
    const almacenesPorId = new Map(almacenesFilas.map((a) => [phpEntero(a.rowid), a]));
    const permisos = permisosPorUsuario(permisosFilas);
    const resoluciones = await this.resolucionesAsignadas([
      ...terminales.values(),
      ...sucursalesFilas,
    ]);
    const resolucion = (fila: Fila) => ({
      factura: resoluciones.get(1)?.get(phpEntero(fila.fk_resolucion_factura ?? 0)) ?? null,
      pos: resoluciones.get(2)?.get(phpEntero(fila.fk_resolucion_pos ?? 0)) ?? null,
      borrador: resoluciones.get(3)?.get(phpEntero(fila.fk_resolucion_borrador ?? 0)) ?? null,
    });
    const datafono = (fila: Fila) => ({
      codigoDeTerminal: o(fila.datafono_codigo_terminal, ''),
      idCajero: o(fila.datafono_id_cajero, ''),
      numeroDeCaja: o(fila.datafono_numero_caja, ''),
    });

    const lista = [];
    for (const u of usuarios) {
      const id = phpEntero(u.rowid);
      const terminal = terminales.get(id);
      const idTerminal = terminal ? phpEntero(terminal.rowid) : 0;
      const caja = await this.estadoCaja(idTerminal, id);
      const sucursales = (terminal ? (sucursalesPorTerminal.get(idTerminal) ?? []) : []).map(
        (s) => {
          const hijos = almacenesSucursal.get(phpEntero(s.rowid)) ?? [];
          const idSucursal = phpEntero(s.fk_warehouse_sucursal);
          return {
            idSucursal,
            nombreSucursal: o(almacenesPorId.get(idSucursal)?.ref, ''),
            almacenes:
              hijos.length > 0
                ? hijos.map((a) => ({
                    rowid: phpEntero(a.fk_warehouse),
                    almacen: o(almacenesPorId.get(phpEntero(a.fk_warehouse))?.ref, ''),
                  }))
                : [{ rowid: idSucursal, almacen: o(almacenesPorId.get(idSucursal)?.ref, '') }],
            datafonoTerminal: datafono(s),
            resolucion: resolucion(s),
          };
        },
      );
      if (sucursales.length === 0 && terminal && phpEntero(terminal.fk_warehouse ?? 0) > 0) {
        const idAlmacen = phpEntero(terminal.fk_warehouse);
        const nombreAlmacen = o(almacenesPorId.get(idAlmacen)?.ref, '');
        const sucursal = sucursalDeAlmacen(idAlmacen, almacenesPorId);
        sucursales.push({
          idSucursal: sucursal ? phpEntero(sucursal.rowid) : idAlmacen,
          nombreSucursal: o(sucursal?.ref, nombreAlmacen),
          almacenes: [{ rowid: idAlmacen, almacen: nombreAlmacen }],
          datafonoTerminal: datafono(terminal),
          resolucion: resolucion(terminal),
        });
      }
      const tiene = (perms: string, sub: string) =>
        permisos.get(id)?.has(`${perms}|${sub}`) ?? false;
      lista.push({
        rowid: id,
        login: u.login,
        pass_crypted: u.pass_crypted,
        api_key: u.api_key,
        pin_admin: phpEsFalso(u.pin_admin ?? null) ? 0 : u.pin_admin,
        admin: phpEntero(u.admin ?? 0) === 1,
        fullname: nombre(u),
        idVendedor: id,
        codigoVendedor: String(id),
        nombreVendedor: nombre(u),
        idTerminal,
        idCliente,
        documentoCliente,
        nombreCliente,
        cierreCaja: caja.cierre,
        aperturaCaja: caja.apertura,
        reAperturaCaja: caja.reapertura,
        sucursales,
        permisos: Object.fromEntries(
          PERMISOS_POS.map(([clave, perms, sub]) => [
            clave,
            clave === 'corregirPrecio' ? corregirPrecioPos && tiene(perms, sub) : tiene(perms, sub),
          ]),
        ),
      });
    }
    this.logger.log(
      `getUsersPos: el usuario ${actual.id} descargó ${lista.length} usuario(s) con credenciales`,
    );
    return lista;
  }

  /** GET integrosone/user/getUsersOne: usuarios con permisos iapk y proveedores asignados. */
  async listarOne(actual: UsuarioAutenticado) {
    const usuarios = await this.repositorio.usuariosActivos(0);
    const ids = usuarios.map((u) => phpEntero(u.rowid));
    const [catalogo, permisosFilas] = await Promise.all([
      this.repositorio.catalogoPermisos('iapk'),
      this.repositorio.permisos(ids, 'iapk'),
    ]);
    const permisos = permisosPorUsuario(permisosFilas);
    const lista = [];
    for (const u of usuarios) {
      const id = phpEntero(u.rowid);
      const otorgados = permisos.get(id) ?? new Set<string>();
      const permisosApk: Record<string, boolean> = {};
      for (const p of catalogo) {
        permisosApk[texto(p.perms)] = otorgados.has(`${texto(p.perms)}|${texto(p.subperms)}`);
      }
      lista.push({
        rowid: id,
        login: u.login,
        pass_crypted: u.pass_crypted,
        api_key: u.api_key,
        pin_admin: phpEsFalso(u.pin_admin ?? null) ? 0 : u.pin_admin,
        admin: phpEntero(u.admin ?? 0) === 1,
        fullname: nombre(u),
        // Un arreglo vacío de PHP se codifica como [] (no {}).
        permisosApk: Object.keys(permisosApk).length > 0 ? permisosApk : [],
        proveedoresAsignados: await this.proveedores.proveedoresAsignados(id),
      });
    }
    this.logger.log(
      `getUsersOne: el usuario ${actual.id} descargó ${lista.length} usuario(s) con credenciales`,
    );
    return lista;
  }

  /**
   * GET integrospos/pos/cajas (ConfiguracionService::cajas de apipos): cajas
   * activas con almacenes, sucursal, datáfono y resoluciones DIAN asignadas
   * (con los datos técnicos para el CUFE/CUDE, ver S6).
   */
  async cajas(actual: UsuarioAutenticado) {
    const [cajas, almacenesFilas, comercio] = await Promise.all([
      this.repositorio.cajasActivas(),
      this.repositorio.almacenes(),
      this.constantes.valores(['INTEGROSPOS_DATAFONO_CODIGO_COMERCIO']),
    ]);
    const almacenesPorId = new Map(almacenesFilas.map((a) => [phpEntero(a.rowid), a]));
    const almacenesPorCaja = agrupar(
      await this.repositorio.almacenesDeCajas(cajas.map((c) => phpEntero(c.rowid))),
      'fk_caja',
    );
    const resoluciones = await this.resolucionesAsignadas(cajas);
    const comercioGlobal = comercio.get('INTEGROSPOS_DATAFONO_CODIGO_COMERCIO') ?? '';
    const lista = cajas.map((caja) => {
      const propio = phpTrim(texto(caja.datafono_codigo_comercio));
      const idSucursal = phpEntero(caja.fk_warehouse_sucursal ?? 0);
      return {
        rowid: phpEntero(caja.rowid),
        caja: caja.name,
        sucursales: [{ idSucursal, nombreSucursal: o(almacenesPorId.get(idSucursal)?.ref, '') }],
        almacenes: (almacenesPorCaja.get(phpEntero(caja.rowid)) ?? []).map((a) => ({
          rowid: phpEntero(a.fk_warehouse),
          almacen: o(almacenesPorId.get(phpEntero(a.fk_warehouse))?.ref, ''),
        })),
        datafonoTerminal: {
          codigoDeTerminal: o(caja.datafono_codigo_terminal, ''),
          codigoDeComercio: propio !== '' ? propio : comercioGlobal,
          idCajero: o(caja.datafono_id_cajero, ''),
          numeroDeCaja: o(caja.datafono_numero_caja, ''),
        },
        resolucion: {
          factura: resoluciones.get(1)?.get(phpEntero(caja.fk_resolucion_factura ?? 0)) ?? null,
          pos: resoluciones.get(2)?.get(phpEntero(caja.fk_resolucion_pos ?? 0)) ?? null,
          borrador: resoluciones.get(3)?.get(phpEntero(caja.fk_resolucion_borrador ?? 0)) ?? null,
        },
      };
    });
    this.logger.log(`pos/cajas: el usuario ${actual.id} descargó ${lista.length} caja(s)`);
    return lista;
  }

  /** resolucionesAsignadas de apipos: [tipo → [rowid → datos]]. */
  private async resolucionesAsignadas(filas: Fila[]) {
    const resultado = new Map<number, Map<number, Record<string, unknown>>>();
    for (const tipo of [1, 2, 3]) {
      const columna = COLUMNA_RESOLUCION[tipo];
      const ids = [...new Set(filas.map((f) => phpEntero(f[columna] ?? 0)).filter((id) => id > 0))];
      const porId = new Map<number, Record<string, unknown>>();
      resultado.set(tipo, porId);
      if (ids.length === 0) continue;
      const [tecnicos, notas, resoluciones] = await Promise.all([
        this.datosTecnicosDian(tipo),
        this.repositorio.notasCreditoActivas(tipo),
        this.repositorio.resoluciones(tipo, ids),
      ]);
      // groupBy(tipo_factura) → keyBy(resolucion): con resoluciones repetidas gana la última.
      const notasPorTipo = new Map<number, Map<string, { prefijo: unknown; de: number }>>();
      for (const n of notas) {
        const k = phpEntero(n.tipo_factura ?? 0);
        const mapa = notasPorTipo.get(k) ?? new Map<string, { prefijo: unknown; de: number }>();
        mapa.set(texto(n.resolucion), { prefijo: n.prefijo, de: phpEntero(n.de ?? 0) });
        notasPorTipo.set(k, mapa);
      }
      for (const r of resoluciones) {
        const deEsteTipo = notasPorTipo.get(phpEntero(r.tipo_factura ?? 0));
        const nota = deEsteTipo?.get(texto(r.resolucion)) ?? deEsteTipo?.get('0') ?? null;
        const prefijoNc = nota?.prefijo ?? null;
        const desde = phpEntero(r.de ?? 0);
        const ultimo = await this.repositorio.ultimoConsecutivo(texto(r.prefijo));
        porId.set(phpEntero(r.rowid), {
          prefijo: r.prefijo,
          resolucion: texto(r.resolucion),
          rangoDesde: desde,
          rangoHasta: phpEntero(r.a ?? 0),
          fechaDesde: r.fecha_desde,
          fechaHasta: r.fecha_hasta,
          activa: phpEntero(r.estado ?? 0) === 1,
          infoQr: o(r.info_qr, '.'),
          ultimoConsecutivo: ultimo < desde ? desde - 1 : ultimo,
          prefijoNc,
          ultimaNotaCredito:
            prefijoNc !== null
              ? ((await this.repositorio.ultimaNotaCredito(texto(prefijoNc))) ??
                `${texto(prefijoNc)}${nota!.de}`)
              : null,
          ...tecnicos,
        });
      }
    }
    return resultado;
  }

  /** Datos técnicos DIAN para el CUFE/CUDE que el POS calcula sin conexión. */
  private async datosTecnicosDian(tipo: number): Promise<Record<string, string | null>> {
    if (tipo === 1) {
      const v = await this.constantes.valores([
        'FACTURACIONE_MYPARAM1',
        'FACTURACIONE_MYPARAM3',
        'FACTURACIONE_MYPARAM4',
        'FACTURACIONE_MYPARAM5',
      ]);
      return {
        softwareId: v.get('FACTURACIONE_MYPARAM1') ?? null,
        claveTecnica: v.get('FACTURACIONE_MYPARAM3') ?? null,
        pin: v.get('FACTURACIONE_MYPARAM4') ?? null,
        entorno: v.get('FACTURACIONE_MYPARAM5') ?? null,
      };
    }
    if (tipo === 2) {
      const v = await this.constantes.valores(['POS_IDSOFTWARE', 'POS_PIN', 'POS_ENTORNO']);
      const pin = v.get('POS_PIN') ?? null;
      return {
        softwareId: v.get('POS_IDSOFTWARE') ?? null,
        claveTecnica: pin,
        pin,
        entorno: v.get('POS_ENTORNO') ?? null,
      };
    }
    return {};
  }

  /** estadoCajaPos de apipos (getAperturaCiereCajaPos), con el día local. */
  private async estadoCaja(idTerminal: number, idUsuario: number) {
    const filas = await this.repositorio.controlCaja(idTerminal, idUsuario);
    if (filas.length === 0) return { apertura: true, cierre: false, reapertura: false };
    const hoy = formatearFecha(this.reloj.ahora());
    const dia = (f: Fila) => texto(f.date_c).slice(0, 10);
    const [ultimo] = filas;
    if ([2, 3].includes(phpEntero(ultimo.type_control ?? 0))) {
      return { apertura: false, cierre: hoy !== dia(ultimo), reapertura: false };
    }
    if (hoy !== dia(ultimo)) return { apertura: true, cierre: false, reapertura: false };
    let fechaApertura: string | null = null;
    let posicionApertura: number | null = null;
    let fechaCierre: string | null = null;
    filas.forEach((r, i) => {
      if (phpEntero(r.type_control ?? 0) === 1) fechaCierre = dia(r);
      if (phpEntero(r.type_control ?? 0) === 2) {
        fechaApertura = dia(r);
        posicionApertura = i + 1;
      }
    });
    if ((fechaApertura ?? '') !== (fechaCierre ?? '') && [2, null].includes(posicionApertura)) {
      return { apertura: true, cierre: false, reapertura: false };
    }
    return { apertura: false, cierre: false, reapertura: true };
  }
}

/** Almacén padre raíz (la "sucursal") de un almacén; corta ciclos. */
function sucursalDeAlmacen(id: number, almacenes: Map<number, Fila>): Fila | null {
  let almacen = almacenes.get(id) ?? null;
  const vistos = new Set<number>();
  while (
    almacen &&
    phpEntero(almacen.fk_parent ?? 0) > 0 &&
    !vistos.has(phpEntero(almacen.rowid))
  ) {
    vistos.add(phpEntero(almacen.rowid));
    almacen = almacenes.get(phpEntero(almacen.fk_parent)) ?? almacen;
  }
  return almacen;
}
