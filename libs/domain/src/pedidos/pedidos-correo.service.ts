import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import {
  type CorreoEncolado,
  type DocumentoCorreo,
  EnvioDocumentoService,
  fechaCorreo,
  pesosCorreo,
  type PreparacionCorreo,
} from '@erp/domain/correo';
import { PedidoPdfRepositorio } from './pedido-pdf.repositorio.js';
import { PedidosPdfService } from './pedidos-pdf.service.js';
import { PedidosWebService, type TienePermisoPedido } from './pedidos-web.service.js';

/**
 * Envío por correo del pedido de venta al cliente (el «Enviar correo» de la ficha de Dolibarr,
 * plantilla order_send) con su PDF, por la cola del módulo de correo. Solo pedidos validados:
 * el borrador todavía no tiene número y el cancelado no se envía.
 */
@Injectable()
export class PedidosCorreoService {
  constructor(
    private readonly pedidos: PedidosWebService,
    private readonly repositorio: PedidoPdfRepositorio,
    private readonly pdfs: PedidosPdfService,
    private readonly envio: EnvioDocumentoService,
    private readonly constantes: ConstantesService,
  ) {}

  private async documento(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoPedido,
  ): Promise<DocumentoCorreo> {
    await this.pedidos.ficha(actor, id, tiene);
    const [p, v] = await Promise.all([
      this.repositorio.pedido(id, actor.entity),
      this.constantes.valores(['MAIN_INFO_SOCIETE_NOM']),
    ]);
    if (!p) throw new NotFoundException({ error: 'El pedido no existe.' });
    const estado = p.estado ?? 0;
    if (estado <= 0) {
      throw new ConflictException({
        error:
          estado === 0
            ? `${p.ref} está en borrador: se envía por correo después de validarlo.`
            : `${p.ref} está cancelado: no se envía por correo.`,
      });
    }
    return {
      tipo: 'pedido',
      idDocumento: id,
      refDocumento: p.ref,
      para: p.cliente.correo ? [p.cliente.correo] : [],
      valores: {
        EMPRESA: v.get('MAIN_INFO_SOCIETE_NOM') ?? '',
        REF: p.ref,
        TERCERO: p.cliente.nombre,
        TERCERO_NIT: p.cliente.nit ?? '',
        FECHA: fechaCorreo(p.fecha),
        TOTAL: pesosCorreo(p.total),
        FECHA_ENTREGA: fechaCorreo(p.entrega),
      },
      adjuntos: [
        { clave: 'pdf', nombre: `${p.ref.replace(/[/\\:*?"<>|]/g, '_')}.pdf`, marcado: true },
      ],
    };
  }

  async preparar(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoPedido,
    idPlantilla: number | null,
  ): Promise<PreparacionCorreo> {
    return this.envio.preparar(actor, await this.documento(actor, id, tiene), idPlantilla);
  }

  async enviar(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoPedido,
    cuerpo: unknown,
  ): Promise<CorreoEncolado> {
    const doc = await this.documento(actor, id, tiene);
    return this.envio.enviar(actor, doc, EnvioDocumentoService.leerEntrada(cuerpo), async () => {
      const r = await this.pdfs.pdf(actor, id, tiene);
      return { nombre: r.nombre, contenido: r.contenido, tipo: 'application/pdf' };
    });
  }
}
