import { ConflictException, Injectable } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import {
  type CorreoEncolado,
  type DocumentoCorreo,
  EnvioDocumentoService,
  type PreparacionCorreo,
} from '@erp/domain/correo';
import { Decimal } from '@erp/shared';
import { FacturasWebService } from './facturas-web.service.js';

/** «$ 1.250.000» o «$ 1.250.000,50»: como se escribe un valor en un correo al cliente. */
export function pesosCorreo(valor: string): string {
  const v = Decimal.desdeTexto(valor || '0').redondear(2);
  const negativo = v.absoluto().mayorQue(v);
  const [entero = '0', d = ''] = v.absoluto().toString().split('.');
  const dec = d.padEnd(2, '0');
  const miles = entero.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negativo ? '-' : ''}$ ${miles}${dec === '00' ? '' : `,${dec}`}`;
}

/** 'AAAA-MM-DD' → 'DD/MM/AAAA'. */
export const fechaCorreo = (f: string | null): string =>
  f ? f.slice(0, 10).split('-').reverse().join('/') : '';

/**
 * Enviar una factura o una nota crédito por correo desde su ficha (CO4a): el PDF y el ZIP de la
 * DIAN como adjuntos, la plantilla de su tipo y la cuenta asignada en Administración › Correo.
 */
@Injectable()
export class FacturasCorreoService {
  constructor(
    private readonly facturas: FacturasWebService,
    private readonly envio: EnvioDocumentoService,
  ) {}

  private async documento(actor: UsuarioAutenticado, id: number): Promise<DocumentoCorreo> {
    const { factura: f, dian, email, empresa } = await this.facturas.paraCorreo(actor, id);
    if (f.estado === 'borrador') {
      throw new ConflictException({
        error: 'La factura está en borrador: valídela para enviarla por correo.',
      });
    }
    const nota = f.tipo === 2;
    const comunes = {
      EMPRESA: empresa,
      REF: f.ref,
      TERCERO: f.tercero ?? '',
      TERCERO_NIT: f.documento ?? '',
      FECHA: fechaCorreo(f.fecha),
      TOTAL: pesosCorreo(nota ? f.total.replace(/^-/, '') : f.total),
      CUFE: dian?.cufe ?? '',
    };
    const valores: Record<string, string> = nota
      ? { ...comunes, FACTURA_AFECTADA: f.facturaOrigen ?? '' }
      : {
          ...comunes,
          VENCE: fechaCorreo(f.vencimiento),
          SALDO: pesosCorreo(f.pendiente),
        };
    const zip = dian !== null;
    return {
      tipo: nota ? 'nota_credito' : 'factura',
      idDocumento: f.id,
      refDocumento: f.ref,
      para: email ? [email] : [],
      valores,
      adjuntos: [
        { clave: 'pdf', nombre: `${f.ref}.pdf`, marcado: true },
        ...(zip
          ? [
              {
                clave: 'zip',
                nombre: 'ZIP de la DIAN (XML y PDF)',
                marcado: dian.estado === 'aceptada',
                ...(dian.estado === 'aceptada'
                  ? {}
                  : { nota: 'La DIAN todavía no la ha aceptado.' }),
              },
            ]
          : []),
      ],
    };
  }

  async preparar(
    actor: UsuarioAutenticado,
    id: number,
    idPlantilla: number | null,
  ): Promise<PreparacionCorreo> {
    return this.envio.preparar(actor, await this.documento(actor, id), idPlantilla);
  }

  async enviar(actor: UsuarioAutenticado, id: number, cuerpo: unknown): Promise<CorreoEncolado> {
    const doc = await this.documento(actor, id);
    return this.envio.enviar(actor, doc, EnvioDocumentoService.leerEntrada(cuerpo), async (c) => {
      const r =
        c === 'zip' ? await this.facturas.zip(actor, id) : await this.facturas.pdf(actor, id);
      return {
        nombre: r.nombre,
        contenido: r.contenido,
        tipo: c === 'zip' ? 'application/zip' : 'application/pdf',
      };
    });
  }
}
