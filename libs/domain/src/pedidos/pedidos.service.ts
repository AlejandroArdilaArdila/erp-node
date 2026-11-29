import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import { ConstantesService } from '@erp/domain/configuracion';
import { ProductosService } from '@erp/domain/productos';
import { TercerosService } from '@erp/domain/terceros';
import {
  AppConfig,
  esDiaValido,
  exigirAccesoAUsuario,
  formatearFecha,
  formatearFechaHora,
  laravelFilled,
  phpEnteroDeEntrada,
  phpEsFalso,
  phpEsNumerico,
  phpNumberFormat,
  phpRound,
  phpString,
  phpTrim,
  Reloj,
  type UsuarioConRol,
} from '@erp/shared';
import { PedidosRepositorio } from './pedidos.repositorio.js';
import { dibujarPdfPreorden } from './preorden-pdf.js';

type Json = Record<string, unknown>;

const abortar = (mensaje: string) =>
  new HttpException({ message: mensaje }, HttpStatus.UNAUTHORIZED);

/** `(float) $valor` de PHP para lo que llega en la entrada. */
function flotante(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v !== 'string') return 0;
  const m = /^[ \t\n\r\v\f]*[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/.exec(v);
  return m ? Number(m[0]) : 0;
}

/** Un arreglo de PHP: lista u objeto JSON (sus valores). */
const elementos = (v: unknown): unknown[] =>
  Array.isArray(v) ? v : v !== null && typeof v === 'object' ? Object.values(v) : [];
const objeto = (v: unknown): Json =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {};

/** Moneda principal (MAIN_MONNAIE de la entidad 1) o COP. */
async function moneda(constantes: ConstantesService): Promise<string> {
  return (await constantes.valorDeEntidad('MAIN_MONNAIE', 1)) || 'COP';
}

/** Órdenes de venta y preórdenes del POS (OrdenVentaService y PreordenService de apipos). */
@Injectable()
export class PedidosService {
  constructor(
    private readonly repositorio: PedidosRepositorio,
    private readonly terceros: TercerosService,
    private readonly productos: ProductosService,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
    private readonly config: AppConfig,
  ) {}

  /**
   * Token del link público del PDF de una preorden de proveedor (S15): HMAC de
   * proveedor y ref con la clave de la instancia. No vence: es el mismo link
   * que el proveedor comparte con su cliente.
   */
  tokenPdfPreorden(idProveedor: number, ref: string): string {
    return createHmac('sha256', this.config.dolibarrInstanceKey)
      .update(`preorden-pdf|${idProveedor}|${ref}`)
      .digest('base64url')
      .slice(0, 32);
  }

  /** El token del link del PDF es el de esa preorden y ese proveedor (tiempo constante). */
  tokenPdfValido(idProveedor: number, ref: string, token: string): boolean {
    const esperado = Buffer.from(this.tokenPdfPreorden(idProveedor, ref));
    const recibido = Buffer.from(token);
    return recibido.length === esperado.length && timingSafeEqual(recibido, esperado);
  }

  /**
   * Portado de OrdenVentaService::crear (apipos): orden comercial de Dolibarr
   * (llx_commande) en borrador "(PROVn)", con los precios de las líneas tal
   * como los manda el cliente.
   *
   * Corrige apipos (ADR 0004 y 0008):
   * - S7: `employeeId` debe ser el usuario de la DOLAPIKEY o un administrador;
   * - un reenvío con el mismo `refLocal` (ref_client) del mismo cliente
   *   devuelve la orden ya creada en vez de duplicarla (candado por refLocal);
   * - una `fecha` que no es 'YYYY-MM-DD' responde 401 (apipos daba 500).
   */
  async crearOrdenVenta(entrada: Json, usuario: UsuarioConRol) {
    const idCliente = phpEnteroDeEntrada(entrada.customerId ?? 0);
    if (idCliente <= 0) throw abortar("El campo 'customerId' es obligatorio.");
    const idEmpleado = phpEnteroDeEntrada(entrada.employeeId ?? 0);
    if (idEmpleado <= 0) throw abortar("El campo 'employeeId' es obligatorio.");
    const lineas = entrada.lines;
    if (!lineas || typeof lineas !== 'object' || elementos(lineas).length === 0) {
      throw abortar(
        "El campo 'lines' es obligatorio y debe ser un arreglo con al menos un elemento.",
      );
    }
    exigirAccesoAUsuario(usuario, idEmpleado);
    if (!(await this.terceros.paraPedido({ id: idCliente }))) {
      throw abortar(`El cliente con id [${idCliente}] no existe.`);
    }

    const lista = elementos(lineas).map(objeto);
    const ids = [...new Set(lista.map((l) => phpEnteroDeEntrada(l.idProduct)))];
    const productos = new Map((await this.productos.paraPedido(ids, [])).map((p) => [p.id, p]));
    for (const id of ids) {
      if (!productos.has(id)) throw abortar(`El producto con id [${id}] no existe.`);
    }
    const monedaPrincipal = await moneda(this.constantes);
    const refLocal = phpTrim(phpString(entrada.refLocal));
    const notaPrivada = entrada.notaPrivada ?? entrada.note ?? null;
    let fechaOrden = formatearFecha(this.reloj.ahora());
    if (laravelFilled(entrada, 'fecha')) {
      fechaOrden = phpString(entrada.fecha);
      if (!esDiaValido(fechaOrden.slice(0, 10)) || !/^.{10}( |T|$)/.test(fechaOrden)) {
        throw abortar("El campo 'fecha' no es una fecha válida.");
      }
    }

    const crear = async () => {
      if (refLocal !== '') {
        const existente = await this.repositorio.ordenPorRefCliente(refLocal, idCliente);
        if (existente) {
          return {
            success: true,
            idOrden: Number(existente.rowid),
            ref: existente.ref,
            fk_statut: Number(existente.fk_statut),
            total_ht: Number(existente.total_ht),
            total_tva: Number(existente.total_tva),
            total_ttc: Number(existente.total_ttc),
          };
        }
      }
      return this.transacciones.ejecutar(async (tx) => {
        const ahora = formatearFechaHora(this.reloj.ahora());
        const idOrden = await this.repositorio.crearOrden(tx, {
          refTemporal: `(PROVTMP${randomBytes(6).toString('hex')})`,
          idCliente,
          refCliente: refLocal !== '' ? refLocal : null,
          fechaCreacion: ahora,
          fechaOrden,
          idAutor: idEmpleado,
          notaPrivada,
          moneda: monedaPrincipal,
        });
        const ref = `(PROV${idOrden})`;
        let totalSinIva = 0;
        let totalIva = 0;
        let total = 0;
        let rango = 1;
        for (const l of lista) {
          const idProducto = phpEnteroDeEntrada(l.idProduct ?? 0);
          const cantidad = flotante(l.cant ?? 0);
          const precio =
            l.nivelPrecioSinIva !== undefined && l.nivelPrecioSinIva !== null
              ? flotante(l.nivelPrecioSinIva)
              : flotante(l.precio ?? 0);
          const precioConIva =
            l.nivelPrecioConIva !== undefined && l.nivelPrecioConIva !== null
              ? flotante(l.nivelPrecioConIva)
              : precio;
          const lineaSinIva = phpRound(precio * cantidad, 2);
          const lineaTotal = phpRound(precioConIva * cantidad, 2);
          const lineaIva = phpRound(lineaTotal - lineaSinIva, 2);
          await this.repositorio.crearLineaOrden(tx, idOrden, {
            idProducto,
            descripcion: l.description ?? l.note ?? null,
            cantidad,
            iva: flotante(l.tva_tx ?? 0),
            descuento: flotante(l.discount ?? 0),
            precio,
            precioConIva,
            totalSinIva: lineaSinIva,
            totalIva: lineaIva,
            total: lineaTotal,
            tipoProducto: productos.get(idProducto)?.tipo ?? 0,
            rango: rango++,
            moneda: monedaPrincipal,
          });
          totalSinIva += lineaSinIva;
          totalIva += lineaIva;
          total += lineaTotal;
        }
        await this.repositorio.cerrarOrden(tx, idOrden, ref, {
          sinIva: totalSinIva,
          iva: totalIva,
          total,
        });
        return {
          success: true,
          idOrden,
          ref,
          fk_statut: 0,
          total_ht: totalSinIva,
          total_tva: totalIva,
          total_ttc: total,
        };
      });
    };
    return refLocal !== ''
      ? this.transacciones.conBloqueo(`ordenventa:${refLocal}`, crear)
      : crear();
  }

  /**
   * Portado de PreordenService::crear (apipos): pre-orden del módulo
   * integrospresta en borrador "PRE-YYYY-NNNN"; `order_reference` no se
   * puede repetir (409).
   *
   * Corrige apipos (ADR 0004 y 0008):
   * - la verificación de `order_reference` y la creación van bajo un candado
   *   por referencia (la columna no tiene índice único: dos envíos
   *   simultáneos creaban dos preórdenes);
   * - S7: `employeeId` debe ser el usuario de la DOLAPIKEY o un administrador.
   */
  async crearPreorden(entrada: Json, usuario: UsuarioConRol) {
    const cliente = await this.resolverCliente(entrada);
    const idEmpleadoEnviado = phpEnteroDeEntrada(entrada.employeeId ?? 0);
    if (idEmpleadoEnviado !== 0) exigirAccesoAUsuario(usuario, idEmpleadoEnviado);
    return this.crearPreordenPara(entrada, cliente, idEmpleadoEnviado || usuario.id, null);
  }

  /**
   * Portado de PreordenService::crearParaProveedor (apipos): preorden a nombre
   * de `customer_id`, creada por un proveedor del portal (su DOLAPIKEY la valida
   * el controlador). `fk_user_author` queda NULL y `fk_proveedor` guarda quién la
   * creó (para su PDF). Mismas correcciones que `crearPreorden`.
   */
  async crearPreordenProveedor(entrada: Json, idProveedor: number) {
    const proveedor = await this.terceros.paraPedido({ id: idProveedor });
    if (!proveedor) throw abortar(`El proveedor con id [${idProveedor}] no existe.`);
    if (Number(proveedor.estado) === 0) throw abortar('El proveedor está inactivo.');
    if (!laravelFilled(entrada, 'customer_id') && !laravelFilled(entrada, 'customerId')) {
      throw abortar("El campo 'customer_id' es obligatorio.");
    }
    const cliente = await this.resolverCliente(entrada);
    const creada = await this.crearPreordenPara(entrada, cliente, null, idProveedor);
    // S15: link del PDF con token (campo nuevo; el resto del contrato no cambia).
    const base = this.config.urlBaseActualizacionPos.replace(/\/+$/, '');
    const consulta = new URLSearchParams({
      ref: creada.ref,
      t: this.tokenPdfPreorden(idProveedor, creada.ref),
    });
    return {
      ...creada,
      pdf_url: `${base}/api/api.php/integrosone/proveedores/${idProveedor}/preordenes/pdf?${consulta.toString()}`,
    };
  }

  /**
   * Portado de PreordenService::generarPdfPreorden (apipos): PDF de una
   * preorden creada por ese proveedor. Si no existe o es de otro proveedor, el
   * mismo "no encontrada" (no se distingue el motivo).
   */
  async pdfPreorden(
    refEntrada: string,
    idProveedor: number,
  ): Promise<
    { success: false; message: string } | { success: true; filename: string; contenido: Buffer }
  > {
    const ref = phpTrim(refEntrada);
    if (ref === '') return { success: false, message: "El campo 'ref' es obligatorio." };
    const preorden = await this.repositorio.preordenPorRef(ref);
    if (!preorden || (preorden.idProveedor ?? 0) !== idProveedor) {
      return { success: false, message: 'Pre-orden no encontrada.' };
    }
    const lineas = await this.repositorio.lineasPreorden(preorden.id);
    const idsProducto = lineas.flatMap((l) => (l.idProducto !== null ? [l.idProducto] : []));
    const [productos, cliente, empresa] = await Promise.all([
      this.productos.paraPedido(idsProducto, []),
      preorden.idCliente !== null ? this.terceros.datosDeDocumento(preorden.idCliente) : null,
      this.constantes.valores([
        'MAIN_INFO_SOCIETE_NOM',
        'MAIN_INFO_SOCIETE_ADDRESS',
        'MAIN_INFO_SOCIETE_ZIP',
        'MAIN_INFO_SOCIETE_TOWN',
        'MAIN_INFO_SOCIETE_TEL',
        'MAIN_INFO_SOCIETE_MAIL',
        'MAIN_INFO_SOCIETE_WEB',
      ]),
    ]);
    const porId = new Map(productos.map((p) => [p.id, p]));
    const tasas = new Set(lineas.map((l) => l.iva));
    const [unica] = tasas;
    const v = (k: string) => empresa.get(k) ?? '';
    const contenido = await dibujarPdfPreorden({
      ref: preorden.ref,
      referenciaPedido: phpEsFalso(preorden.referenciaPedido) ? null : preorden.referenciaPedido,
      empresa: {
        nombre: v('MAIN_INFO_SOCIETE_NOM'),
        direccion: phpTrim(
          `${v('MAIN_INFO_SOCIETE_ADDRESS')} ${v('MAIN_INFO_SOCIETE_ZIP')} ${v('MAIN_INFO_SOCIETE_TOWN')}`,
        ),
        telefono: v('MAIN_INFO_SOCIETE_TEL'),
        correo: v('MAIN_INFO_SOCIETE_MAIL'),
        web: v('MAIN_INFO_SOCIETE_WEB'),
      },
      cliente: {
        nombre: cliente?.nombre ?? '',
        direccion: phpTrim(`${cliente?.direccion ?? ''} ${cliente?.codigoPostal ?? ''}`),
        telefono: cliente?.telefono ?? '',
        correo: cliente?.email ?? '',
      },
      lineas: lineas.map((l) => {
        const producto = l.idProducto !== null ? porId.get(l.idProducto) : undefined;
        const descripcion = phpEsFalso(l.descripcion)
          ? (producto?.etiqueta ?? '')
          : (l.descripcion as string);
        return {
          descripcion: `${producto?.ref ?? ''} - ${descripcion}`,
          iva: Number(l.iva),
          precio: l.precio,
          cantidad: l.cantidad,
          total: l.totalSinIva,
        };
      }),
      etiquetaIva:
        tasas.size === 1
          ? `Total IVA ${phpNumberFormat(Number(unica), 0, ',', '.')}%`
          : 'Total IVA',
      totalSinIva: preorden.totalSinIva,
      totalIva: preorden.totalIva,
      total: preorden.total,
    });
    return {
      success: true,
      filename: `${preorden.ref.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`,
      contenido,
    };
  }

  /** crearInterno de PreordenService (apipos), con candado por order_reference. */
  private async crearPreordenPara(
    entrada: Json,
    cliente: { id: number; documento: string | null },
    idEmpleado: number | null,
    idProveedor: number | null,
  ) {
    const referencia = phpTrim(phpString(entrada.order_reference ?? entrada.refLocal ?? ''));
    if (referencia === '') {
      throw abortar(
        "El campo 'order_reference' es obligatorio (identifica el pedido origen y evita duplicados).",
      );
    }
    if (Buffer.byteLength(referencia) > 255) {
      throw abortar("El campo 'order_reference' no puede exceder 255 caracteres.");
    }
    const lineas = validarLineas(entrada.lines);

    return this.transacciones.conBloqueo(`preorden:${referencia}`, async () => {
      const existente = await this.repositorio.preordenPorReferencia(referencia);
      if (existente) {
        throw new HttpException(
          {
            success: false,
            error: `Ya existe una pre-orden con la referencia: ${referencia}`,
            code: 'DUPLICATE_ORDER_REFERENCE',
            existing_preorder_id: existente,
          },
          HttpStatus.CONFLICT,
        );
      }

      const productos = await this.resolverProductos(lineas);
      const origenTexto = phpTrim(phpString(entrada.origen_orden));
      const origen = origenTexto !== '' ? origenTexto : '1';
      const email = phpTrim(phpString(entrada.customer_email));
      if (Buffer.byteLength(email) > 255) {
        throw abortar('Campo customer_email no puede exceder 255 caracteres.');
      }
      const idContacto =
        email !== '' ? ((await this.terceros.contactoActivoPorEmail(email)) ?? 0) : 0;
      const monedaPrincipal = await moneda(this.constantes);
      const ahora = this.reloj.ahora();

      return this.transacciones.ejecutar(async (tx) => {
        const id = await this.repositorio.crearPreorden(tx, {
          idCliente: cliente.id,
          fechaCreacion: formatearFechaHora(ahora),
          fechaPedido: formatearFecha(ahora),
          idAutor: idEmpleado,
          notaPrivada: entrada.notaPrivada ?? null,
          notaPublica: entrada.notaPublica ?? null,
          moneda: monedaPrincipal,
        });
        const ref = `PRE-${ahora.getFullYear()}-${String(id).padStart(4, '0')}`;
        let totalSinIva = 0;
        let totalIva = 0;
        let total = 0;
        const creadas: Json[] = [];
        for (const [i, linea] of lineas.entries()) {
          const producto = productos.get(linea.idProduct!)!;
          const iva = linea.tva_tx ?? producto.iva ?? 0;
          const precio = linea.precio ?? precioSinIva(producto);
          const precioConIva = phpRound(precio * (1 + iva / 100), 8);
          const lineaSinIva = phpRound(precio * linea.cant * (1 - linea.discount / 100), 2);
          const lineaIva = phpRound((lineaSinIva * iva) / 100, 2);
          const lineaTotal = phpRound(lineaSinIva + lineaIva, 2);
          const idLinea = await this.repositorio.crearLineaPreorden(tx, id, {
            idProducto: producto.id,
            etiqueta: producto.etiqueta,
            descripcion: linea.description ?? (producto.descripcion || producto.etiqueta),
            cantidad: linea.cant,
            iva,
            descuento: linea.discount,
            precio,
            precioConIva,
            totalSinIva: lineaSinIva,
            totalIva: lineaIva,
            total: lineaTotal,
            tipoProducto: producto.tipo ?? 0,
            rango: i + 1,
            moneda: monedaPrincipal,
          });
          totalSinIva += lineaSinIva;
          totalIva += lineaIva;
          total += lineaTotal;
          creadas.push({
            idLinea,
            idProduct: producto.id,
            ref: producto.ref,
            label: producto.etiqueta,
            cant: linea.cant,
            precio,
            tva_tx: iva,
            discount: linea.discount,
            total_ht: lineaSinIva,
            total_tva: lineaIva,
            total_ttc: lineaTotal,
          });
        }
        await this.repositorio.cerrarPreorden(tx, id, ref, {
          sinIva: totalSinIva,
          iva: totalIva,
          total,
        });
        await this.repositorio.crearExtrafieldsPreorden(tx, {
          id,
          referencia,
          origen,
          email,
          idContacto,
          idProveedor,
        });
        return {
          success: true,
          id,
          ref,
          status: 'draft',
          customer_id: cliente.id,
          customer_siren: cliente.documento,
          order_reference: referencia,
          origen_orden: origen,
          customer_email: email,
          contact_id: idContacto,
          total_ht: totalSinIva,
          total_tva: totalIva,
          total_ttc: total,
          lines_added: creadas.length,
          lines: creadas,
        };
      });
    });
  }

  /** resolverCliente de apipos: por customerId/customer_id o por siren; debe ser cliente activo. */
  private async resolverCliente(entrada: Json) {
    let cliente;
    let identificador: string;
    if (laravelFilled(entrada, 'customerId') || laravelFilled(entrada, 'customer_id')) {
      const id = phpEnteroDeEntrada(entrada.customerId ?? entrada.customer_id);
      cliente = await this.terceros.paraPedido({ id });
      identificador = `con id [${id}]`;
    } else if (laravelFilled(entrada, 'siren')) {
      const siren = phpTrim(phpString(entrada.siren));
      cliente = await this.terceros.paraPedido({ siren });
      identificador = `con documento [${siren}]`;
    } else {
      throw abortar("Debe enviar 'customerId' o 'siren' (documento del cliente).");
    }
    if (!cliente) throw abortar(`El cliente ${identificador} no existe.`);
    if (!cliente.cliente) throw abortar(`La entidad ${identificador} no es un cliente.`);
    if (Number(cliente.estado) === 0) throw abortar('El cliente está inactivo.');
    return cliente;
  }

  /** resolverProductos de apipos: carga por id o ref y deja el id resuelto en cada línea. */
  private async resolverProductos(lineas: LineaEntrada[]) {
    const ids = [...new Set(lineas.flatMap((l) => (l.idProduct !== null ? [l.idProduct] : [])))];
    const refs = [
      ...new Set(lineas.flatMap((l) => (l.idProduct === null && l.ref ? [l.ref] : []))),
    ];
    const filas = await this.productos.paraPedido(ids, refs);
    const porId = new Map(filas.map((p) => [p.id, p]));
    const porRef = new Map(filas.map((p) => [p.ref, p]));
    const vistos = new Map<number, number>();
    for (const [i, l] of lineas.entries()) {
      const n = i + 1;
      const producto = l.idProduct !== null ? porId.get(l.idProduct) : porRef.get(l.ref!);
      if (!producto) {
        const que = l.idProduct !== null ? `con id [${l.idProduct}]` : `con referencia [${l.ref}]`;
        throw abortar(`Línea ${n}: el producto ${que} no existe.`);
      }
      l.idProduct = producto.id;
      const previa = vistos.get(producto.id);
      if (previa !== undefined) {
        throw abortar(
          `Producto duplicado en las líneas ${previa} y ${n}. Para pedir más cantidad ajuste 'cant' en una sola línea.`,
        );
      }
      vistos.set(producto.id, n);
    }
    return porId;
  }
}

interface LineaEntrada {
  idProduct: number | null;
  ref: string | null;
  cant: number;
  precio: number | null;
  tva_tx: number | null;
  discount: number;
  description: string | null;
}

/** validarLineas de PreordenService (apipos). */
function validarLineas(lineas: unknown): LineaEntrada[] {
  const lista = elementos(lineas);
  if (lineas === null || typeof lineas !== 'object' || lista.length === 0) {
    throw abortar(
      "El campo 'lines' es obligatorio y debe ser un arreglo con al menos un elemento.",
    );
  }
  const vistos = new Map<string, number>();
  return lista.map((linea, i) => {
    const n = i + 1;
    if (linea === null || typeof linea !== 'object')
      throw abortar(`Línea ${n}: debe ser un objeto.`);
    const l = linea as Json;
    const idProduct = phpEnteroDeEntrada(l.idProduct ?? 0);
    const ref = phpTrim(phpString(l.ref));
    if (idProduct <= 0 && ref === '') {
      throw abortar(`Línea ${n}: debe enviar 'idProduct' o 'ref' del producto.`);
    }
    const cant = l.cant ?? l.qty ?? null;
    if (!phpEsNumerico(cant) || flotante(cant) <= 0) {
      throw abortar(`Línea ${n}: 'cant' es obligatorio y debe ser mayor a 0.`);
    }
    const precio = l.nivelPrecioSinIva ?? l.precio ?? null;
    if (precio !== null && (!phpEsNumerico(precio) || flotante(precio) < 0)) {
      throw abortar(`Línea ${n}: 'precio' debe ser numérico y >= 0.`);
    }
    const iva = l.tva_tx ?? null;
    if (iva !== null && (!phpEsNumerico(iva) || flotante(iva) < 0 || flotante(iva) > 100)) {
      throw abortar(`Línea ${n}: 'tva_tx' debe estar entre 0 y 100.`);
    }
    const descuento = l.discount ?? l.remise_percent ?? 0;
    if (!phpEsNumerico(descuento) || flotante(descuento) < 0 || flotante(descuento) > 100) {
      throw abortar(`Línea ${n}: 'discount' debe estar entre 0 y 100.`);
    }
    const clave = idProduct > 0 ? `id:${idProduct}` : `ref:${ref}`;
    const previa = vistos.get(clave);
    if (previa !== undefined) {
      throw abortar(
        `Producto duplicado en las líneas ${previa} y ${n}. Para pedir más cantidad ajuste 'cant' en una sola línea.`,
      );
    }
    vistos.set(clave, n);
    return {
      idProduct: idProduct > 0 ? idProduct : null,
      ref: ref !== '' ? ref : null,
      cant: flotante(cant),
      precio: precio !== null ? flotante(precio) : null,
      tva_tx: iva !== null ? flotante(iva) : null,
      discount: flotante(descuento),
      description:
        l.description !== undefined && l.description !== null && l.description !== ''
          ? phpString(l.description)
          : null,
    };
  });
}

/** precioSinIvaDelProducto de apipos: price_ttc / (1 + IVA) o price; sin precio → 401. */
function precioSinIva(p: {
  ref: string;
  precio: number | null;
  precioConIva: number | null;
  iva: number | null;
}) {
  const iva = p.iva ?? 0;
  const conIva = p.precioConIva ?? 0;
  const sinIva = p.precio ?? 0;
  if (conIva <= 0 && sinIva <= 0) {
    throw abortar(
      `El producto ${p.ref} no tiene precio de venta configurado; envíe 'precio' en la línea.`,
    );
  }
  return conIva > 0 ? conIva / (1 + iva / 100) : sinIva;
}
