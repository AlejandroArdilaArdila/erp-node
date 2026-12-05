import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DirectorioUsuariosService } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { crearXlsx, Decimal, type FilaXlsx, formatearFechaHora, Reloj } from '@erp/shared';
import { dibujarActaCierre } from './acta-cierre-pdf.js';
import {
  type BloqueoGestion,
  BloqueosPeriodosRepositorio,
  type FilaBloqueo,
} from './bloqueos-periodos.repositorio.js';
import {
  accionLegible,
  describirBloqueo,
  docTypesDeGrupos,
  fechaHoraCorta,
  GRUPOS_BLOQUEO,
  type GrupoBloqueo,
  type Hallazgo,
  horaBaseALocal,
  mayusculaInicial,
  nombreTipo,
  type Revision,
  textoCelda,
} from './bloqueos-periodos.reglas.js';
import { type BloqueoAnexo, InformesCierreRepositorio } from './informes-cierre.repositorio.js';

const ENTIDAD = 1;
const ESTADOS = ['Reabierto', 'Bloqueado', 'Programado', 'Programación cancelada'];
/** Columnas de los avisos con valores en pesos. */
const DINERO = new Set(['saldo', 'total', 'debito', 'credito', 'diferencia']);

export interface ArchivoGenerado {
  nombre: string;
  tipo: string;
  contenido: Buffer;
}

/** Revisión guardada con el bloqueo (integrosPeriodoRevisionGuardada), o null. */
export function revisionGuardada(json: string | null): Revision | null {
  if (!json) return null;
  try {
    const datos = JSON.parse(json) as { revision?: Revision };
    return datos && typeof datos === 'object' && datos.revision ? datos.revision : null;
  } catch {
    return null;
  }
}

/** Suma exacta de importes en texto. */
const sumar = (valores: string[]) =>
  valores.reduce((t, v) => t.sumar(Decimal.desdeTexto(v)), Decimal.CERO).toString();

/** Parte del nombre del archivo: el periodo o el año del periodo 13. */
const sufijo = (b: { modo: string; desde: string; hasta: string }) =>
  b.modo === 'periodo13' ? `periodo13_${b.hasta.slice(0, 4)}` : `${b.desde}_${b.hasta}`;

/**
 * Acta de cierre en PDF y su anexo en Excel (integrosPeriodoGenerarActaPDF y
 * custom/integros/lib/periodo_bloqueo_acta_anexo.lib.php). Los movimientos del periodo salen de
 * la foto vigente (no cambian aunque luego se reabra); el saldo anterior del anexo, del libro.
 *
 * Corrige integros: el acta mostraba la fecha de bloqueo, de reapertura y del historial con el
 * reloj de la base (UTC, 5 horas adelante); ahora en hora local.
 */
@Injectable()
export class ActaCierreService {
  constructor(
    private readonly repositorio: InformesCierreRepositorio,
    private readonly bloqueos: BloqueosPeriodosRepositorio,
    private readonly directorio: DirectorioUsuariosService,
    private readonly constantes: ConstantesService,
    private readonly reloj: Reloj,
  ) {}

  private async empresa(): Promise<{ nombre: string; nit: string }> {
    const v = await this.constantes.valores(['MAIN_INFO_SOCIETE_NOM', 'MAIN_INFO_SIREN']);
    return {
      nombre: (v.get('MAIN_INFO_SOCIETE_NOM') ?? '').trim() || 'Empresa',
      nit: (v.get('MAIN_INFO_SIREN') ?? '').trim(),
    };
  }

  private async cargar(id: number, error: string): Promise<{ g: BloqueoGestion; f: FilaBloqueo }> {
    const [g, [f]] = await Promise.all([
      this.bloqueos.cargar(id, ENTIDAD),
      this.bloqueos.bloqueos(ENTIDAD, id),
    ]);
    if (!g || !f) throw new NotFoundException({ error });
    return { g, f };
  }

  /** Nombre y apellido, o el login (nombreUsuario del acta); '—' sin usuario. */
  private async nombres(ids: number[]): Promise<(id: number | null) => string> {
    const usuarios = await this.directorio.nombresPorIds(ids.filter((id) => id > 0));
    return (id) => {
      if (id === 0) return 'Cierre automático';
      const u = id ? usuarios.get(id) : undefined;
      return u ? `${u.nombre ?? ''} ${u.apellido ?? ''}`.trim() || u.login : '—';
    };
  }

  /** integrosPeriodoGenerarActaPDF. */
  async acta(id: number): Promise<ArchivoGenerado> {
    const { g, f } = await this.cargar(
      id,
      'No encontramos ese periodo bloqueado. Actualiza la lista e inténtalo de nuevo.',
    );
    const [empresa, foto, saldos, bitacora, json, { desfase }] = await Promise.all([
      this.empresa(),
      g.fotoVigente ? this.repositorio.totalesFoto(g.fotoVigente) : Promise.resolve(null),
      g.fotoVigente ? this.repositorio.saldosActa(g.fotoVigente, ENTIDAD) : Promise.resolve([]),
      this.bloqueos.bitacora(id),
      this.repositorio.revisionJson(id),
      this.bloqueos.relojBase(),
    ]);
    const historial = [...bitacora].reverse();
    const nombre = await this.nombres([
      f.idUsuarioBloqueo,
      f.idUsuarioReapertura ?? 0,
      ...historial.flatMap((h) => (h.idUsuario ? [h.idUsuario] : [])),
    ]);
    const fecha = (texto: string | null) =>
      texto ? fechaHoraCorta(horaBaseALocal(texto, desfase)) : '—';
    const etiquetas = g.grupos.map((c) => GRUPOS_BLOQUEO[c as GrupoBloqueo]?.etiqueta ?? c);
    const alcance =
      g.modo === 'periodo13'
        ? 'Asiento de cierre anual'
        : g.alcance === 'grupos' && etiquetas.length
          ? etiquetas.join(', ')
          : 'Libro completo';
    const periodo = describirBloqueo(g);
    const datos: Array<[string, string]> = [
      ['Periodo', periodo],
      ['Alcance', alcance],
      ['Motivo', f.motivo],
      ['Bloqueado por', nombre(f.idUsuarioBloqueo)],
      ['Fecha de bloqueo', fecha(f.fechaBloqueo)],
      ['Estado actual', ESTADOS[f.estado] ?? ''],
    ];
    if (f.estado === 0) {
      datos.push(
        ['Reabierto por', nombre(f.idUsuarioReapertura)],
        ['Fecha de reapertura', fecha(f.fechaReapertura)],
        ['Motivo de reapertura', f.motivoReapertura ?? ''],
        ['Se vuelve a bloquear', f.reaperturaVence ? fecha(f.reaperturaVence) : 'Sin vencimiento'],
      );
    }
    const revision = revisionGuardada(json);
    const contenido = await dibujarActaCierre({
      empresa: empresa.nombre,
      nit: empresa.nit,
      generada: fechaHoraCorta(formatearFechaHora(this.reloj.ahora())),
      periodo13: g.modo === 'periodo13',
      periodo,
      datos,
      totales: foto
        ? foto
        : {
            movimientos: f.movimientos,
            documentos: f.documentos,
            debito: f.totalDebito,
            credito: f.totalCredito,
            hash: f.huella,
          },
      saldos,
      totalSaldos: {
        debito: sumar(saldos.map((s) => s.debito)),
        credito: sumar(saldos.map((s) => s.credito)),
        movimientos: saldos.reduce((t, s) => t + s.movimientos, 0),
      },
      alertas: revision ? revision.alertas : null,
      historial: historial.map((h) => ({
        fecha: fecha(h.fecha),
        accion: accionLegible(h.accion),
        usuario: h.idUsuario ? nombre(h.idUsuario) : '',
        documento: h.documento,
        detalle: h.detalle,
      })),
    });
    return { nombre: `Acta_cierre_${sufijo(g)}.pdf`, tipo: 'application/pdf', contenido };
  }

  /** integrosPeriodoGenerarAnexoActa: saldos por cuenta y por tercero, consecutivos y avisos. */
  async anexo(id: number): Promise<ArchivoGenerado> {
    const { g } = await this.cargar(id, 'No se encontró ese bloqueo.');
    if (!g.fotoVigente) {
      throw new BadRequestException({
        error:
          'Este bloqueo todavía no tiene foto: el anexo se genera cuando el periodo queda cerrado.',
      });
    }
    const b: BloqueoAnexo = {
      entidad: g.entidad,
      desde: g.desde,
      hasta: g.hasta,
      periodo13: g.modo === 'periodo13',
      docTypes: g.alcance === 'grupos' ? docTypesDeGrupos(g.grupos) : null,
      idFoto: g.fotoVigente,
    };
    const [empresa, porCuenta, porTercero, nombresLibro, consecutivos, json] = await Promise.all([
      this.empresa(),
      this.repositorio.saldosAnexoCuenta(b),
      this.repositorio.saldosAnexoTercero(b),
      this.repositorio.nombresCuentaLibro(b),
      this.repositorio.consecutivos(g.fotoVigente),
      this.repositorio.revisionJson(id),
    ]);
    const periodo = describirBloqueo(g);
    const encabezado = (texto: string, columnas: number): FilaXlsx[] => [
      { celdas: [{ v: empresa.nombre, estilo: 'titulo' }], alto: 22, combinarHasta: columnas - 1 },
      {
        celdas: [{ v: `${texto} — ${periodo}`, estilo: 'subtitulo' }],
        combinarHasta: columnas - 1,
      },
      { celdas: [] },
    ];
    const titulos = (nombres: string[]): FilaXlsx => ({
      celdas: nombres.map((v) => ({ v, estilo: 'encabezado' as const })),
      alto: 28,
    });
    const num = (v: string) => Number(v);
    const final = (s: { anterior: string; debito: string; credito: string }) =>
      Decimal.desdeTexto(s.anterior)
        .sumar(Decimal.desdeTexto(s.debito))
        .restar(Decimal.desdeTexto(s.credito))
        .toString();

    // 1. Saldos por cuenta auxiliar
    const total = { anterior: '0', debito: '0', credito: '0', final: '0' };
    const hoja1: FilaXlsx[] = [
      ...encabezado('Saldos por cuenta auxiliar', 6),
      titulos([
        'Cuenta',
        'Nombre',
        'Saldo anterior',
        'Débitos del periodo',
        'Créditos del periodo',
        'Saldo final',
      ]),
    ];
    for (const s of porCuenta) {
      const fin = final(s);
      hoja1.push({
        celdas: [
          { v: s.cuenta },
          { v: s.nombre },
          { v: num(s.anterior), estilo: 'moneda' },
          { v: num(s.debito), estilo: 'moneda' },
          { v: num(s.credito), estilo: 'moneda' },
          { v: num(fin), estilo: 'moneda' },
        ],
      });
      total.anterior = sumar([total.anterior, s.anterior]);
      total.debito = sumar([total.debito, s.debito]);
      total.credito = sumar([total.credito, s.credito]);
      total.final = sumar([total.final, fin]);
    }
    hoja1.push({
      celdas: [
        { v: 'Total', estilo: 'negrita' },
        { v: '', estilo: 'negrita' },
        ...[total.anterior, total.debito, total.credito, total.final].map((v) => ({
          v: num(v),
          estilo: 'negritaMoneda' as const,
        })),
      ],
    });

    // 2. Saldos por cuenta y tercero
    const hoja2: FilaXlsx[] = [
      ...encabezado('Saldos por cuenta y tercero', 8),
      titulos([
        'Cuenta',
        'Nombre de la cuenta',
        'NIT / documento',
        'Tercero',
        'Saldo anterior',
        'Débitos del periodo',
        'Créditos del periodo',
        'Saldo final',
      ]),
      ...porTercero.map((s) => ({
        celdas: [
          { v: s.cuenta },
          { v: s.nombre || (nombresLibro.get(s.cuenta) ?? '') },
          { v: s.nit },
          {
            v: s.tercero || (s.idTercero ? `Tercero #${s.idTercero}` : 'Sin tercero'),
          },
          { v: num(s.anterior), estilo: 'moneda' as const },
          { v: num(s.debito), estilo: 'moneda' as const },
          { v: num(s.credito), estilo: 'moneda' as const },
          { v: num(final(s)), estilo: 'moneda' as const },
        ],
      })),
    ];

    // 3. Consecutivos
    const hoja3: FilaXlsx[] = [
      ...encabezado('Documentos contabilizados por tipo', 6),
      titulos(['Tipo de documento', 'Cantidad', 'Primero', 'Último', 'Débito', 'Crédito']),
      ...consecutivos.map((c) => ({
        celdas: [
          { v: mayusculaInicial(nombreTipo(c.docType)) },
          { v: c.cantidad, estilo: 'derecha' as const },
          { v: c.primero },
          { v: c.ultimo },
          { v: num(c.debito), estilo: 'moneda' as const },
          { v: num(c.credito), estilo: 'moneda' as const },
        ],
      })),
    ];

    // 4. Avisos de la revisión del cierre
    const revision = revisionGuardada(json);
    const hoja4: FilaXlsx[] = [...encabezado('Avisos de la revisión del cierre', 5)];
    if (!revision) {
      hoja4.push({
        celdas: [
          {
            v: 'Este cierre no tiene revisión guardada (se hizo antes de que existiera la revisión).',
          },
        ],
      });
    } else if (!revision.alertas.length) {
      hoja4.push({ celdas: [{ v: 'El cierre no tuvo avisos.' }] });
    }
    for (const h of revision?.alertas ?? []) hoja4.push(...filasAviso(h));

    const contenido = crearXlsx([
      { nombre: 'Saldos por cuenta', anchos: [16, 44, 20, 20, 20, 20], fijarFila: 5, filas: hoja1 },
      {
        nombre: 'Saldos por tercero',
        anchos: [16, 36, 16, 40, 20, 20, 20, 20],
        fijarFila: 5,
        filas: hoja2,
      },
      { nombre: 'Consecutivos', anchos: [30, 14, 26, 26, 20, 20], fijarFila: 5, filas: hoja3 },
      { nombre: 'Avisos del cierre', anchos: [34, 22, 40, 22, 22], filas: hoja4 },
    ]);
    return {
      nombre: `Anexo_acta_cierre_${sufijo(g)}.xlsx`,
      tipo: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      contenido,
    };
  }
}

/** Un aviso en la hoja 4: título con la cantidad, encabezado, filas y el corte. */
function filasAviso(h: Hallazgo): FilaXlsx[] {
  const claves = Object.keys(h.columnas);
  const filas: FilaXlsx[] = [
    { celdas: [{ v: `${h.titulo} (${h.cantidad})`, estilo: 'negrita' }] },
    { celdas: claves.map((k) => ({ v: h.columnas[k] ?? k, estilo: 'encabezado' as const })) },
  ];
  for (const f of h.filas) {
    filas.push({
      celdas: claves.map((k) => {
        const v = f[k];
        const texto = textoCelda(v);
        if (DINERO.has(k)) return { v: Number(texto) || 0, estilo: 'moneda' as const };
        if (k === 'cantidad') return { v: Number(texto) || 0, estilo: 'derecha' as const };
        return { v: texto };
      }),
    });
  }
  if (h.cantidad > h.filas.length) {
    filas.push({ celdas: [{ v: `Se muestran ${h.filas.length} de ${h.cantidad}.` }] });
  }
  filas.push({ celdas: [] });
  return filas;
}
