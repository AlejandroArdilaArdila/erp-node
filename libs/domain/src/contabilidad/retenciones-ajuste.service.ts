import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { Decimal } from '@erp/shared';
import { z } from 'zod';
import { DOC_TYPE_NOTA, dosDecimales } from './notas-contables.reglas.js';
import { NotasContablesRepositorio } from './notas-contables.repositorio.js';
import { NotasContablesService } from './notas-contables.service.js';
import { CANDADO_NOTAS, NotasGeneradasService } from './notas-generadas.service.js';
import { PeriodosCerradosService } from './periodos-cerrados.service.js';
import {
  cuentaDeOtraFila,
  lineasAjuste,
  rangoFila,
  TIPO_NOTA_AJUSTE,
} from './retenciones-ajuste.reglas.js';
import { NOMBRE_IMPUESTO } from './retenciones-consolidacion.reglas.js';
import { textoPeriodo, TIPOS_RETENCION } from './retenciones-recibidas.reglas.js';
import { RetencionesRecibidasRepositorio } from './retenciones-recibidas.repositorio.js';
import { RetencionesRecibidasService } from './retenciones-recibidas.service.js';
import { bancoDeLinea } from './notas-banco.reglas.js';

const ORIGEN = 'retenciones-ajuste-web';

const tipo = z.enum(TIPOS_RETENCION, { error: 'Elija el impuesto' });
const cuenta = (mensaje: string) =>
  z
    .string({ error: mensaje })
    .trim()
    .regex(/^\d{1,10}$/, mensaje);

const ESQUEMA_AJUSTE = z
  .object({
    idTercero: z.coerce.number().int().positive('Fila de conciliación no válida'),
    tipo,
    idCiudad: z.coerce.number().int().min(0).default(0),
    periodo: z.string().trim().max(16),
    cuenta: cuenta('Elija la cuenta de retención que se ajusta'),
    contrapartida: cuenta('Elija la cuenta de contrapartida'),
    idTerceroContrapartida: z.preprocess(
      (v) => (v === '' || v === null || v === undefined ? 0 : v),
      z.coerce.number().int().min(0),
    ),
    fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida'),
    valor: z.preprocess(
      (v) => (typeof v === 'number' ? String(v) : v),
      z
        .string()
        .trim()
        .regex(
          /^-?\d{1,15}(\.\d{1,2})?$/,
          'Valor inválido (use punto decimal y hasta 2 decimales)',
        ),
    ),
    nota: z.string().trim().max(500).default(''),
    /** Banco de la contrapartida cuando su cuenta contable la tienen varios bancos conciliables. */
    idBancoContrapartida: z.preprocess(
      (v) => (v === '' || v === null || v === undefined || v === 0 ? null : v),
      z.coerce.number().int().positive().nullable(),
    ),
  })
  .strict();

function validar<T>(esquema: z.ZodType<T>, entrada: unknown): T {
  const r = esquema.safeParse(entrada ?? {});
  if (!r.success) {
    const p = r.error.issues[0];
    throw new BadRequestException({
      error: p ? `${p.path.join('.') || 'Datos'}: ${p.message}.` : 'Datos inválidos.',
    });
  }
  return r.data;
}

const fechaReal = (f: string) => {
  const d = new Date(`${f}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === f;
};

/**
 * Ajuste de la diferencia de una fila de la conciliación de retenciones que le practicaron a la
 * empresa (postAjustar / getCuentasRetencion de integros): nota contable validada con la cuenta de
 * retención (tercero = el agente) contra la contrapartida que elija el usuario.
 *
 * Corrige integros: la nota toma el consecutivo bajo el candado de las notas; montos exactos; la
 * fila debe existir para la periodicidad actual; el agente y el tercero de la contrapartida deben
 * existir; si la contrapartida es la cuenta de un banco conciliable, la nota deja su movimiento en
 * ese banco (y, si varios bancos comparten la cuenta, hay que decir cuál); en ReteICA la cuenta
 * debe ser del municipio de la fila (si no, el ajuste quedaba en otra fila).
 */
@Injectable()
export class RetencionesAjusteService {
  constructor(
    private readonly retenciones: RetencionesRecibidasRepositorio,
    private readonly conciliacion: RetencionesRecibidasService,
    private readonly notasRepo: NotasContablesRepositorio,
    private readonly notas: NotasContablesService,
    private readonly generadas: NotasGeneradasService,
    private readonly periodos: PeriodosCerradosService,
    private readonly transacciones: TransaccionesLegado,
  ) {}

  /**
   * getCuentasRetencion: las cuentas de retención del tipo que admiten movimientos, sin las de un
   * banco (corrige integros: en algunas empresas el grupo de ICA incluye cuentas de ahorro, y un
   * ajuste ahí movería el banco sin su movimiento bancario).
   */
  async cuentasRetencion(entrada: unknown) {
    const d = validar(z.object({ tipo }), entrada);
    return this.deRetencionSinBancos(d.tipo);
  }

  /** Cuentas bancarias conciliables (para elegir el banco de una contrapartida compartida). */
  bancos() {
    return this.notasRepo.bancosConciliables();
  }

  private async deRetencionSinBancos(t: z.infer<typeof tipo>) {
    const cuentas = await this.retenciones.cuentasRetencion(t);
    if (!cuentas.length) return cuentas;
    const bancos = await this.notasRepo.cuentasDeBancos(cuentas.map((c) => c.codigo));
    return cuentas.filter((c) => !bancos.has(c.codigo));
  }

  async ajustar(
    actor: UsuarioAutenticado,
    entrada: unknown,
  ): Promise<{ idNota: number; refNota: string; valor: string }> {
    const d = validar(ESQUEMA_AJUSTE, entrada);
    if (d.periodo.startsWith('SI-')) {
      throw new BadRequestException({
        error: 'El saldo inicial no se ajusta desde aquí: use una nota contable.',
      });
    }
    const rango = rangoFila(d.tipo, d.periodo, await this.conciliacion.periodicidad());
    if (!rango) throw new BadRequestException({ error: 'Periodo de la fila no válido.' });
    if (!fechaReal(d.fecha)) throw new BadRequestException({ error: 'Fecha inválida.' });
    if (d.fecha < rango.desde || d.fecha > rango.hasta) {
      throw new BadRequestException({
        error: `La fecha del ajuste debe estar dentro del periodo (${rango.desde} a ${rango.hasta}) para que quede en esta fila.`,
      });
    }
    const numeracion = await this.generadas.numeracion('ajuste la retención en integros');
    const valor = Decimal.desdeTexto(d.valor).redondear(numeracion.sinDecimales ? 0 : 2);
    if (!valor.mayorQue(Decimal.CERO) && !Decimal.CERO.mayorQue(valor)) {
      throw new BadRequestException({ error: 'El valor del ajuste no puede ser cero.' });
    }

    const cuentas = await this.deRetencionSinBancos(d.tipo);
    const deRetencion = cuentas.find((c) => c.codigo === d.cuenta);
    if (!deRetencion) {
      throw new BadRequestException({ error: 'Elija la cuenta de retención que se ajusta.' });
    }
    if (d.contrapartida === d.cuenta) {
      throw new BadRequestException({ error: 'La contrapartida debe ser otra cuenta.' });
    }
    const [puc, bancos, municipios] = await Promise.all([
      this.notasRepo.cuentas([d.contrapartida]),
      this.notasRepo.cuentasConciliables([d.contrapartida]),
      this.retenciones.municipiosPorCuenta(),
    ]);
    const contra = puc.get(d.contrapartida);
    if (!contra || !contra.activa || contra.conHijas) {
      throw new BadRequestException({
        error: 'Elija una cuenta auxiliar y activa de contrapartida (sin subcuentas).',
      });
    }
    const banco = bancoDeLinea(d.contrapartida, d.idBancoContrapartida, bancos);
    if ('error' in banco) {
      throw new BadRequestException({ error: `Contrapartida: ${banco.error}` });
    }
    if (cuentaDeOtraFila(d.tipo, d.idCiudad, d.cuenta, municipios)) {
      throw new BadRequestException({
        error:
          d.idCiudad > 0
            ? 'Esa cuenta de ReteICA no es del municipio de la fila: el ajuste quedaría en otra fila.'
            : 'Esa cuenta de ReteICA es de un municipio: el ajuste quedaría en otra fila.',
      });
    }
    const terceroContra = d.idTerceroContrapartida || d.idTercero;
    for (const id of new Set([d.idTercero, terceroContra])) {
      if (!(await this.retenciones.terceroExiste(id))) {
        throw new BadRequestException({
          error:
            id === d.idTercero
              ? 'El agente retenedor de la fila no existe.'
              : 'El tercero de la contrapartida no existe.',
        });
      }
    }
    const cerrado = await this.periodos.validarFecha(
      actor.entity,
      d.fecha,
      DOC_TYPE_NOTA,
      'ajustar la retención en esa fecha',
      { idUsuario: actor.id, origen: ORIGEN },
    );
    if (cerrado) throw new ConflictException({ error: cerrado });

    const impuesto = NOMBRE_IMPUESTO[d.tipo];
    const observacion = `Ajuste de retención de ${impuesto} que le practicaron · ${textoPeriodo(
      d.periodo,
    )} · contra certificado${d.nota ? ` · ${d.nota}` : ''}`;
    const lineas = lineasAjuste({
      tipo: d.tipo,
      periodo: d.periodo,
      idTercero: d.idTercero,
      cuenta: d.cuenta,
      nombreCuenta: deRetencion.nombre,
      contrapartida: d.contrapartida,
      nombreContrapartida: contra.nombre,
      terceroContrapartida: terceroContra,
      bancoContrapartida: banco.idBanco,
      valor,
    });
    const empresa = await this.notas.empresa();
    const r = await this.transacciones.ejecutarConBloqueo(CANDADO_NOTAS, (tx) =>
      this.generadas.crearValidada(tx, actor, {
        numeracion,
        fecha: d.fecha,
        observacion,
        lineas,
        tipoNota: TIPO_NOTA_AJUSTE,
        origen: ORIGEN,
        accion: 'ajustar la retención',
        empresa,
      }),
    );
    return { idNota: r.idNota, refNota: r.ref, valor: dosDecimales(valor) };
  }
}
