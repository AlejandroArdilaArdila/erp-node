import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import {
  AppConfig,
  Decimal,
  exigirAccesoAUsuario,
  laravelFilled,
  phpBooleano,
  phpEntero,
  phpEnteroDeEntrada,
  phpEsFalso,
  phpString,
  phpTrim,
  type UsuarioConRol,
} from '@erp/shared';
import { CotizacionesRepositorio, type LineaCotizacion } from './cotizaciones.repositorio.js';

/** Datos de un usuario de Dolibarr para mostrar quién bloquea o modifica. */
export interface UsuarioVisible {
  login: string;
  nombre: string | null;
  apellido: string | null;
}

/** Precio vigente de la lista 1 de un producto (lo entrega el dominio productos). */
export interface PrecioListaUno {
  fecha: string;
  precio: number | null;
  precioConIva: number | null;
  porIva: number;
  idAutor: number | null;
}

/**
 * Consultas de otros dominios que necesitan las cotizaciones. Llegan desde el
 * controlador porque facturación no puede importar auth, terceros ni productos
 * sin crear un ciclo de módulos (deuda técnica anotada en pendientes-equipo).
 */
export interface FuentesCotizacion {
  usuarios(ids: number[]): Promise<Map<number, UsuarioVisible>>;
  clientes(
    ids: number[],
  ): Promise<Map<number, { nombre: string | null; documento: string | null }>>;
  productos(ids: number[]): Promise<Map<number, { ref: string; etiqueta: string }>>;
  preciosVigentes(ids: number[]): Promise<Map<number, PrecioListaUno>>;
}

/** `abort($status, $mensaje)` de apipos: { message }. */
const abortar = (status: HttpStatus, mensaje: string) =>
  new HttpException({ message: mensaje }, status);
/** `abort(response()->json(['error' => …], $status))`. */
const errorLegado = (status: HttpStatus, mensaje: string) =>
  new HttpException({ error: mensaje }, status);

/** `trim((string) $valor)`; un array era un 500 en apipos. */
function texto(valor: unknown): string {
  if (valor !== null && typeof valor === 'object') throw new Error('Array to string conversion');
  return phpTrim(phpString(valor));
}

/** Clave de un arreglo de PHP: "5" se guarda como el entero 5 ("05" no). */
function claveArregloPhp(clave: string): number | string {
  return /^(0|-?[1-9]\d*)$/.test(clave) && Number.isSafeInteger(Number(clave))
    ? Number(clave)
    : clave;
}

/** `trim(nombre . ' ' . apellido) ?: login`. */
const nombreOLogin = (u: UsuarioVisible) =>
  phpTrim(`${u.nombre ?? ''} ${u.apellido ?? ''}`) || u.login;

const dos = (n: string) => n.padStart(2, '0');
/** 'Y-m-d H:i:s' → 'd/m/Y H:i'. */
const fechaCorta = (f: string) => {
  const [dia, hora = '00:00'] = f.split(' ');
  const [a, m, d] = dia.split('-');
  return `${dos(d)}/${dos(m)}/${a} ${hora.slice(0, 5)}`;
};

/** La BD de Dolibarr guarda los emojis como entidad HTML (&#x1F600;), como el resto del ERP. */
const escaparCaracteres4Bytes = (t: string) =>
  t.replace(
    /[\u{10000}-\u{10FFFF}]/gu,
    (c) => `&#x${c.codePointAt(0)!.toString(16).toUpperCase()};`,
  );

@Injectable()
export class CotizacionesService {
  private readonly logger = new Logger(CotizacionesService.name);

  constructor(
    private readonly cotizaciones: CotizacionesRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly config: AppConfig,
  ) {}

  /**
   * POST facturepos/cotizacion/list: cotizaciones guardadas (borradores
   * provisionales), opcionalmente de un cliente (`fk_soc`) o una sola (`facid`).
   * Si se pide `facid` y ya no está, responde que fue eliminada.
   */
  async listar(entrada: Record<string, unknown>, fuentes: FuentesCotizacion) {
    const idCliente = phpEnteroDeEntrada(entrada.fk_soc ?? 0);
    const limite = phpEnteroDeEntrada(entrada.limit ?? 0);
    const idFactura = phpEnteroDeEntrada(entrada.facid ?? 0);

    const filas = await this.cotizaciones.provisionales({
      ...(idCliente !== 0 ? { idCliente } : {}),
      ...(idFactura !== 0 ? { idFactura } : {}),
      ...(limite > 0 ? { limite } : {}),
    });
    const [clientes, usuarios] = await Promise.all([
      fuentes.clientes(filas.map((f) => f.idCliente)),
      fuentes.usuarios(
        filas.flatMap((f) =>
          [f.bloqueoUsuario, f.idUsuarioModifico, f.idUsuarioAutor].filter(
            (id): id is number => !!id,
          ),
        ),
      ),
    ]);
    // INNER JOIN con societe en apipos: una cotización sin tercero no aparece.
    const conCliente = filas.filter((f) => clientes.has(f.idCliente));

    if (idFactura !== 0 && conCliente.length === 0) {
      return {
        factures: [
          {
            id: idFactura,
            estado: 'eliminada',
            eliminado_por: null,
            fecha_eliminacion: null,
            items: [],
          },
        ],
      };
    }

    const cotizaciones = conCliente.map((f) => {
      const cliente = clientes.get(f.idCliente)!;
      const modifico = f.idUsuarioModifico ? usuarios.get(f.idUsuarioModifico) : undefined;
      const autor = f.idUsuarioAutor ? usuarios.get(f.idUsuarioAutor) : undefined;
      return {
        rowid: f.id,
        ref: f.ref,
        refLocal: f.refLocal,
        enPedido: f.enPedido,
        bloqueoUsuario: f.bloqueoUsuario ?? 0,
        bloqueoUsuarioLogin: f.bloqueoUsuario
          ? (usuarios.get(f.bloqueoUsuario)?.login ?? null)
          : null,
        nombreCliente: cliente.nombre,
        documentoCliente: cliente.documento,
        notaPrivada: f.notaPrivada ?? '',
        fecha: f.fecha,
        total: phpEntero(f.total ?? 0),
        ultimaModificacion: f.ultimaModificacion,
        // fk_user_modif solo existe si se editó; si no, el autor.
        usuarioModifico: modifico ? nombreOLogin(modifico) : autor ? nombreOLogin(autor) : null,
      };
    });
    return { rows: cotizaciones.length, cotizaciones };
  }

  /**
   * POST facturepos/cotizacion/detalle: items de la cotización con el precio
   * vigente (lista 1) de cada producto. Corrige apipos: `ivaActual`
   * (price_ttc − price) con decimal exacto.
   */
  async detalle(entrada: Record<string, unknown>, fuentes: FuentesCotizacion) {
    const id = phpEnteroDeEntrada(entrada.idFacture ?? 0);
    if (id <= 0) throw abortar(HttpStatus.UNAUTHORIZED, "El campo 'idFacture' es obligatorio.");

    const factura = await this.cotizaciones.encabezado(id);
    if (!factura) throw abortar(HttpStatus.UNAUTHORIZED, 'No existe una cotización con ese ID.');

    const lineas = await this.cotizaciones.lineas(id);
    const idsProductos = lineas.flatMap((l) => (l.idProducto ? [l.idProducto] : []));
    const [clientes, productos, precios] = await Promise.all([
      fuentes.clientes([factura.idCliente]),
      fuentes.productos(idsProductos),
      fuentes.preciosVigentes(idsProductos),
    ]);
    const autores = await fuentes.usuarios(
      [...precios.values()].flatMap((p) => (p.idAutor ? [p.idAutor] : [])),
    );

    const items = lineas.map((l) => this.item(l, productos, precios, autores));
    const cliente = clientes.get(factura.idCliente);
    return {
      rowid: factura.id,
      ref: factura.ref,
      refLocal: factura.refLocal,
      fecha: factura.fecha,
      nombreCliente: cliente?.nombre ?? null,
      documentoCliente: cliente?.documento ?? null,
      notaPrivada: factura.notaPrivada ?? '',
      totalProductos: items.length,
      total: phpEntero(factura.total ?? 0),
      items,
    };
  }

  private item(
    l: LineaCotizacion,
    productos: Map<number, { ref: string; etiqueta: string }>,
    precios: Map<number, PrecioListaUno>,
    autores: Map<number, UsuarioVisible>,
  ) {
    const producto = l.idProducto ? productos.get(l.idProducto) : undefined;
    const precio = l.idProducto ? precios.get(l.idProducto) : undefined;
    const autor = precio?.idAutor ? autores.get(precio.idAutor) : undefined;
    const cantidad = l.cantidad ?? 0;
    return {
      idLinea: l.id,
      fk_product: l.idProducto ?? 0,
      referencia: producto?.ref ?? '',
      articulo: producto?.etiqueta ?? '',
      cantidad,
      precio: l.precio,
      // IVA real de la línea dividido entre la cantidad (unitario).
      iva: cantidad > 0 ? (l.totalIva ?? 0) / cantidad : 0,
      porIva: l.porIva ?? 0,
      total: l.total,
      descuento: l.descuento,
      fechaCreacion: l.fechaCreacion,
      precioActual: precio ? precio.precio : null,
      ivaActual: precio
        ? Decimal.desdeValorPhp(precio.precioConIva ?? 0)
            .restar(Decimal.desdeValorPhp(precio.precio ?? 0))
            .aNumero()
        : null,
      porIvaActual: precio ? precio.porIva : null,
      precioActualConIva: precio ? precio.precioConIva : null,
      fechaPrecioActual: precio?.fecha ? fechaCorta(precio.fecha) : null,
      usuarioPrecioActual: autor ? nombreOLogin(autor) : null,
    };
  }

  /** POST facturepos/cotizacion/refPorRefLocal: ref de la cotización provisional de ese refLocal. */
  async refPorRefLocal(entrada: Record<string, unknown>) {
    const refLocal = texto(entrada.refLocal ?? '');
    if (refLocal === '')
      throw abortar(HttpStatus.UNAUTHORIZED, "El campo 'refLocal' es obligatorio.");
    const id = await this.cotizaciones.idPorRefLocal(refLocal);
    if (id === null)
      throw abortar(HttpStatus.NOT_FOUND, 'No existe una cotización con ese refLocal.');
    const ref = await this.cotizaciones.ref(id);
    if (ref === null || !ref.startsWith('(PROV')) {
      throw abortar(HttpStatus.NOT_FOUND, 'No existe una cotización provisional con ese refLocal.');
    }
    return { idFactura: id, refLocal, ref };
  }

  /**
   * POST facturepos/cotizacion/validarEstado: si está bloqueada por otro, en
   * pedido o ya confirmada (sin PROV), justo antes de confirmarla.
   */
  async validarEstado(entrada: Record<string, unknown>, fuentes: FuentesCotizacion) {
    const id = phpEnteroDeEntrada(entrada.idFactura ?? 0);
    const idUsuario = phpEnteroDeEntrada(entrada.idUsuario ?? 0);
    if (id <= 0) throw abortar(HttpStatus.UNAUTHORIZED, "El campo 'idFactura' es obligatorio.");

    const ref = await this.cotizaciones.ref(id);
    if (ref === null) throw errorLegado(HttpStatus.NOT_FOUND, 'Factura no encontrada');

    const extras = await this.cotizaciones.extras(id);
    const bloqueo = extras?.bloqueoUsuario ?? 0;
    const login =
      bloqueo > 0 ? ((await fuentes.usuarios([bloqueo])).get(bloqueo)?.login ?? null) : null;
    return {
      bloqueada: bloqueo !== 0 && bloqueo !== idUsuario,
      bloqueoUsuario: bloqueo,
      bloqueoUsuarioLogin: login,
      enPedido: !phpEsFalso(extras?.enPedido ?? null),
      esProvisional: ref.includes('PROV'),
      ref,
    };
  }

  /**
   * POST facturepos/bloqueoCotizacion: marca quién edita la cotización
   * (`idUsuario` > 0) o la libera (0; solo quien la bloqueó, salvo
   * `administrador: true`).
   *
   * Corrige apipos: lectura y escritura en una transacción con la factura
   * bloqueada (FOR UPDATE); dos cajeros que la abrían a la vez podían quedar los
   * dos con el bloqueo. S7: bloquear a nombre de otro usuario requiere ser
   * administrador.
   */
  async bloquear(
    entrada: Record<string, unknown>,
    actual: UsuarioConRol,
    fuentes: FuentesCotizacion,
  ): Promise<{ ok: true }> {
    const id = phpEnteroDeEntrada(entrada.idFactura ?? 0);
    if (id <= 0) throw abortar(HttpStatus.UNAUTHORIZED, "El campo 'idFactura' es obligatorio.");

    return this.transacciones.ejecutar(async (tx) => {
      const ref = await this.cotizaciones.ref(id, tx);
      if (ref === null) throw abortar(HttpStatus.UNAUTHORIZED, 'No existe una factura con ese ID.');
      if (!ref.startsWith('(PROV')) {
        throw abortar(
          HttpStatus.UNAUTHORIZED,
          'Solo se puede bloquear/liberar cotizaciones (ref "(PROVxxx)").',
        );
      }
      if (entrada.idUsuario === null || entrada.idUsuario === undefined) {
        throw abortar(HttpStatus.UNAUTHORIZED, "El campo 'idUsuario' es obligatorio.");
      }
      const idUsuario = phpEnteroDeEntrada(entrada.idUsuario);
      if (idUsuario > 0) exigirAccesoAUsuario(actual, idUsuario);
      const administrador = phpBooleano(entrada.administrador);

      const bloqueadoPor = (await this.cotizaciones.extras(id, tx))?.bloqueoUsuario ?? 0;
      const nombre = async () => {
        const u = (await fuentes.usuarios([bloqueadoPor])).get(bloqueadoPor);
        return u ? nombreOLogin(u) : 'otro usuario';
      };
      if (idUsuario > 0 && bloqueadoPor > 0 && bloqueadoPor !== idUsuario) {
        throw errorLegado(
          HttpStatus.BAD_REQUEST,
          `La cotización ya está siendo editada. Bloqueada por: ${await nombre()}.`,
        );
      }
      if (idUsuario <= 0 && bloqueadoPor > 0 && bloqueadoPor !== actual.id && !administrador) {
        throw errorLegado(
          HttpStatus.BAD_REQUEST,
          `No puedes liberar la cotización porque no eres quien la bloqueó. Bloqueada por: ${await nombre()}.`,
        );
      }
      await this.cotizaciones.guardarBloqueo(tx, id, idUsuario > 0 ? idUsuario : 0);
      return { ok: true };
    });
  }

  /**
   * POST facturepos/cotizacion/encabezado: cambia solo el cliente y/o la nota
   * privada de una cotización provisional. Responde 422/404/409 (nunca 401).
   * Corrige apipos: S7 sobre `idUsuario` (queda como fk_user_modif).
   */
  async actualizarEncabezado(
    entrada: Record<string, unknown>,
    actual: UsuarioConRol,
    fuentes: FuentesCotizacion,
  ) {
    const id = phpEnteroDeEntrada(entrada.idFactura ?? 0);
    const idUsuario = phpEnteroDeEntrada(entrada.idUsuario ?? 0);
    const refLocal = texto(entrada.refLocal ?? '');
    const traeCliente =
      entrada.customerId !== null && entrada.customerId !== undefined && entrada.customerId !== '';
    const traeNota = entrada.notaPrivada !== null && entrada.notaPrivada !== undefined;

    if (id <= 0)
      throw abortar(HttpStatus.UNPROCESSABLE_ENTITY, "El campo 'idFactura' es obligatorio.");
    if (idUsuario <= 0) {
      throw abortar(HttpStatus.UNPROCESSABLE_ENTITY, "El campo 'idUsuario' es obligatorio.");
    }
    if (!traeCliente && !traeNota) {
      throw abortar(
        HttpStatus.UNPROCESSABLE_ENTITY,
        "Debe enviar al menos 'customerId' o 'notaPrivada'.",
      );
    }
    exigirAccesoAUsuario(actual, idUsuario);
    const idCliente = traeCliente ? phpEnteroDeEntrada(entrada.customerId) : null;
    if (traeCliente && (idCliente ?? 0) <= 0) {
      throw abortar(HttpStatus.UNPROCESSABLE_ENTITY, "El campo 'customerId' no es válido.");
    }
    const nota = traeNota ? escaparCaracteres4Bytes(texto(entrada.notaPrivada)) : null;

    return this.transacciones.ejecutar(async (tx) => {
      const factura = await this.cotizaciones.encabezadoParaActualizar(tx, id);
      if (!factura) throw abortar(HttpStatus.NOT_FOUND, 'No existe una cotización con ese ID.');
      const extras = await this.cotizaciones.extras(id, tx);
      const refLocalFactura = extras?.refLocal ?? '';
      if (refLocal !== '' && refLocal !== refLocalFactura) {
        throw abortar(HttpStatus.NOT_FOUND, 'El refLocal no coincide con el de la cotización.');
      }
      if (!factura.ref.startsWith('(PROV')) {
        throw abortar(
          HttpStatus.CONFLICT,
          `La cotización ya no es provisional (ref ${factura.ref}).`,
        );
      }
      if (!phpEsFalso(extras?.enPedido ?? null)) {
        throw abortar(HttpStatus.CONFLICT, 'La cotización está en pedido.');
      }
      if (idCliente !== null && !(await fuentes.clientes([idCliente])).has(idCliente)) {
        throw abortar(HttpStatus.UNPROCESSABLE_ENTITY, 'El cliente no existe.');
      }

      const cambios: { fkSoc?: number; notePrivate?: string } = {};
      if (idCliente !== null && factura.idCliente !== idCliente) cambios.fkSoc = idCliente;
      if (nota !== null && (factura.notaPrivada ?? '') !== nota) cambios.notePrivate = nota;
      const cambiado = Object.keys(cambios).length > 0;
      if (cambiado) {
        await this.cotizaciones.actualizarEncabezado(tx, id, {
          ...cambios,
          fkUserModif: idUsuario,
        });
      }
      return {
        ok: true,
        cambiado,
        idFactura: factura.id,
        ref: factura.ref,
        refLocal: refLocalFactura,
        customerId: cambios.fkSoc ?? factura.idCliente,
        notaPrivada: cambios.notePrivate ?? factura.notaPrivada ?? '',
      };
    });
  }

  /** POST pos/factures/auditoria: el historial ya no se guarda; siempre vacío (404 si no existe). */
  async auditoria(entrada: Record<string, unknown>): Promise<{ auditoria: never[] }> {
    const id = phpEnteroDeEntrada(entrada.facid ?? 0);
    if (id <= 0) throw abortar(HttpStatus.UNAUTHORIZED, "El campo 'facid' es obligatorio.");
    if ((await this.cotizaciones.ref(id)) === null) {
      throw new HttpException({ auditoria: [] }, HttpStatus.NOT_FOUND);
    }
    return { auditoria: [] };
  }

  /**
   * DELETE pos/factures/item/{factura}/{item}: quita la línea de un producto de
   * la cotización (sp_pos_cotizacion_eliminar_item). Responde la fila del
   * procedimiento (status 2 = no se pudo) con HTTP 200, como apipos.
   *
   * Corrige apipos:
   * - B15: el procedimiento instalado recibe 4 parámetros (el último, el
   *   usuario que registra el evento) y apipos le pasaba 3: fallaba siempre.
   * - Si el cuerpo no trae `fk_facture`/`fk_product`, se usan los de la URL.
   * - Usa el candado de la venta de esa cotización (no se cruza con un ticket/payment).
   * - B16: si otro usuario tiene la cotización bloqueada (bloqueo_usuario) → 409,
   *   salvo administrador (apipos borraba la línea igual).
   */
  async eliminarItem(
    entrada: Record<string, unknown>,
    actual: UsuarioConRol,
    deRuta: { factura?: string; item?: string } = {},
  ): Promise<Record<string, unknown>> {
    let idFactura = phpEnteroDeEntrada(entrada.fk_facture ?? 0);
    if (idFactura === 0 && deRuta.factura) idFactura = phpEntero(deRuta.factura);
    const refLocal = laravelFilled(entrada, 'ref_local') ? texto(entrada.ref_local) : null;
    if (idFactura === 0 && !refLocal) {
      throw abortar(HttpStatus.UNAUTHORIZED, "Debe indicar 'fk_facture' o 'ref_local'.");
    }
    const producto = phpEsFalso(entrada.fk_product) ? deRuta.item : entrada.fk_product;
    if (phpEsFalso(producto ?? null)) {
      throw abortar(HttpStatus.UNAUTHORIZED, "El campo 'fk_product' es obligatorio.");
    }
    const idBloqueo = idFactura || (refLocal ? await this.cotizaciones.idPorRefLocal(refLocal) : 0);
    if (idBloqueo) await this.exigirLibreOPropia(idBloqueo, actual);
    const candado = refLocal ?? (await this.refLocalDe(idFactura));
    return this.llamar('sp_pos_cotizacion_eliminar_item', () =>
      this.cotizaciones.llamarConCandadoDeVenta(
        'sp_pos_cotizacion_eliminar_item',
        [idFactura, refLocal, phpEnteroDeEntrada(producto), actual.id],
        candado,
        this.config.ventaPosNativa,
      ),
    );
  }

  /**
   * DELETE pos/factures: elimina una cotización en borrador
   * (sp_pos_cotizacion_eliminar_factura). status distinto de 1 → 400 con la
   * fila. Corrige apipos: candado de la venta y sin exponer el error de MySQL.
   * B16: si otro usuario la tiene bloqueada (bloqueo_usuario) → 409, salvo
   * administrador (apipos la borraba igual).
   */
  async eliminarFactura(
    entrada: Record<string, unknown>,
    actual: UsuarioConRol,
  ): Promise<Record<string, unknown>> {
    const id = phpEnteroDeEntrada(entrada.fk_facture ?? null);
    await this.exigirLibreOPropia(id, actual);
    const resultado = await this.llamar('sp_pos_cotizacion_eliminar_factura', async () =>
      this.cotizaciones.llamarConCandadoDeVenta(
        'sp_pos_cotizacion_eliminar_factura',
        [id],
        await this.refLocalDe(id),
        this.config.ventaPosNativa,
      ),
    );
    if (phpEnteroDeEntrada(resultado.status ?? 0) !== 1) {
      throw new HttpException(resultado, HttpStatus.BAD_REQUEST);
    }
    return resultado;
  }

  /** ref_local de las cotizaciones provisionales (para no borrar su auditoría). */
  /**
   * Portado de FacturacionService::actualizarEnPedido (apipos): marca o
   * desmarca una cotización como incluida en un pedido. `en_pedido` ausente
   * cuenta como verdadero.
   *
   * Corrige apipos (ADR 0008): la cotización se bloquea (FOR UPDATE) mientras
   * se marca, así no se cruza con su venta o con su borrado, y la fila de
   * extrafields se crea con un upsert (dos llamadas simultáneas ya no
   * intentan crear dos).
   */
  async marcarEnPedido(
    entrada: Record<string, unknown>,
  ): Promise<{ ok: true; idFactura: number; en_pedido: 1 | null }> {
    const idFactura = phpEnteroDeEntrada(entrada.idFactura ?? 0);
    if (idFactura <= 0) {
      throw abortar(HttpStatus.UNAUTHORIZED, "El campo 'idFactura' es obligatorio.");
    }
    const enPedido = !('en_pedido' in entrada) || phpBooleano(entrada.en_pedido) ? 1 : null;

    await this.transacciones.ejecutar(async (tx) => {
      const ref = await this.cotizaciones.ref(idFactura, tx);
      if (ref === null) {
        throw abortar(HttpStatus.UNAUTHORIZED, 'No existe una factura con ese ID.');
      }
      if (!ref.startsWith('(PROV')) {
        throw abortar(
          HttpStatus.UNAUTHORIZED,
          'Solo se puede marcar en_pedido sobre cotizaciones/borradores (ref "(PROVxxx)").',
        );
      }
      await this.cotizaciones.guardarEnPedido(tx, idFactura, enPedido);
    });
    return { ok: true, idFactura, en_pedido: enPedido };
  }

  /**
   * Portado de FacturacionService::validarPedidosMasivo (apipos): por cada
   * pedido local dice si su factura existe y si ref / ref_local coinciden.
   * Responde un objeto indexado por ref_local con { estado, erp }, donde `erp`
   * es el detalle de la cotización (detalle()).
   */
  async validarPedidosMasivo(
    entrada: Record<string, unknown>,
    fuentes: FuentesCotizacion,
  ): Promise<Map<number | string, { estado: string; erp: unknown }>> {
    const items = entrada.items;
    const lista =
      items !== null && typeof items === 'object'
        ? Object.entries(items as Record<string, unknown>)
        : [];
    if (lista.length === 0) {
      throw abortar(
        HttpStatus.UNAUTHORIZED,
        "El campo 'items' es obligatorio y debe ser un arreglo con al menos un elemento.",
      );
    }
    const normalizados = lista.map(([indice, valor]) => {
      const item =
        valor !== null && typeof valor === 'object' ? (valor as Record<string, unknown>) : {};
      const refLocal = phpTrim(phpString(item.ref_local));
      if (refLocal === '') {
        throw abortar(HttpStatus.UNAUTHORIZED, `items[${indice}].ref_local es obligatorio.`);
      }
      const numeroServidor = phpTrim(phpString(item.numero_servidor));
      const idFactura = phpEnteroDeEntrada(item.id_factura ?? 0);
      return {
        refLocal,
        numeroServidor: numeroServidor !== '' ? numeroServidor : null,
        idFactura: idFactura > 0 ? idFactura : null,
      };
    });

    const ids = [...new Set(normalizados.flatMap((n) => (n.idFactura ? [n.idFactura] : [])))];
    let existentes = new Set<number>();
    let errorConsulta = false;
    try {
      existentes = await this.cotizaciones.idsExistentes(ids);
    } catch (error) {
      this.logger.error(
        `validarPedidosMasivo: error consultando facturas (${(error as Error).name})`,
      );
      errorConsulta = true;
    }

    // Detalle por factura: false = desapareció entre las dos consultas, null = error.
    const detalles = new Map<number, unknown>();
    const resultado = new Map<number | string, { estado: string; erp: unknown }>();
    const poner = (refLocal: string, estado: string, erp: unknown = null) =>
      resultado.set(claveArregloPhp(refLocal), { estado, erp });

    for (const item of normalizados) {
      const id = item.idFactura;
      if (id === null) {
        poner(item.refLocal, 'sin_referencia');
        continue;
      }
      if (errorConsulta) {
        poner(item.refLocal, 'error_conexion');
        continue;
      }
      if (!existentes.has(id)) {
        poner(item.refLocal, 'no_existe');
        continue;
      }
      if (!detalles.has(id)) {
        try {
          detalles.set(id, await this.detalle({ idFacture: id }, fuentes));
        } catch (error) {
          if (error instanceof HttpException) {
            detalles.set(id, false);
          } else {
            this.logger.error(
              `validarPedidosMasivo: error armando el detalle de la factura ${id} (${(error as Error).name})`,
            );
            detalles.set(id, null);
          }
        }
      }
      const erp = detalles.get(id) as { ref?: unknown; refLocal?: unknown } | false | null;
      if (erp === false) {
        poner(item.refLocal, 'no_existe');
        continue;
      }
      if (erp === null) {
        poner(item.refLocal, 'error_conexion');
        continue;
      }
      const coincide =
        phpString(erp.refLocal ?? '') === item.refLocal &&
        (item.numeroServidor === null || phpString(erp.ref) === item.numeroServidor);
      poner(item.refLocal, coincide ? 'coincide' : 'no_coincide', erp);
    }
    return resultado;
  }

  refLocalesProvisionales(): Promise<string[]> {
    return this.cotizaciones.refLocalesProvisionales();
  }

  /** B16: la cotización está libre o la bloqueó `actual`; un administrador pasa siempre. */
  private async exigirLibreOPropia(id: number, actual: UsuarioConRol): Promise<void> {
    if (actual.admin) return;
    const bloqueadoPor = (await this.cotizaciones.extras(id))?.bloqueoUsuario ?? 0;
    if (bloqueadoPor > 0 && bloqueadoPor !== actual.id) {
      throw errorLegado(
        HttpStatus.CONFLICT,
        'La cotización está siendo editada por otro usuario; solo quien la bloqueó o un administrador puede eliminarla.',
      );
    }
  }

  private async refLocalDe(id: number): Promise<string> {
    return (await this.cotizaciones.extras(id))?.refLocal ?? '';
  }

  private async llamar(
    procedimiento: string,
    trabajo: () => Promise<Record<string, unknown>>,
  ): Promise<Record<string, unknown>> {
    try {
      return await trabajo();
    } catch (error) {
      if (error instanceof HttpException) throw error;
      this.logger.error({ err: error, procedimiento }, 'Falló el procedimiento de cotización');
      throw new HttpException(
        { status: 0, message: 'No se pudo completar la operación.' },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}
