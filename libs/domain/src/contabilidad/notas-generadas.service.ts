import { ConflictException, Injectable } from '@nestjs/common';
import type { LegacyEjecutor } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { armarConsecutivo } from '@erp/dolibarr';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { DOC_TYPE_NOTA, fotoNota, type LineaNota } from './notas-contables.reglas.js';
import { NotasContablesRepositorio } from './notas-contables.repositorio.js';
import { NotasContablesService } from './notas-contables.service.js';
import { PeriodosCerradosService } from './periodos-cerrados.service.js';

/**
 * Candado del consecutivo de las notas contables. Quien genera notas lo toma con
 * `TransaccionesLegado.ejecutarConBloqueo` y llama a `crearValidada` dentro.
 */
export const CANDADO_NOTAS = 'notas-contables-consecutivo';

export interface NumeracionNotas {
  mascara: string;
  /** PRECIOS_SIN_DECIMALES: los valores de la nota van sin centavos. */
  sinDecimales: boolean;
}

/**
 * Notas contables que generan otros procesos ya validadas, con su consecutivo, asiento y
 * auditoría (retRecCrearNotaValidada de integros: guardarNotaContable + tipo_nota + validarPago).
 * Lo usan la consolidación y el ajuste de retenciones que le practicaron a la empresa y el
 * orquestador de pagos de nómina (nota de causación del anticipo de vacaciones).
 */
@Injectable()
export class NotasGeneradasService {
  constructor(
    private readonly notasRepo: NotasContablesRepositorio,
    private readonly notas: NotasContablesService,
    private readonly periodos: PeriodosCerradosService,
    private readonly constantes: ConstantesService,
    private readonly reloj: Reloj,
  ) {}

  /**
   * Máscara del consecutivo y si los valores van sin decimales. `donde` completa el mensaje cuando
   * la web aún no maneja la numeración (p. ej. «consolide en integros»).
   */
  async numeracion(donde: string): Promise<NumeracionNotas> {
    const v = await this.constantes.valores([
      'INTEGROS_NOTACONTABLE_MASCARA',
      'INTEGROS_NOTACONTABLE_MASCARA_POR_TIPO',
      'PRECIOS_SIN_DECIMALES',
    ]);
    if ((Number.parseInt(v.get('INTEGROS_NOTACONTABLE_MASCARA_POR_TIPO') ?? '', 10) || 0) !== 0) {
      throw new ConflictException({
        error: `La numeración de notas contables por tipo aún no la maneja la aplicación web: ${donde}.`,
      });
    }
    const mascara = (v.get('INTEGROS_NOTACONTABLE_MASCARA') ?? '').trim();
    if (mascara === '') {
      throw new ConflictException({
        error:
          'Configure la máscara de numeración de las notas contables (INTEGROS_NOTACONTABLE_MASCARA).',
      });
    }
    if (!armarConsecutivo(mascara, '2000-01-01', [])) {
      throw new ConflictException({
        error: `La máscara de numeración ${mascara} no la maneja aún la aplicación web: ${donde}.`,
      });
    }
    const sinDecimales = (Number.parseInt(v.get('PRECIOS_SIN_DECIMALES') ?? '', 10) || 0) !== 0;
    return { mascara, sinDecimales };
  }

  /**
   * Inserta la nota con sus líneas, le da el consecutivo, la marca con `tipoNota` y la contabiliza
   * (estado 10). Debe ir dentro de una transacción con el candado `CANDADO_NOTAS`. Un periodo
   * cerrado responde 409 con el mensaje para el usuario (`accion`: «consolidar las retenciones»).
   */
  async crearValidada(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    n: {
      numeracion: NumeracionNotas;
      fecha: string;
      observacion: string;
      lineas: LineaNota[];
      /** tipo_nota de la nota; null la deja sin tipo (las causaciones de nómina sin máscara por tipo). */
      tipoNota: string | null;
      origen: string;
      accion: string;
      empresa: string;
    },
  ): Promise<{ idNota: number; ref: string }> {
    const e = actor.entity;
    const ahora = formatearFechaHora(this.reloj.ahora());
    const prueba = armarConsecutivo(n.numeracion.mascara, n.fecha, []);
    if (!prueba) {
      throw new ConflictException({
        error: `La máscara de numeración ${n.numeracion.mascara} no la maneja aún la aplicación web.`,
      });
    }
    const idNota = await this.notasRepo.insertarNota(tx, {
      fecha: n.fecha,
      observacion: n.observacion,
      idUsuario: actor.id,
      ahora,
      entidad: e,
    });
    await this.notasRepo.reemplazarLineas(tx, idNota, n.lineas, e);
    const existentes = await this.notasRepo.refsNota(tx, prueba.like);
    const ref = (armarConsecutivo(n.numeracion.mascara, n.fecha, existentes) ?? prueba).ref;
    await this.notasRepo.cambiarEstado(tx, idNota, {
      estado: 10,
      idUsuario: actor.id,
      ahora,
      ref,
    });
    if (n.tipoNota !== null) await this.notasRepo.marcarTipoNota(tx, idNota, n.tipoNota);

    const contable = await this.periodos.fechaParaContabilizar(tx, e, n.fecha, DOC_TYPE_NOTA, {
      idUsuario: actor.id,
      origen: n.origen,
      idDoc: idNota,
      docRef: ref,
    });
    if ('error' in contable) throw new ConflictException({ error: contable.error });
    const ids = [...new Set(n.lineas.map((l) => l.idTercero))];
    try {
      await this.notasRepo.asiento(tx, {
        idNota,
        entidad: e,
        ref,
        fecha: `${contable.fecha} 00:00:00`,
        fechaDocumento: `${contable.original ?? contable.fecha} 00:00:00`,
        observacion: n.observacion,
        idUsuario: actor.id,
        lineas: n.lineas,
        codigosCliente: await this.notasRepo.codigosCliente(ids, tx),
      });
    } catch (err) {
      const msg = await this.periodos.mensajeDesdeError(e, err, n.accion);
      if (msg) throw new ConflictException({ error: msg });
      throw err;
    }
    await this.notas.generarBanco(tx, actor, {
      idNota,
      ref,
      fecha: n.fecha,
      lineas: n.lineas,
      observacion: n.observacion,
      ahora,
    });
    await this.notas.auditar(
      tx,
      actor,
      idNota,
      fotoNota(null, [], [], n.empresa),
      n.empresa,
      ahora,
      'ficha',
    );
    return { idNota, ref };
  }
}
