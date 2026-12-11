import { Decimal } from '@erp/shared';
import { primeros } from './envio-tienda.js';

/**
 * Reglas puras del envío de clientes y promociones a la tienda (buildCustomerPayload y
 * syncPromotion de EcommerceSync, módulo integrosecommerce del ERP clásico).
 */

/** Celular colombiano de 10 dígitos que empieza por 3 (quita el 57 del inicio), o null. */
export function celular(valores: string[]): string | null {
  for (const v of valores) {
    let d = v.replace(/\D/g, '');
    if (d.length === 12 && d.startsWith('57')) d = d.slice(2);
    if (d.length === 10 && d.startsWith('3')) return d;
  }
  return null;
}

/** Documento válido para la tienda: cédula de 5 a 10 dígitos o NIT de 8 a 10, sin DV. */
export function documento(tipo: string, numero: string): ['CC' | 'NIT', string] | null {
  const t = tipo.trim().toUpperCase() === 'NIT' ? 'NIT' : 'CC';
  const base = numero.replace(/[^0-9-]/g, '').replace(/-.*$/, '');
  if (t === 'CC' && /^\d{5,10}$/.test(base)) return ['CC', base];
  if (t === 'NIT' && /^\d{8,10}$/.test(base)) return ['NIT', base];
  return null;
}

export type ElementoCliente = 'societe' | 'contact';

/** Lo que el envío lee de un tercero o un contacto. */
export interface ClienteEnvio {
  elemento: ElementoCliente;
  id: number;
  nombre: string;
  /** Solo contactos: nombre del tercero, si el contacto no tiene nombre. */
  empresa: string;
  correo: string;
  telefonos: string[];
  /** siret (tipo) y siren (número), del tercero o del tercero del contacto. */
  tipoDocumento: string;
  numeroDocumento: string;
  direccion: string;
  marcado: boolean;
  /** Terceros: client (1 cliente, 3 cliente y prospecto). */
  tipoTercero: number;
  activo: boolean;
}

export interface ArmadoCliente {
  datos: Record<string, unknown> | null;
  error: string;
  omitir: string;
  direccion: string;
}

const CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** buildCustomerPayload: el JSON del cliente para POST /clientes. */
export function armarCliente(
  c: ClienteEnvio | null,
  elemento: ElementoCliente,
  docTercero: boolean,
): ArmadoCliente {
  const r: ArmadoCliente = { datos: null, error: '', omitir: '', direccion: '' };
  const tercero = elemento === 'societe';
  if (!c) {
    r.omitir = tercero ? 'El tercero ya no existe.' : 'El contacto ya no existe.';
    return r;
  }
  if (!c.marcado) {
    r.omitir = tercero
      ? 'No está marcado "Sincronizar a Ecommerce".'
      : 'No está marcado "Sincronizar como cliente a Ecommerce".';
    return r;
  }
  if (tercero && ![1, 3].includes(c.tipoTercero)) {
    r.omitir = 'No es cliente.';
    return r;
  }
  if (!c.activo) {
    // Corrige el ERP clásico: enviaba terceros inactivos (solo revisaba los contactos).
    r.omitir = tercero ? 'El tercero está inactivo.' : 'El contacto está inactivo.';
    return r;
  }
  const nombre = c.nombre.trim() !== '' || tercero ? c.nombre.trim() : c.empresa.trim();
  const d: Record<string, unknown> = {
    externalId: `${tercero ? 'SOC' : 'CON'}-${c.id}`,
    nombre,
    correo: c.correo.trim().toLowerCase(),
  };
  if (!CORREO.test(d.correo as string)) {
    r.error = 'Falta un correo válido (la tienda identifica a los clientes por correo).';
    return r;
  }
  if (Array.from(nombre).length < 2) {
    r.error = 'Falta el nombre.';
    return r;
  }
  const cel = celular(c.telefonos);
  if (cel) d.celular = cel;
  const doc = tercero || docTercero ? documento(c.tipoDocumento, c.numeroDocumento) : null;
  if (doc) {
    d.tipoDocumento = doc[0];
    d.documento = doc[1];
  }
  r.datos = d;
  r.direccion = primeros(c.direccion.trim(), 200);
  return r;
}

/** Lo que el envío lee de una promoción (llx_integros_promociones). */
export interface PromocionEnvio {
  id: number;
  codigo: string;
  descripcion: string;
  estado: number;
  tipoDescuento: number;
  descuento: string;
  desde: string | null;
  hasta: string | null;
  skus: string[];
}

export interface ArmadoPromocion {
  datos: Record<string, unknown> | null;
  error: string;
  activa: boolean;
}

export const externalIdPromocion = (id: number) => `PROM-${id}`;

/** syncPromotion: el JSON del descuento de la tienda (solo descuentos porcentuales). */
export function armarPromocion(pr: PromocionEnvio): ArmadoPromocion {
  const activa = pr.estado === 2;
  const descuento = Decimal.desdeTexto(pr.descuento || '0');
  let error = '';
  if (pr.tipoDescuento !== 1) error = 'Solo se envían promociones de descuento porcentual.';
  else if (!descuento.mayorQue(Decimal.CERO) || descuento.mayorQue(Decimal.desdeTexto('100')))
    error = 'El descuento debe estar entre 1 y 100 %.';
  else if (pr.skus.length === 0) error = 'La promoción no tiene productos.';
  if (error) return { datos: null, error, activa };
  const nombre = pr.descripcion.trim() !== '' ? pr.descripcion.trim() : pr.codigo;
  return {
    activa,
    error: '',
    datos: {
      externalId: externalIdPromocion(pr.id),
      nombre: primeros(nombre, 120),
      activo: activa,
      tipo: 'porcentaje',
      valor: descuento.aNumero(),
      // Días locales (el POS compara con la fecha de hoy): todo el día en Colombia.
      desde: pr.desde ? `${pr.desde.slice(0, 10)}T00:00:00-05:00` : null,
      hasta: pr.hasta ? `${pr.hasta.slice(0, 10)}T23:59:59-05:00` : null,
      clientes: 'todos',
      productos: { skus: pr.skus },
    },
  };
}
