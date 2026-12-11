import {
  BadGatewayException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { ReadStream } from 'node:fs';
import { type CampoGrilla, validarConsulta } from '@erp/database';
import { ConstantesService } from '@erp/domain/configuracion';
import { type ColumnaExtra, columnasExtra, constantesUsadas } from './campos-extra.js';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { formatearFecha, Reloj } from '@erp/shared';
import { type CarpetaDocumentos, DocumentosService } from '@erp/domain/documentos';
import { DocumentoDianService } from './documento-dian.service.js';
import { detalleRespuestaDian, TIPOS_ENVIO_DIAN } from './respuesta-dian-detalle.js';
import {
  CAMPOS_FACTURA,
  type ColumnasListadoFactura,
  FacturasWebRepositorio,
  type FichaFactura,
  type FilaListadoFactura,
  type ResumenFacturasVenta,
  SELECCION_ADICIONAL,
} from './facturas-web.repositorio.js';
import { PREFIJO_LEGADO } from '@erp/database';

/** Quien consulta: permiso de Dolibarr `modulo.permiso[.subpermiso]` (o el administrador). */
export type TienePermisoFactura = (permiso: string) => boolean;

/** Columna del listado además de las de siempre (fija de Dolibarr o campo extra). */
export type ColumnaListado =
  | ColumnaExtra
  | {
      campo: string;
      etiqueta: string;
      tipo: 'texto' | 'numero' | 'fecha';
      /** Monto: alineado a la derecha con 2 decimales. */
      moneda?: boolean;
      visible: boolean;
    };

/** Las demás columnas de compta/facture/list.php ($arrayfields), en su orden. */
const COLUMNAS_ADICIONALES: Array<Extract<ColumnaListado, { moneda?: boolean }>> = [
  { campo: 'validada', etiqueta: 'Fecha de validación', tipo: 'fecha', visible: false },
  { campo: 'cierre', etiqueta: 'Fecha de cierre', tipo: 'fecha', visible: false },
  { campo: 'proyectoRef', etiqueta: 'Ref. proyecto', tipo: 'texto', visible: false },
  { campo: 'proyecto', etiqueta: 'Proyecto', tipo: 'texto', visible: false },
  { campo: 'alias', etiqueta: 'Alias', tipo: 'texto', visible: false },
  { campo: 'codigoCliente', etiqueta: 'Código cliente', tipo: 'texto', visible: false },
  { campo: 'ciudad', etiqueta: 'Ciudad', tipo: 'texto', visible: false },
  { campo: 'codigoPostal', etiqueta: 'Código postal', tipo: 'texto', visible: false },
  { campo: 'departamento', etiqueta: 'Departamento', tipo: 'texto', visible: false },
  { campo: 'pais', etiqueta: 'País', tipo: 'texto', visible: false },
  { campo: 'tipoTercero', etiqueta: 'Tipo de tercero', tipo: 'texto', visible: false },
  { campo: 'condicionPago', etiqueta: 'Condición de pago', tipo: 'texto', visible: false },
  { campo: 'cuentaBancaria', etiqueta: 'Cuenta bancaria', tipo: 'texto', visible: false },
  { campo: 'origen', etiqueta: 'Origen', tipo: 'texto', visible: false },
  { campo: 'moduloPos', etiqueta: 'Módulo POS', tipo: 'texto', visible: false },
  { campo: 'terminalPos', etiqueta: 'Terminal POS', tipo: 'texto', visible: false },
  { campo: 'moneda', etiqueta: 'Moneda', tipo: 'texto', visible: false },
  { campo: 'tasaMoneda', etiqueta: 'Tasa de cambio', tipo: 'numero', visible: false },
  {
    campo: 'subtotalMoneda',
    etiqueta: 'Subtotal (moneda)',
    tipo: 'numero',
    moneda: true,
    visible: false,
  },
  { campo: 'ivaMoneda', etiqueta: 'IVA (moneda)', tipo: 'numero', moneda: true, visible: false },
  {
    campo: 'totalMoneda',
    etiqueta: 'Total (moneda)',
    tipo: 'numero',
    moneda: true,
    visible: false,
  },
  { campo: 'modificada', etiqueta: 'Fecha de modificación', tipo: 'fecha', visible: false },
  { campo: 'vendedores', etiqueta: 'Comerciales del tercero', tipo: 'texto', visible: false },
  { campo: 'notaPublica', etiqueta: 'Nota pública', tipo: 'texto', visible: false },
  { campo: 'notaPrivada', etiqueta: 'Nota privada', tipo: 'texto', visible: false },
  { campo: 'plantilla', etiqueta: 'Generada desde plantilla', tipo: 'texto', visible: false },
];

type Repo = FacturasWebRepositorio;
export interface FichaFacturaWeb extends FichaFactura {
  lineas: Awaited<ReturnType<Repo['lineas']>>;
  pagos: Awaited<ReturnType<Repo['pagos']>>;
  creditos: Awaited<ReturnType<Repo['creditosAplicados']>>;
  relacionadas: Awaited<ReturnType<Repo['relacionadas']>>;
  dian: Awaited<ReturnType<Repo['dian']>>;
  /** Campos extra que Dolibarr muestra en la ficha y tienen valor (los demás no van). */
  otrosDatos: Array<{ etiqueta: string; valor: string; tipo: ColumnaExtra['tipo'] }>;
}

/** Envío de la factura al facturador y lo que respondió la DIAN. */
export interface EnvioDianFactura {
  id: number;
  fecha: string | null;
  documento: string;
  aprobado: boolean;
  detalle: ReturnType<typeof detalleRespuestaDian>;
}

/** Campos extra que la ficha ya muestra en otro lugar (totales, cabecera o información). */
const EXTRAS_YA_MOSTRADOS = new Set([
  'impuesto_consumo',
  'otros_impuestos',
  'icui',
  'adv',
  'icl',
  'ibua',
  'retefuente',
  'reteica',
  'reteiva',
  'autorretencion',
  'metodoPago',
  'efectivo',
  'regreso',
  'nota_facturacion',
  'orden_compra',
  'error_contable',
  'comprobante_validado',
  'tipo_fac',
]);

/**
 * Facturas de venta de la aplicación web, en consulta (reemplaza compta/facture/list.php, la
 * ficha de integros custom/integros/facture/card.php en lectura y la agenda de la factura):
 * listado, ficha con líneas, pagos, notas crédito, estado DIAN, PDF, documentos y eventos.
 * Permisos: facture.lire (el controlador); eventos con agenda.myactions.read y, sin
 * agenda.allactions.read, solo los propios. Crear, validar, pagar y anular siguen en Dolibarr.
 */
@Injectable()
export class FacturasWebService {
  private readonly logger = new Logger(FacturasWebService.name);

  constructor(
    private readonly repositorio: FacturasWebRepositorio,
    private readonly documentosDian: DocumentoDianService,
    private readonly documentos: DocumentosService,
    private readonly constantes: ConstantesService,
    private readonly reloj: Reloj = new Reloj(),
  ) {}

  /**
   * Columnas del listado además de las de siempre, como compta/facture/list.php: las demás de
   * $arrayfields que aplican (según los módulos activos) y los campos extra de la factura que
   * Dolibarr deja mostrar en listados.
   */
  /** Definiciones de campos extra de la factura y el contexto para evaluar sus condiciones. */
  private async extrafields(actor: UsuarioAutenticado, tiene: TienePermisoFactura) {
    const definiciones = await this.repositorio.extrafields('facture', actor.entity);
    const v = await this.constantes.valores(
      constantesUsadas(definiciones.flatMap((d) => [d.enabled, d.list, d.perms])),
    );
    const ctx = {
      constante: (k: string) => v.get(k),
      tienePermiso: (p: string) => tiene(p),
      admin: actor.admin,
    };
    return { definiciones, ctx };
  }

  /**
   * Campos extra que Dolibarr muestra en la ficha (extrafields_view), con su valor en texto
   * (listas con el texto de la opción, sellist con la etiqueta del registro); sin los vacíos ni
   * los que la ficha ya muestra en otro lugar.
   */
  private async otrosDatos(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoFactura,
  ): Promise<FichaFacturaWeb['otrosDatos']> {
    const { definiciones, ctx } = await this.extrafields(actor, tiene);
    const campos = columnasExtra(definiciones, ctx, PREFIJO_LEGADO, 'ficha').filter(
      ({ columna }) => !EXTRAS_YA_MOSTRADOS.has(columna.campo.slice(3)),
    );
    const valores = await this.repositorio.valoresExtra(
      id,
      campos.map(({ columna, campo }) => ({
        campo: columna.campo,
        sql: campo.sql,
        fecha: columna.tipo === 'fecha',
      })),
    );
    const salida: FichaFacturaWeb['otrosDatos'] = [];
    for (const { columna } of campos) {
      const crudo = valores[columna.campo];
      if (crudo === null || crudo === undefined || crudo.trim() === '') continue;
      const valor =
        columna.tipo === 'lista'
          ? (columna.opciones?.find((o) => o.valor === crudo)?.texto ?? crudo)
          : crudo;
      if (valor.trim() === '') continue;
      salida.push({ etiqueta: columna.etiqueta, valor, tipo: columna.tipo });
    }
    return salida;
  }

  async columnas(
    actor: UsuarioAutenticado,
    tiene: TienePermisoFactura,
  ): Promise<{ columnas: ColumnaListado[]; definicion: ColumnasListadoFactura }> {
    const definiciones = await this.repositorio.extrafields('facture', actor.entity);
    const fijas = [
      'MAIN_MODULE_PROJET',
      'MAIN_MODULE_BANQUE',
      'MAIN_MODULE_TAKEPOS',
      'MAIN_MODULE_CASHDESK',
      'MAIN_MODULE_MULTICURRENCY',
      'MAIN_LIST_HIDE_PUBLIC_NOTES',
      'MAIN_LIST_HIDE_PRIVATE_NOTES',
    ];
    const v = await this.constantes.valores([
      ...fijas,
      ...constantesUsadas(definiciones.flatMap((d) => [d.enabled, d.list, d.perms])),
    ]);
    const activa = (k: string) => !['', '0'].includes((v.get(k) ?? '').trim());
    const ctx = {
      constante: (k: string) => v.get(k),
      tienePermiso: (p: string) => tiene(p),
      admin: actor.admin,
    };
    const pos = activa('MAIN_MODULE_TAKEPOS') || activa('MAIN_MODULE_CASHDESK');
    const multimoneda = activa('MAIN_MODULE_MULTICURRENCY');
    const habilitada: Record<string, boolean> = {
      proyectoRef: activa('MAIN_MODULE_PROJET'),
      proyecto: activa('MAIN_MODULE_PROJET'),
      cuentaBancaria: activa('MAIN_MODULE_BANQUE'),
      moduloPos: pos,
      terminalPos: pos,
      moneda: multimoneda,
      tasaMoneda: multimoneda,
      subtotalMoneda: multimoneda,
      ivaMoneda: multimoneda,
      totalMoneda: multimoneda,
      notaPublica: !activa('MAIN_LIST_HIDE_PUBLIC_NOTES'),
      // La nota privada es interna: como en la ficha, solo con permiso de editar facturas.
      notaPrivada:
        !activa('MAIN_LIST_HIDE_PRIVATE_NOTES') && (actor.admin || tiene('facture.creer')),
    };
    const columnas: ColumnaListado[] = [];
    const definicion: ColumnasListadoFactura = { campos: {}, seleccion: {} };
    for (const c of COLUMNAS_ADICIONALES) {
      if (habilitada[c.campo] === false) continue;
      columnas.push(c);
      definicion.campos[c.campo] = (CAMPOS_FACTURA as Record<string, CampoGrilla>)[c.campo];
      definicion.seleccion[c.campo] = SELECCION_ADICIONAL[c.campo];
    }
    for (const { columna, campo } of columnasExtra(definiciones, ctx, PREFIJO_LEGADO)) {
      columnas.push(columna);
      definicion.campos[columna.campo] = campo;
      definicion.seleccion[columna.campo] =
        campo.tipo === 'fecha'
          ? `DATE_FORMAT(${campo.sql}, '%Y-%m-%d %H:%i:%s')`
          : campo.tipo === 'lista'
            ? campo.sql
            : campo.sql;
    }
    return { columnas, definicion };
  }

  async consultar(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoFactura,
  ): Promise<{ filas: FilaListadoFactura[]; total: number }> {
    const { consulta, definicion, comercial } = await this.consultaValidada(actor, entrada, tiene);
    return this.repositorio.consultar(consulta, actor.entity, definicion, comercial);
  }

  /**
   * Indicadores (KPI) del listado con los mismos filtros y el mismo acceso que la grilla (sin
   * societe.client.voir, solo sus terceros); la página y el orden no cuentan. "Vencido" es contra
   * hoy en hora local.
   */
  async resumen(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoFactura,
  ): Promise<ResumenFacturasVenta> {
    const { consulta, definicion, comercial } = await this.consultaValidada(actor, entrada, tiene);
    const hoy = formatearFecha(this.reloj.ahora());
    return this.repositorio.resumen(consulta, actor.entity, definicion, comercial, hoy);
  }

  private async consultaValidada(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoFactura,
  ) {
    const { definicion } = await this.columnas(actor, tiene);
    // Las columnas que no aplican (p. ej. la nota privada sin permiso) tampoco se filtran ni ordenan.
    const ocultas = Object.keys(SELECCION_ADICIONAL).filter((k) => !(k in definicion.campos));
    const campos = Object.fromEntries(
      Object.entries({ ...CAMPOS_FACTURA, ...definicion.campos }).filter(
        ([k]) => !ocultas.includes(k),
      ),
    ) as Record<string, CampoGrilla>;
    // Sin societe.client.voir, solo las facturas de sus terceros (corrige la primera versión).
    const comercial = actor.admin || tiene('societe.client.voir') ? null : actor.id;
    return { consulta: validarConsulta(campos, entrada), definicion, comercial };
  }

  /** Terceros de esas facturas (las que existan en la empresa), para el acceso por comercial. */
  tercerosDeFacturas(actor: UsuarioAutenticado, ids: readonly number[]): Promise<number[]> {
    const validos = [...new Set(ids.filter((x) => Number.isInteger(x) && x > 0))];
    return this.repositorio.terceros(validos, actor.entity);
  }

  private async factura(actor: UsuarioAutenticado, id: number): Promise<FichaFactura> {
    const f = await this.repositorio.ficha(id, actor.entity);
    if (!f) throw new NotFoundException({ error: 'La factura no existe.' });
    return f;
  }

  async ficha(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoFactura,
  ): Promise<FichaFacturaWeb> {
    const f = await this.factura(actor, id);
    const [lineas, pagos, creditos, relacionadas, dian, otrosDatos] = await Promise.all([
      this.repositorio.lineas(id),
      this.repositorio.pagos(id),
      this.repositorio.creditosAplicados(id),
      this.repositorio.relacionadas(id),
      this.repositorio.dian(id),
      this.otrosDatos(actor, id, tiene),
    ]);
    // La nota privada es interna: como en Dolibarr, solo con permiso de editar facturas.
    const privada = actor.admin || tiene('facture.creer') ? f.notaPrivada : null;
    return {
      ...f,
      extras: { ...f.extras, ...impuestosDeLineas(f.extras, lineas) },
      notaPrivada: privada,
      lineas,
      pagos,
      creditos,
      relacionadas,
      dian,
      otrosDatos,
    };
  }

  /** Datos para enviar la factura por correo (FacturasCorreoService): cabecera, CUFE y correo. */
  async paraCorreo(actor: UsuarioAutenticado, id: number) {
    const f = await this.factura(actor, id);
    const [dian, email, empresa] = await Promise.all([
      this.repositorio.dian(id),
      this.documentosDian.correoTercero(f.idTercero),
      this.constantes.valores(['MAIN_INFO_SOCIETE_NOM']),
    ]);
    return { factura: f, dian, email, empresa: empresa.get('MAIN_INFO_SOCIETE_NOM') ?? '' };
  }

  // ── DIAN: envíos y ZIP ──────────────────────────────────────────────────────────────────

  /** Envíos de la factura al facturador, del más reciente al primero, con la respuesta leída. */
  /** Envíos de la factura (solo los de sus tipos de documento). */
  private async enviosDeFactura(f: FichaFactura) {
    const pos = await this.repositorio.esTransaccionPos(f.id);
    return this.repositorio.enviosDian(f.id, tiposLogVenta(pos, f.tipo === 2));
  }

  async enviosDian(actor: UsuarioAutenticado, id: number): Promise<EnvioDianFactura[]> {
    const f = await this.factura(actor, id);
    return (await this.enviosDeFactura(f)).map((e) => ({
      id: e.id,
      fecha: e.fecha,
      documento: TIPOS_ENVIO_DIAN[e.tipo] ?? 'Documento',
      aprobado: e.aprobado,
      detalle: detalleRespuestaDian(e.texto),
    }));
  }

  /** Un envío con la respuesta completa tal como quedó guardada. */
  async envioDian(
    actor: UsuarioAutenticado,
    id: number,
    idEnvio: number,
  ): Promise<EnvioDianFactura & { texto: string }> {
    const f = await this.factura(actor, id);
    const e = (await this.enviosDeFactura(f)).find((x) => x.id === idEnvio);
    if (!e) throw new NotFoundException({ error: 'El envío no existe.' });
    return {
      id: e.id,
      fecha: e.fecha,
      documento: TIPOS_ENVIO_DIAN[e.tipo] ?? 'Documento',
      aprobado: e.aprobado,
      detalle: detalleRespuestaDian(e.texto),
      texto: e.texto,
    };
  }

  /**
   * ZIP del documento electrónico (XML firmado y AttachedDocument) que guarda el facturador
   * (custom/integros/ajax/pdf_factura.php?tipo=zip): se pide con el número del envío y la ApiKey,
   * y se devuelve con el nombre del archivo de la DIAN. Nada se escribe en disco.
   */
  async zip(actor: UsuarioAutenticado, id: number): Promise<{ nombre: string; contenido: Buffer }> {
    const f = await this.factura(actor, id);
    if (f.estado === 'borrador') {
      throw new ConflictException({
        error: 'La factura está en borrador: no tiene ZIP de la DIAN.',
      });
    }
    const v = await this.constantes.valores(['FACTURACIONE_MYPARAM8', 'FACTURACIONE_APIKEY']);
    const url = (v.get('FACTURACIONE_MYPARAM8') ?? '').trim().replace(/\/+$/, '');
    const apiKey = (v.get('FACTURACIONE_APIKEY') ?? '').trim();
    if (url === '' || apiKey === '') {
      throw new ConflictException({
        error:
          'Configure la URL API y la ApiKey del facturador electrónico (Integros > Configuración > Ajustes software FE).',
      });
    }
    const dian = await this.repositorio.archivoDian(id);
    const numero = dian.numero ?? f.ref;
    let cuerpo: string;
    try {
      const r = await fetch(
        `${url}/factura/zip?${new URLSearchParams({ numero, formato: 'base64' })}`,
        {
          headers: { apikey: apiKey, Accept: 'application/json' },
          signal: AbortSignal.timeout(60_000),
        },
      );
      cuerpo = await r.text();
    } catch (e) {
      this.logger.warn(
        `Sin conexión con el facturador (ZIP): ${e instanceof Error ? e.name : 'error'}`,
      );
      throw new BadGatewayException({ error: 'Sin conexión con el facturador electrónico.' });
    }
    const datos = primerObjetoJson(cuerpo);
    const base64 = typeof datos?.base64 === 'string' ? datos.base64 : '';
    if (!datos || Number(datos.status ?? 0) !== 1 || base64 === '') {
      const m = typeof datos?.message === 'string' && datos.message.trim() ? datos.message : '';
      throw new BadGatewayException({
        error: `El facturador no entregó el ZIP de la factura ${numero}${m ? `: ${m}` : '.'}`,
      });
    }
    const contenido = Buffer.from(base64, 'base64');
    if (contenido.subarray(0, 2).toString('latin1') !== 'PK') {
      throw new BadGatewayException({
        error: `El facturador devolvió un archivo que no es ZIP (factura ${numero}).`,
      });
    }
    const nombre = dian.archivo ? `${dian.archivo}.zip` : `${f.ref}.zip`;
    return { nombre: nombre.replace(/[^\w.-]+/g, '_'), contenido };
  }

  /** PDF de la factura validada (el mismo que entrega el POS y el link público). */
  async pdf(actor: UsuarioAutenticado, id: number): Promise<{ nombre: string; contenido: Buffer }> {
    const f = await this.factura(actor, id);
    if (f.estado === 'borrador') {
      throw new ConflictException({
        error: 'La factura está en borrador: valídela para ver su PDF.',
      });
    }
    const r = await this.documentosDian.pdf(id);
    return { nombre: r.nombreArchivo, contenido: r.contenido };
  }

  // ── Documentos (documents/facture/<ref>) ────────────────────────────────────────────────

  private carpeta(f: FichaFactura): CarpetaDocumentos {
    return { modulo: 'facture', id: f.id, subcarpeta: f.ref, tipoObjeto: 'facture' };
  }

  /** Subir y borrar documentos: con permiso de editar facturas (facture.creer), como Dolibarr. */
  private puedeEditarDocumentos(actor: UsuarioAutenticado, tiene: TienePermisoFactura) {
    return actor.admin || tiene('facture.creer');
  }

  async listarDocumentos(actor: UsuarioAutenticado, id: number, tiene: TienePermisoFactura) {
    const f = await this.factura(actor, id);
    const r = await this.documentos.listar(this.carpeta(f), actor.entity);
    return { ...r, editable: this.puedeEditarDocumentos(actor, tiene) };
  }

  async subirDocumento(
    actor: UsuarioAutenticado,
    id: number,
    archivo: { originalname: string; buffer: Buffer; size: number } | undefined,
    tiene: TienePermisoFactura,
  ) {
    if (!this.puedeEditarDocumentos(actor, tiene)) {
      throw new ForbiddenException({ error: 'No tiene permiso para agregar documentos.' });
    }
    const f = await this.factura(actor, id);
    await this.documentos.subir(this.carpeta(f), archivo, actor.id, actor.entity);
    return this.listarDocumentos(actor, id, tiene);
  }

  async eliminarDocumento(
    actor: UsuarioAutenticado,
    id: number,
    nombre: string,
    tiene: TienePermisoFactura,
  ) {
    if (!this.puedeEditarDocumentos(actor, tiene)) {
      throw new ForbiddenException({ error: 'No tiene permiso para eliminar documentos.' });
    }
    const f = await this.factura(actor, id);
    await this.documentos.eliminar(this.carpeta(f), nombre, actor.entity);
    return this.listarDocumentos(actor, id, tiene);
  }

  async abrirDocumento(
    actor: UsuarioAutenticado,
    id: number,
    nombre: string,
  ): Promise<{ flujo: ReadStream; nombre: string; tamano: number }> {
    const f = await this.factura(actor, id);
    return this.documentos.abrir(this.carpeta(f), nombre);
  }

  // ── Eventos ─────────────────────────────────────────────────────────────────────────────

  async eventos(
    actor: UsuarioAutenticado,
    id: number,
    consulta: { desde?: string; cantidad?: string },
    tiene: TienePermisoFactura,
  ) {
    const todos = actor.admin || tiene('agenda.allactions.read');
    if (!todos && !tiene('agenda.myactions.read')) {
      throw new ForbiddenException({ error: 'No tiene permiso para ver la agenda.' });
    }
    await this.factura(actor, id);
    const desde = Math.max(0, Number.parseInt(consulta.desde ?? '0', 10) || 0);
    const cantidad = Math.min(
      100,
      Math.max(1, Number.parseInt(consulta.cantidad ?? '25', 10) || 25),
    );
    return this.repositorio.eventos(id, todos ? null : actor.id, desde, cantidad);
  }
}

/** El primer objeto JSON de la respuesta (el facturador en modo dev agrega HTML después). */
function primerObjetoJson(texto: string): Record<string, unknown> | null {
  const probar = (t: string) => {
    try {
      const v: unknown = JSON.parse(t);
      return v !== null && typeof v === 'object' && !Array.isArray(v)
        ? (v as Record<string, unknown>)
        : null;
    } catch {
      return null;
    }
  };
  const directo = probar(texto);
  if (directo) return directo;
  const inicio = texto.indexOf('{');
  if (inicio < 0) return null;
  let nivel = 0;
  let enTexto = false;
  for (let i = inicio; i < texto.length; i++) {
    const c = texto[i];
    if (enTexto) {
      if (c === '\\') i++;
      else if (c === '"') enTexto = false;
    } else if (c === '"') enTexto = true;
    else if (c === '{') nivel++;
    else if (c === '}' && --nivel === 0) return probar(texto.slice(inicio, i + 1));
  }
  return null;
}

const IMPUESTOS_ESPECIALES = [
  'impuestoConsumo',
  'icui',
  'ibua',
  'icl',
  'adv',
  'otrosImpuestos',
] as const;

/**
 * Impuestos especiales de la factura: el valor de la factura y, si no lo tiene, la suma de sus
 * líneas (integros los guarda por línea). Corrige la primera versión de la ficha: solo leía el de
 * la factura, que el POS no llena, y no los mostraba.
 */
/**
 * Tipos de llx_facturacione_log_dian.tipo_factura que son de una factura de venta (como
 * integrosTiposLogFactura de integros): 1 factura, 2 nota crédito, 3 POS y 4 nota crédito POS.
 * El 4 también lo usa el acuse de facturas de proveedor y el 6 el documento soporte, ambos con ids
 * de llx_facture_fourn: por eso el 4 solo cuenta en notas crédito POS y el 6 nunca.
 */
export function tiposLogVenta(pos: boolean, notaCredito: boolean): readonly number[] {
  if (!pos) return [1, 2];
  return notaCredito ? [1, 3, 4] : [1, 3];
}

export function impuestosDeLineas(
  extras: FichaFactura['extras'],
  lineas: Array<Partial<Record<(typeof IMPUESTOS_ESPECIALES)[number], string | null>>>,
): Partial<FichaFactura['extras']> {
  const salida: Partial<FichaFactura['extras']> = {};
  for (const k of IMPUESTOS_ESPECIALES) {
    if (extras[k] !== null) continue;
    const centavos = lineas.reduce((s, l) => s + Math.round(Number(l[k] ?? 0) * 100), 0);
    if (centavos !== 0) salida[k] = (centavos / 100).toFixed(2);
  }
  return salida;
}
