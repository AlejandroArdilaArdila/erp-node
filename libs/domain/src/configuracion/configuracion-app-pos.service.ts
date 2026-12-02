import { Injectable, Logger } from '@nestjs/common';
import { descifrarDolibarr } from '@erp/dolibarr';
import { AppConfig, phpEntero, phpEsFalso, phpEsNumerico, phpTrim, Reloj } from '@erp/shared';
import { ConfiguracionAppPosRepositorio } from './configuracion-app-pos.repositorio.js';
import { ConstantesService } from './constantes.service.js';

type Fila = Record<string, unknown>;

const NOMBRES_CONFIG = [
  'MAIN_INFO_SOCIETE_NOM',
  'MAIN_INFO_SOCIETE_ADDRESS',
  'MAIN_INFO_SOCIETE_TOWN',
  'MAIN_INFO_SOCIETE_TOWN_ID',
  'INTEGROS_RETEICA_OMITIR_MISMA_CIUDAD',
  'MAIN_INFO_SOCIETE_TEL',
  'MAIN_INFO_SOCIETE_WEB',
  'MAIN_INFO_SIREN',
  'MAIN_INFO_SIRET',
  'MAIN_INFO_SOCIETE_LOGO_SMALL',
  'MAIN_INFO_CLAS_TRIBUTARIA',
  'CLIENTE_PREDETERMINADO',
  'TIEMPO_SEGUNDOS_ALERTAS',
  'FIDELIZACION',
  'PARIEDAD',
  'MINIMO_COMPRA',
  'DOMICILIOS',
  'SUCURSALES',
  'SELECCIONAR_CAJA',
  'VENTAS_SIN_STOCK',
  'CREAR_PRODUCTOS',
  'EDITAR_PRECIOS',
  'MOSTRAR_IMAGENES',
  'ALTO_FILAS',
  'CIERRE_CAJA_POS',
  'CIERRE_CAJA_DETALLADO',
  'CREAR_CLIENTES',
  'PRINT_LABELS',
  'SEPARADOR_BUSQUEDA',
  'FACTURA_ELECTRONICA',
  'FACTURA_POS',
  'FACTURA_BORRADOR',
  'FACTURA_ELECTRONICA_COLOR',
  'FACTURA_POS_COLOR',
  'FACTURA_BORRADOR_COLOR',
  'POS_FACTURA_PREDETERMINADA',
  'NIVEL_PRECIO_PIN',
  'TIPO_APLICACION_PROMOCIONES',
  'POS_PEDIDOS_ESPERA',
  'IMPRIMIR_RESUMEN_VENTA_EN_PEDIDO',
  'NOTAS_DE_CREDITOS_TIPO_BORRADOR',
  'INTEGROSPOS_DATAFONO_URL_TOKEN',
  'INTEGROSPOS_DATAFONO_URL_COMPRA',
  'INTEGROSPOS_DATAFONO_URL_CONSULTA',
  'INTEGROSPOS_DATAFONO_USERNAME',
  'INTEGROSPOS_DATAFONO_PASSWORD',
  'INTEGROSPOS_DATAFONO_CLIENT_ID',
  'INTEGROSPOS_DATAFONO_GRANT_TYPE',
  'INTEGROSPOS_DATAFONO_CLIENT_SECRET',
  'INTEGROSPOS_DATAFONO_CODIGO_COMERCIO',
  'INTEGROSPOS_DATAFONO_METODO_PAGO',
  'INTEGROSPOS_DATAFONO_TIEMPO_VALIDACION',
  'LEER_CODIGO_BARRA_COMPLETO',
  'DETALLAR_PRODUCTOS_IMPRESION_FACTURA',
  'MOSTRAR_DESCUENTO_CONFIRMACION',
  'IMPRIMIR_DESCUENTO_SEPARADO',
  'IMPRIMIR_TIRILLA_PACK_SEPARADO',
  'PRECIOS_REDONDEO_REGLAS_ACTIVO',
  'PRECIOS_REDONDEO_CIFRAS',
  'MAIN_INFO_APE',
  'INTEGROS_CIIU_EMPRESA',
];

const URLS_WOMPI: Record<string, string> = {
  sandbox: 'https://sandbox.wompi.co/v1',
  produccion: 'https://production.wompi.co/v1',
};

/** `(float) $v` de PHP. */
function flotante(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v !== 'string') return 0;
  const m = /^[ \t\n\r\v\f]*[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/.exec(v);
  return m ? Number(m[0]) : 0;
}
const entero = (v: unknown) => phpEntero(v ?? 0);
const texto = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'bigint' ? String(v) : '';
const o = (v: unknown, defecto: unknown) => (v === null || v === undefined ? defecto : v);
/** `$v == 1` de PHP 8 para lo que llega de llx_const (texto). */
const esUno = (v: string | undefined) =>
  v !== undefined && phpEsNumerico(v) && Number(v.trim()) === 1;

/**
 * GET integrospos/pos/configuracion (ConfiguracionService::getConfiguracion de
 * apipos): configuración global del POS.
 *
 * Contrato sin cambios (ver S4): lleva descifradas las claves del datáfono y de
 * Wompi porque el POS habla directo con ellos. Mitigaciones de erp-node: límite
 * de solicitudes, registro de cada descarga y `Cache-Control: no-store`.
 * Corrige apipos: el año del UVT vigente en hora local (apipos: UTC).
 */
@Injectable()
export class ConfiguracionAppPosService {
  private readonly logger = new Logger(ConfiguracionAppPosService.name);

  constructor(
    private readonly repositorio: ConfiguracionAppPosRepositorio,
    private readonly constantes: ConstantesService,
    private readonly config: AppConfig,
    private readonly reloj: Reloj,
  ) {}

  async obtener(idUsuario: number) {
    const v = await this.constantes.valores(NOMBRES_CONFIG);
    const idCiudad = entero(v.get('MAIN_INFO_SOCIETE_TOWN_ID'));
    const nombreCiudad = phpTrim(v.get('MAIN_INFO_SOCIETE_TOWN') ?? '');
    const ciudad =
      idCiudad > 0
        ? await this.repositorio.ciudadPorId(idCiudad)
        : nombreCiudad !== ''
          ? await this.repositorio.ciudadPorNombre(nombreCiudad)
          : null;
    const almacenes = (await this.repositorio.almacenesActivos()).map((a) => ({
      rowid: entero(a.rowid),
      almacen: a.ref,
    }));
    const uvt = await this.uvtVigente();
    const clasificacion = entero(v.get('MAIN_INFO_CLAS_TRIBUTARIA'));
    const porSucursal = esUno(v.get('SUCURSALES'));
    const color = (activa: string, col: string) =>
      !phpEsFalso(v.get(activa) ?? null) && !phpEsFalso(v.get(col) ?? null)
        ? v.get(col)
        : '#ffffff';
    const oNoConfigurado = (k: string) => ((v.get(k) ?? '') !== '' ? v.get(k) : 'No configurado');
    const descifrar = (k: string) =>
      descifrarDolibarr(v.get(k) ?? '', this.config.dolibarrInstanceKey) ?? '';

    const respuesta = {
      empresa: v.get('MAIN_INFO_SOCIETE_NOM') ?? '',
      nit: v.get('MAIN_INFO_SIREN') ?? '',
      tipoIdentificacion: v.get('MAIN_INFO_SIRET') ?? '',
      uvt: uvt ? flotante(uvt.valor) : 0,
      anioUvt: uvt ? o(uvt.anio, null) : null,
      idClasificacionTributaria: clasificacion,
      exclusionesRetencionVenta: await this.exclusiones(clasificacion),
      conceptosReteiva: await this.conceptosReteiva(uvt),
      tarifasRetefuente: (await this.repositorio.tarifasRetefuente()).map((r) => ({
        tipoContribuyente: entero(r.tipo_contribuyente),
        porcentaje: flotante(r.porcentaje) * 100,
        baseUvt: flotante(r.base),
      })),
      reteicaEmpresa: await this.reteicaEmpresa(v, uvt),
      code: ciudad ? o(ciudad.code, 0) : 0,
      idCiudad: ciudad ? entero(ciudad.rowid) : 0,
      reteicaOmitirMismaCiudad: entero(v.get('INTEGROS_RETEICA_OMITIR_MISMA_CIUDAD')) === 1,
      url: v.get('MAIN_INFO_SOCIETE_WEB') ?? '',
      ciudad: `${texto(o(ciudad?.ciudad, 'Ciudad no registrada'))}(${texto(o(ciudad?.depto, 'Departamento no hallado'))})`,
      logo: `/viewimage.php?modulepart=mycompany&file=logos/thumbs/${v.get('MAIN_INFO_SOCIETE_LOGO_SMALL') ?? ''}`,
      direccion: v.get('MAIN_INFO_SOCIETE_ADDRESS') ?? '',
      telefono: v.get('MAIN_INFO_SOCIETE_TEL') ?? '',
      mensajeAlerta: '',
      tiempoSegundosAlertas: entero(v.get('TIEMPO_SEGUNDOS_ALERTAS')),
      fidelizacion: esUno(v.get('FIDELIZACION')),
      fidelizacionConfigurada: v.has('FIDELIZACION'),
      pariedad: flotante(v.get('PARIEDAD') ?? 0),
      minimoCompra: flotante(v.get('MINIMO_COMPRA') ?? 0),
      clientePredeterminado: entero(v.get('CLIENTE_PREDETERMINADO')),
      domiciliosHabilitado: esUno(v.get('DOMICILIOS')),
      sucursalesHabilitado: porSucursal,
      seleccionarCaja: esUno(v.get('SELECCIONAR_CAJA')),
      domicilios: await this.tiposDomicilioPos(),
      turnos: (await this.repositorio.turnosActivos()).map((t) => ({
        rowid: entero(t.rowid),
        nombre: t.nombre,
        horaInicio: t.hora_inicio,
        horaFin: t.hora_fin,
      })),
      controlStock: !esUno(v.get('VENTAS_SIN_STOCK')),
      crearproductos: esUno(v.get('CREAR_PRODUCTOS')),
      editarprecios: esUno(v.get('EDITAR_PRECIOS')),
      almacenes,
      metodos: await this.metodos(),
      mostrarImagenes: esUno(v.get('MOSTRAR_IMAGENES')),
      altoFilas: entero(v.get('ALTO_FILAS')),
      cierreCajaPos: esUno(v.get('CIERRE_CAJA_POS')),
      cierreCajaDetallado: esUno(v.get('CIERRE_CAJA_DETALLADO')),
      crearClientes: esUno(v.get('CREAR_CLIENTES')),
      printLabels: esUno(v.get('PRINT_LABELS')),
      separadorBusqueda: oNoConfigurado('SEPARADOR_BUSQUEDA'),
      facturaElectronica: esUno(v.get('FACTURA_ELECTRONICA')),
      facturaPos: esUno(v.get('FACTURA_POS')),
      facturaBorrador: esUno(v.get('FACTURA_BORRADOR')),
      facturaElectronicaColor: color('FACTURA_ELECTRONICA', 'FACTURA_ELECTRONICA_COLOR'),
      facturaPosColor: color('FACTURA_POS', 'FACTURA_POS_COLOR'),
      facturaBorradorColor: color('FACTURA_BORRADOR', 'FACTURA_BORRADOR_COLOR'),
      facturaPredeterminada: oNoConfigurado('POS_FACTURA_PREDETERMINADA'),
      nivelPrecioPin: oNoConfigurado('NIVEL_PRECIO_PIN'),
      tipoAplicacionPromociones: oNoConfigurado('TIPO_APLICACION_PROMOCIONES'),
      pedidosEspera: v.has('POS_PEDIDOS_ESPERA') ? entero(v.get('POS_PEDIDOS_ESPERA')) : 3,
      imprimirResumenVentaEnPedido: esUno(v.get('IMPRIMIR_RESUMEN_VENTA_EN_PEDIDO')),
      notasDeCreditosTipoBorrador: esUno(v.get('NOTAS_DE_CREDITOS_TIPO_BORRADOR')),
      leerCodigoBarraCompleto: esUno(v.get('LEER_CODIGO_BARRA_COMPLETO')),
      detallarProductosImpresionFactura: esUno(v.get('DETALLAR_PRODUCTOS_IMPRESION_FACTURA')),
      mostrarDescuentoConfirmacion: esUno(v.get('MOSTRAR_DESCUENTO_CONFIRMACION')),
      // Imprimir descuento separado (por defecto false), igual que apipos
      imprimirDescuentoSeparado: esUno(v.get('IMPRIMIR_DESCUENTO_SEPARADO')),
      imprimirTirillaPackSeparado: esUno(v.get('IMPRIMIR_TIRILLA_PACK_SEPARADO')),
      resolucionErp: await this.resolucionErp(),
      reglaRedondeo: await this.reglaRedondeo(v),
      datafonoConfig: [
        {
          urlToken: v.get('INTEGROSPOS_DATAFONO_URL_TOKEN') ?? '',
          urlCompra: v.get('INTEGROSPOS_DATAFONO_URL_COMPRA') ?? '',
          urlConsulta: v.get('INTEGROSPOS_DATAFONO_URL_CONSULTA') ?? '',
          username: v.get('INTEGROSPOS_DATAFONO_USERNAME') ?? '',
          password: descifrar('INTEGROSPOS_DATAFONO_PASSWORD'),
          client_id: v.get('INTEGROSPOS_DATAFONO_CLIENT_ID') ?? '',
          grant_type: v.get('INTEGROSPOS_DATAFONO_GRANT_TYPE') ?? '',
          client_secret: descifrar('INTEGROSPOS_DATAFONO_CLIENT_SECRET'),
          codigoDeComercio: v.get('INTEGROSPOS_DATAFONO_CODIGO_COMERCIO') ?? '',
          metodoPago: v.get('INTEGROSPOS_DATAFONO_METODO_PAGO') ?? '',
          tiempoValidacion: entero(v.get('INTEGROSPOS_DATAFONO_TIEMPO_VALIDACION')),
        },
      ],
      wompiConfig: await this.wompi(porSucursal),
      boldConfig: await this.bold(porSucursal),
    };
    this.logger.log(`pos/configuracion: el usuario ${idUsuario} descargó la configuración del POS`);
    return respuesta;
  }

  private async uvtVigente(): Promise<Fila | null> {
    const anio = this.reloj.ahora().getFullYear();
    return (await this.repositorio.uvt(anio)) ?? (await this.repositorio.uvt(anio - 1));
  }

  private async exclusiones(clasificacion: number) {
    const grupos = (await this.repositorio.gruposExcluidosVenta(clasificacion)).map((g) =>
      entero(g.fk_grupo_cuenta),
    );
    return { ica: grupos.includes(9), iva: grupos.includes(10), fuente: grupos.includes(11) };
  }

  private async conceptosReteiva(uvt: Fila | null) {
    const valor = uvt ? flotante(uvt.valor) : 0;
    return (await this.repositorio.conceptosReteiva()).map((r) => ({
      id: entero(r.rowid),
      concepto: r.concepto,
      porcentaje: flotante(r.porcentaje),
      baseUvt: entero(r.base_uvt),
      baseImponible: entero(r.base_uvt) * valor,
    }));
  }

  private async reteicaEmpresa(v: Map<string, string>, uvt: Fila | null) {
    const codigos = [
      phpTrim(v.get('MAIN_INFO_APE') ?? ''),
      ...(v.get('INTEGROS_CIIU_EMPRESA') ?? '').split(',').map((c) => phpTrim(c)),
    ].filter((c) => c !== '' && c !== '-1');
    const ciiu = codigos[0];
    if (ciiu === undefined) return null;
    const actividad = await this.repositorio.actividadIca(ciiu);
    if (!actividad) return null;
    return {
      ciiu,
      agrupacion: entero(actividad.agrupacion),
      tarifa: flotante(actividad.tarifa),
      baseUvt: entero(actividad.base_imponible),
      baseImponible: entero(actividad.base_imponible) * (uvt ? flotante(uvt.valor) : 0),
    };
  }

  /** categoriasPos de apipos: las categorías 'POS' y todas sus hijas. */
  private async idsConHijas(iniciales: number[]): Promise<number[]> {
    const ids = [...iniciales];
    let pendientes = [...iniciales];
    while (pendientes.length > 0) {
      const hijas = (await this.repositorio.hijas(pendientes)).map((f) => entero(f.rowid));
      pendientes = [];
      for (const id of hijas) {
        if (!ids.includes(id)) {
          ids.push(id);
          pendientes.push(id);
        }
      }
    }
    return ids;
  }

  private async metodos() {
    const idsPos = await this.idsConHijas(
      (await this.repositorio.categoriasPos()).map((f) => entero(f.rowid)),
    );
    const raices = (await this.repositorio.raicesSucursal()).map((f) => entero(f.rowid));
    const hijosSucursal = (await this.idsConHijas(raices)).filter((id) => !raices.includes(id));
    const comisiones = await this.comisiones();
    const conDian = await this.repositorio.existe('bank_account_extrafields', 'medio_pago_dian');
    const cuentas = await this.repositorio.cuentasPos(idsPos, conDian);
    const categorias = new Map<number, Fila[]>();
    for (const c of await this.repositorio.categoriasDeCuentas(
      cuentas.map((m) => entero(m.rowid)),
      [...idsPos, ...hijosSucursal],
    )) {
      const k = entero(c.fk_account);
      categorias.set(k, [...(categorias.get(k) ?? []), c]);
    }
    return cuentas.map((m) => {
      const lista = categorias.get(entero(m.rowid)) ?? [];
      const primera = lista[0];
      const sucursal = lista.find((c) => hijosSucursal.includes(entero(c.rowid)));
      return {
        id: entero(m.rowid),
        code: m.ref,
        metodo: m.label,
        categoria: primera?.label === 'POS' ? '' : (primera?.label ?? null),
        SUCURSAL: o(sucursal?.label, ''),
        dian: m.medio_pago_dian ?? null,
        comision: comisiones.get(entero(m.rowid)) ?? null,
      };
    });
  }

  private async comisiones() {
    const mapa = new Map<number, Record<string, unknown>>();
    if (!(await this.repositorio.existe('pos_comision_metodo_pago'))) return mapa;
    const conPin = await this.repositorio.existe('pos_comision_metodo_pago', 'pedir_pin');
    for (const c of await this.repositorio.comisiones(conPin)) {
      const cuenta = entero(c.fk_account);
      if (mapa.has(cuenta)) continue;
      const iva = flotante(c.tva_tx ?? 0);
      mapa.set(cuenta, {
        rowid: entero(c.rowid),
        idprod: entero(c.fk_product),
        ref: texto(o(c.ref, '')),
        descripcion: texto(o(c.label, '')),
        porcentaje: flotante(c.porcentaje),
        montoFijo: flotante(c.monto_fijo),
        agregarAutomatico: entero(c.agregar_automatico) === 1,
        pedirPin: entero(c.pedir_pin) === 1,
        precio: flotante(c.price ?? 0),
        precioTTC: flotante(c.price_ttc ?? 0),
        iva,
        tieneIva: iva > 0,
        fk_plantilla: entero(c.fk_plantilla_contable),
      });
    }
    return mapa;
  }

  /**
   * Tipos de domicilio activos como los recibe el POS (configuracionPos e
   * integrospos_wss_emit_domicilios), con su producto y su plantilla de tirilla.
   */
  async tiposDomicilioPos() {
    const tipos = await this.repositorio.tiposDomicilio();
    const idsPlantilla = [
      ...new Set(tipos.map((t) => entero(t.fk_plantilla_contable)).filter((id) => id > 0)),
    ];
    const plantillas = new Map(
      (await this.repositorio.plantillasTirilla(idsPlantilla)).map((p) => [entero(p.rowid), p]),
    );
    return tipos.map((t) => {
      const hayProducto = t.p_rowid !== null && t.p_rowid !== undefined;
      const iva = hayProducto ? flotante(t.tva_tx ?? 0) : 0;
      const plantilla = hayProducto ? plantillas.get(entero(t.fk_plantilla_contable)) : undefined;
      return {
        rowid: entero(t.rowid),
        tipo: t.tipo,
        descripcion: t.descripcion,
        idprod: entero(t.fk_product),
        referencia: hayProducto ? t.ref : null,
        label: hayProducto ? t.label : null,
        precio: hayProducto ? flotante(t.price ?? 0) : 0,
        precioTTC: hayProducto ? flotante(t.price_ttc ?? 0) : 0,
        iva,
        tieneIva: iva > 0,
        fk_plantilla: entero(t.fk_plantilla_contable),
        ...(plantilla
          ? {
              plantilla: {
                rowid: entero(plantilla.rowid),
                nombre: plantilla.nombre,
                label: plantilla.label,
                config: plantilla.config,
                columnas: entero(plantilla.columnas),
                variables: plantilla.variables,
              },
            }
          : {}),
      };
    });
  }

  /** resolucionErp de apipos: la última resolución activa (tipo_factura 1) de cada tipo. */
  private async resolucionErp() {
    const tipos: [string, number, string][] = [
      ['factura', 1, 'facturacione_config_invoice'],
      ['pos', 2, 'facturacione_config_invoice_pos'],
      ['borrador', 3, 'facturacione_config_invoice_borrador'],
    ];
    const resultado: Record<string, unknown> = {};
    for (const [clave, tipo, tabla] of tipos) {
      const f = await this.repositorio.resolucionActivaErp(tabla, tipo === 3);
      if (!f) {
        resultado[clave] = null;
        continue;
      }
      const desde = entero(f.de);
      const ultimo = await this.repositorio.ultimoConsecutivo(texto(f.prefijo));
      resultado[clave] = {
        prefijo: f.prefijo,
        resolucion: texto(f.resolucion),
        rangoDesde: desde,
        rangoHasta: entero(f.a),
        fechaDesde: f.fecha_desde,
        fechaHasta: f.fecha_hasta,
        activa: entero(f.estado) === 1,
        infoQr: o(f.info_qr, '.'),
        ultimoConsecutivo: ultimo < desde ? desde - 1 : ultimo,
        ...(await this.datosTecnicosDian(tipo)),
      };
    }
    return resultado;
  }

  /** Datos técnicos DIAN (CUFE/CUDE) por tipo, como UsuariosPosService. */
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

  private async reglaRedondeo(v: Map<string, string>) {
    let cifras = v.has('PRECIOS_REDONDEO_CIFRAS') ? entero(v.get('PRECIOS_REDONDEO_CIFRAS')) : 2;
    if (![1, 2, 3].includes(cifras)) cifras = 2;
    const base = 10 ** cifras;
    if (!(await this.repositorio.existe('precios_redondeo_regla'))) {
      return { activo: false, cifras, base, reglas: [] };
    }
    return {
      activo: entero(v.get('PRECIOS_REDONDEO_REGLAS_ACTIVO')) === 1,
      cifras,
      base,
      reglas: (await this.repositorio.reglasRedondeo()).map((r) => ({
        desde: entero(r.desde),
        hasta: entero(r.hasta),
        terminaEn: entero(r.termina_en),
      })),
    };
  }

  private async wompi(porSucursal: boolean) {
    if (!(await this.repositorio.existe('integrospos_wompi_config'))) return [];
    const descifrar = (x: unknown) =>
      descifrarDolibarr(texto(o(x, '')), this.config.dolibarrInstanceKey) ?? '';
    return (await this.repositorio.pasarela('integrospos_wompi_config', porSucursal)).map((w) => {
      const modo = o(w.modo_qr, 'DINAMICO');
      return {
        idSucursal: entero(w.fk_sucursal),
        nombreSucursal: o(w.sucursal_ref, ''),
        activo: entero(w.activo) === 1,
        ambiente: w.ambiente,
        urlApi: URLS_WOMPI[texto(w.ambiente)] ?? URLS_WOMPI.sandbox,
        llavePublica: o(w.llave_publica, ''),
        llavePrivada: descifrar(w.llave_privada),
        secretoEventos: descifrar(w.secreto_eventos),
        secretoIntegridad: descifrar(w.secreto_integridad),
        MODO_QR: modo,
        QR_FIJO: modo === 'FIJO' ? o(w.qr_fijo, '') : '',
        TOLERANCIA_QR_FIJO: entero(o(w.tolerancia_qr_fijo, 2)),
        ...impresion(w),
      };
    });
  }

  private async bold(porSucursal: boolean) {
    if (!(await this.repositorio.existe('integrospos_bold_config'))) return [];
    return (await this.repositorio.pasarela('integrospos_bold_config', porSucursal)).map((b) => {
      const activo = entero(b.activo) === 1;
      return {
        idSucursal: entero(b.fk_sucursal),
        nombreSucursal: o(b.sucursal_ref, ''),
        activo,
        ambiente: b.ambiente,
        qrActivo:
          activo &&
          (texto(b.llave_identidad_boton) !== '' || texto(o(b.llave_identidad_pagos, '')) !== ''),
        qrBreB: activo && texto(o(b.llave_identidad_pagos, '')) !== '',
        datafonoActivo:
          activo &&
          texto(b.llave_identidad_datafono) !== '' &&
          texto(b.terminal_serial) !== '' &&
          texto(b.user_email) !== '',
        terminalModel: o(b.terminal_model, ''),
        terminalSerial: o(b.terminal_serial, ''),
        metodoPago: o(b.metodo_pago, ''),
        ...impresion(b),
      };
    });
  }
}

/** Campos de impresión de la tirilla del QR (Wompi y Bold). */
function impresion(f: Fila) {
  return {
    IMPRESION_MODO: o(f.impresion_modo, 'BOTON'),
    IMPRESION_TAMANO_QR: entero(o(f.impresion_tamano_qr, 3)),
    IMPRESION_LINEAS_ARRIBA: entero(o(f.impresion_lineas_arriba, 3)),
    IMPRESION_LINEAS_FINAL: entero(o(f.impresion_lineas_final, 3)),
    IMPRESION_MOSTRAR_CLIENTE: entero(o(f.impresion_mostrar_cliente, 1)) === 1,
    IMPRESION_MOSTRAR_TOTAL: entero(o(f.impresion_mostrar_total, 1)) === 1,
    IMPRESION_TEXTO_PIE: o(f.impresion_texto_pie, ''),
  };
}
