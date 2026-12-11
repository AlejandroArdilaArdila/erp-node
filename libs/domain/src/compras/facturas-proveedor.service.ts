import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { ReadStream } from 'node:fs';
import { type CampoGrilla, PREFIJO_LEGADO, validarConsulta } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { formatearFecha, Reloj } from '@erp/shared';
import { ConstantesService } from '@erp/domain/configuracion';
import { type DocumentoListado, RadianService } from '@erp/domain/contabilidad';
import { type CarpetaDocumentos, DocumentosService } from '@erp/domain/documentos';
import { carpetaFacturaProveedor } from './carpeta-factura-proveedor.js';
import {
  type ColumnaExtra,
  columnasExtra,
  constantesUsadas,
  type DetalleRespuestaDian,
  detalleRespuestaDian,
} from '@erp/domain/facturacion';
import { AlcanceComprasService, type TienePermisoCompras } from './alcance-compras.service.js';
import {
  type AlcanceFacturasProveedor,
  CAMPOS_FACTURA_PROVEEDOR,
  type ColumnasListadoFacturaProveedor,
  FacturasProveedorRepositorio,
  type FichaFacturaProveedor,
  type FilaListadoFacturaProveedor,
  type ResumenFacturasProveedor,
  SELECCION_ADICIONAL_PROVEEDOR,
} from './facturas-proveedor.repositorio.js';

/** Documento soporte o su nota de ajuste: documentos que la empresa emite a la DIAN. */
export const esDocumentoSoporte = (tipo: string): boolean =>
  tipo === 'soporte' || tipo === 'nota_ajuste';

export type { TienePermisoCompras };

/** Columna del listado además de las de siempre (fija o campo extra). */
export type ColumnaListadoCompras =
  | ColumnaExtra
  | {
      campo: string;
      etiqueta: string;
      tipo: 'texto' | 'numero' | 'fecha';
      moneda?: boolean;
      visible: boolean;
    };

const COLUMNAS_ADICIONALES: Array<Extract<ColumnaListadoCompras, { moneda?: boolean }>> = [
  { campo: 'condicionPago', etiqueta: 'Condición de pago', tipo: 'texto', visible: false },
  { campo: 'cuentaBancaria', etiqueta: 'Cuenta bancaria', tipo: 'texto', visible: false },
  { campo: 'almacen', etiqueta: 'Almacén', tipo: 'texto', visible: true },
  { campo: 'centroCostos', etiqueta: 'Centro de costos', tipo: 'texto', visible: false },
  { campo: 'proyectoRef', etiqueta: 'Ref. proyecto', tipo: 'texto', visible: false },
  { campo: 'proyecto', etiqueta: 'Proyecto', tipo: 'texto', visible: false },
  { campo: 'alias', etiqueta: 'Alias', tipo: 'texto', visible: false },
  { campo: 'codigoProveedor', etiqueta: 'Código proveedor', tipo: 'texto', visible: false },
  { campo: 'ciudad', etiqueta: 'Ciudad', tipo: 'texto', visible: false },
  { campo: 'moneda', etiqueta: 'Moneda', tipo: 'texto', visible: false },
  { campo: 'tasaMoneda', etiqueta: 'Tasa de cambio', tipo: 'numero', visible: false },
  {
    campo: 'totalMoneda',
    etiqueta: 'Total (moneda)',
    tipo: 'numero',
    moneda: true,
    visible: false,
  },
  { campo: 'validada', etiqueta: 'Fecha de validación', tipo: 'fecha', visible: false },
  { campo: 'modificada', etiqueta: 'Fecha de modificación', tipo: 'fecha', visible: false },
  { campo: 'cierre', etiqueta: 'Fecha de cierre', tipo: 'fecha', visible: false },
  { campo: 'notaPublica', etiqueta: 'Nota pública', tipo: 'texto', visible: false },
  { campo: 'notaPrivada', etiqueta: 'Nota privada', tipo: 'texto', visible: false },
];

type Repo = FacturasProveedorRepositorio;
export interface FichaFacturaProveedorWeb extends FichaFacturaProveedor {
  lineas: Awaited<ReturnType<Repo['lineas']>>;
  egresos: Awaited<ReturnType<Repo['egresos']>>;
  creditos: Awaited<ReturnType<Repo['creditosAplicados']>>;
  relacionadas: Awaited<ReturnType<Repo['relacionadas']>>;
  ordenes: Awaited<ReturnType<Repo['ordenesOrigen']>>;
  soporte: Awaited<ReturnType<Repo['documentoSoporte']>>;
  /** El documento en el listado de la DIAN (RADIAN), por CUFE o por NIT y número. */
  radian: DocumentoListado | null;
}

/** Envío del documento soporte a la DIAN con la respuesta leída. */
export interface EnvioDianSoporte {
  id: number;
  fecha: string | null;
  documento: string;
  aprobado: boolean;
  detalle: DetalleRespuestaDian;
  /** Respuesta completa (solo en el detalle de un envío). */
  texto?: string;
}

type ImpuestosCompra = FichaFacturaProveedor['impuestos'];
const IMPUESTOS_LINEA_COMPRA = [
  ['impuestoConsumo', 'impuestoConsumo'],
  ['icui', 'icui'],
  ['ibua', 'ibua'],
  ['icl', 'icl'],
  ['adv', 'adv'],
  ['otros', 'otrosImpuestos'],
] as const;

/**
 * Impuestos especiales de la factura de compra sumados de sus líneas, para los que la cabecera no
 * trae valor: integros los guarda por línea (facture_fourn_det_extrafields) y la cabecera suele
 * quedar en cero, así que la ficha no los mostraba.
 */
export function impuestosCompraDeLineas(
  impuestos: ImpuestosCompra,
  lineas: Array<Partial<Record<(typeof IMPUESTOS_LINEA_COMPRA)[number][1], string | null>>>,
): ImpuestosCompra {
  const salida = { ...impuestos };
  for (const [cabecera, linea] of IMPUESTOS_LINEA_COMPRA) {
    if (salida[cabecera] !== null) continue;
    const centavos = lineas.reduce((s, l) => s + Math.round(Number(l[linea] ?? 0) * 100), 0);
    if (centavos !== 0) salida[cabecera] = (centavos / 100).toFixed(2);
  }
  return salida;
}

const activa = (v: string | undefined) => !['', '0'].includes((v ?? '').trim());

/**
 * Facturas de proveedor de la aplicación web, en consulta (reemplaza el listado de integros
 * list_facturasProveedoresAg.php y la ficha custom/integros/fourn/card.php en lectura).
 *
 * Lo pagado sale de los comprobantes de egreso de integros validados (no de los pagos de
 * Dolibarr). Permisos: fournisseur.facture.lire (el controlador); la nota privada con
 * fournisseur.facture.creer; eventos con agenda.myactions.read / allactions.read.
 *
 * Corrige integros: su listado no filtraba por empresa, ni por los terceros del comercial
 * (societe.client.voir), y el filtro de almacén comparaba solo con la raíz; ahora el listado y la
 * ficha aplican las mismas reglas que la ficha de integros (almacén asignado y sus hijos).
 */
@Injectable()
export class FacturasProveedorService {
  constructor(
    private readonly repositorio: FacturasProveedorRepositorio,
    private readonly constantes: ConstantesService,
    private readonly alcances: AlcanceComprasService,
    private readonly radian: RadianService,
    private readonly documentos: DocumentosService,
    private readonly reloj: Reloj = new Reloj(),
  ) {}

  /** Ref, ref del proveedor y proveedor de las facturas pedidas (las que no existen no aparecen). */
  async refsPorIds(
    ids: readonly number[],
    entity: number,
  ): Promise<Map<number, { ref: string; refProveedor: string; proveedor: string }>> {
    const lista = [...new Set(ids)].filter((i) => i > 0);
    if (lista.length === 0) return new Map();
    const filas = await this.repositorio.refsPorIds(lista, entity);
    return new Map(filas.map(({ id, ...resto }) => [id, resto]));
  }

  /** Qué facturas puede ver el usuario. */
  alcance(
    actor: UsuarioAutenticado,
    tiene: TienePermisoCompras,
  ): Promise<AlcanceFacturasProveedor> {
    return this.alcances.alcance(actor, tiene);
  }

  /**
   * Columnas del listado además de las de siempre: las demás de fourn/facture/list.php y del
   * listado de integros que aplican, y los campos extra de la factura que se muestran en listados.
   */
  async columnas(
    actor: UsuarioAutenticado,
    tiene: TienePermisoCompras,
  ): Promise<{ columnas: ColumnaListadoCompras[]; definicion: ColumnasListadoFacturaProveedor }> {
    const definiciones = await this.repositorio.extrafields('facture_fourn', actor.entity);
    const v = await this.constantes.valores([
      'MAIN_MODULE_PROJET',
      'MAIN_MODULE_BANQUE',
      'MAIN_MODULE_MULTICURRENCY',
      'MAIN_MODULE_PRECIOS',
      'PRECIOS_COMPRA_POR_ALMACEN',
      'MAIN_LIST_HIDE_PUBLIC_NOTES',
      'MAIN_LIST_HIDE_PRIVATE_NOTES',
      ...constantesUsadas(definiciones.flatMap((d) => [d.enabled, d.list, d.perms])),
    ]);
    const ctx = {
      constante: (k: string) => v.get(k),
      tienePermiso: (p: string) => tiene(p),
      admin: actor.admin,
    };
    const multimoneda = activa(v.get('MAIN_MODULE_MULTICURRENCY'));
    const habilitada: Record<string, boolean> = {
      proyectoRef: activa(v.get('MAIN_MODULE_PROJET')),
      proyecto: activa(v.get('MAIN_MODULE_PROJET')),
      cuentaBancaria: activa(v.get('MAIN_MODULE_BANQUE')),
      // Integros muestra el almacén solo con compras por almacén.
      almacen: activa(v.get('MAIN_MODULE_PRECIOS')) && activa(v.get('PRECIOS_COMPRA_POR_ALMACEN')),
      moneda: multimoneda,
      tasaMoneda: multimoneda,
      totalMoneda: multimoneda,
      notaPublica: !activa(v.get('MAIN_LIST_HIDE_PUBLIC_NOTES')),
      // La nota privada es interna: como en la ficha, solo con permiso de editar facturas.
      notaPrivada:
        !activa(v.get('MAIN_LIST_HIDE_PRIVATE_NOTES')) &&
        (actor.admin || tiene('fournisseur.facture.creer')),
    };
    const columnas: ColumnaListadoCompras[] = [];
    const definicion: ColumnasListadoFacturaProveedor = { campos: {}, seleccion: {} };
    for (const c of COLUMNAS_ADICIONALES) {
      if (habilitada[c.campo] === false) continue;
      columnas.push(c);
      definicion.campos[c.campo] = (CAMPOS_FACTURA_PROVEEDOR as Record<string, CampoGrilla>)[
        c.campo
      ];
      definicion.seleccion[c.campo] = SELECCION_ADICIONAL_PROVEEDOR[c.campo];
    }
    for (const { columna, campo } of columnasExtra(definiciones, ctx, PREFIJO_LEGADO)) {
      columnas.push(columna);
      definicion.campos[columna.campo] = campo;
      definicion.seleccion[columna.campo] =
        campo.tipo === 'fecha' ? `DATE_FORMAT(${campo.sql}, '%Y-%m-%d %H:%i:%s')` : campo.sql;
    }
    return { columnas, definicion };
  }

  async consultar(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<{ filas: FilaListadoFacturaProveedor[]; total: number }> {
    const { consulta, alcance, definicion } = await this.consultaValidada(actor, entrada, tiene);
    return this.repositorio.consultar(consulta, alcance, definicion);
  }

  /**
   * Indicadores (KPI) del listado con los mismos filtros y el mismo alcance que la grilla; la
   * página y el orden de la consulta no cuentan. "Vencido" es contra hoy en hora local.
   */
  async resumen(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<ResumenFacturasProveedor> {
    const { consulta, alcance, definicion } = await this.consultaValidada(actor, entrada, tiene);
    const hoy = formatearFecha(this.reloj.ahora());
    return this.repositorio.resumen(consulta, alcance, definicion, hoy);
  }

  private async consultaValidada(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ) {
    const [{ definicion }, alcance] = await Promise.all([
      this.columnas(actor, tiene),
      this.alcance(actor, tiene),
    ]);
    // Las columnas que no aplican (p. ej. la nota privada sin permiso) tampoco se filtran ni ordenan.
    const ocultas = Object.keys(SELECCION_ADICIONAL_PROVEEDOR).filter(
      (k) => !(k in definicion.campos),
    );
    const campos = Object.fromEntries(
      Object.entries({ ...CAMPOS_FACTURA_PROVEEDOR, ...definicion.campos }).filter(
        ([k]) => !ocultas.includes(k),
      ),
    ) as Record<string, CampoGrilla>;
    return { consulta: validarConsulta(campos, entrada), alcance, definicion };
  }

  /** La factura si el usuario puede verla; si no (o no existe), 404 sin decir cuál de los dos. */
  async factura(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoCompras,
  ): Promise<FichaFacturaProveedor> {
    const f = await this.repositorio.ficha(id, await this.alcance(actor, tiene));
    if (!f) throw new NotFoundException({ error: 'La factura de proveedor no existe.' });
    return f;
  }

  async ficha(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoCompras,
  ): Promise<FichaFacturaProveedorWeb> {
    const f = await this.factura(actor, id, tiene);
    const [lineas, egresos, creditos, relacionadas, ordenes, soporte, radian] = await Promise.all([
      this.repositorio.lineas(id),
      this.repositorio.egresos(id),
      this.repositorio.creditosAplicados(id),
      this.repositorio.relacionadas(id, actor.entity),
      this.repositorio.ordenesOrigen(id),
      esDocumentoSoporte(f.tipo) ? this.repositorio.documentoSoporte(id) : Promise.resolve(null),
      // El documento soporte lo emite la empresa: no llega en el listado de la DIAN como compra.
      esDocumentoSoporte(f.tipo)
        ? Promise.resolve(null)
        : this.radian.documentoDeCompra({
            cufe: f.cufe,
            nit: f.documento,
            refProveedor: f.refProveedor,
          }),
    ]);
    const privada = actor.admin || tiene('fournisseur.facture.creer') ? f.notaPrivada : null;
    return {
      ...f,
      impuestos: impuestosCompraDeLineas(f.impuestos, lineas),
      notaPrivada: privada,
      lineas,
      egresos,
      creditos,
      relacionadas,
      ordenes,
      soporte,
      radian,
    };
  }

  /** Asiento registrado de la factura (pestaña Movimientos contables). */
  async movimientos(actor: UsuarioAutenticado, id: number, tiene: TienePermisoCompras) {
    await this.factura(actor, id, tiene);
    return this.repositorio.movimientos(id, actor.entity);
  }

  // ── Documentos (documents/fournisseur/facture/<id%10>/<(id/10)%10>/<ref>) ───────────────

  /** get_exdir($id, 2, 0, 0, $object, 'invoice_supplier') de Dolibarr. */
  private carpeta(f: FichaFacturaProveedor): CarpetaDocumentos {
    return carpetaFacturaProveedor(f.id, f.ref);
  }

  async listarDocumentos(actor: UsuarioAutenticado, id: number, tiene: TienePermisoCompras) {
    const f = await this.factura(actor, id, tiene);
    const r = await this.documentos.listar(this.carpeta(f), actor.entity);
    return { ...r, editable: this.puedeEditarDocumentos(actor, tiene) };
  }

  private puedeEditarDocumentos(actor: UsuarioAutenticado, tiene: TienePermisoCompras) {
    return actor.admin || tiene('fournisseur.facture.creer');
  }

  async subirDocumento(
    actor: UsuarioAutenticado,
    id: number,
    archivo: { originalname: string; buffer: Buffer; size: number } | undefined,
    tiene: TienePermisoCompras,
  ) {
    if (!this.puedeEditarDocumentos(actor, tiene)) {
      throw new ForbiddenException({ error: 'No tiene permiso para agregar documentos.' });
    }
    const f = await this.factura(actor, id, tiene);
    await this.documentos.subir(this.carpeta(f), archivo, actor.id, actor.entity);
    return this.listarDocumentos(actor, id, tiene);
  }

  async eliminarDocumento(
    actor: UsuarioAutenticado,
    id: number,
    nombre: string,
    tiene: TienePermisoCompras,
  ) {
    if (!this.puedeEditarDocumentos(actor, tiene)) {
      throw new ForbiddenException({ error: 'No tiene permiso para eliminar documentos.' });
    }
    const f = await this.factura(actor, id, tiene);
    await this.documentos.eliminar(this.carpeta(f), nombre, actor.entity);
    return this.listarDocumentos(actor, id, tiene);
  }

  // ── Envíos del documento soporte a la DIAN ─────────────────────────────────────────────

  async enviosDian(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoCompras,
  ): Promise<EnvioDianSoporte[]> {
    await this.factura(actor, id, tiene);
    return (await this.repositorio.enviosSoporte(id)).map((e) => ({
      id: e.id,
      fecha: e.fecha,
      documento: 'Documento soporte',
      aprobado: e.aprobado,
      detalle: detalleRespuestaDian(e.texto),
    }));
  }

  async envioDian(
    actor: UsuarioAutenticado,
    id: number,
    idEnvio: number,
    tiene: TienePermisoCompras,
  ): Promise<EnvioDianSoporte> {
    await this.factura(actor, id, tiene);
    const e = (await this.repositorio.enviosSoporte(id)).find((x) => x.id === idEnvio);
    if (!e) throw new NotFoundException({ error: 'El envío no existe.' });
    return {
      id: e.id,
      fecha: e.fecha,
      documento: 'Documento soporte',
      aprobado: e.aprobado,
      detalle: detalleRespuestaDian(e.texto),
      texto: e.texto,
    };
  }

  async abrirDocumento(
    actor: UsuarioAutenticado,
    id: number,
    nombre: string,
    tiene: TienePermisoCompras,
  ): Promise<{ flujo: ReadStream; nombre: string; tamano: number }> {
    const f = await this.factura(actor, id, tiene);
    return this.documentos.abrir(this.carpeta(f), nombre);
  }

  // ── Eventos ─────────────────────────────────────────────────────────────────────────────

  async eventos(
    actor: UsuarioAutenticado,
    id: number,
    consulta: { desde?: string; cantidad?: string },
    tiene: TienePermisoCompras,
  ) {
    const todos = actor.admin || tiene('agenda.allactions.read');
    if (!todos && !tiene('agenda.myactions.read')) {
      throw new ForbiddenException({ error: 'No tiene permiso para ver la agenda.' });
    }
    await this.factura(actor, id, tiene);
    const desde = Math.max(0, Number.parseInt(consulta.desde ?? '0', 10) || 0);
    const cantidad = Math.min(
      100,
      Math.max(1, Number.parseInt(consulta.cantidad ?? '25', 10) || 25),
    );
    return this.repositorio.eventos(id, todos ? null : actor.id, desde, cantidad);
  }
}
