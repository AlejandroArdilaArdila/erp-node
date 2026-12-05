import { phpNumberFormat } from '@erp/shared';
import PDFDocument from 'pdfkit';
import { type Hallazgo, textoCelda } from './bloqueos-periodos.reglas.js';

export interface DatosActaPdf {
  empresa: string;
  nit: string;
  /** 'dd/mm/AAAA HH:MM' */
  generada: string;
  periodo13: boolean;
  periodo: string;
  /** Etiqueta y valor de "Datos del cierre". */
  datos: Array<[string, string]>;
  totales: {
    movimientos: number;
    documentos: number;
    debito: string;
    credito: string;
    hash: string;
  };
  saldos: Array<{
    cuenta: string;
    nombre: string;
    debito: string;
    credito: string;
    movimientos: number;
  }>;
  totalSaldos: { debito: string; credito: string; movimientos: number };
  /** Avisos de la revisión guardada; null si el cierre no tiene revisión. */
  alertas: Hallazgo[] | null;
  historial: Array<{
    fecha: string;
    accion: string;
    usuario: string;
    documento: string;
    detalle: string;
  }>;
}

const VERDE = '#1f6b56';
const VERDE_CLARO = '#e8f3ef';
const LINEA = '#3bbfa8';
const BORDE = '#d7e0e4';
const TEXTO = '#24323d';
const GRIS = '#5d6b74';
/** Filas de cada aviso en el acta; el detalle completo va en el anexo. */
const FILAS_AVISO = 15;

/** integrosPeriodoFormatoMonedaActa: '$ 1.234' sin decimales. */
export const monedaActa = (v: string | number) => `$ ${phpNumberFormat(Number(v), 0, ',', '.')}`;
const entero = (v: number) => phpNumberFormat(v, 0, ',', '.');

/**
 * Las fuentes estándar del PDF (Helvetica) solo tienen Windows-1252: lo demás (emojis, otros
 * alfabetos) se cambia por "?" para que no salga basura.
 */
const EXTRA_1252 = new Set([...'€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ']);
export function textoPdf(texto: string): string {
  return [...texto]
    .map((c) => {
      const n = c.codePointAt(0) ?? 0;
      return (n >= 0x20 && n <= 0x7e) || (n >= 0xa0 && n <= 0xff) || c === '\n' || EXTRA_1252.has(c)
        ? c
        : '?';
    })
    .join('');
}

interface Columna {
  titulo: string;
  /** Fracción del ancho útil. */
  ancho: number;
  derecha?: boolean;
}

/**
 * Acta de cierre contable en PDF A4 (integrosPeriodoGenerarActaPDF): constancia, datos del
 * cierre, totales y huella de la foto, saldos por cuenta, avisos de la revisión e historial.
 */
export function dibujarActaCierre(d: DatosActaPdf): Promise<Buffer> {
  return new Promise((resolver, rechazar) => {
    const mm = (v: number) => (v * 72) / 25.4;
    const margen = mm(14);
    const pdf = new PDFDocument({
      size: 'A4',
      margins: { top: margen, bottom: mm(18), left: margen, right: margen },
      bufferPages: true,
      info: {
        Title: 'Acta de cierre contable',
        Author: textoPdf(d.empresa),
        Subject: textoPdf(`Acta de cierre contable - ${d.periodo}`),
        Creator: 'Integros',
      },
    });
    const partes: Buffer[] = [];
    pdf.on('data', (p: Buffer) => partes.push(p));
    pdf.on('end', () => resolver(Buffer.concat(partes)));
    pdf.on('error', rechazar);

    const izq = margen;
    const ancho = pdf.page.width - 2 * margen;
    const limite = () => pdf.page.height - mm(18);
    let y = margen;

    const nuevaPagina = () => {
      pdf.addPage();
      y = margen;
    };
    const asegurar = (alto: number) => {
      if (y + alto > limite()) nuevaPagina();
    };
    const parrafo = (texto: string, tamano = 9, color = TEXTO, negrita = false) => {
      pdf.font(negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(tamano);
      const t = textoPdf(texto);
      const alto = pdf.heightOfString(t, { width: ancho });
      asegurar(alto);
      pdf.fillColor(color).text(t, izq, y, { width: ancho });
      y += alto + mm(2.5);
    };
    const titulo = (texto: string) => {
      y += mm(3);
      asegurar(40);
      pdf.font('Helvetica-Bold').fontSize(11).fillColor(VERDE).text(textoPdf(texto), izq, y);
      y += 16;
    };

    /** Tabla con encabezado (que se repite al cambiar de página) y fila de total opcional. */
    const tabla = (
      columnas: Columna[],
      filas: string[][],
      opciones: { tamano?: number; total?: string[] } = {},
    ) => {
      const tamano = opciones.tamano ?? 8;
      const pad = 3;
      const anchos = columnas.map((c) => c.ancho * ancho);
      const alto = (celdas: string[], negrita: boolean) => {
        pdf.font(negrita ? 'Helvetica-Bold' : 'Helvetica').fontSize(tamano);
        return (
          Math.max(
            ...celdas.map((c, i) =>
              pdf.heightOfString(textoPdf(c) || ' ', { width: (anchos[i] ?? 0) - 2 * pad }),
            ),
          ) +
          2 * pad
        );
      };
      const fila = (celdas: string[], tipo: 'encabezado' | 'normal' | 'total') => {
        const negrita = tipo !== 'normal';
        const h = alto(celdas, negrita);
        let x = izq;
        celdas.forEach((c, i) => {
          const w = anchos[i] ?? 0;
          if (tipo !== 'normal') {
            pdf.rect(x, y, w, h).fill(tipo === 'encabezado' ? VERDE_CLARO : '#f4f7f8');
          }
          pdf.lineWidth(0.5).rect(x, y, w, h).stroke(BORDE);
          pdf
            .font(negrita ? 'Helvetica-Bold' : 'Helvetica')
            .fontSize(tamano)
            .fillColor(tipo === 'encabezado' ? '#1f4c41' : TEXTO)
            .text(textoPdf(c), x + pad, y + pad, {
              width: w - 2 * pad,
              align: columnas[i]?.derecha ? 'right' : 'left',
            });
          x += w;
        });
        y += h;
      };
      const encabezado = columnas.map((c) => c.titulo);
      asegurar(alto(encabezado, true) + 14);
      fila(encabezado, 'encabezado');
      for (const f of filas) {
        if (y + alto(f, false) > limite()) {
          nuevaPagina();
          fila(encabezado, 'encabezado');
        }
        fila(f, 'normal');
      }
      if (opciones.total) {
        if (y + alto(opciones.total, true) > limite()) nuevaPagina();
        fila(opciones.total, 'total');
      }
      y += mm(2);
    };

    // Encabezado: empresa y NIT a la izquierda, título y fecha a la derecha
    pdf.font('Helvetica-Bold').fontSize(14).fillColor(TEXTO);
    pdf.text(textoPdf(d.empresa), izq, y, { width: ancho * 0.65 });
    const altoEmpresa = pdf.heightOfString(textoPdf(d.empresa), { width: ancho * 0.65 });
    if (d.nit !== '') {
      pdf
        .font('Helvetica')
        .fontSize(9)
        .text(textoPdf(`NIT ${d.nit}`), izq, y + altoEmpresa + 2);
    }
    pdf
      .font('Helvetica-Bold')
      .fontSize(12)
      .fillColor(VERDE)
      .text('Acta de cierre contable', izq + ancho * 0.35, y, {
        width: ancho * 0.65,
        align: 'right',
      });
    pdf
      .font('Helvetica')
      .fontSize(7.5)
      .fillColor(GRIS)
      .text(`Generada el ${d.generada}`, izq + ancho * 0.35, y + 16, {
        width: ancho * 0.65,
        align: 'right',
      });
    y += Math.max(altoEmpresa + 14, 30) + 4;
    pdf
      .moveTo(izq, y)
      .lineTo(izq + ancho, y)
      .lineWidth(1)
      .stroke(LINEA);
    y += mm(4);

    pdf
      .font('Helvetica-Bold')
      .fontSize(17)
      .fillColor(VERDE)
      .text('Acta de cierre contable', izq, y);
    y += 26;
    parrafo(
      d.periodo13
        ? `${d.empresa} deja constancia del cierre contable del ${d.periodo}. A partir de la fecha de bloqueo no se puede modificar ni anular el asiento de cierre del año; los saldos son los de ese asiento.`
        : `${d.empresa} deja constancia del cierre contable del periodo ${d.periodo}. A partir de la fecha de bloqueo no se pueden insertar, modificar ni borrar movimientos contables con fecha dentro de ese periodo.`,
    );

    titulo('Datos del cierre');
    tabla(
      [
        { titulo: 'Dato', ancho: 0.28 },
        { titulo: 'Valor', ancho: 0.72 },
      ],
      d.datos.map(([k, v]) => [k, v]),
      { tamano: 9 },
    );

    titulo('Totales de la foto vigente');
    tabla(
      [
        { titulo: 'Movimientos', ancho: 0.25, derecha: true },
        { titulo: 'Documentos', ancho: 0.25, derecha: true },
        { titulo: 'Débito', ancho: 0.25, derecha: true },
        { titulo: 'Crédito', ancho: 0.25, derecha: true },
      ],
      [
        [
          entero(d.totales.movimientos),
          entero(d.totales.documentos),
          monedaActa(d.totales.debito),
          monedaActa(d.totales.credito),
        ],
      ],
      { tamano: 9 },
    );
    tabla(
      [
        { titulo: 'Huella de la foto', ancho: 0.28 },
        { titulo: d.totales.hash !== '' ? d.totales.hash : 'Sin huella registrada', ancho: 0.72 },
      ],
      [],
      { tamano: 7.5 },
    );

    titulo('Saldos por cuenta de la foto');
    if (!d.saldos.length) {
      parrafo('La foto vigente no tiene saldos por cuenta registrados.');
    } else {
      tabla(
        [
          { titulo: 'Cuenta', ancho: 0.14 },
          { titulo: 'Nombre', ancho: 0.38 },
          { titulo: 'Débito', ancho: 0.19, derecha: true },
          { titulo: 'Crédito', ancho: 0.19, derecha: true },
          { titulo: 'Mov.', ancho: 0.1, derecha: true },
        ],
        d.saldos.map((s) => [
          s.cuenta,
          s.nombre,
          monedaActa(s.debito),
          monedaActa(s.credito),
          entero(s.movimientos),
        ]),
        {
          total: [
            '',
            'Total',
            monedaActa(d.totalSaldos.debito),
            monedaActa(d.totalSaldos.credito),
            entero(d.totalSaldos.movimientos),
          ],
        },
      );
    }

    // Avisos de la revisión: resumen y primeras filas; el detalle completo va en el anexo
    if (d.alertas !== null) {
      titulo('Avisos del cierre');
      if (!d.alertas.length) parrafo('El cierre no tuvo avisos.');
      for (const a of d.alertas) {
        parrafo(`${a.titulo}: ${entero(a.cantidad)}`, 9, TEXTO, true);
        y -= mm(1.5);
        parrafo(a.descripcion, 7.5, GRIS);
        const claves = Object.keys(a.columnas);
        const fraccion = 1 / Math.max(1, claves.length);
        tabla(
          claves.map((k) => ({
            titulo: a.columnas[k] ?? k,
            ancho: fraccion,
            derecha: ['saldo', 'total', 'cantidad'].includes(k),
          })),
          a.filas.slice(0, FILAS_AVISO).map((f) =>
            claves.map((k) => {
              const v = f[k];
              const texto = textoCelda(v);
              if (k === 'saldo' || k === 'total') return monedaActa(texto || 0);
              if (k === 'cantidad') return phpNumberFormat(Number(texto || 0), 2, ',', '.');
              return texto;
            }),
          ),
          { tamano: 7.5 },
        );
        if (a.cantidad > FILAS_AVISO) {
          parrafo(
            `Se muestran ${FILAS_AVISO} de ${entero(a.cantidad)}. El detalle completo está en el anexo de Excel.`,
            7.5,
            GRIS,
          );
        }
      }
    }
    parrafo(
      'Los saldos por cuenta auxiliar y por tercero, los consecutivos por tipo de documento y el detalle de los avisos están en el anexo de Excel del acta.',
      7.5,
      GRIS,
    );

    titulo('Historial del periodo');
    if (!d.historial.length) {
      parrafo('No hay movimientos en el historial.');
    } else {
      tabla(
        [
          { titulo: 'Fecha', ancho: 0.15 },
          { titulo: 'Acción', ancho: 0.17 },
          { titulo: 'Usuario', ancho: 0.16 },
          { titulo: 'Documento', ancho: 0.14 },
          { titulo: 'Detalle', ancho: 0.38 },
        ],
        d.historial.map((h) => [h.fecha, h.accion, h.usuario, h.documento || '—', h.detalle]),
      );
    }

    y += mm(4);
    parrafo(
      'Documento generado automáticamente por el sistema contable. La huella de la foto permite comprobar que los movimientos del periodo no cambiaron después del cierre.',
      7.5,
      GRIS,
    );

    // Pie: número de página en todas
    const rango = pdf.bufferedPageRange();
    for (let i = 0; i < rango.count; i++) {
      pdf.switchToPage(rango.start + i);
      // Sin margen inferior: escribir en el pie no debe abrir otra página
      pdf.page.margins.bottom = 0;
      pdf
        .font('Helvetica')
        .fontSize(7.5)
        .fillColor(GRIS)
        .text(`${i + 1}/${rango.count}`, izq, pdf.page.height - mm(12), {
          width: ancho,
          align: 'right',
          lineBreak: false,
        });
    }
    pdf.end();
  });
}
