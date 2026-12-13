import { createHash } from 'crypto';
import { dosDecimales } from './nomina-electronica-conceptos.reglas.js';
import { TIPO_CONTRATO_DIAN } from './nomina-electronica.js';
import {
  type Concepto,
  type DocumentoNe,
  type EmisorNe,
  type Generacion,
} from './nomina-electronica.tipos.js';

/** XML NominaIndividual de la DIAN (sin firmar) y su CUNE. */

// ─── XML ─────────────────────────────────────────────────────────────────────
/** Escapa un texto para un atributo o un elemento del XML. */
export function escaparXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const sha384 = (s: string) => createHash('sha384').update(s, 'utf8').digest('hex');

/**
 * CUNE del documento (anexo técnico de nómina electrónica): SHA-384 de número, fecha y hora de
 * generación, devengados, deducciones, total, NIT del empleador, documento del trabajador, tipo
 * de XML (102), PIN del software y ambiente.
 */
export function cune(d: DocumentoNe, emisor: EmisorNe, g: Generacion): string {
  return sha384(
    `${d.consecutivo}${g.fecha}${g.hora}${dosDecimales(d.devengados)}${dosDecimales(d.deducciones)}` +
      `${dosDecimales(d.comprobante)}${emisor.nit}${d.cedula}102${emisor.pin}${emisor.ambiente}`,
  );
}

const atr = (pares: ReadonlyArray<readonly [string, string]>) =>
  pares.map(([k, v]) => ` ${k}="${escaparXml(v)}"`).join('');

/** Partes del nombre: [primero, resto]. */
function partir(s: string): [string, string] {
  const t = s.trim().split(/\s+/).filter(Boolean);
  return [t[0] ?? '', t.slice(1).join(' ')];
}

/** XML NominaIndividual sin firmar (la firma va en ext:ExtensionContent). */
export function xmlNominaIndividual(d: DocumentoNe, emisor: EmisorNe, g: Generacion): string {
  const codigo = cune(d, emisor, g);
  const e = d.empleado;
  const [ap1, ap2] = partir(e.apellidos);
  const [no1, no2] = partir(e.nombres);
  const qr =
    emisor.ambiente === 1
      ? 'https://catalogo-vpfe.dian.gov.co/document/searchqr?documentkey='
      : 'https://catalogo-vpfe-hab.dian.gov.co/document/searchqr?documentkey=';
  const l: string[] = [];
  l.push('<?xml version="1.0" encoding="UTF-8"?>');
  l.push(
    '<NominaIndividual xmlns="dian:gov:co:facturaelectronica:NominaIndividual"' +
      ' xmlns:ds="http://www.w3.org/2000/09/xmldsig#"' +
      ' xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2"' +
      ' xmlns:xades="http://uri.etsi.org/01903/v1.3.2#"' +
      ' xmlns:xades141="http://uri.etsi.org/01903/v1.4.1#"' +
      ' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"' +
      ' SchemaLocation=""' +
      ' xsi:schemaLocation="dian:gov:co:facturaelectronica:NominaIndividual NominaIndividualElectronicaXSD.xsd">',
  );
  l.push(
    '<ext:UBLExtensions><ext:UBLExtension><ext:ExtensionContent/></ext:UBLExtension></ext:UBLExtensions>',
  );
  const periodo: Array<[string, string]> = [['FechaIngreso', d.fechaIngreso]];
  if (d.fechaRetiro) periodo.push(['FechaRetiro', d.fechaRetiro]);
  periodo.push(
    ['FechaLiquidacionInicio', d.periodoInicio],
    ['FechaLiquidacionFin', d.periodoFin],
    ['TiempoLaborado', String(d.tiempoLaborado)],
    ['FechaGen', g.fecha],
  );
  l.push(`<Periodo${atr(periodo)}/>`);
  l.push(
    `<NumeroSecuenciaXML${atr([
      ['CodigoTrabajador', `E${e.id}`],
      ['Consecutivo', String(d.consecutivo)],
      ['Numero', String(d.consecutivo)],
    ])}/>`,
  );
  l.push(
    `<LugarGeneracionXML${atr([
      ['Pais', 'CO'],
      ['DepartamentoEstado', emisor.departamento],
      ['MunicipioCiudad', emisor.municipio],
      ['Idioma', 'es'],
    ])}/>`,
  );
  l.push(
    `<ProveedorXML${atr([
      ['RazonSocial', emisor.razonSocial],
      ['NIT', emisor.nit],
      ['DV', emisor.dv],
      ['SoftwareID', emisor.softwareId],
      ['SoftwareSC', sha384(`${emisor.softwareId}${emisor.pin}${d.consecutivo}`)],
    ])}/>`,
  );
  l.push(`<CodigoQR>${escaparXml(qr + codigo)}</CodigoQR>`);
  l.push(
    `<InformacionGeneral${atr([
      ['Version', 'V1.0: Documento Soporte de Pago de Nómina Electrónica'],
      ['Ambiente', String(emisor.ambiente)],
      ['TipoXML', '102'],
      ['CUNE', codigo],
      ['EncripCUNE', 'CUNE-SHA384'],
      ['FechaGen', g.fecha],
      ['HoraGen', g.hora],
      ['PeriodoNomina', emisor.periodoNomina],
      ['TipoMoneda', 'COP'],
    ])}/>`,
  );
  l.push(
    `<Empleador${atr([
      ['RazonSocial', emisor.razonSocial],
      ['NIT', emisor.nit],
      ['DV', emisor.dv],
      ['Pais', 'CO'],
      ['DepartamentoEstado', emisor.departamento],
      ['MunicipioCiudad', emisor.municipio],
      ['Direccion', emisor.direccion],
    ])}/>`,
  );
  const trabajador: Array<[string, string]> = [
    ['TipoTrabajador', e.idContrato === 107 ? '12' : '01'],
    ['SubTipoTrabajador', '00'],
    ['AltoRiesgoPension', 'false'],
    ['TipoDocumento', e.tipoDocumento],
    ['NumeroDocumento', e.cedula],
    ['PrimerApellido', ap1],
    ['SegundoApellido', ap2],
    ['PrimerNombre', no1],
  ];
  if (no2) trabajador.push(['OtrosNombres', no2]);
  trabajador.push(
    ['LugarTrabajoPais', e.pais || 'CO'],
    ['LugarTrabajoDepartamentoEstado', e.departamento],
    ['LugarTrabajoMunicipioCiudad', e.ciudad],
    ['LugarTrabajoDireccion', emisor.direccion],
    ['SalarioIntegral', 'false'],
    ['TipoContrato', TIPO_CONTRATO_DIAN[e.idContrato] ?? ''],
    ['Sueldo', dosDecimales(d.sueldo)],
    ['CodigoTrabajador', `E${e.id}`],
  );
  l.push(`<Trabajador${atr(trabajador)}/>`);
  l.push(
    `<Pago${atr([
      ['Forma', '1'],
      ['Metodo', emisor.metodoPago],
    ])}/>`,
  );
  l.push(
    `<FechasPagos>${d.fechasPago.map((f) => `<FechaPago>${f}</FechaPago>`).join('')}</FechasPagos>`,
  );
  l.push(
    `<Devengados>${grupoXml(d.conceptos.filter((c) => c.grupo === 'devengado'))}</Devengados>`,
  );
  l.push(
    `<Deducciones>${grupoXml(d.conceptos.filter((c) => c.grupo === 'deduccion'))}</Deducciones>`,
  );
  l.push(`<DevengadosTotal>${dosDecimales(d.devengados)}</DevengadosTotal>`);
  l.push(`<DeduccionesTotal>${dosDecimales(d.deducciones)}</DeduccionesTotal>`);
  l.push(`<ComprobanteTotal>${dosDecimales(d.comprobante)}</ComprobanteTotal>`);
  l.push('</NominaIndividual>');
  return l.join('\n');
}

/** Elementos de un grupo, juntando en su contenedor los que comparten uno y en orden. */
function grupoXml(conceptos: readonly Concepto[]): string {
  let xml = '';
  let i = 0;
  while (i < conceptos.length) {
    const c = conceptos[i];
    if (!c.contenedor) {
      xml += elementoXml(c);
      i++;
      continue;
    }
    let dentro = '';
    while (i < conceptos.length && conceptos[i].contenedor === c.contenedor) {
      dentro += elementoXml(conceptos[i]);
      i++;
    }
    xml += `<${c.contenedor}>${dentro}</${c.contenedor}>`;
  }
  return xml;
}

const elementoXml = (c: Concepto) =>
  c.comoTexto
    ? `<${c.elemento}>${dosDecimales(c.valor)}</${c.elemento}>`
    : `<${c.elemento}${atr(c.atributos)}/>`;
