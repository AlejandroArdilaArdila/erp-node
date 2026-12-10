import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { traduccionDolibarr } from '@erp/domain/facturacion';
import { logoEmpresaPdf } from '@erp/dolibarr';
import { AppConfig } from '@erp/shared';
import {
  contenidoPedido,
  type DatosPedidoPdf,
  dibujarPedido,
  type OpcionesPdfPedido,
  type VariablesPedido,
} from './pedido-pdf.js';
import {
  type CodigoEtiquetaPedido,
  PedidoPdfRepositorio,
  type PedidoParaPdf,
} from './pedido-pdf.repositorio.js';
import { PedidosWebService, type TienePermisoPedido } from './pedidos-web.service.js';

const activa = (v: string | undefined) => !!v && v.trim() !== '' && v.trim() !== '0';

/** $trad de integros_pdf_variablesDocumento: la traducción, o el respaldo, o el código. */
function traducir(prefijo: string, d: CodigoEtiquetaPedido, respaldo: string | null): string {
  if (!d.codigo && !d.id) return '';
  if (!d.codigo) return respaldo ?? '';
  return (
    traduccionDolibarr(`${prefijo}${d.codigo}`) ??
    (respaldo !== null && respaldo !== '' ? respaldo : d.codigo)
  );
}

/** Variables propias del formato (integros_pdf_variablesDocumento) de un pedido. */
export function variablesPedido(p: PedidoParaPdf): VariablesPedido {
  const c = p.cuenta;
  return {
    __METODO_PAGO__: traducir('PaymentType', p.modo, p.modo.etiqueta),
    __CONDICION_PAGO__: traducir(
      'PaymentCondition',
      p.condicion,
      p.condicion.documento || p.condicion.etiqueta,
    ),
    __TIEMPO_ENTREGA__: traducir('AvailabilityType', p.disponibilidad, p.disponibilidad.etiqueta),
    __FECHA_ENTREGA__: p.entrega ?? '',
    __VALIDA_HASTA__: '',
    __REF_CLIENTE__: p.refCliente ?? '',
    __REF_PROVEEDOR__: '',
    __PROYECTO__: p.proyecto,
    __CUENTA_BANCARIA__: c
      ? `${c.banco || c.label || ''}${c.numero ? ` No. ${c.numero}` : ''}`.trim()
      : '',
    __METODO_ENVIO__:
      p.envio.id > 0
        ? traducir(
            'SendingMethod',
            { ...p.envio, codigo: p.envio.codigo?.toUpperCase() ?? null },
            p.envio.etiqueta,
          )
        : '',
    __ORIGEN__: traducir('DemandReasonType', p.origen, p.origen.etiqueta),
  };
}

/**
 * PDF del pedido con el formato orden_venta_simple de integros (el que usan las órdenes de
 * venta del ERP actual). Se genera al pedirlo y no se guarda en los documentos del pedido.
 * Pide poder ver el pedido (el mismo alcance que la ficha).
 */
@Injectable()
export class PedidosPdfService {
  constructor(
    private readonly pedidos: PedidosWebService,
    private readonly repositorio: PedidoPdfRepositorio,
    private readonly constantes: ConstantesService,
    private readonly config: AppConfig,
  ) {}

  async pdf(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoPedido,
  ): Promise<{ nombre: string; contenido: Buffer }> {
    const { datos, opciones } = await this.datos(actor, id, tiene);
    const contenido = await dibujarPedido(contenidoPedido(datos), datos, opciones);
    return { nombre: `${datos.ref.replace(/[/\\:*?"<>|]/g, '_')}.pdf`, contenido };
  }

  /** Datos y opciones de dibujo del PDF (los usa el comparador con integros). */
  async datos(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoPedido,
  ): Promise<{ datos: DatosPedidoPdf; opciones: OpcionesPdfPedido }> {
    await this.pedidos.ficha(actor, id, tiene);
    const p = await this.repositorio.pedido(id, actor.entity);
    if (!p) throw new NotFoundException({ error: 'El pedido no existe.' });
    const v = await this.constantes.valores([
      'MAIN_INFO_SOCIETE_NOM',
      'MAIN_INFO_SIREN',
      'MAIN_INFO_SOCIETE_ADDRESS',
      'MAIN_INFO_SOCIETE_TEL',
      'MAIN_INFO_SOCIETE_TOWN',
      'MAIN_INFO_SOCIETE_COUNTRY',
      'MAIN_INFO_SOCIETE_MAIL',
      'MAIN_INFO_SOCIETE_LOGO',
      'MAIN_INFO_SOCIETE_LOGO_SMALL',
      'MAIN_PDF_USE_LARGE_LOGO',
      'PDF_DISABLE_MYCOMPANY_LOGO',
      'MAIN_PDF_FORMAT',
      'MAIN_MONNAIE',
      'LEGAL_MENTIONS',
      'ORDER_FREE_TEXT',
    ]);
    const monedaEmpresa = v.get('MAIN_MONNAIE') || 'COP';
    if (p.moneda && p.moneda !== monedaEmpresa) {
      throw new ConflictException({
        error: `El pedido ${p.ref} está en ${p.moneda}: su PDF en otra moneda se genera en el ERP clásico.`,
      });
    }
    const variables = variablesPedido(p);
    // Forma de pago: la traducción de la condición, o su texto para documentos, o su etiqueta.
    const forma = p.condicion.codigo
      ? (traduccionDolibarr(`PaymentCondition${p.condicion.codigo}`) ??
        (p.condicion.documento || p.condicion.etiqueta || ''))
      : p.condicion.documento || p.condicion.etiqueta || '';
    const medio = p.modo.codigo
      ? (traduccionDolibarr(`PaymentType${p.modo.codigo}`) ?? p.modo.etiqueta ?? '')
      : (p.modo.etiqueta ?? '');
    const menciones = (v.get('LEGAL_MENTIONS') ?? '')
      .replace(/\\n|\r\n|\r/g, '\n')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l !== '');
    const datos: DatosPedidoPdf = {
      ref: p.ref,
      fecha: p.fecha,
      creacion: p.creacion,
      entrega: p.entrega,
      empresa: {
        nombre: v.get('MAIN_INFO_SOCIETE_NOM') ?? '',
        nit: v.get('MAIN_INFO_SIREN') ?? '',
        direccion: v.get('MAIN_INFO_SOCIETE_ADDRESS') ?? '',
        telefono: v.get('MAIN_INFO_SOCIETE_TEL') ?? '',
        ciudad: v.get('MAIN_INFO_SOCIETE_TOWN') ?? '',
        pais: (v.get('MAIN_INFO_SOCIETE_COUNTRY') ?? '').split(':')[2] ?? '',
        correo: v.get('MAIN_INFO_SOCIETE_MAIL') ?? '',
        menciones,
      },
      cliente: {
        nombre: p.cliente.nombre,
        nit: p.cliente.nit,
        telefono: p.cliente.telefono,
        direccion: p.cliente.direccion,
        ciudad: p.cliente.ciudad,
        pais: p.cliente.pais,
      },
      lineas: p.lineas,
      totalSinIva: p.totalSinIva,
      total: p.total,
      formaPago: forma,
      medioPago: medio,
      variables,
      notaPublica: p.notaPublica,
      textoLibre: v.get('ORDER_FREE_TEXT') ?? '',
    };
    const opciones: OpcionesPdfPedido = {
      papel: v.get('MAIN_PDF_FORMAT') === 'USLetter' ? 'LETTER' : 'A4',
      logo: activa(v.get('PDF_DISABLE_MYCOMPANY_LOGO'))
        ? null
        : await logoEmpresaPdf(
            this.config.dolibarrDocumentsRoot,
            v.get('MAIN_INFO_SOCIETE_LOGO') ?? '',
            activa(v.get('MAIN_PDF_USE_LARGE_LOGO'))
              ? null
              : (v.get('MAIN_INFO_SOCIETE_LOGO_SMALL') ?? ''),
          ),
    };
    return { datos, opciones };
  }
}
