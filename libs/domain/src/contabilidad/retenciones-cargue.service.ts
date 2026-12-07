import { BadRequestException, Injectable } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { crearXlsx, Decimal, formatearFechaHora, Reloj, type ValorXlsx } from '@erp/shared';
import { dosDecimales } from './notas-contables.reglas.js';
import {
  fechaArchivo,
  filasCertificados,
  leerFilasArchivo,
  nitBase,
  normalizar,
  numeroArchivo,
  PLANTILLA_CERTIFICADOS,
  textoCelda,
  tipoArchivo,
} from './retenciones-archivos.reglas.js';
import type { TipoRetencion } from './retenciones-recibidas.reglas.js';
import {
  type DatosCertificado,
  RetencionesRecibidasRepositorio,
} from './retenciones-recibidas.repositorio.js';

/** Serializa los cargues: la revisión de repetidos y la inserción van juntas. */
const CANDADO = 'retenciones-certificados-cargue';

type ArchivoSubido = { originalname: string; buffer: Buffer; size: number };

export interface FilaCargue {
  fila: number;
  nit: string;
  tercero: string;
  tipo: TipoRetencion | '';
  municipio: string;
  idCiudad: number;
  fechaDesde: string;
  fechaHasta: string;
  base: string;
  valor: string;
  numero: string;
  estado: 'ok' | 'error' | 'duplicado';
  mensaje: string;
}

export interface ResultadoCargue {
  filas: FilaCargue[];
  ok: number;
  error: number;
  duplicado: number;
  guardados: number;
}

interface Preparada extends FilaCargue {
  datos: DatosCertificado | null;
}

/**
 * Cargue de certificados de retención desde Excel o CSV (postCertificadosExcel de integros): sin
 * confirmar devuelve la vista previa (cada fila con su estado); al confirmar guarda las filas sin
 * error que no estén repetidas, todas en una transacción.
 *
 * Corrige integros: montos exactos; una base escrita que no es un número o negativa, o una fecha
 * de expedición o de recibido mal escrita, son error (integros las guardaba en cero o vacías); al
 * guardar se vuelven a revisar los repetidos bajo candado (dos cargues del mismo archivo a la vez
 * duplicaban los certificados).
 */
@Injectable()
export class RetencionesCargueService {
  constructor(
    private readonly repositorio: RetencionesRecibidasRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  /** Plantilla con los encabezados que reconoce el cargue y tres filas de ejemplo. */
  plantilla(): Buffer {
    const ejemplo: Array<Array<string | number>> = [
      [
        '900123456',
        'Renta',
        '',
        '2026-01-01',
        '2026-12-31',
        10000000,
        250000,
        'CR-001',
        '2027-03-15',
        '2027-03-20',
        '',
      ],
      ['900123456', 'ReteIVA', '', '2026-01-01', '2026-02-28', 1900000, 285000, '', '', '', ''],
      [
        '800987654',
        'ReteICA',
        'Medellín (Antioquia)',
        '2026-01-01',
        '2026-12-31',
        10000000,
        70000,
        '',
        '',
        '',
        '',
      ],
    ];
    return crearXlsx([
      {
        nombre: 'Certificados',
        anchos: PLANTILLA_CERTIFICADOS.map(() => 18),
        fijarFila: 1,
        filas: [
          { celdas: PLANTILLA_CERTIFICADOS.map((t) => ({ v: t, estilo: 'encabezado' as const })) },
          ...ejemplo.map((f) => ({
            celdas: f.map((v) => ({
              v,
              ...(typeof v === 'number' ? { estilo: 'moneda' as const } : {}),
            })),
          })),
        ],
      },
    ]);
  }

  /** ciudadPorTexto: código DANE o nombre ("Medellín" o "Barbosa (Antioquia)"). */
  private async ciudad(
    texto: string,
    cache: Map<string, number | 'no' | 'varios'>,
  ): Promise<number | 'no' | 'varios'> {
    if (texto === '') return 0;
    const guardada = cache.get(texto);
    if (guardada !== undefined) return guardada;
    let r: number | 'no' | 'varios';
    if (/^\d{4,5}$/.test(texto)) {
      r = (await this.repositorio.ciudadPorCodigo(texto)) ?? 'no';
    } else {
      const m = /^(.*)\((.*)\)\s*$/.exec(texto);
      const nombre = (m ? (m[1] ?? '') : texto).trim();
      const depto = m ? normalizar(m[2]) : '';
      const n = normalizar(nombre);
      const candidatos = (await this.repositorio.ciudadesPorPrefijo(nombre.slice(0, 3))).filter(
        (c) => normalizar(c.ciudad) === n && (depto === '' || normalizar(c.depto) === depto),
      );
      r =
        candidatos.length === 1
          ? (candidatos[0]?.id ?? 'no')
          : candidatos.length > 1
            ? 'varios'
            : 'no';
    }
    cache.set(texto, r);
    return r;
  }

  private async preparar(crudas: ValorXlsx[][]): Promise<Preparada[]> {
    let filas: ReturnType<typeof filasCertificados>;
    try {
      filas = filasCertificados(crudas);
    } catch (e) {
      throw new BadRequestException({ error: (e as Error).message });
    }
    const terceros = new Map<string, { id: number; nombre: string } | null>();
    const ciudades = new Map<string, number | 'no' | 'varios'>();
    const salida: Preparada[] = [];
    for (const { fila, campos } of filas) {
      const errores: string[] = [];
      const nit = textoCelda(campos.nit);
      const base = nitBase(campos.nit);
      let ter = terceros.get(base);
      if (ter === undefined) {
        ter = base === '' ? null : await this.repositorio.terceroPorNit(base);
        terceros.set(base, ter);
      }
      if (!ter) errores.push('NIT sin tercero');
      const tipo = tipoArchivo(campos.tipo);
      if (tipo === '') errores.push('tipo no válido (renta, IVA o ICA)');
      const textoMunicipio = textoCelda(campos.municipio);
      let idCiudad = 0;
      if (tipo === 'ica') {
        const c = await this.ciudad(textoMunicipio, ciudades);
        if (c === 'no') errores.push('municipio no encontrado');
        else if (c === 'varios') {
          errores.push('hay varios municipios con ese nombre: escriba "Municipio (Departamento)"');
        } else idCiudad = c;
      }
      const desde = fechaArchivo(campos.desde);
      const hasta = fechaArchivo(campos.hasta);
      if (desde === '' || hasta === '' || desde > hasta) {
        errores.push('periodo (desde / hasta) no válido');
      }
      const valorLeido = numeroArchivo(campos.valor);
      const valor = valorLeido ? valorLeido.redondear(2) : null;
      if (!valor || !valor.mayorQue(Decimal.CERO)) {
        errores.push('valor retenido debe ser mayor que cero');
      }
      const textoBase = textoCelda(campos.base);
      const baseLeida = numeroArchivo(campos.base);
      if (textoBase !== '' && (!baseLeida || Decimal.CERO.mayorQue(baseLeida))) {
        errores.push('base no válida');
      }
      const baseFinal =
        baseLeida && !Decimal.CERO.mayorQue(baseLeida) ? baseLeida.redondear(2) : Decimal.CERO;
      const fechaOpcional = (v: ValorXlsx | undefined, que: string): string | null => {
        if (textoCelda(v) === '') return null;
        const f = fechaArchivo(v);
        if (f === '') errores.push(`fecha de ${que} no válida`);
        return f || null;
      };
      const expedicion = fechaOpcional(campos.expedicion, 'expedición');
      const recibido = fechaOpcional(campos.recibido, 'recibido');
      const numero = textoCelda(campos.numero).slice(0, 64);
      const nota = textoCelda(campos.nota).slice(0, 5000);
      const ok = errores.length === 0 && ter !== null && tipo !== '' && valor !== null;
      salida.push({
        fila,
        nit,
        tercero: ter?.nombre ?? '',
        tipo,
        municipio: idCiudad > 0 ? '' : textoMunicipio,
        idCiudad,
        fechaDesde: desde,
        fechaHasta: hasta,
        base: dosDecimales(baseFinal),
        valor: valor ? dosDecimales(valor) : '0.00',
        numero,
        estado: ok ? 'ok' : 'error',
        mensaje: errores.join('; '),
        datos:
          ok && ter && valor
            ? {
                idTercero: ter.id,
                tipo,
                idCiudad: idCiudad > 0 ? idCiudad : null,
                fechaDesde: desde,
                fechaHasta: hasta,
                base: dosDecimales(baseFinal),
                valor: dosDecimales(valor),
                numero: numero || null,
                fechaExpedicion: expedicion,
                fechaRecibido: recibido,
                nota: nota || null,
              }
            : null,
      });
    }
    const nombres = await this.repositorio.ciudades(salida.map((f) => f.idCiudad));
    for (const f of salida) if (f.idCiudad > 0) f.municipio = nombres.get(f.idCiudad) ?? '';
    return salida;
  }

  /** Marca repetidas las filas ya registradas o que se repiten en el archivo. */
  private async marcarRepetidas(
    filas: Preparada[],
    entidad: number,
    ej?: Parameters<RetencionesRecibidasRepositorio['certificadoRepetido']>[2],
  ): Promise<void> {
    const vistos = new Set<string>();
    for (const f of filas) {
      if (f.estado === 'error' || !f.datos) continue;
      const c = {
        idTercero: f.datos.idTercero,
        tipo: f.datos.tipo,
        idCiudad: f.idCiudad,
        fechaDesde: f.fechaDesde,
        fechaHasta: f.fechaHasta,
        numero: f.numero,
      };
      const k = `${c.idTercero}|${c.tipo}|${c.idCiudad}|${c.fechaDesde}|${c.fechaHasta}|${c.numero}`;
      if (vistos.has(k)) {
        f.estado = 'duplicado';
        f.mensaje = 'repetido en el archivo';
      } else if (await this.repositorio.certificadoRepetido(entidad, c, ej)) {
        f.estado = 'duplicado';
        f.mensaje = 'ya está registrado';
      } else {
        f.estado = 'ok';
        f.mensaje = '';
      }
      vistos.add(k);
    }
  }

  async cargar(
    actor: UsuarioAutenticado,
    archivo: ArchivoSubido | undefined,
    confirmar: boolean,
  ): Promise<ResultadoCargue> {
    if (!archivo || archivo.size === 0) {
      throw new BadRequestException({ error: 'Elija el archivo con los certificados.' });
    }
    let crudas: ValorXlsx[][];
    try {
      const nombre = Buffer.from(archivo.originalname, 'latin1').toString('utf8');
      crudas = leerFilasArchivo(archivo.buffer, nombre);
    } catch (e) {
      throw new BadRequestException({ error: (e as Error).message });
    }
    const filas = await this.preparar(crudas);
    const e = actor.entity;
    let guardados = 0;
    if (!confirmar) {
      await this.marcarRepetidas(filas, e);
    } else {
      const ahora = formatearFechaHora(this.reloj.ahora());
      guardados = await this.transacciones.ejecutarConBloqueo(CANDADO, async (tx) => {
        await this.marcarRepetidas(filas, e, tx);
        let n = 0;
        for (const f of filas) {
          if (f.estado !== 'ok' || !f.datos) continue;
          await this.repositorio.insertarCertificado(tx, e, f.datos, actor.id, ahora, 'excel');
          n++;
        }
        return n;
      });
    }
    const cuenta = (estado: FilaCargue['estado']) =>
      filas.filter((f) => f.estado === estado).length;
    return {
      filas: filas.map(({ datos: _d, ...f }) => f),
      ok: cuenta('ok'),
      error: cuenta('error'),
      duplicado: cuenta('duplicado'),
      guardados,
    };
  }
}
