import { BadRequestException, Injectable } from '@nestjs/common';
import { ConstantesService } from '@erp/domain/configuracion';
import { formatearFecha, phpNumberFormat, Reloj } from '@erp/shared';
import { InformesCierreRepositorio, type SaldoTop } from './informes-cierre.repositorio.js';
import {
  describirRango,
  diaCierreAutomatico,
  diasAvisoCierre,
  mayusculaInicial,
  maxHorasReapertura,
  nombreTipo,
  type Revision,
} from './bloqueos-periodos.reglas.js';
import { OperacionBloqueosService } from './operacion-bloqueos.service.js';
import { esMes, limitesMes, type ResumenTardios, TardiosService } from './tardios.service.js';

const ENTIDAD = 1;

export interface CasoSimulacion {
  titulo: string;
  documento: string;
  accion: string;
  resultado: 'rechazado' | 'permitido';
  mensaje: string;
  explicacion: string;
}

export interface Simulacion {
  mes: string;
  desde: string;
  hasta: string;
  periodo: string;
  yaCerrado: { estado: number; periodo: string } | null;
  totales: { movimientos: number; documentos: number; debito: string; credito: string };
  revision: Revision;
  casos: CasoSimulacion[];
  tardios: ResumenTardios;
  calendario: {
    autoActivo: boolean;
    dia: number;
    avisoDias: number;
    fechaAviso: string | null;
    fechaCierre: string;
    reaperturaMaxHoras: number;
    modoSinContabilizar: 'rechazar' | 'mover';
  };
  saldosTop: SaldoTop[];
}

/** '$ 1.234.567' (number_format sin decimales). */
const pesos = (v: string) => `$ ${phpNumberFormat(Number(v), 0, ',', '.')}`;
/** 'AAAA-MM-DD' → 'DD/MM/AAAA'. */
const dia = (f: string) => `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}`;
/** Fecha 'AAAA-MM-DD' corrida n días. */
function sumarDias(f: string, n: number): string {
  const [a, m, d] = f.split('-').map(Number);
  return new Date(Date.UTC(a ?? 0, (m ?? 1) - 1, (d ?? 1) + n)).toISOString().slice(0, 10);
}

/** integrosSimulacionMensaje: el texto que mostraría el sistema con ese mes cerrado. */
export function mensajeCerrado(periodo: string, accion: string): string {
  return `No se puede ${accion}: ${periodo} está cerrado por contabilidad. Si necesitas hacer el cambio, pide a contabilidad que reabra el periodo.`;
}

/**
 * Simulación del cierre de un mes (custom/integros/lib/periodo_bloqueo_simulacion.lib.php): con
 * los datos reales muestra qué quedaría congelado, si se puede cerrar o qué falta, y qué le
 * pasaría a documentos reales del mes después del cierre. SOLO LEE: no crea bloqueos, no toma
 * fotos, no escribe en la bitácora y no avisa a nadie.
 */
@Injectable()
export class SimulacionCierreService {
  constructor(
    private readonly repositorio: InformesCierreRepositorio,
    private readonly operacion: OperacionBloqueosService,
    private readonly tardios: TardiosService,
    private readonly constantes: ConstantesService,
    private readonly reloj: Reloj,
  ) {}

  /**
   * Corrige integros: aceptaba cualquier 'AAAA-MM' (también el mes 13, que mktime corría a enero
   * del año siguiente con el nombre de un periodo que no existe); ahora solo meses 01 a 12.
   */
  async simular(mes: string): Promise<Simulacion> {
    if (!esMes(mes)) throw new BadRequestException({ error: 'Elige el mes que quieres simular.' });
    const { desde, hasta } = limitesMes(mes);
    const periodo = describirRango(desde, hasta);
    const [vista, cubre, tardios, valores, saldosTop] = await Promise.all([
      this.operacion.previsualizar({ modo: 'mes', desde: mes, hasta: mes, alcance: 'todo' }),
      this.operacion.bloqueoQueCubre(desde, hasta),
      this.tardios.resumen(mes),
      this.constantes.valores([
        'INTEGROS_BLOQUEO_AUTO_ACTIVO',
        'INTEGROS_BLOQUEO_AUTO_DIA',
        'INTEGROS_BLOQUEO_AUTO_AVISO_DIAS',
        'INTEGROS_BLOQUEO_REAPERTURA_MAX_HORAS',
        'INTEGROS_BLOQUEO_SIN_CONTABILIZAR',
      ]),
      this.repositorio.saldosTop(ENTIDAD, desde, hasta),
    ]);
    const diaCierre = diaCierreAutomatico(valores.get('INTEGROS_BLOQUEO_AUTO_DIA'));
    const avisoDias = diasAvisoCierre(valores.get('INTEGROS_BLOQUEO_AUTO_AVISO_DIAS'));
    const maxHoras = maxHorasReapertura(valores.get('INTEGROS_BLOQUEO_REAPERTURA_MAX_HORAS'));
    const modo =
      valores.get('INTEGROS_BLOQUEO_SIN_CONTABILIZAR') === 'mover' ? 'mover' : 'rechazar';
    const fechaCierre = sumarDias(sumarDias(hasta, 1), diaCierre - 1);
    return {
      mes,
      desde,
      hasta,
      periodo,
      yaCerrado: cubre
        ? { estado: cubre.estado, periodo: describirRango(cubre.desde, cubre.hasta) }
        : null,
      totales: vista.totales,
      revision: vista.revision,
      casos: await this.casos(desde, hasta, periodo, modo, maxHoras),
      tardios,
      calendario: {
        autoActivo: Number.parseInt(valores.get('INTEGROS_BLOQUEO_AUTO_ACTIVO') ?? '0', 10) === 1,
        dia: diaCierre,
        avisoDias,
        fechaAviso: avisoDias > 0 ? sumarDias(fechaCierre, -avisoDias) : null,
        fechaCierre,
        reaperturaMaxHoras: maxHoras,
        modoSinContabilizar: modo,
      },
      saldosTop,
    };
  }

  /** integrosSimulacionCasos: qué pasaría con cada acción sobre documentos reales del mes. */
  private async casos(
    desde: string,
    hasta: string,
    periodo: string,
    modo: 'rechazar' | 'mover',
    maxHoras: number,
  ): Promise<CasoSimulacion[]> {
    const hoy = dia(formatearFecha(this.reloj.ahora()));
    const [venta, borrador, compra, tesoreria] = await Promise.all([
      this.repositorio.ventaMayor(ENTIDAD, desde, hasta),
      this.repositorio.borrador(ENTIDAD, desde, hasta),
      this.repositorio.compraMayor(ENTIDAD, desde, hasta),
      this.repositorio.tesoreriaMayor(ENTIDAD, desde, hasta),
    ]);
    const casos: CasoSimulacion[] = [];
    if (venta) {
      const doc = `Factura de venta ${venta.ref} del ${dia(venta.fecha)} a ${venta.tercero} por ${pesos(venta.total)}`;
      casos.push(
        {
          titulo: 'Modificar una factura ya contabilizada',
          documento: doc,
          accion: 'Pasarla a borrador para cambiarle algo',
          resultado: 'rechazado',
          mensaje: mensajeCerrado(periodo, 'pasar esta factura a borrador'),
          explicacion:
            'Su contabilidad quedó en la foto del cierre: no se modifica, no se elimina y no se le cambia la fecha.',
        },
        {
          titulo: 'Anular esa misma factura',
          documento: doc,
          accion: `Anularla el ${hoy}`,
          resultado: 'permitido',
          mensaje: `La factura queda anulada y se crea la nota crédito con fecha ${hoy}.`,
          explicacion: `Los asientos de ${periodo} se conservan; la reversa la hace la nota crédito en el mes abierto. El cierre no cambia.`,
        },
        {
          titulo: 'Recibir hoy el pago de esa factura',
          documento: doc,
          accion: `Registrar un recibo de caja con fecha ${hoy}`,
          resultado: 'permitido',
          mensaje: 'El recibo se registra normalmente.',
          explicacion: 'El pago lleva la fecha de hoy: su movimiento cae en el mes abierto.',
        },
      );
    }
    if (borrador) {
      const rechaza = modo === 'rechazar';
      casos.push({
        titulo: 'Validar un borrador del mes después del cierre',
        documento: `Factura de ${borrador.origen} en borrador ${borrador.ref} del ${dia(borrador.fecha)} (${borrador.tercero}, ${pesos(borrador.total)})`,
        accion: 'Validarla después de cerrar el mes',
        resultado: rechaza ? 'rechazado' : 'permitido',
        mensaje: rechaza
          ? mensajeCerrado(periodo, `validar esta factura con fecha del ${dia(borrador.fecha)}`)
          : 'Se valida y se contabiliza el primer día del mes abierto siguiente.',
        explicacion: `Con la regla actual (${rechaza ? 'rechazar' : 'contabilizar en el primer mes abierto'}). Además, mientras exista este borrador el mes no se puede cerrar: está en la revisión.`,
      });
    }
    casos.push({
      titulo: 'Factura de proveedor que llega después del cierre',
      documento: `Factura de ${compra ? compra.tercero : 'un proveedor'} con fecha del ${dia(hasta)} que llega después de cerrar`,
      accion: 'Causarla con su fecha original',
      resultado: 'rechazado',
      mensaje: mensajeCerrado(periodo, `validar esta factura con fecha del ${dia(hasta)}`),
      explicacion:
        'Se le pide al proveedor una nota crédito que la anule y una factura nueva con fecha actual, que entra en el mes abierto.',
    });
    if (tesoreria) {
      casos.push({
        titulo: 'Corregir un documento de tesorería o una nota contable',
        documento: `${mayusculaInicial(nombreTipo(tesoreria.docType))} ${tesoreria.ref} del ${dia(tesoreria.fecha)} por ${pesos(tesoreria.total)}`,
        accion: 'Modificarlo o anularlo',
        resultado: 'rechazado',
        mensaje: mensajeCerrado(periodo, 'modificar este documento'),
        explicacion: `Si hay que corregirlo, contabilidad reabre el mes (máximo ${maxHoras} horas, con motivo) o se hace un documento nuevo en el mes abierto.`,
      });
    }
    casos.push({
      titulo: 'Nota contable nueva con fecha del mes cerrado',
      documento: `Nota contable de ajuste digitada hoy con fecha del ${dia(hasta)}`,
      accion: 'Guardarla',
      resultado: 'rechazado',
      mensaje: mensajeCerrado(periodo, 'contabilizar este documento'),
      explicacion:
        'El ajuste se hace con fecha del mes abierto, o se reabre el mes con autorización del contador.',
    });
    return casos;
  }
}
