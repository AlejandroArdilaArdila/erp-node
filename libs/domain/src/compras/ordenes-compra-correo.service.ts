import { ConflictException, Injectable } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import {
  type CorreoEncolado,
  type DocumentoCorreo,
  EnvioDocumentoService,
  fechaCorreo,
  pesosCorreo,
  type PreparacionCorreo,
} from '@erp/domain/correo';
import type { TienePermisoCompras } from './alcance-compras.service.js';
import { OrdenesCompraPdfService } from './ordenes-compra-pdf.service.js';

/**
 * Envío por correo de la orden de compra al proveedor (el «Enviar correo» de la ficha de Dolibarr,
 * plantilla order_supplier_send) con el PDF institucional adjunto, por la cola del módulo de correo.
 * Solo validadas: en borrador la orden todavía no tiene número.
 */
@Injectable()
export class OrdenesCompraCorreoService {
  constructor(
    private readonly pdfs: OrdenesCompraPdfService,
    private readonly envio: EnvioDocumentoService,
  ) {}

  private async documento(actor: UsuarioAutenticado, id: number, tiene: TienePermisoCompras) {
    const { datos, correo } = await this.pdfs.paraCorreo(actor, id, tiene);
    if (datos.estadoDolibarr <= 0) {
      throw new ConflictException({
        error:
          datos.estadoDolibarr === 0
            ? `${datos.ref} está en borrador: se envía por correo después de validarla.`
            : `${datos.ref} está cancelada: no se envía por correo.`,
      });
    }
    const doc: DocumentoCorreo = {
      tipo: 'orden_compra',
      idDocumento: id,
      refDocumento: datos.ref,
      para: correo ? [correo] : [],
      valores: {
        EMPRESA: datos.empresa.nombre,
        REF: datos.ref,
        TERCERO: datos.proveedor.nombre,
        TERCERO_NIT: datos.proveedor.nit ?? '',
        FECHA: fechaCorreo(datos.fecha),
        TOTAL: pesosCorreo(datos.total),
        FECHA_ENTREGA: fechaCorreo(datos.entrega),
      },
      adjuntos: [
        { clave: 'pdf', nombre: `${datos.ref.replace(/[^\w.()-]+/g, '_')}.pdf`, marcado: true },
      ],
    };
    return doc;
  }

  async preparar(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoCompras,
    idPlantilla: number | null,
  ): Promise<PreparacionCorreo> {
    return this.envio.preparar(actor, await this.documento(actor, id, tiene), idPlantilla);
  }

  async enviar(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoCompras,
    cuerpo: unknown,
  ): Promise<CorreoEncolado> {
    const doc = await this.documento(actor, id, tiene);
    return this.envio.enviar(actor, doc, EnvioDocumentoService.leerEntrada(cuerpo), async () => {
      const r = await this.pdfs.pdf(actor, id, tiene);
      return { nombre: r.nombre, contenido: r.contenido, tipo: 'application/pdf' };
    });
  }
}
