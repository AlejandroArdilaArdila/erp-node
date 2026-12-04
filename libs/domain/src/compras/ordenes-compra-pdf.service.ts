import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { traduccionDolibarr } from '@erp/domain/facturacion';
import { AppConfig } from '@erp/shared';
import type { TienePermisoCompras } from './alcance-compras.service.js';
import {
  contenidoOrdenCompra,
  type DatosOrdenCompraPdf,
  dibujarOrdenCompra,
  type OpcionesPdfOrden,
} from './orden-compra-pdf.js';
import { OrdenesCompraRepositorio } from './ordenes-compra.repositorio.js';
import { OrdenesCompraService } from './ordenes-compra.service.js';

const activa = (v: string | undefined) => !!v && v !== '0';

/** Traducción de Dolibarr (PaymentType<código>, PaymentCondition<código>) o el respaldo. */
function traducir(prefijo: string, codigo: string | null, respaldo: string | null): string {
  if (!codigo) return respaldo ?? '';
  return traduccionDolibarr(`${prefijo}${codigo}`) ?? (respaldo || codigo);
}

/**
 * PDF institucional de la orden de compra (formato pdf_orden_compra_simple de integros), en
 * cualquier estado: en borrador sirve para revisarla antes de validarla. Se genera al pedirlo y
 * no se guarda en los documentos de la orden.
 */
@Injectable()
export class OrdenesCompraPdfService {
  constructor(
    private readonly ordenes: OrdenesCompraService,
    private readonly repositorio: OrdenesCompraRepositorio,
    private readonly constantes: ConstantesService,
    private readonly config: AppConfig,
  ) {}

  async pdf(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoCompras,
  ): Promise<{ nombre: string; contenido: Buffer }> {
    const { datos, opciones } = await this.datos(actor, id, tiene);
    const contenido = await dibujarOrdenCompra(contenidoOrdenCompra(datos), datos, opciones);
    return { nombre: `${datos.ref.replace(/[^\w.()-]+/g, '_')}.pdf`, contenido };
  }

  /** Datos del PDF y opciones de dibujo (papel, logo, marca de agua). */
  async datos(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoCompras,
  ): Promise<{ datos: DatosOrdenCompraPdf; opciones: OpcionesPdfOrden }> {
    const o = await this.ordenes.ficha(actor, id, tiene);
    const [extra, v] = await Promise.all([
      this.repositorio.datosPdf(id),
      this.constantes.valores([
        'MAIN_INFO_SOCIETE_NOM',
        'MAIN_INFO_SIREN',
        'MAIN_INFO_SOCIETE_ADDRESS',
        'MAIN_INFO_SOCIETE_TEL',
        'MAIN_INFO_SOCIETE_TOWN',
        'MAIN_INFO_SOCIETE_COUNTRY',
        'MAIN_INFO_SOCIETE_LOGO',
        'MAIN_INFO_SOCIETE_LOGO_SMALL',
        'MAIN_PDF_USE_LARGE_LOGO',
        'PDF_DISABLE_MYCOMPANY_LOGO',
        'MAIN_PDF_FORMAT',
        'MAIN_MONNAIE',
        'COMMANDE_DRAFT_WATERMARK',
      ]),
    ]);
    if (!extra) throw new NotFoundException({ error: 'La orden de compra no existe.' });
    const monedaEmpresa = v.get('MAIN_MONNAIE') || 'COP';
    if (extra.moneda && extra.moneda !== monedaEmpresa) {
      throw new ConflictException({
        error: `La orden ${o.ref} está en ${extra.moneda}: su PDF en otra moneda se genera en Dolibarr.`,
      });
    }
    const pais = (v.get('MAIN_INFO_SOCIETE_COUNTRY') ?? '').split(':')[2] ?? '';
    const datos: DatosOrdenCompraPdf = {
      ref: o.ref,
      estadoDolibarr: o.estadoDolibarr,
      fecha: (o.fecha ?? extra.creada ?? '').slice(0, 10),
      entrega: o.entrega ? o.entrega.slice(0, 10) : null,
      refProveedor: o.refProveedor,
      proveedor: { nombre: o.tercero ?? '', nit: o.documento },
      empresa: {
        nombre: v.get('MAIN_INFO_SOCIETE_NOM') ?? '',
        nit: v.get('MAIN_INFO_SIREN') ?? '',
        direccion: v.get('MAIN_INFO_SOCIETE_ADDRESS') ?? '',
        telefono: v.get('MAIN_INFO_SOCIETE_TEL') ?? '',
        ciudad: v.get('MAIN_INFO_SOCIETE_TOWN') ?? '',
        pais,
      },
      moneda: extra.moneda || monedaEmpresa,
      lineas: o.lineas.map((l) => ({
        nombre: l.nombre,
        descripcion: l.descripcion,
        cantidad: l.cantidad,
        precio: l.precio,
        descuento: l.descuento,
        iva: l.iva,
        subtotal: l.subtotal,
        total: l.total,
      })),
      total: o.total,
      condicionPago:
        extra.codigoCondicion || extra.condicion
          ? traducir(
              'PaymentCondition',
              extra.codigoCondicion,
              extra.condicionDocumento || extra.condicion,
            )
          : null,
      metodoPago:
        extra.codigoModo || extra.modo
          ? traducir('PaymentType', extra.codigoModo, extra.modo)
          : null,
      proyecto: o.proyectoRef
        ? `${o.proyectoRef} - ${o.proyecto ?? ''}`.replace(/^[\s-]+|[\s-]+$/g, '')
        : null,
      cuentaBancaria: extra.banco
        ? `${extra.banco}${extra.numeroCuenta ? ` No. ${extra.numeroCuenta}` : ''}`.trim()
        : null,
      notaPublica: o.notaPublica,
      descuentoGlobal: o.descuentoGlobal,
    };
    const opciones: OpcionesPdfOrden = {
      papel: v.get('MAIN_PDF_FORMAT') === 'USLetter' ? 'LETTER' : 'A4',
      logo: activa(v.get('PDF_DISABLE_MYCOMPANY_LOGO'))
        ? null
        : await this.logo(
            v.get('MAIN_INFO_SOCIETE_LOGO') ?? '',
            activa(v.get('MAIN_PDF_USE_LARGE_LOGO'))
              ? null
              : (v.get('MAIN_INFO_SOCIETE_LOGO_SMALL') ?? ''),
          ),
      marcaAgua: v.get('COMMANDE_DRAFT_WATERMARK') || null,
    };
    return { datos, opciones };
  }

  /**
   * Logo como integros_pdf_resolveLogoPath: la miniatura (logos/thumbs/<LOGO_SMALL>) salvo
   * MAIN_PDF_USE_LARGE_LOGO; solo si la empresa tiene logo y es PNG o JPEG.
   */
  private async logo(logo: string, miniatura: string | null): Promise<Buffer | null> {
    const raiz = this.config.dolibarrDocumentsRoot.replace(/\/+$/, '');
    if (logo === '' || raiz === '') return null;
    const ruta =
      miniatura === null
        ? join(raiz, 'mycompany', 'logos', basename(logo))
        : join(raiz, 'mycompany', 'logos', 'thumbs', basename(miniatura));
    try {
      const datos = await readFile(ruta);
      const png = datos.subarray(0, 4).toString('hex') === '89504e47';
      const jpg = datos.subarray(0, 2).toString('hex') === 'ffd8';
      return png || jpg ? datos : null;
    } catch {
      return null;
    }
  }
}
