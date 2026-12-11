import { randomInt } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { ConstantesService } from '@erp/domain/configuracion';
import {
  AppConfig,
  carbonParse,
  formatearFechaHora,
  phpHtmlEntityDecode,
  phpNumberFormat,
  phpRound,
  phpString,
  phpTrim,
  Reloj,
} from '@erp/shared';
import { DocumentoDianRepositorio, TABLAS_DIAN } from './documento-dian.repositorio.js';

type Fila = Record<string, unknown>;
const num = (v: unknown) => (typeof v === 'number' ? v : Number(v ?? 0) || 0);
const txt = (v: unknown) => phpString(v);

/** Línea del documento. */
export interface LineaDocumento {
  descripcion: string;
  cantidad: number;
  unidad: string;
  ivaPorcentaje: number;
  ivaValor: number;
  incPorcentaje: number;
  incValor: number;
  total: number;
  regalo: boolean;
}

/** Documento electrónico de una factura (armarDocumento de apipos). */
export interface DocumentoDian {
  tipoFac: '1' | '2' | '3';
  notaCredito: boolean;
  provisional: boolean;
  numero: string;
  nombreArchivo: string;
  fecha: string;
  fechaGeneracion: string;
  fechaVencimiento: string;
  fechaValidacion: string;
  medioPago: string;
  formaPago: string;
  moneda: string;
  ordenCompra: string;
  observacionOrdenCompra: string;
  resolucion: {
    numero: string;
    fechaDesde: string;
    fechaHasta: string;
    prefijo: string;
    desde: string;
    hasta: string;
  } | null;
  cliente: {
    nombre: string;
    identificacion: string;
    clasificacionTributaria: string;
    direccion: string;
    ciudad: string;
    telefono: string;
    correo: string;
  };
  lineas: LineaDocumento[];
  totales: Record<string, number>;
  retenciones: Record<
    'reteiva' | 'reteica' | 'retefuente',
    { porcentaje: number; valor: number }[]
  >;
  cufe: string;
  qr: string;
}

const abortar = (mensaje: string) =>
  new HttpException({ message: mensaje }, HttpStatus.UNAUTHORIZED);

/** trim(html_entity_decode(strip_tags(<br> → \n))) de apipos. */
const textoPlano = (v: unknown) =>
  phpTrim(
    phpHtmlEntityDecode(
      txt(v)
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]*>/g, ''),
    ),
  );

/** `Str::ascii` + minúsculas: "Crédito" → "credito". */
const esCredito = (t: unknown) =>
  txt(t).normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase() === 'credito';

/** Carbon::parse(...)->format('d/m/Y[ H:i]'); si no se puede leer, tal cual. */
function fecha(valor: string, conHora = false): string {
  if (valor.trim() === '') return '';
  const f = carbonParse(valor);
  if (!f) return valor;
  const [d, h] = f.fechaHora.split(' ');
  const [a, m, dia] = d.split('-');
  return `${dia}/${m}/${a}${conHora ? ` ${h.slice(0, 5)}` : ''}`;
}

/** Token aleatorio de 40 caracteres alfanuméricos (Str::random). */
function tokenAleatorio(): string {
  const letras = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return Array.from({ length: 40 }, () => letras[randomInt(letras.length)]).join('');
}

/** PDF de la factura electrónica DIAN y su link público (FacturaPdfDianService de apipos). */
@Injectable()
export class DocumentoDianService {
  private readonly logger = new Logger(DocumentoDianService.name);

  constructor(
    private readonly repositorio: DocumentoDianRepositorio,
    private readonly constantes: ConstantesService,
    private readonly config: AppConfig,
    private readonly reloj: Reloj,
  ) {}

  /** Portado de FacturaPdfDianService::generar (apipos): PDF en base64 y link público. */
  async generar(entrada: Record<string, unknown>) {
    const id = Math.trunc(num(entrada.idFactura ?? entrada.idFacture ?? 0));
    if (id <= 0) throw abortar("El campo 'idFactura' es obligatorio.");
    const pdf = await this.pdf(id);
    const url = await this.urlPublica(id);
    return {
      idFactura: id,
      nombreArchivo: pdf.nombreArchivo,
      pdf: pdf.contenido.toString('base64'),
      ...(url !== null ? { url } : {}),
    };
  }

  async pdf(
    id: number,
  ): Promise<{ nombreArchivo: string; contenido: Buffer; documento: DocumentoDian }> {
    const documento = await this.armarDocumento(id);
    const empresa = await this.datosEmpresa();
    const qr =
      documento.qr !== ''
        ? await QRCode.toBuffer(documento.qr, { errorCorrectionLevel: 'Q', margin: 0, width: 300 })
        : null;
    return {
      nombreArchivo: `${(documento.nombreArchivo || documento.numero).replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`,
      contenido: await dibujar(documento, empresa, qr),
      documento,
    };
  }

  /**
   * Link público del PDF: `<URL de apipos>/api/f/<token>`. El token es uno por
   * factura y se reutiliza. Mientras convivan, el link sigue apuntando a la URL
   * pública de apipos (POS_ACTUALIZACION_URL_BASE, su APP_URL); las dos
   * aplicaciones lo sirven desde la misma tabla.
   */
  async urlPublica(id: number): Promise<string | null> {
    try {
      let token = await this.repositorio.tokenDeFactura(id);
      if (!token) {
        await this.repositorio.crearToken(
          id,
          tokenAleatorio(),
          formatearFechaHora(this.reloj.ahora()),
        );
        token = await this.repositorio.tokenDeFactura(id);
      }
      return token
        ? `${this.config.urlBaseActualizacionPos.replace(/\/+$/, '')}/api/f/${token}`
        : null;
    } catch (error) {
      this.logger.warn(
        `No se pudo generar el link público de la factura ${id} (${(error as Error).name})`,
      );
      return null;
    }
  }

  /** Factura del token del link público (registra el acceso), o null. */
  async facturaDeToken(token: string): Promise<number | null> {
    if (!/^[A-Za-z0-9]{20,64}$/.test(token)) return null;
    return this.repositorio.usarToken(token, formatearFechaHora(this.reloj.ahora()));
  }

  /** ¿Validada por la DIAN? Las electrónicas (1) y POS (2) necesitan CUFE/CUDE; ningún borrador. */
  validadaDian(d: DocumentoDian): boolean {
    if (d.provisional) return false;
    return !['1', '2'].includes(d.tipoFac) || d.cufe !== '';
  }

  async idTercero(id: number): Promise<number | null> {
    return this.repositorio.idTerceroDeFactura(id);
  }

  /** Correo del tercero (para sugerirlo al enviar un documento); vacío si no tiene. */
  async correoTercero(idTercero: number): Promise<string> {
    const c = await this.repositorio.cliente(idTercero);
    const email = c?.email;
    return typeof email === 'string' ? email.trim() : '';
  }

  /** armarDocumento de apipos: mismas fuentes y reglas que el PDF de la card del ERP. */
  async armarDocumento(id: number): Promise<DocumentoDian> {
    const f = await this.repositorio.factura(id);
    if (!f) throw abortar('No existe una factura con ese ID.');
    const tipo = txt(f.tipo_fac);
    const tipoFac = (['1', '2', '3'].includes(tipo) ? tipo : '1') as '1' | '2' | '3';
    const [tablaTransaccion, tablaResolucion, tablaConfig] = TABLAS_DIAN[tipoFac];
    const transaccion = await this.repositorio.transaccion(tablaTransaccion, id);
    const esNota = num(f.type) === 2;
    let cufe = txt(transaccion?.cufe ?? '');
    if (esNota || tipoFac !== '1') cufe = txt(transaccion?.cude ?? '') || cufe;

    let resolucion: DocumentoDian['resolucion'] = null;
    if (num(f.type) === 0) {
      const c = await this.repositorio.resolucion(tablaResolucion, tablaConfig, id);
      if (c?.resolucion) {
        resolucion = {
          numero: txt(c.resolucion),
          fechaDesde: txt(c.fecha_desde),
          fechaHasta: txt(c.fecha_hasta),
          prefijo: txt(c.prefijo),
          desde: txt(c.de),
          hasta: txt(c.a),
        };
      }
    }
    const cliente = await this.repositorio.cliente(f.fk_soc);
    const { lineas, totalInc } = await this.lineas(id);
    const { formaPago, medioPago } = await this.pago(f);
    const totales = {
      subtotal: num(f.total_ht),
      iva: num(f.total_tva),
      inc: totalInc,
      ibua: num(f.ibua),
      icui: num(f.icui),
      icl: num(f.icl),
      adv: num(f.adv),
      impuestoConsumo: num(f.impuesto_consumo),
      otrosImpuestos: num(f.otros_impuestos),
      reteiva: num(f.reteiva),
      reteica: num(f.reteica),
      retefuente: num(f.retefuente),
      total: num(f.total_ttc),
    };
    return {
      tipoFac,
      notaCredito: esNota,
      provisional: num(f.fk_statut) === 0 || /^\(?PROV/i.test(txt(f.ref)),
      numero: txt(f.ref),
      nombreArchivo: txt(transaccion?.file_name ?? ''),
      fecha: txt(f.datef),
      fechaGeneracion: txt(f.datec) || txt(f.datef),
      fechaVencimiento: txt(f.date_lim_reglement ?? ''),
      fechaValidacion: txt(transaccion?.date_creation ?? ''),
      medioPago,
      formaPago,
      moneda: txt(f.multicurrency_code) || 'COP',
      ordenCompra: txt(f.ref_client ?? ''),
      observacionOrdenCompra: phpTrim(txt(f.orden_compra ?? '')),
      resolucion,
      cliente: {
        nombre: txt(cliente?.nom ?? ''),
        identificacion: txt(cliente?.siren ?? ''),
        clasificacionTributaria: txt(cliente?.clasificacion ?? ''),
        direccion: txt(cliente?.address ?? ''),
        ciudad: phpTrim(`${txt(cliente?.zip ?? '')} ${txt(cliente?.town ?? '')}`),
        telefono: txt(cliente?.phone ?? ''),
        correo: txt(cliente?.email ?? ''),
      },
      lineas,
      totales,
      retenciones: await this.retenciones(id, totales.reteiva, totales.reteica, totales.retefuente),
      cufe,
      qr: txt(transaccion?.qr ?? ''),
    };
  }

  private async lineas(id: number) {
    const modo = (await this.constantes.valores(['INTEGROS_FE_DETALLE_LINEA'])).get(
      'INTEGROS_FE_DETALLE_LINEA',
    );
    const soloDescripcion = phpTrim(txt(modo)).toUpperCase() === 'DESCRIPCION';
    let totalInc = 0;
    const lineas = (await this.repositorio.lineas(id)).map((l): LineaDocumento => {
      const desc = textoPlano(l.description);
      const label = textoPlano(l.label) !== '' ? textoPlano(l.label) : textoPlano(l.producto);
      let descripcion: string;
      if (soloDescripcion) descripcion = desc !== '' ? desc : label;
      else if (label !== '' && desc !== '' && label.toLowerCase() !== desc.toLowerCase()) {
        descripcion = `${label}\n${desc}`;
      } else descripcion = label !== '' ? label : desc;
      totalInc += num(l.total_localtax1);
      return {
        descripcion,
        cantidad: num(l.qty),
        unidad: txt(l.unidad_corta) || txt(l.unidad) || 'Unidad',
        ivaPorcentaje: num(l.tva_tx),
        ivaValor: num(l.total_tva),
        incPorcentaje: num(l.localtax1_tx),
        incValor: num(l.total_localtax1),
        total: num(l.total_ttc),
        regalo: Math.trunc(num(l.special_code)) === 99,
      };
    });
    return { lineas, totalInc };
  }

  /** retencionesAgrupadas de apipos: una fila por tipo y porcentaje (ReteICA por mil). */
  private async retenciones(id: number, reteiva: number, reteica: number, retefuente: number) {
    const lineas = await this.repositorio.retencionesDeLineas(id);
    const tipos = {
      reteiva: [reteiva, 'reteiva', 'total_tva', 100],
      reteica: [reteica, 'ica', 'total_ht', 1000],
      retefuente: [retefuente, 'retefuente', 'total_ht', 100],
    } as const;
    const baseTotal = { total_ht: 0, total_tva: 0 };
    for (const l of lineas) {
      baseTotal.total_ht += Math.abs(num(l.total_ht));
      baseTotal.total_tva += Math.abs(num(l.total_tva));
    }
    const res = { reteiva: [], reteica: [], retefuente: [] } as DocumentoDian['retenciones'];
    for (const [tipo, [totalBruto, colRet, colBase, factor]] of Object.entries(tipos) as [
      keyof typeof tipos,
      (typeof tipos)[keyof typeof tipos],
    ][]) {
      const total = Math.abs(totalBruto);
      if (total === 0) continue;
      const grupos = new Map<number, { porcentaje: number; valor: number }>();
      let suma = 0;
      for (const l of lineas) {
        const r = Math.abs(num(l[colRet]));
        const b = Math.abs(num(l[colBase]));
        if (r === 0 || b === 0) continue;
        const pct = phpRound((r / b) * factor, 2);
        const g = grupos.get(pct) ?? { porcentaje: pct, valor: 0 };
        g.valor += r;
        grupos.set(pct, g);
        suma += r;
      }
      if (grupos.size > 0 && Math.abs(suma - total) <= Math.max(1, grupos.size)) {
        const lista = [...grupos.values()].sort((a, b) => b.porcentaje - a.porcentaje);
        let mayor = 0;
        lista.forEach((g, i) => {
          if (g.valor > lista[mayor].valor) mayor = i;
        });
        lista[mayor].valor += total - suma;
        res[tipo] = lista;
      } else {
        const base = baseTotal[colBase];
        res[tipo] = [
          { porcentaje: base !== 0 ? phpRound((total / base) * factor, 2) : 0, valor: total },
        ];
      }
    }
    return res;
  }

  /** Forma y medio de pago (integrosDetallePagoFactura / integrosFormaMedioPagoFactura del ERP). */
  private async pago(f: Fila): Promise<{ formaPago: string; medioPago: string }> {
    const total = num(f.total_ttc);
    let metodos: unknown;
    try {
      metodos = JSON.parse(txt(f.metodoPago ?? ''));
    } catch {
      metodos = null;
    }
    let lista = (
      Array.isArray(metodos)
        ? metodos
        : metodos && typeof metodos === 'object'
          ? Object.values(metodos)
          : []
    ) as Fila[];
    const cuentaFactura = Math.trunc(num(f.fk_account));
    if (lista.length === 0 && cuentaFactura > 0) lista = [{ idMetodo: cuentaFactura, valor: 0 }];
    const ids = [
      ...new Set(
        [...lista.map((m) => Math.trunc(num(m?.idMetodo))), cuentaFactura].filter((i) => i > 0),
      ),
    ];
    const cuentas = await this.repositorio.cuentas(ids);

    let dias = 0;
    if (num(f.fk_cond_reglement) > 0) {
      const t = await this.repositorio.terminoPago(Math.trunc(num(f.fk_cond_reglement)));
      if (t) dias = t.code === 'RECEP' ? 0 : Math.max(0, Math.trunc(num(t.nbjour)));
    }
    let credito =
      dias > 0 || [...cuentas.values()].some((c) => esCredito(c.label) || esCredito(c.ref));
    if (!credito && ids.length === 0 && num(f.fk_mode_reglement) > 0) {
      const modo = await this.repositorio.modoPago(Math.trunc(num(f.fk_mode_reglement)));
      credito = !!modo && (modo.code === 'CRE' || esCredito(modo.code) || esCredito(modo.libelle));
    }

    const detalle: { label: string; valor: number; credito: boolean }[] = [];
    let pagado = 0;
    for (const m of lista) {
      const id = Math.trunc(num(m?.idMetodo));
      if (id <= 0) continue;
      const c = cuentas.get(id);
      const esCred = !!c && (esCredito(c.label) || esCredito(c.ref));
      const valor = num(m?.valor);
      detalle.push({ label: c ? txt(c.label) : `Método ${id}`, valor, credito: esCred });
      if (!esCred) pagado += valor;
    }
    const faltante = Math.max(0, phpRound(total - pagado, 2));
    let hayCredito = false;
    for (const d of detalle) {
      if (d.credito) {
        hayCredito = true;
        if (d.valor <= 0) d.valor = faltante;
      }
    }
    if (credito && !hayCredito && faltante > 0)
      detalle.push({ label: 'Crédito', valor: faltante, credito: true });
    if (detalle.length === 1 && !detalle[0].credito && detalle[0].valor <= 0)
      detalle[0].valor = total;

    let medio = cuentaFactura > 0 ? txt(cuentas.get(cuentaFactura)?.label ?? '') : '';
    if (medio === '' && num(f.fk_mode_reglement) > 0) {
      medio = txt(
        (await this.repositorio.modoPago(Math.trunc(num(f.fk_mode_reglement))))?.libelle ?? '',
      );
    }
    if (detalle.length === 0 && !credito) {
      return {
        formaPago: phpTrim(`Contado${medio !== '' ? ` - ${medio}` : ''}`),
        medioPago: medio,
      };
    }
    const partes = [credito ? `Crédito${dias > 0 ? ` | ${dias} días` : ''}` : 'Contado'];
    for (const d of detalle) partes.push(`${d.label} $ ${phpNumberFormat(d.valor, 0, '.', ',')}`);
    return { formaPago: partes.join(' | '), medioPago: medio };
  }

  private async datosEmpresa(): Promise<Empresa> {
    const v = await this.constantes.valores([
      'MAIN_INFO_SOCIETE_NOM',
      'MAIN_INFO_SIREN',
      'MAIN_INFO_SOCIETE_ADDRESS',
      'MAIN_INFO_SOCIETE_ZIP',
      'MAIN_INFO_SOCIETE_TOWN',
      'MAIN_INFO_SOCIETE_TEL',
      'MAIN_INFO_SOCIETE_MAIL',
      'MAIN_INFO_CLAS_TRIBUTARIA',
      'LEGAL_MENTIONS',
      'MAIN_INFO_SOCIETE_LOGO',
    ]);
    const ciudad = phpTrim(
      `${v.get('MAIN_INFO_SOCIETE_ZIP') ?? ''} ${v.get('MAIN_INFO_SOCIETE_TOWN') ?? ''}`,
    );
    let direccion = phpTrim(v.get('MAIN_INFO_SOCIETE_ADDRESS') ?? '');
    if (ciudad !== '') direccion += `${direccion !== '' ? ', ' : ''}${ciudad}`;
    const idClasificacion = Math.trunc(num(v.get('MAIN_INFO_CLAS_TRIBUTARIA')));
    return {
      nombre: v.get('MAIN_INFO_SOCIETE_NOM') ?? '',
      nit: v.get('MAIN_INFO_SIREN') ?? '',
      direccion,
      telefono: v.get('MAIN_INFO_SOCIETE_TEL') ?? '',
      correo: v.get('MAIN_INFO_SOCIETE_MAIL') ?? '',
      clasificacion:
        idClasificacion > 0
          ? txt(await this.repositorio.clasificacionTributaria(idClasificacion))
          : '',
      legal: v.get('LEGAL_MENTIONS') ?? '',
      logo: await this.logo(v.get('MAIN_INFO_SOCIETE_LOGO') ?? ''),
    };
  }

  /** Logo de la empresa (documents/mycompany/logos/<archivo>) si existe y es PNG o JPEG. */
  private async logo(archivo: string): Promise<Buffer | null> {
    const raiz = this.config.dolibarrDocumentsRoot.replace(/\/+$/, '');
    if (archivo === '' || raiz === '') return null;
    try {
      const datos = await readFile(join(raiz, 'mycompany', 'logos', basename(archivo)));
      const png = datos.subarray(0, 4).toString('hex') === '89504e47';
      const jpg = datos.subarray(0, 2).toString('hex') === 'ffd8';
      return png || jpg ? datos : null;
    } catch {
      return null;
    }
  }
}

interface Empresa {
  nombre: string;
  nit: string;
  direccion: string;
  telefono: string;
  correo: string;
  clasificacion: string;
  legal: string;
  logo: Buffer | null;
}

const monto = (v: number) => `${v < 0 ? '-$ ' : '$ '}${phpNumberFormat(Math.abs(v), 0, '.', ',')}`;
const cantidad = (v: number) =>
  phpNumberFormat(v, 2, '.', ',').replace(/0+$/, '').replace(/\.$/, '');
const porcentaje = (v: number) =>
  `${phpNumberFormat(v, 2, '.', '').replace(/0+$/, '').replace(/\.$/, '')} %`;
const tarifa = (v: number) => phpNumberFormat(v, 2, ',', '.').replace(/0+$/, '').replace(/,$/, '');

/** Dibuja el PDF (A4) con el mismo contenido y orden que el de apipos (dompdf). */
function dibujar(doc: DocumentoDian, empresa: Empresa, qr: Buffer | null): Promise<Buffer> {
  return new Promise((resolver, rechazar) => {
    const mm = (v: number) => (v * 72) / 25.4;
    const pdf = new PDFDocument({
      size: 'A4',
      bufferPages: true,
      margins: { top: mm(10), left: mm(10), right: mm(10), bottom: mm(24) },
    });
    const partes: Buffer[] = [];
    pdf.on('data', (p: Buffer) => partes.push(p));
    pdf.on('end', () => resolver(Buffer.concat(partes)));
    pdf.on('error', rechazar);
    const izq = mm(10);
    const ancho = pdf.page.width - mm(20);
    const limite = () => pdf.page.height - mm(24);

    const esNota = doc.notaCredito;
    const titulo =
      (esNota && doc.tipoFac === '2'
        ? 'Nota de ajuste documento equivalente POS No. '
        : esNota
          ? 'NOTA CRÉDITO No. '
          : doc.tipoFac === '2'
            ? 'Documento Equivalente POS No. '
            : doc.tipoFac === '3'
              ? 'Documento soporte No. '
              : 'FACTURA ELECTRÓNICA DE VENTA No. ') + doc.numero;
    const etiquetaCufe =
      esNota || doc.tipoFac !== '1' ? (doc.tipoFac === '3' ? 'CUDS:' : 'CUDE:') : 'CUFE:';

    pdf
      .font('Helvetica-Bold')
      .fontSize(10)
      .fillColor('#000')
      .text(titulo, izq, mm(10), { width: ancho, align: 'center' });
    const yCabecera = pdf.y + 4;

    // Cabecera: logo + emisor (izquierda), resolución y datos (centro), QR (derecha).
    let yIzq = yCabecera;
    if (empresa.logo) {
      try {
        pdf.image(empresa.logo, izq, yCabecera, { fit: [mm(60), mm(20)] });
        yIzq += mm(21);
      } catch {
        /* logo ilegible: sin logo */
      }
    }
    pdf
      .font('Helvetica')
      .fontSize(6.5)
      .text(`${empresa.nombre} NIT ${empresa.nit}`, izq, yIzq, { width: mm(95) });
    if (empresa.legal !== '') {
      pdf
        .fontSize(6)
        .text(empresa.legal.replace(/\\n|\r\n|\r/g, '\n'), izq, pdf.y + 2, { width: mm(95) });
    }
    yIzq = pdf.y;

    const xCentro = izq + mm(98);
    let yCentro = yCabecera;
    let resolucion = '';
    if (!esNota && doc.resolucion) {
      const r = doc.resolucion;
      resolucion = `No ${r.numero} de ${fecha(r.fechaDesde)} - ${fecha(r.fechaHasta)} autoriza ${r.prefijo}-${r.desde} a ${r.prefijo}-${r.hasta}`;
    }
    if (resolucion !== '') {
      pdf
        .fontSize(5.5)
        .fillColor('#00003c')
        .text(
          `Autorización Numeración de Facturación Electrónica\n${resolucion}`,
          xCentro,
          yCentro,
          { width: mm(62) },
        );
      yCentro = pdf.y + 2;
    }
    const datos: [string, string][] = [['Fecha de la factura :', fecha(doc.fecha)]];
    if (!esNota) datos.push(['Fecha de vencimiento :', fecha(doc.fechaVencimiento)]);
    datos.push(['Fecha de Validación :', fecha(doc.fechaValidacion)]);
    datos.push(['Medio de Pago :', doc.medioPago.replace(/\b\p{L}/gu, (l) => l.toUpperCase())]);
    datos.push(['Moneda :', doc.moneda]);
    pdf.fontSize(7).fillColor('#00003c');
    for (const [l, v] of datos) {
      pdf.text(l, xCentro, yCentro, { width: mm(30), lineBreak: false });
      pdf.text(v, xCentro + mm(30), yCentro, { width: mm(32), align: 'right', lineBreak: false });
      yCentro += 9;
    }
    if (qr) pdf.image(qr, izq + ancho - mm(27), yCabecera, { width: mm(27), height: mm(27) });
    pdf.fillColor('#000');

    // Cajas empresa / cliente.
    let y = Math.max(yIzq, yCentro, yCabecera + (qr ? mm(28) : 0)) + 6;
    const anchoCaja = (ancho - mm(2)) / 2;
    const caja = (x: number, lineas: string[], fondo: boolean) => {
      const alto = Math.max(mm(30), lineas.length * 9 + 10);
      if (fondo) pdf.rect(x, y, anchoCaja, alto).fill('#efefef');
      else pdf.rect(x, y, anchoCaja, alto).lineWidth(0.6).stroke('#828282');
      pdf.fillColor('#000');
      let yy = y + 4;
      lineas.forEach((t, i) => {
        pdf
          .font(i === 0 ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(i === 0 ? 8.5 : 7.5)
          .text(t, x + 6, yy, { width: anchoCaja - 12 });
        yy = pdf.y + 1;
      });
      return alto;
    };
    const c = doc.cliente;
    let dirCliente = c.direccion.trim();
    if (c.ciudad.trim() !== '') dirCliente += `${dirCliente !== '' ? ', ' : ''}${c.ciudad.trim()}`;
    const altoCajas = Math.max(
      caja(
        izq,
        [
          empresa.nombre,
          `Nit / Identificación: ${empresa.nit}`,
          ...(empresa.clasificacion !== ''
            ? [`Clasificación Tributaria: ${empresa.clasificacion}`]
            : []),
          ...(empresa.direccion !== '' ? [`Dirección: ${empresa.direccion}`] : []),
          ...(empresa.telefono !== '' ? [`Teléfono: ${empresa.telefono}`] : []),
          ...(empresa.correo !== '' ? [`Correo: ${empresa.correo}`] : []),
        ],
        true,
      ),
      caja(
        izq + anchoCaja + mm(2),
        [
          c.nombre,
          `Identificación: ${c.identificacion}`,
          ...(c.clasificacionTributaria !== ''
            ? [`Clasificación Tributaria: ${c.clasificacionTributaria}`]
            : []),
          ...(dirCliente !== '' ? [`Dirección: ${dirCliente}`] : []),
          ...(c.telefono !== '' ? [`Teléfono: ${c.telefono}`] : []),
          ...(c.correo !== '' ? [`Correo: ${c.correo}`] : []),
        ],
        false,
      ),
    );
    y += altoCajas + mm(3);

    // Líneas.
    const col = [mm(6), 0, mm(15), mm(14), mm(9), mm(12), mm(17), mm(9), mm(12), mm(17), mm(22)];
    col[1] = ancho - col.reduce((a, b) => a + b, 0);
    const alin: ('left' | 'center' | 'right')[] = [
      'center',
      'left',
      'center',
      'center',
      'center',
      'center',
      'right',
      'center',
      'center',
      'right',
      'right',
    ];
    const fila = (celdas: string[], opciones: { fondo?: string; color?: string } = {}) => {
      pdf.font('Helvetica').fontSize(7);
      const alto =
        Math.max(...celdas.map((t, i) => pdf.heightOfString(t, { width: col[i] - 4 }))) + 5;
      if (y + alto > limite()) {
        pdf.addPage();
        y = mm(10);
        encabezadoLineas();
      }
      pdf.font('Helvetica').fontSize(7);
      let x = izq;
      celdas.forEach((t, i) => {
        if (opciones.fondo) pdf.rect(x, y, col[i], alto).fill(opciones.fondo);
        pdf.rect(x, y, col[i], alto).lineWidth(0.5).stroke('#000');
        pdf
          .fillColor(opciones.color ?? '#000')
          .text(t, x + 2, y + 2.5, { width: col[i] - 4, align: alin[i] });
        x += col[i];
      });
      y += alto;
    };
    /** Encabezado de la tabla: "Impuestos" e "INC" ocupan tres columnas cada uno (colspan). */
    const encabezadoLineas = () => {
      const grupos: [string, number][] = [
        ['#', col[0]],
        ['Descripción', col[1]],
        ['Cantidad', col[2]],
        ['U/M', col[3]],
        ['Impuestos', col[4] + col[5] + col[6]],
        ['INC', col[7] + col[8] + col[9]],
        ['Total', col[10]],
      ];
      pdf.font('Helvetica-Bold').fontSize(7.5);
      const alto = 14;
      let x = izq;
      for (const [t, w] of grupos) {
        pdf.rect(x, y, w, alto).fill('#ededed');
        pdf.rect(x, y, w, alto).lineWidth(0.5).stroke('#000');
        pdf
          .fillColor('#000')
          .text(t, x + 2, y + 3.5, { width: w - 4, align: 'center', lineBreak: false });
        x += w;
      }
      y += alto;
    };
    encabezadoLineas();
    doc.lineas.forEach((l, i) =>
      fila(
        [
          String(i + 1),
          `${l.regalo ? 'REGALO PROMO: ' : ''}${l.descripcion}`,
          cantidad(l.cantidad),
          l.unidad,
          'IVA',
          porcentaje(l.ivaPorcentaje),
          monto(l.ivaValor),
          'INC',
          porcentaje(l.incPorcentaje),
          monto(l.incValor),
          monto(l.total),
        ],
        l.regalo ? { fondo: '#c6efce', color: '#006100' } : {},
      ),
    );

    // Pie: forma de pago (izquierda) y totales (derecha).
    const t = doc.totales;
    const totales: [string, number][] = [
      ['Total (sin imp.):', t.subtotal],
      ['Total IVA:', t.iva],
    ];
    for (const [k, etiqueta] of [
      ['inc', 'Total INC:'],
      ['ibua', 'IBUA:'],
      ['icui', 'ICUI:'],
      ['icl', 'ICL:'],
      ['adv', 'ADV:'],
      ['impuestoConsumo', 'Al consumo:'],
      ['otrosImpuestos', 'Otros Impuestos:'],
    ] as const) {
      if (t[k] !== 0) totales.push([etiqueta, t[k]]);
    }
    for (const [k, etiqueta, simbolo, siempre] of [
      ['reteiva', 'Rete-IVA', '%', false],
      ['reteica', 'RETE-ICA', '‰', true],
      ['retefuente', 'Retefuente', '%', true],
    ] as const) {
      const grupos = doc.retenciones[k];
      if (grupos.length === 0) {
        if (t[k] !== 0 || siempre) totales.push([`${etiqueta}:`, -t[k]]);
        continue;
      }
      for (const g of grupos)
        totales.push([
          `${etiqueta}${g.porcentaje ? ` ${tarifa(g.porcentaje)} ${simbolo}` : ''}:`,
          -g.valor,
        ]);
    }
    totales.push(['Total:', t.total]);
    const formaPago =
      doc.formaPago !== ''
        ? doc.formaPago
        : phpTrim(`Contado${doc.medioPago !== '' ? ` - ${doc.medioPago}` : ''}`);
    const moneda = doc.moneda === 'COP' ? 'Peso colombiano' : doc.moneda;
    const altoPie = Math.max(totales.length * 10 + 4, 110);
    y += mm(3);
    if (y + altoPie > limite()) {
      pdf.addPage();
      y = mm(10);
    }
    const yPie = y;
    const anchoPago = mm(110);
    const celdaPago = (texto: string, x: number, w: number, encabezado: boolean) => {
      pdf.font(encabezado ? 'Helvetica-Bold' : 'Helvetica').fontSize(7);
      const alto = pdf.heightOfString(texto || ' ', { width: w - 4 }) + 4;
      return {
        alto,
        dibujar: (yy: number, h: number) => {
          if (encabezado) pdf.rect(x, yy, w, h).fill('#ededed');
          pdf.rect(x, yy, w, h).lineWidth(0.5).stroke('#000');
          pdf.fillColor('#000').text(texto, x + 2, yy + 2, { width: w - 4 });
        },
      };
    };
    const filaPago = (celdas: [string, number, boolean][]) => {
      let x = izq;
      const dibujos = celdas.map(([texto, w, enc]) => {
        const c2 = celdaPago(texto, x, w, enc);
        x += w;
        return c2;
      });
      const alto = Math.max(...dibujos.map((d) => d.alto));
      dibujos.forEach((d) => d.dibujar(y, alto));
      y += alto;
    };
    filaPago([
      ['FORMA Y MÉTODO DE PAGO', mm(55), true],
      ['MONEDA', anchoPago - mm(55), true],
    ]);
    filaPago([
      [formaPago, mm(55), false],
      [moneda, anchoPago - mm(55), false],
    ]);
    filaPago([
      ['FECHA Y HORA DE GENERACIÓN', mm(55), true],
      ['ORDEN DE COMPRA/REFERENCIA', anchoPago - mm(55), true],
    ]);
    filaPago([
      [fecha(doc.fechaGeneracion, true), mm(55), false],
      [doc.ordenCompra !== '' ? doc.ordenCompra : doc.numero, anchoPago - mm(55), false],
    ]);
    filaPago([['OBSERVACIÓN ORDEN DE COMPRA', anchoPago, true]]);
    filaPago([[doc.observacionOrdenCompra || ' ', anchoPago, false]]);

    let yt = yPie;
    const xTot = izq + ancho - mm(52);
    totales.forEach(([etiqueta, valor], i) => {
      if (i % 2 === 0) pdf.rect(xTot, yt, mm(52), 10).fill('#ededed');
      pdf
        .fillColor('#000')
        .font('Helvetica-Bold')
        .fontSize(7)
        .text(etiqueta, xTot + 2, yt + 2, { width: mm(30), align: 'right' });
      pdf
        .font(i === totales.length - 1 ? 'Helvetica-Bold' : 'Helvetica')
        .text(monto(valor), xTot + mm(31), yt + 2, { width: mm(20), align: 'right' });
      yt += 10;
    });

    // En todas las páginas: marca PROVISIONAL, CUFE, proveedor y "Página X / Y".
    const rango = pdf.bufferedPageRange();
    for (let i = 0; i < rango.count; i++) {
      pdf.switchToPage(rango.start + i);
      const alto = pdf.page.height;
      const margenInferior = pdf.page.margins.bottom;
      pdf.page.margins.bottom = 0;
      if (doc.provisional) {
        pdf.save();
        pdf.rotate(-55, { origin: [pdf.page.width / 2, mm(140)] });
        pdf
          .fillOpacity(0.35)
          .fillColor('#c8c8c8')
          .font('Helvetica-Bold')
          .fontSize(70)
          .text('PROVISIONAL', 0, mm(130), {
            width: pdf.page.width,
            align: 'center',
            lineBreak: false,
          });
        pdf.restore();
        pdf.fillOpacity(1);
      }
      pdf
        .fillColor('#000')
        .font('Helvetica-Bold')
        .fontSize(7)
        .text(`${etiquetaCufe} `, izq, alto - mm(22), { continued: true, width: ancho })
        .font('Helvetica')
        .text(doc.cufe);
      pdf
        .fontSize(6.5)
        .text(
          'Proveedor del software de facturación: Integros365 S.A.S. - Software propio',
          izq,
          alto - mm(14),
          { width: ancho, align: 'center', lineBreak: false },
        );
      pdf.text(`Página ${i + 1} / ${rango.count}`, izq + ancho - mm(30), alto - mm(9), {
        width: mm(30),
        align: 'right',
        lineBreak: false,
      });
      pdf.page.margins.bottom = margenInferior;
    }
    pdf.end();
  });
}
