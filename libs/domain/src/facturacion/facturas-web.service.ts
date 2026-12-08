import {
  ConflictException,
  ForbiddenException,
  Injectable,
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
}

/**
 * Facturas de venta de la aplicación web, en consulta (reemplaza compta/facture/list.php, la
 * ficha de integros custom/integros/facture/card.php en lectura y la agenda de la factura):
 * listado, ficha con líneas, pagos, notas crédito, estado DIAN, PDF, documentos y eventos.
 * Permisos: facture.lire (el controlador); eventos con agenda.myactions.read y, sin
 * agenda.allactions.read, solo los propios. Crear, validar, pagar y anular siguen en Dolibarr.
 */
@Injectable()
export class FacturasWebService {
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
    const [lineas, pagos, creditos, relacionadas, dian] = await Promise.all([
      this.repositorio.lineas(id),
      this.repositorio.pagos(id),
      this.repositorio.creditosAplicados(id),
      this.repositorio.relacionadas(id),
      this.repositorio.dian(id),
    ]);
    // La nota privada es interna: como en Dolibarr, solo con permiso de editar facturas.
    const privada = actor.admin || tiene('facture.creer') ? f.notaPrivada : null;
    return { ...f, notaPrivada: privada, lineas, pagos, creditos, relacionadas, dian };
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

  async listarDocumentos(actor: UsuarioAutenticado, id: number) {
    const f = await this.factura(actor, id);
    const r = await this.documentos.listar(this.carpeta(f), actor.entity);
    // Solo consulta por ahora: subir y borrar siguen en Dolibarr.
    return { ...r, editable: false };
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
