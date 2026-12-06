import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ColaDianService, TransaccionesDianService } from '@erp/domain/facturacion';
import { formatearFechaHora, Reloj } from '@erp/shared';
import type { TienePermisoCompras } from './alcance-compras.service.js';
import { FacturasProveedorEdicionRepositorio } from './facturas-proveedor-edicion.repositorio.js';
import { FacturasProveedorValidacionService } from './facturas-proveedor-validacion.service.js';
import { FacturasProveedorRepositorio } from './facturas-proveedor.repositorio.js';
import { esDocumentoSoporte, FacturasProveedorService } from './facturas-proveedor.service.js';

export interface ResultadoEnvioSoporte {
  ok: true;
  /** La DIAN lo aceptó. */
  aceptado: boolean;
  /** Aceptado, Rechazado, En proceso (se reintenta), Modo prueba… */
  resultado: string;
  mensaje: string;
}

/**
 * "Enviar a la DIAN" del documento soporte desde la ficha (integros:
 * js/cuenta_cobro/send_dian_cuenta_cobro.js, que rearma el JSON con el procedimiento y lo envía).
 * Si nunca se armó o la DIAN lo rechazó, se arma de nuevo (con la resolución de su consecutivo y
 * la hora de Bogotá); luego se envía por la cola de la DIAN, con el candado del documento.
 *
 * Corrige integros: el envío manual y la cola no podían cruzarse (dos envíos del mismo documento);
 * uno ya aceptado no se rearma (integros lo dejaba intentar y la DIAN respondía "procesado").
 */
@Injectable()
export class EnvioDocumentoSoporteService {
  constructor(
    private readonly facturas: FacturasProveedorService,
    private readonly consulta: FacturasProveedorRepositorio,
    private readonly edicion: FacturasProveedorEdicionRepositorio,
    private readonly validacion: FacturasProveedorValidacionService,
    private readonly transacciones: TransaccionesLegado,
    private readonly dian: TransaccionesDianService,
    private readonly cola: ColaDianService,
    private readonly reloj: Reloj,
  ) {}

  async enviar(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoCompras,
  ): Promise<ResultadoEnvioSoporte> {
    if (!(await this.validacion.puedeValidar(actor, tiene))) {
      throw new ForbiddenException({
        error: 'No tiene permiso para enviar documentos soporte a la DIAN.',
      });
    }
    const f = await this.facturas.factura(actor, id, tiene);
    if (!esDocumentoSoporte(f.tipo)) {
      throw new ConflictException({ error: `${f.ref} no es un documento soporte.` });
    }
    if (f.estado === 'borrador' || f.estado === 'abandonada') {
      throw new ConflictException({
        error: `El documento soporte ${f.ref} está ${f.estado}: solo se envía validado.`,
      });
    }
    const estado = await this.consulta.documentoSoporte(id);
    if (estado?.estado === 'aceptado') {
      throw new ConflictException({
        error: `El documento soporte ${f.ref} ya fue aceptado por la DIAN.`,
      });
    }
    if (!estado || estado.estado === 'rechazado') {
      const nota = await this.transacciones.ejecutar(
        async (tx) => (await this.edicion.facturaOrigenNota(tx, id, actor.entity))?.tipo === 2,
      );
      const j = await this.dian.armarJsonDocumentoSoporte(id, nota, {
        idResolucion: null,
        idUsuario: actor.id,
        ahora: formatearFechaHora(this.reloj.ahora()),
      });
      if (j.status !== 1) {
        throw new ConflictException({
          error: `No se pudo preparar el documento soporte para la DIAN: ${j.message}`,
        });
      }
    }
    const r = await this.cola.enviarSoporte(id);
    if (r === null) {
      throw new ConflictException({
        error:
          'El documento soporte no tiene un envío pendiente o se está enviando en este momento: revise su estado en unos segundos.',
      });
    }
    if ('modoPrueba' in r) {
      return {
        ok: true,
        aceptado: false,
        resultado: 'Modo prueba',
        mensaje:
          'Modo prueba: el documento no se envía a la DIAN (queda pendiente hasta que se quite).',
      };
    }
    if (!('status' in r)) {
      throw new ConflictException({ error: `No se pudo enviar a la DIAN: ${r.errorFatal}` });
    }
    return { ok: true, aceptado: r.status === 1, resultado: r.resultado, mensaje: r.mensaje };
  }
}
