import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { ReadStream } from 'node:fs';
import { type CampoGrilla, validarConsulta } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { type CarpetaDocumentos, DocumentosService } from '@erp/domain/documentos';
import { AlcanceComprasService, type TienePermisoCompras } from './alcance-compras.service.js';
import {
  CAMPOS_ORDEN_COMPRA,
  type ColumnasListadoOrdenCompra,
  type FichaOrdenCompra,
  type FilaListadoOrdenCompra,
  OrdenesCompraRepositorio,
  type ResumenOrdenesCompra,
  SELECCION_ADICIONAL_ORDEN,
} from './ordenes-compra.repositorio.js';

/** Columna del listado además de las de siempre. */
export interface ColumnaListadoOrden {
  campo: string;
  etiqueta: string;
  tipo: 'texto' | 'numero' | 'fecha';
  moneda?: boolean;
  visible: boolean;
}

const COLUMNAS_ADICIONALES: ColumnaListadoOrden[] = [
  { campo: 'almacenDestino', etiqueta: 'Almacén destino', tipo: 'texto', visible: false },
  { campo: 'centroCostos', etiqueta: 'Centro de costos', tipo: 'texto', visible: false },
  { campo: 'ordenesVenta', etiqueta: 'Órdenes de venta', tipo: 'texto', visible: false },
  { campo: 'ciudad', etiqueta: 'Ciudad', tipo: 'texto', visible: false },
  { campo: 'condicionPago', etiqueta: 'Condición de pago', tipo: 'texto', visible: false },
  { campo: 'modoPago', etiqueta: 'Modo de pago', tipo: 'texto', visible: false },
  { campo: 'proyectoRef', etiqueta: 'Ref. proyecto', tipo: 'texto', visible: false },
  { campo: 'proyecto', etiqueta: 'Proyecto', tipo: 'texto', visible: false },
  { campo: 'moneda', etiqueta: 'Moneda', tipo: 'texto', visible: false },
  {
    campo: 'totalMoneda',
    etiqueta: 'Total (moneda)',
    tipo: 'numero',
    moneda: true,
    visible: false,
  },
  { campo: 'validada', etiqueta: 'Fecha de validación', tipo: 'fecha', visible: false },
  { campo: 'aprobada', etiqueta: 'Fecha de aprobación', tipo: 'fecha', visible: false },
  { campo: 'modificada', etiqueta: 'Fecha de modificación', tipo: 'fecha', visible: false },
  { campo: 'notaPublica', etiqueta: 'Nota pública', tipo: 'texto', visible: false },
  { campo: 'notaPrivada', etiqueta: 'Nota privada', tipo: 'texto', visible: false },
];

type Repo = OrdenesCompraRepositorio;
export interface FichaOrdenCompraWeb extends FichaOrdenCompra {
  lineas: Awaited<ReturnType<Repo['lineas']>>;
  recepciones: Awaited<ReturnType<Repo['recepciones']>>;
  despachos: Awaited<ReturnType<Repo['despachos']>>;
  facturas: Awaited<ReturnType<Repo['facturas']>>;
  ordenesVenta: Awaited<ReturnType<Repo['ordenesVenta']>>;
  historial: Awaited<ReturnType<Repo['historial']>>;
}

const activa = (v: string | undefined) => !['', '0'].includes((v ?? '').trim());

/**
 * Órdenes de compra de la aplicación web, en consulta (reemplaza el listado de integros
 * fourn/commande/list.php + api ordenescompra/listOrdenesCompra y la ficha fourn/commande/card.php
 * en lectura). Permisos: fournisseur.commande.lire (el controlador); la nota privada con
 * fournisseur.commande.creer; eventos con la agenda.
 *
 * Corrige integros: el listado no filtraba por empresa ni por los terceros del comercial
 * (societe.client.voir), comparaba el almacén con la raíz (la ficha con el asignado y sus hijos) y
 * sin almacén asignado no mostraba nada; las líneas se podían leer sin la restricción de almacén.
 * Ahora listado, ficha y líneas usan la misma regla (AlcanceComprasService).
 */
@Injectable()
export class OrdenesCompraService {
  constructor(
    private readonly repositorio: OrdenesCompraRepositorio,
    private readonly constantes: ConstantesService,
    private readonly alcances: AlcanceComprasService,
    private readonly documentos: DocumentosService,
  ) {}

  async columnas(
    actor: UsuarioAutenticado,
    tiene: TienePermisoCompras,
  ): Promise<{ columnas: ColumnaListadoOrden[]; definicion: ColumnasListadoOrdenCompra }> {
    const v = await this.constantes.valores([
      'MAIN_MODULE_PROJET',
      'MAIN_MODULE_MULTICURRENCY',
      'MAIN_LIST_HIDE_PUBLIC_NOTES',
      'MAIN_LIST_HIDE_PRIVATE_NOTES',
    ]);
    const habilitada: Record<string, boolean> = {
      proyectoRef: activa(v.get('MAIN_MODULE_PROJET')),
      proyecto: activa(v.get('MAIN_MODULE_PROJET')),
      moneda: activa(v.get('MAIN_MODULE_MULTICURRENCY')),
      totalMoneda: activa(v.get('MAIN_MODULE_MULTICURRENCY')),
      notaPublica: !activa(v.get('MAIN_LIST_HIDE_PUBLIC_NOTES')),
      notaPrivada:
        !activa(v.get('MAIN_LIST_HIDE_PRIVATE_NOTES')) &&
        (actor.admin || tiene('fournisseur.commande.creer')),
    };
    const columnas: ColumnaListadoOrden[] = [];
    const definicion: ColumnasListadoOrdenCompra = { campos: {}, seleccion: {} };
    for (const c of COLUMNAS_ADICIONALES) {
      if (habilitada[c.campo] === false) continue;
      columnas.push(c);
      definicion.campos[c.campo] = (CAMPOS_ORDEN_COMPRA as Record<string, CampoGrilla>)[c.campo];
      definicion.seleccion[c.campo] = SELECCION_ADICIONAL_ORDEN[c.campo];
    }
    return { columnas, definicion };
  }

  async consultar(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<{ filas: FilaListadoOrdenCompra[]; total: number }> {
    const { consulta, alcance, definicion } = await this.consultaValidada(actor, entrada, tiene);
    return this.repositorio.consultar(consulta, alcance, definicion);
  }

  /**
   * Indicadores (KPI) del listado con los mismos filtros y el mismo alcance que la grilla; la
   * página y el orden de la consulta no cuentan.
   */
  async resumen(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<ResumenOrdenesCompra> {
    const { consulta, alcance, definicion } = await this.consultaValidada(actor, entrada, tiene);
    return this.repositorio.resumen(consulta, alcance, definicion);
  }

  private async consultaValidada(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ) {
    const [{ definicion }, alcance] = await Promise.all([
      this.columnas(actor, tiene),
      this.alcances.alcance(actor, tiene),
    ]);
    const ocultas = Object.keys(SELECCION_ADICIONAL_ORDEN).filter((k) => !(k in definicion.campos));
    const campos = Object.fromEntries(
      Object.entries({ ...CAMPOS_ORDEN_COMPRA, ...definicion.campos }).filter(
        ([k]) => !ocultas.includes(k),
      ),
    ) as Record<string, CampoGrilla>;
    return { consulta: validarConsulta(campos, entrada), alcance, definicion };
  }

  /** La orden si el usuario puede verla; si no (o no existe), 404 sin decir cuál de los dos. */
  private async orden(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoCompras,
  ): Promise<FichaOrdenCompra> {
    const o = await this.repositorio.ficha(id, await this.alcances.alcance(actor, tiene));
    if (!o) throw new NotFoundException({ error: 'La orden de compra no existe.' });
    return o;
  }

  async ficha(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoCompras,
  ): Promise<FichaOrdenCompraWeb> {
    const o = await this.orden(actor, id, tiene);
    const [lineas, recepciones, despachos, facturas, ordenesVenta, historial] = await Promise.all([
      this.repositorio.lineas(id),
      this.repositorio.recepciones(id),
      this.repositorio.despachos(id),
      this.repositorio.facturas(id, actor.entity),
      this.repositorio.ordenesVenta(id),
      this.repositorio.historial(id),
    ]);
    const privada = actor.admin || tiene('fournisseur.commande.creer') ? o.notaPrivada : null;
    return {
      ...o,
      notaPrivada: privada,
      lineas,
      recepciones,
      despachos,
      facturas,
      ordenesVenta,
      historial,
    };
  }

  // ── Documentos (documents/fournisseur/commande/<ref>) ───────────────────────────────────

  private carpeta(o: FichaOrdenCompra): CarpetaDocumentos {
    return {
      modulo: 'fournisseur/commande',
      id: o.id,
      subcarpeta: o.ref,
      tipoObjeto: 'order_supplier',
    };
  }

  async listarDocumentos(actor: UsuarioAutenticado, id: number, tiene: TienePermisoCompras) {
    const o = await this.orden(actor, id, tiene);
    const r = await this.documentos.listar(this.carpeta(o), actor.entity);
    return { ...r, editable: false };
  }

  async abrirDocumento(
    actor: UsuarioAutenticado,
    id: number,
    nombre: string,
    tiene: TienePermisoCompras,
  ): Promise<{ flujo: ReadStream; nombre: string; tamano: number }> {
    const o = await this.orden(actor, id, tiene);
    return this.documentos.abrir(this.carpeta(o), nombre);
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
    await this.orden(actor, id, tiene);
    const desde = Math.max(0, Number.parseInt(consulta.desde ?? '0', 10) || 0);
    const cantidad = Math.min(
      100,
      Math.max(1, Number.parseInt(consulta.cantidad ?? '25', 10) || 25),
    );
    return this.repositorio.eventos(id, todos ? null : actor.id, desde, cantidad);
  }
}
