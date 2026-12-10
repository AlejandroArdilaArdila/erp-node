import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type LegacyTx, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { DeduccionesProgramadasService, periodosDeNomina } from '@erp/domain/nomina';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  PAGO_ANULADO,
  PagosViaticoRepositorio,
  type ViaticoParaPago,
} from './pagos-viatico.repositorio.js';
import { ViaticosRepositorio } from './viaticos.repositorio.js';
import { permisoViatico, pesosViatico, type TienePermisoViatico } from './viaticos.service.js';

const LEGALIZADO = 4;
const CUENTA_CXC = 'GASTOSVIATICOS_CUENTA_CXC';
const MSG_REINIT =
  'Falta reinicializar el módulo Gastos y viáticos para legalizar con nota contable y cerrar el saldo con el empleado.';

const ESQUEMA = z.object({
  desde: z.string().optional(),
  cuotas: z.coerce.number().optional(),
  autorizado: z.boolean().optional(),
});

/** Fecha YYYY-MM-DD válida. */
function fechaValida(f: string | undefined): f is string {
  if (!f || !/^\d{4}-\d{2}-\d{2}$/.test(f)) return false;
  const d = new Date(`${f}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === f;
}

/**
 * Cobro del saldo del viático por nómina en cuotas y su anulación (ViaticosContabilidad::
 * cobrarPorNomina y anularCobroNomina). Las cuotas las programa el servicio de deducciones
 * programadas de nómina dentro de la misma transacción que amarra la deducción al viático.
 *
 * Corrige gastosviaticos:
 *  - sin TIPO_NOMINA configurado, las cuotas se programaban por quincenas aunque la nómina se
 *    liquide mensual (la liquidación toma mensual por defecto): ahora usan el mismo tipo;
 *  - la revisión iba fuera de la transacción: dos clics podían programar el cobro dos veces;
 *  - el viático de otra entidad se podía cobrar o anular;
 *  - anular no revisaba los errores de las sentencias: podía quedar a medias.
 */
@Injectable()
export class CobroNominaViaticoService {
  constructor(
    private readonly repo: PagosViaticoRepositorio,
    private readonly viaticos: ViaticosRepositorio,
    private readonly deducciones: DeduccionesProgramadasService,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private exigir(
    actor: UsuarioAutenticado,
    tiene: TienePermisoViatico,
    clave: string,
    texto: string,
  ): void {
    if (!actor.admin && !tiene(permisoViatico(clave))) {
      throw new ForbiddenException({ error: `No tienes permiso para ${texto}.` });
    }
  }

  private async viatico(
    actor: UsuarioAutenticado,
    tiene: TienePermisoViatico,
    id: number,
    cols: Set<string>,
    tx: LegacyTx,
  ): Promise<ViaticoParaPago> {
    const v = await this.repo.viatico(id, actor.entity, cols, tx);
    if (!v) throw new NotFoundException({ error: 'El viático no existe.' });
    if (
      !actor.admin &&
      !tiene(permisoViatico('ver_todos_viaticos')) &&
      v.idSolicitante !== actor.id
    ) {
      throw new ForbiddenException({ error: 'Solo puedes trabajar con tus propios viáticos.' });
    }
    return v;
  }

  /**
   * Programa el cobro del saldo por nómina en `cuotas` períodos desde el que contiene `desde`.
   * Exige la autorización escrita del empleado.
   */
  async cobrar(
    actor: UsuarioAutenticado,
    id: number,
    cuerpo: unknown,
    tiene: TienePermisoViatico,
  ): Promise<{ mensaje: string }> {
    this.exigir(actor, tiene, 'desembolsar_viatico', 'cobrar saldos por nómina');
    const r = ESQUEMA.safeParse(cuerpo ?? {});
    if (!r.success) throw new BadRequestException({ error: 'Datos inválidos.' });
    const e = r.data;
    const cols = await this.viaticos.columnas();
    if (!cols.has('fk_deduccion_nomina')) throw new ConflictException({ error: MSG_REINIT });
    const codigoCxc = ((await this.constantes.valores([CUENTA_CXC])).get(CUENTA_CXC) ?? '').trim();
    const tipo = await this.deducciones.tipoNomina();

    return this.transacciones.ejecutar(async (tx) => {
      const v = await this.viatico(actor, tiene, id, cols, tx);
      const c = (m: string) => new ConflictException({ error: m });
      if (v.estado !== LEGALIZADO || v.idNotaLegalizacion === null) {
        throw c('Primero legaliza el viático: ahí queda el saldo que el empleado debe.');
      }
      const previo =
        v.idDeduccionNomina !== null
          ? await this.deducciones.estado(tx, v.idDeduccionNomina)
          : null;
      const activo = previo?.activa ? previo : null;
      if (activo && activo.porDescontar.mayorQue(Decimal.CERO)) {
        throw c(`${v.ref} ya se está cobrando por nómina.`);
      }
      if (v.idReciboReintegro !== null) {
        const p = await this.repo.pago(0, v.idReciboReintegro, tx);
        if (p && p.estado !== PAGO_ANULADO) throw c(`${v.ref} ya tiene recibo de reintegro.`);
      }
      if (!e.autorizado) {
        throw new BadRequestException({
          error: 'Para descontar por nómina se necesita la autorización escrita del empleado.',
        });
      }
      const cuotas = e.cuotas ?? 0;
      if (!Number.isInteger(cuotas) || cuotas < 1 || cuotas > 24) {
        throw new BadRequestException({ error: 'Las cuotas deben estar entre 1 y 24.' });
      }
      if (!fechaValida(e.desde)) {
        throw new BadRequestException({ error: 'Elige desde qué nómina se descuenta.' });
      }
      // saldoPorCobrar: aprobado − gastado − lo ya descontado por nómina (aun con la deducción
      // inactiva).
      let saldo = Decimal.desdeTexto(v.montoAprobado).restar(Decimal.desdeTexto(v.gastado));
      if (previo) saldo = saldo.restar(previo.aplicado);
      saldo = saldo.redondear(2);
      if (!saldo.mayorQue(Decimal.CERO)) throw c('No hay saldo por cobrar al empleado.');
      const cuenta = codigoCxc ? await this.viaticos.cuenta(codigoCxc) : null;
      if (!codigoCxc) {
        throw c(
          'Falta configurar la cuenta de cuenta por cobrar al empleado en la configuración de Gastos y viáticos.',
        );
      }
      if (!cuenta) {
        throw c(
          `La cuenta ${codigoCxc} configurada para cuenta por cobrar al empleado no existe en el plan de cuentas.`,
        );
      }
      if (!cuenta.activa) {
        throw c(
          `La cuenta ${codigoCxc} configurada para cuenta por cobrar al empleado está inactiva.`,
        );
      }
      if (cuenta.hijas > 0) {
        throw c(
          `La cuenta ${codigoCxc} configurada para cuenta por cobrar al empleado tiene subcuentas: elige una cuenta de movimiento.`,
        );
      }

      const periodos = periodosDeNomina(tipo, e.desde, cuotas);
      const ahora = formatearFechaHora(this.reloj.ahora());
      const idDed = await this.deducciones.programar(tx, {
        // Se sigue con la misma deducción para no perder lo que ya se descontó.
        idExistente: previo ? previo.id : null,
        etiqueta: `Saldo viático ${v.ref}` + (cuotas > 1 ? ` (${cuotas} cuotas)` : ''),
        cuenta: cuenta.codigo,
        idUsuario: v.idSolicitante,
        total: saldo,
        periodos,
        ahora,
      });
      await this.repo.fijarDeduccion(tx, v.id, idDed);
      await this.repo.historial(tx, {
        entity: actor.entity,
        idViatico: v.id,
        fecha: ahora,
        idUsuario: actor.id,
        accion: 'cobro_nomina',
        detalle: `Programó el cobro por nómina de ${pesosViatico(saldo.toString())} en ${cuotas} cuota(s) desde el período ${periodos[0].inicio} (autorización del empleado confirmada)`,
        tipoDoc: 'deduccion_nomina',
        idDoc: idDed,
      });
      return {
        mensaje: `Cobro por nómina programado: ${pesosViatico(saldo.toString())} en ${cuotas} cuota(s). Se descontará en las nóminas de esos períodos.`,
      };
    });
  }

  /** Anula el cobro por nómina si ninguna nómina validada lo descontó todavía. */
  async anular(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoViatico,
  ): Promise<{ mensaje: string }> {
    this.exigir(actor, tiene, 'anular_desembolso_viatico', 'anular cobros por nómina');
    const cols = await this.viaticos.columnas();
    if (!cols.has('fk_deduccion_nomina')) throw new ConflictException({ error: MSG_REINIT });
    return this.transacciones.ejecutar(async (tx) => {
      const v = await this.viatico(actor, tiene, id, cols, tx);
      const cobro =
        v.idDeduccionNomina !== null
          ? await this.deducciones.estado(tx, v.idDeduccionNomina)
          : null;
      if (!cobro?.activa) {
        throw new ConflictException({ error: `${v.ref} no tiene un cobro por nómina vigente.` });
      }
      if (cobro.aplicado.mayorQue(Decimal.CERO)) {
        throw new ConflictException({
          error: `Ya se descontaron ${pesosViatico(cobro.aplicado.toString())} en nóminas validadas: no se puede anular el cobro.`,
        });
      }
      await this.deducciones.anular(tx, cobro.id);
      await this.repo.fijarDeduccion(tx, v.id, null);
      await this.repo.historial(tx, {
        entity: actor.entity,
        idViatico: v.id,
        fecha: formatearFechaHora(this.reloj.ahora()),
        idUsuario: actor.id,
        accion: 'anula_cobro_nomina',
        detalle: 'Anuló el cobro por nómina del saldo',
        tipoDoc: 'deduccion_nomina',
        idDoc: cobro.id,
      });
      return {
        mensaje:
          'Cobro por nómina anulado: el saldo vuelve a quedar pendiente.' +
          (cobro.programado.mayorQue(Decimal.CERO)
            ? ' Hay nóminas en borrador que ya lo incluían: vuelve a guardarlas.'
            : ''),
      };
    });
  }
}
