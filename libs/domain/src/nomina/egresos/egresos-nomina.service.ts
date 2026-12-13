import { HttpException, Injectable } from '@nestjs/common';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { EgresosLibresService, EgresosProveedorService } from '@erp/domain/compras';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  descripcionHistorial,
  textoLogAccion,
} from '../liquidacion/liquidacion-historial.reglas.js';
import { LiquidacionRepositorio } from '../liquidacion/liquidacion.repositorio.js';
import { EgresosNominaRepositorio, type FilaParaPagar } from './egresos-nomina.repositorio.js';

const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const VALOR = /^\d{1,15}(\.\d{1,2})?$/;

const esquema = z
  .object({
    /** rowid de llx_nomina_liquidador (la fila del empleado). */
    idFila: z.number().int().positive(),
    fecha: z.string().regex(FECHA, 'Fecha inválida'),
    metodosPago: z
      .array(
        z
          .object({
            idCuenta: z.number().int().positive(),
            valor: z
              .union([z.string(), z.number()])
              .transform((v) => String(v).trim())
              .refine((v) => VALOR.test(v) && Number(v) > 0, 'Valor de medio de pago inválido'),
          })
          .strict(),
      )
      .max(10),
  })
  .strict();

/** Respuesta de registrarEgresoNomina: status 0 = bien (así lo devolvía el PHP). */
export interface ResultadoEgresoNomina {
  status: 0 | 1;
  msg: string;
  idEgreso?: number;
  ref?: string;
}

/** semestre de la prima según el mes en que inicia el período. */
function semestreDe(inicio: string | null): { anio: number; semestre: number } | null {
  if (!inicio || !/^\d{4}-\d{2}/.test(inicio)) return null;
  const mes = Number(inicio.slice(5, 7));
  return { anio: Number(inicio.slice(0, 4)), semestre: mes <= 6 ? 1 : 2 };
}

/**
 * Egreso de nómina (registrarEgresoNomina y anularEgresosNomina de custom/nomina): paga a un
 * empleado su neto con un comprobante de egreso libre (tipo 3, tercero el empleado, una línea débito a
 * "salarios por pagar" de su rol) registrado y validado en un paso con `EgresosLibresService`, y en la
 * misma transacción lo vincula a su fila, marca la prima del semestre como pagada y deja el historial
 * "pago". Anular anula cada egreso de la liquidación con `EgresosProveedorService.anularEgreso` y
 * desvincula fila y prima.
 *
 * Corrige Dolibarr:
 *  - El neto sale de la fila guardada, no del navegador.
 *  - Solo liquidaciones validadas, y no se paga dos veces una fila con egreso vigente (también si
 *    está en borrador).
 *  - Anular registra la anulación como cualquier egreso (asiento contrario y banco), no solo el
 *    estado 20; y la prima vuelve a pendiente solo si la había pagado ese egreso.
 */
@Injectable()
export class EgresosNominaService {
  constructor(
    private readonly repo: EgresosNominaRepositorio,
    private readonly liquidaciones: LiquidacionRepositorio,
    private readonly libres: EgresosLibresService,
    private readonly egresos: EgresosProveedorService,
    private readonly reloj: Reloj,
  ) {}

  private yaPagada(f: FilaParaPagar): string | null {
    return f.idEgreso !== null && f.estadoEgreso !== null && f.estadoEgreso !== 20
      ? `La liquidación ya tiene un egreso vinculado (ID: ${f.idEgreso}).`
      : null;
  }

  async pagar(actor: UsuarioAutenticado, cuerpo: unknown): Promise<ResultadoEgresoNomina> {
    const r = esquema.safeParse(cuerpo);
    if (!r.success || r.data.metodosPago.length === 0) {
      return { status: 1, msg: 'Datos incompletos.' };
    }
    const e = r.data;
    const ej = this.liquidaciones.ejecutorLectura();
    const f = await this.repo.fila(ej, e.idFila);
    if (!f || !Decimal.desdeValorPhp(f.neto).mayorQue(Decimal.CERO)) {
      return { status: 1, msg: 'Datos incompletos.' };
    }
    if (f.estadoLiquidacion !== 2) {
      return { status: 1, msg: 'La liquidación no está validada: valídala antes de pagar.' };
    }
    const duplicada = this.yaPagada(f);
    if (duplicada) return { status: 1, msg: duplicada };
    const c = await this.repo.cuentaSalarios(ej, f.idUsuario);
    if (!c.cuenta) {
      const rol = await this.repo.rolEmpleado(ej, f.idUsuario);
      const nombre = rol.nombre || `#${f.idUsuario}`;
      return {
        status: 1,
        msg: rol.idRol
          ? `El rol de nómina "${rol.rol || `#${rol.idRol}`}" (de ${nombre}) no tiene cuenta crédito para el concepto "Salarios por pagar"; configúrala en la configuración contable de Nómina.`
          : `El empleado ${nombre} no tiene Rol de nómina asignado; asígnalo en su ficha de usuario.`,
      };
    }
    const partes = ['Salarios'];
    if (Decimal.desdeValorPhp(f.vacacionesPeriodo).mayorQue(Decimal.CERO))
      partes.push('Vacaciones');
    if (Decimal.desdeValorPhp(f.licenciaPeriodo).mayorQue(Decimal.CERO)) partes.push('Licencia');
    const conPrima = Decimal.desdeValorPhp(f.primaPeriodo).mayorQue(Decimal.CERO);
    if (conPrima) partes.push('Prima');
    const observacion = `Pago de nómina - ${f.refFila || 'LIQ'}`;
    try {
      const eg = await this.libres.registrar(
        actor,
        {
          tipoTercero: 'empleado',
          idTercero: f.idUsuario,
          fecha: e.fecha,
          observacion,
          medios: e.metodosPago,
          lineas: [
            {
              cuenta: c.cuenta,
              detalle: `${partes.join(' + ')} por Pagar`,
              descripcion: observacion,
              debito: Decimal.desdeValorPhp(f.neto).toString(),
            },
          ],
        },
        // El permiso es el de Nómina (nomina.liquidador.write), que revisa la ruta.
        () => true,
        async (tx, egreso) => {
          const otra = await this.repo.fila(tx, f.id);
          const pagada = otra && this.yaPagada(otra);
          if (pagada) throw new HttpException({ error: pagada }, 409);
          await this.repo.vincularEgreso(tx, f.id, egreso.idEgreso);
          const sem = semestreDe(f.inicio);
          if (conPrima && sem) {
            await this.repo.vincularPrima(tx, {
              idUsuario: f.idUsuario,
              ...sem,
              idEgreso: egreso.idEgreso,
              antes: null,
            });
          }
          const descripcion = descripcionHistorial(
            `Pago registrado para el empleado (id ${f.idUsuario}), egreso #${egreso.idEgreso}`,
          );
          await this.liquidaciones.registrarHistorial(tx, {
            ahora: formatearFechaHora(this.reloj.ahora()),
            idAutor: actor.id,
            accion: 'pago',
            idLiquidacion: f.idLiquidacion,
            ref: f.refLiquidacion || null,
            inicio: f.inicio,
            fin: f.fin,
            descripcion,
            textoLog: textoLogAccion(
              'pago',
              f.refLiquidacion || null,
              f.idLiquidacion,
              descripcion,
            ),
          });
        },
      );
      return {
        status: 0,
        msg: 'Egreso y asiento contable generados con éxito.',
        idEgreso: eg.idEgreso,
        ref: eg.ref,
      };
    } catch (err) {
      if (err instanceof HttpException) {
        const resp = err.getResponse() as { error?: string } | string;
        return { status: 1, msg: typeof resp === 'string' ? resp : (resp.error ?? err.message) };
      }
      throw err;
    }
  }

  /** Bancos para pagar la nómina (el modal de egreso de Dolibarr los listaba igual). */
  bancos(actor: UsuarioAutenticado): Promise<Array<{ id: number; nombre: string }>> {
    return this.repo.bancos(this.liquidaciones.ejecutorLectura(), actor.entity);
  }

  /** anularEgresosNomina: anula los egresos vigentes de la liquidación, uno por uno. */
  async anular(
    actor: UsuarioAutenticado,
    idLiquidacion: number,
  ): Promise<{ status: 0 | 1; msg: string }> {
    const ej = this.liquidaciones.ejecutorLectura();
    const lineas = await this.repo.filasConEgreso(ej, idLiquidacion);
    if (lineas.length === 0) {
      return { status: 0, msg: 'No hay egresos activos para anular en esta nómina.' };
    }
    let anulados = 0;
    for (const l of lineas) {
      const f = await this.repo.fila(ej, l.id);
      try {
        await this.egresos.anularEgreso(
          actor,
          l.idEgreso,
          [3],
          () => Promise.resolve(null),
          async (tx) => {
            await this.repo.vincularEgreso(tx, l.id, null);
            const sem = semestreDe(f?.inicio ?? null);
            if (f && sem && Decimal.desdeValorPhp(f.primaPeriodo).mayorQue(Decimal.CERO)) {
              await this.repo.vincularPrima(tx, {
                idUsuario: f.idUsuario,
                ...sem,
                idEgreso: null,
                antes: l.idEgreso,
              });
            }
          },
        );
        anulados++;
      } catch (err) {
        const resp =
          err instanceof HttpException ? (err.getResponse() as { error?: string }) : null;
        const motivo = resp?.error ?? (err as Error).message;
        return {
          status: 0,
          msg: `${anulados ? `${anulados} anulado(s); ` : ''}no se pudo anular el egreso #${l.idEgreso}: ${motivo}`,
        };
      }
    }
    return {
      status: 1,
      msg: `${anulados} egreso${anulados !== 1 ? 's anulados' : ' anulado'} correctamente.`,
    };
  }
}
