import { Injectable } from '@nestjs/common';
import { ClienteTienda } from './cliente-tienda.js';
import {
  armarCliente,
  armarPromocion,
  type ElementoCliente,
  externalIdPromocion,
} from './envio-clientes-tienda.js';
import { EnvioClientesTiendaRepositorio } from './envio-clientes-tienda.repositorio.js';

/** Conexión con la tienda (URL y clave guardadas en la configuración). */
export interface ConexionTienda {
  url: string;
  clave: string;
}

export interface ResultadoEnvioCliente {
  ok: boolean;
  accion: string;
  error: string;
}

export interface ResumenClientesEnviados {
  enviados: number;
  omitidos: number;
  errores: number;
}

export interface ResumenPromocionesEnviadas {
  enviadas: number;
  errores: number;
  /** "CODIGO: error" de las que fallaron. */
  detalle: string[];
}

/**
 * Envío de clientes (terceros y contactos) y promociones a la tienda en línea
 * (EcommerceSync::syncCustomer, syncPendingCustomers, syncPromotion, syncChangedPromotions y
 * deletePromotion del módulo integrosecommerce). Nada va dentro de una transacción: cada cliente
 * o promoción se guarda aparte después de la respuesta de la tienda.
 */
@Injectable()
export class EnvioClientesTiendaService {
  constructor(
    private readonly repositorio: EnvioClientesTiendaRepositorio,
    private readonly cliente: ClienteTienda,
  ) {}

  private pedir(
    con: ConexionTienda,
    metodo: 'GET' | 'POST' | 'DELETE',
    ruta: string,
    cuerpo?: unknown,
  ) {
    return this.cliente.enviar(con.url, con.clave, metodo, ruta, cuerpo);
  }

  /**
   * syncCustomer. La dirección del ERP solo se envía al crear el cliente: la tienda reemplaza la
   * lista completa y así no se borran las que el cliente agregó en la tienda.
   */
  async enviarCliente(
    con: ConexionTienda,
    elemento: ElementoCliente,
    id: number,
    docTercero: boolean,
  ): Promise<ResultadoEnvioCliente> {
    const cargado = await this.repositorio.ahoraUtc();
    const a = armarCliente(await this.repositorio.cliente(elemento, id), elemento, docTercero);
    if (a.omitir !== '') {
      await this.repositorio.guardarCliente(
        elemento,
        id,
        { accion: 'omitido', error: a.omitir },
        cargado,
      );
      return { ok: true, accion: 'omitido', error: a.omitir };
    }
    if (a.error !== '' || !a.datos) {
      await this.repositorio.guardarCliente(
        elemento,
        id,
        { accion: 'error', error: a.error, tipoError: 'datos' },
        cargado,
      );
      return { ok: false, accion: 'error', error: a.error };
    }
    const d = a.datos;
    if (a.direccion !== '') {
      const ext = encodeURIComponent(String(d.externalId));
      let q = await this.pedir(con, 'GET', `/clientes?externalId=${ext}`);
      if (q.status === 404) {
        q = await this.pedir(
          con,
          'GET',
          `/clientes?correo=${encodeURIComponent(String(d.correo))}`,
        );
      }
      if (q.status === 404) d.direcciones = [{ nombre: 'Principal', direccion: a.direccion }];
    }
    const r = await this.pedir(con, 'POST', '/clientes', d);
    if (r.ok) {
      const accion = texto(r.datos?.accion) || 'actualizado';
      const c = r.datos?.cliente as Record<string, unknown> | undefined;
      const idTienda = Number(c?.id ?? 0) || null;
      await this.repositorio.guardarCliente(
        elemento,
        id,
        { accion, idTienda, externalId: String(d.externalId) },
        cargado,
      );
      return { ok: true, accion, error: '' };
    }
    const error = r.error;
    await this.repositorio.guardarCliente(
      elemento,
      id,
      { accion: 'error', error, tipoError: r.red ? 'red' : 'datos' },
      cargado,
    );
    return { ok: false, accion: 'error', error };
  }

  /** syncPendingCustomers: los pendientes durante `maxSegundos` como mucho. */
  async enviarPendientes(
    con: ConexionTienda,
    docTercero: boolean,
    maxSegundos: number,
  ): Promise<ResumenClientesEnviados> {
    const inicio = Date.now();
    const out: ResumenClientesEnviados = { enviados: 0, omitidos: 0, errores: 0 };
    for (const p of await this.repositorio.pendientes()) {
      if (Date.now() - inicio > maxSegundos * 1000) break;
      const r = await this.enviarCliente(con, p.elemento, p.id, docTercero);
      if (r.accion === 'omitido') out.omitidos++;
      else if (r.ok) out.enviados++;
      else out.errores++;
    }
    return out;
  }

  /** syncPromotion: una promoción que no se puede enviar y ya estaba en la tienda se pausa. */
  async enviarPromocion(con: ConexionTienda, id: number): Promise<ResultadoEnvioCliente> {
    const pr = await this.repositorio.promocion(id);
    if (!pr) return { ok: false, accion: 'error', error: 'La promoción no existe.' };
    const ext = externalIdPromocion(id);
    const a = armarPromocion(pr);
    if (a.error !== '' || !a.datos) {
      if (await this.repositorio.promocionEnTienda(id)) {
        await this.pedir(con, 'POST', '/promociones', { externalId: ext, activo: false });
      }
      await this.repositorio.guardarPromocion(id, { accion: 'error', error: a.error });
      return { ok: false, accion: 'error', error: a.error };
    }
    const r = await this.pedir(con, 'POST', '/promociones', a.datos);
    if (r.ok) {
      const accion = a.activa ? texto(r.datos?.accion) || 'actualizado' : 'pausado';
      const p = r.datos?.promocion as Record<string, unknown> | undefined;
      const idTienda = Number(p?.id ?? 0) || null;
      await this.repositorio.guardarPromocion(id, { accion, idTienda, externalId: ext });
      return { ok: true, accion, error: '' };
    }
    const error = r.error;
    await this.repositorio.guardarPromocion(id, { accion: 'error', error });
    return { ok: false, accion: 'error', error };
  }

  /** syncChangedPromotions (máximo 50 por vez). */
  async enviarCambiadas(con: ConexionTienda): Promise<ResumenPromocionesEnviadas> {
    return this.enviarVarias(con, await this.repositorio.promocionesCambiadas());
  }

  /** «Enviar las activas» de promociones.php. */
  async enviarActivas(con: ConexionTienda): Promise<ResumenPromocionesEnviadas> {
    return this.enviarVarias(con, await this.repositorio.promocionesActivas());
  }

  async enviarVarias(con: ConexionTienda, ids: number[]): Promise<ResumenPromocionesEnviadas> {
    const out: ResumenPromocionesEnviadas = { enviadas: 0, errores: 0, detalle: [] };
    for (const id of ids) {
      const r = await this.enviarPromocion(con, id);
      if (r.ok) out.enviadas++;
      else {
        out.errores++;
        out.detalle.push(`${await this.codigo(id)}: ${r.error}`);
      }
    }
    return out;
  }

  private async codigo(id: number): Promise<string> {
    return (await this.repositorio.promocion(id))?.codigo || externalIdPromocion(id);
  }

  /** deletePromotion: la borra de la tienda (404 = ya no estaba) y la deja como «borrado». */
  async borrarPromocion(con: ConexionTienda, id: number): Promise<ResultadoEnvioCliente> {
    const r = await this.pedir(
      con,
      'DELETE',
      `/promociones/${encodeURIComponent(externalIdPromocion(id))}`,
    );
    if (r.ok || r.status === 404) {
      await this.repositorio.marcarBorrada(id);
      return { ok: true, accion: 'borrado', error: '' };
    }
    return { ok: false, accion: 'error', error: r.error };
  }
}

const texto = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
