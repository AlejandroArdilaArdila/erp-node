import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConstantesService } from '@erp/domain/configuracion';
import { FacturasPosService } from '@erp/domain/facturacion';
import { ResumenCierreProductosService } from '@erp/domain/productos';
import { logoEmpresaPdf } from '@erp/dolibarr';
import { AppConfig, Decimal, esDiaValido, formatearFechaHora, Reloj } from '@erp/shared';
import { AperturasWebRepositorio } from './aperturas-web.repositorio.js';
import { type OpcionesPdfCierre, pdfCierreCaja, pdfInformeCierres } from './cierre-caja-pdf.js';
import {
  agruparPorDia,
  cierreInforme,
  type DatosCierrePdf,
  type DocumentoCierre,
  pendientesVerificados,
  reportePos,
  resumenGeneral,
  type ResumenesCierre,
  resumenesCierre,
  unirSesiones,
} from './cierre-caja-pdf.reglas.js';
import { itemsGuardados } from './cuadre-caja.reglas.js';
import { CuadreCajaRepositorio } from './cuadre-caja.repositorio.js';
import { InformeCierreService } from './informe-cierre.service.js';

/** Textos del cuerpo con su hoja y posición, para el comparador. */
export interface RegistroPdf {
  textos: string[];
  posiciones: Array<[number, number]>;
}
const conRegistro = (o: OpcionesPdfCierre, r?: RegistroPdf): OpcionesPdfCierre => ({
  ...o,
  registro: r?.textos,
  posiciones: r?.posiciones,
});

/** Filtros del informe de cierres de un rango. */
export interface FiltrosInformeCierres {
  desde?: string;
  hasta?: string;
  /** 'comprimido' (por defecto) o 'detallado'. */
  modo?: string;
  /** Solo estas sesiones (las de la lista filtrada); sin ids, todas las del rango. */
  ids?: unknown;
}

/** Un año de cajas como máximo, como la lista. */
const MAX_DIAS_INFORME = 366;
/** Sesiones que se leen a la vez. */
const LOTE = 6;
/** Sesiones de un informe como máximo. */
export const MAX_SESIONES_INFORME = 5000;

export interface PdfCierre {
  nombre: string;
  contenido: Buffer;
}

/** Número del informe (float de PHP) como decimal exacto en texto. */
const dec = (v: number | null | undefined) => Decimal.desdeValorPhp(v ?? 0).toString();

/**
 * PDF del cierre de caja (downloadPdfFilaDB y downloadPdfFilaAgrupadoDB de CierresApi en
 * integrospos, los botones de la lista de aperturas y cierres): por sesión, y por cajero y día
 * (agrupado en una hoja o detallado, una hoja por sesión). Los datos salen del ERP
 * (obtenerDatosCierreApertura) más el cuadre, los impuestos, los resúmenes por producto y lo que el
 * POS reportó sin sincronizar.
 *
 * No se porta el modo «comparar POS y ERP» (constante PDF_COMPARAR_POS_ERP, apagada en las
 * empresas): queda en docs/pendientes-equipo.md.
 */
@Injectable()
export class CierreCajaPdfService {
  constructor(
    private readonly informes: InformeCierreService,
    private readonly cuadres: CuadreCajaRepositorio,
    private readonly aperturas: AperturasWebRepositorio,
    private readonly facturas: FacturasPosService,
    private readonly productos: ResumenCierreProductosService,
    private readonly constantes: ConstantesService,
    private readonly config: AppConfig,
    private readonly reloj: Reloj,
  ) {}

  /** PDF de una sesión (cierre_db_<id>.pdf). `registro`: textos del cuerpo (comparador). */
  async sesion(id: number, registro?: RegistroPdf): Promise<PdfCierre> {
    const cfg = await this.configuracion();
    const datos = await this.datosSesion(id, cfg.categoria);
    if (!datos) throw new NotFoundException({ error: 'Cierre no encontrado' });
    return {
      nombre: `cierre_db_${id}.pdf`,
      contenido: await pdfCierreCaja([datos], datos.usuario, conRegistro(cfg.opciones, registro)),
    };
  }

  /**
   * PDF de las sesiones de un cajero abiertas en un día: «agrupado» en una sola hoja o
   * «detallado» (por defecto), una hoja por sesión.
   */
  async dia(
    idUsuario: number,
    dia: string,
    modo: string | undefined,
    registro?: RegistroPdf,
  ): Promise<PdfCierre> {
    if (!Number.isSafeInteger(idUsuario) || idUsuario <= 0 || !esDiaValido(dia)) {
      throw new BadRequestException({ error: 'Indique el cajero y el día.' });
    }
    const cfg = await this.configuracion();
    const ids = await this.aperturas.sesionesDelDia(idUsuario, dia);
    const sesiones: DatosCierrePdf[] = [];
    for (const id of ids) {
      const d = await this.datosSesion(id, cfg.categoria);
      if (d) sesiones.push(d);
    }
    if (sesiones.length === 0) {
      throw new NotFoundException({ error: 'No se encontraron sesiones para esa fecha' });
    }
    const nombre = `cierre_db_dia_${idUsuario}_${dia}.pdf`;
    if (modo === 'agrupado') {
      const unida = unirSesiones(sesiones, await this.resumenes(ids, cfg.categoria));
      return {
        nombre,
        contenido: await pdfCierreCaja([unida], unida.usuario, conRegistro(cfg.opciones, registro)),
      };
    }
    return {
      nombre,
      contenido: await pdfCierreCaja(
        sesiones,
        'Cierres de caja',
        conRegistro(cfg.opciones, registro),
      ),
    };
  }

  /**
   * Informe de cierres de un rango (downloadPdf de CierresApi, el botón «Informe» de la lista):
   * resumen general de ventas y, «comprimido», un bloque por cajero y día; «detallado», una hoja
   * por sesión. Corrige integros: el detallado arma cada hoja con los datos del ERP, igual que el
   * PDF de la sesión (integros usaba lo que reportó el POS y pintaba otra cosa que el botón de la
   * fila), y las fechas van como parámetros.
   */
  async rango(f: FiltrosInformeCierres, registro?: RegistroPdf): Promise<PdfCierre> {
    const desde = f.desde ?? '';
    const hasta = f.hasta ?? '';
    if (!esDiaValido(desde) || !esDiaValido(hasta)) {
      throw new BadRequestException({ error: 'Fechas inválidas.' });
    }
    if (hasta < desde) {
      throw new BadRequestException({ error: 'La fecha final es anterior a la inicial.' });
    }
    const dias = (Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86_400_000;
    if (dias >= MAX_DIAS_INFORME) {
      throw new BadRequestException({ error: 'Elija un rango de hasta un año.' });
    }
    const modo = f.modo ?? 'comprimido';
    if (modo !== 'comprimido' && modo !== 'detallado') {
      throw new BadRequestException({ error: 'Modo inválido.' });
    }
    let filtro: number[] | null = null;
    if (f.ids !== undefined && f.ids !== null) {
      if (
        !Array.isArray(f.ids) ||
        f.ids.length > MAX_SESIONES_INFORME ||
        !f.ids.every((x) => Number.isSafeInteger(x) && (x as number) > 0)
      ) {
        throw new BadRequestException({ error: 'Sesiones inválidas.' });
      }
      filtro = [...new Set(f.ids as number[])];
    }
    const ids = await this.aperturas.sesionesDelRango(desde, hasta, filtro);
    if (ids.length > MAX_SESIONES_INFORME) {
      throw new BadRequestException({
        error: `El informe admite hasta ${MAX_SESIONES_INFORME} sesiones: elija un rango menor.`,
      });
    }
    const cfg = await this.configuracion();
    const sesiones: Array<{ id: number; datos: DatosCierrePdf }> = [];
    for (let i = 0; i < ids.length; i += LOTE) {
      const lote = ids.slice(i, i + LOTE);
      const datos = await Promise.all(lote.map((id) => this.datosSesion(id, cfg.categoria)));
      lote.forEach((id, n) => {
        const d = datos[n];
        if (d) sesiones.push({ id, datos: d });
      });
    }
    if (sesiones.length === 0) {
      throw new NotFoundException({ error: 'No hay cierres en ese rango.' });
    }
    const bloques = sesiones.map((s) => cierreInforme(s.id, s.datos));
    const resumen = resumenGeneral(
      bloques,
      await this.resumenes(
        sesiones.map((s) => s.id),
        cfg.categoria,
      ),
    );
    const opciones = conRegistro(cfg.opciones, registro);
    if (modo === 'detallado') {
      return {
        nombre: `cierres_detallado_${desde}_${hasta}.pdf`,
        contenido: await pdfInformeCierres(
          resumen,
          { modo, sesiones: sesiones.map((s) => s.datos) },
          opciones,
        ),
      };
    }
    const cierres = agruparPorDia(bloques);
    for (const c of cierres) {
      if (c.ids.length > 1) c.resumenes = await this.resumenes(c.ids, cfg.categoria);
    }
    return {
      nombre: `informe_cierres_${desde}_${hasta}.pdf`,
      contenido: await pdfInformeCierres(resumen, { modo, cierres }, opciones),
    };
  }

  private async configuracion() {
    const v = await this.constantes.valores([
      'MAIN_INFO_SOCIETE_NOM',
      'MAIN_INFO_SOCIETE_LOGO',
      'SUCURSALES',
      'CATEGORIA_INFORME_CIERRE',
    ]);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const activa = (k: string) => {
      const x = v.get(k) ?? '';
      return x !== '' && x !== '0';
    };
    return {
      // max(0, (int) CATEGORIA_INFORME_CIERRE)
      categoria: Math.max(0, Number.parseInt(v.get('CATEGORIA_INFORME_CIERRE') ?? '0', 10) || 0),
      opciones: {
        empresa: v.get('MAIN_INFO_SOCIETE_NOM') ?? '',
        // Header de PDFexport: el logo grande (logos/<MAIN_INFO_SOCIETE_LOGO>).
        logo: await logoEmpresaPdf(
          this.config.dolibarrDocumentsRoot,
          v.get('MAIN_INFO_SOCIETE_LOGO') ?? '',
          null,
        ),
        sucursales: activa('SUCURSALES'),
        // date('d/m/Y H:i'), en hora local (integros la daba en UTC).
        generado: `${ahora.slice(8, 10)}/${ahora.slice(5, 7)}/${ahora.slice(0, 4)} ${ahora.slice(11, 16)}`,
      },
    };
  }

  /** Datos del PDF de una sesión, o null si no existe. */
  private async datosSesion(id: number, categoria: number): Promise<DatosCierrePdf | null> {
    const i = await this.informes.informe(id, { marcarEditados: true });
    if (!i) return null;
    const [sesion, cuentas, impuestos, resumenes] = await Promise.all([
      this.cuadres.sesion(id),
      this.facturas.todasLasCuentas(),
      this.facturas.impuestosDeAperturas([id]),
      this.resumenes([id], categoria),
    ]);

    // Cuadre por medio: el nombre de la cuenta (o el guardado), sumando repetidos.
    const nombres = new Map(cuentas.map((c) => [c.id, c.nombre]));
    const porMedio = new Map<string, Decimal>();
    for (const item of itemsGuardados(sesion?.cuadreJson ?? null)) {
      const nombre = nombres.get(item.id) ?? item.label;
      if (nombre === '') continue;
      porMedio.set(
        nombre,
        (porMedio.get(nombre) ?? Decimal.CERO).sumar(Decimal.desdeTexto(item.valor)),
      );
    }
    const cuadre =
      porMedio.size > 0
        ? [...porMedio].map(([k, v]) => [k, v.toString()] as [string, string])
        : null;
    const cerrado = sesion?.cerrado ?? false;

    const movimientos = i.entradasSalidas.map((m) => ({
      entrada: m.tipo === 1,
      monto: dec(m.monto),
      fecha: m.fecha_fmt,
      descripcion: m.descripcion,
      metodo: m.metodo_nombre,
    }));
    const reporte = reportePos(i.datos);
    const refs = [
      ...new Set([...reporte.facturas, ...reporte.notas].map((x) => x.refLocal)),
    ].filter((r) => r !== '');
    const enErp = await this.facturas.porRefLocal(refs);
    const documentos = (l: typeof i.facturasPos): DocumentoCierre[] =>
      l.map((f) => ({ ref: f.ref, fecha: f.fecha_fmt, total: dec(f.total_ttc), metodo: f.metodo }));

    return {
      usuario: i.usuario,
      fechaApertura: i.fecha_apertura,
      fechaCierre: i.fecha_cierre,
      dispositivoApertura: i.device_ape,
      dispositivoCierre: i.device_cierre,
      almacen: i.almacen,
      sucursal: i.sucursal,
      turno: i.turno,
      base: dec(i.base),
      totalVentas: dec(i.totalVentas),
      metodos: [...i.metodosPago].map(([k, v]) => [k, dec(v)]),
      entradas: dec(i.mEntradas),
      salidas: dec(i.mSalidas),
      facturasPos: documentos(i.facturasPos),
      facturasElec: documentos(i.facturasElec),
      facturasBorrador: documentos(i.facturasBorrador),
      devoluciones: documentos(i.devoluciones),
      totalPos: dec(i.totalPos),
      totalElec: dec(i.totalElec),
      totalBorrador: dec(i.totalBorrador),
      totalDev: dec(i.totalDev),
      contado: i.monto_contado_cajero === null ? null : dec(i.monto_contado_cajero),
      cuadre,
      cuadreCerrado: cerrado,
      cajaAbierta: i.estado === 1,
      sinCuadre: cuadre === null,
      cuadreSinCerrar: cuadre !== null && !cerrado,
      impuestos,
      resumenes,
      movimientos,
      pendientes: pendientesVerificados(reporte, enErp, movimientos),
      observacion: i.observacion,
    };
  }

  /** _calcularResumenesCierre de las sesiones (vacío si no hay externos ni categoría). */
  private async resumenes(ids: number[], categoria: number): Promise<ResumenesCierre> {
    const externos = await this.productos.externos();
    if (externos.size === 0 && categoria <= 0) return { externos: [], categorias: [] };
    const ventas = await this.facturas.ventasPorProductoDeAperturas(
      ids,
      categoria > 0 ? null : [...externos.keys()],
    );
    const categoriaDe =
      categoria > 0
        ? await this.productos.categoriaPrincipal(categoria, [
            ...new Set(ventas.map((v) => v.producto).filter((p) => p > 0 && !externos.has(p))),
          ])
        : null;
    return resumenesCierre(ventas, externos, categoriaDe);
  }
}
