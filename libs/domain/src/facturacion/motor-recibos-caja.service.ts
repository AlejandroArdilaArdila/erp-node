import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { LegacyTx } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { PeriodosCerradosService } from '@erp/domain/contabilidad';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import {
  type CuentaPucRecibo,
  DOC_TYPE_RECIBO,
  type LineaBancoRecibo,
  type MovimientoRecibo,
  MotorRecibosCajaRepositorio,
} from './motor-recibos-caja.repositorio.js';
import { armarConsecutivo } from './pagos-facturas.service.js';

const CERO = Decimal.CERO;

/** Candado del consecutivo de los recibos de caja libres (lo toma quien llama a los `...EnTx`). */
export const CANDADO_RECIBOS = 'recibos-caja-consecutivo';

/** Línea contable de un recibo libre, ya con su débito o crédito. */
export interface LineaReciboMotor {
  cuenta: string;
  detalle: string;
  descripcion: string;
  debito: Decimal;
  credito: Decimal;
}

/**
 * Recibo de caja libre (tipo 3) a nombre de un usuario (tipo_fk_soc 3), ya validado por quien
 * llama. Solo usuarios: el de un cliente movería además su cupo (adicionarCupoTercero).
 */
export interface ReciboLibreMotor {
  idUsuarioTercero: number;
  fecha: string;
  observacion: string;
  medios: Array<{ idCuenta: number; valor: string }>;
  lineas: LineaReciboMotor[];
  /** Quién genera el recibo, para el registro de periodos cerrados ('viaticos-reintegro'). */
  origen: string;
}

export interface PrevioRecibo {
  mascara: string;
  prueba: { like: string; ref: string };
}

export interface ReciboAnulado {
  idRecibo: number;
  ref: string;
  mensaje: string;
}

/** $ 1.234.567 (con ,dd solo si tiene centavos): integrosPagosTabsDinero. */
export function dineroRecibo(v: string): string {
  const d = Decimal.desdeTexto(v).redondear(2);
  const negativo = CERO.mayorQue(d);
  const [ent = '0', dec = '00'] = d.absoluto().toString().split('.');
  const decimales = dec.padEnd(2, '0').slice(0, 2);
  const miles = ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `$ ${negativo ? '-' : ''}${miles}${decimales === '00' ? '' : `,${decimales}`}`;
}

const MESES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

/** mensajeBancoConciliado de integros para un recibo, en texto plano. */
export function mensajeConciliadoRecibo(l: LineaBancoRecibo, ref: string): string {
  const mes = /^\d{4}-\d{2}$/.test(l.extracto ?? '')
    ? (l.extracto as string)
    : (l.fecha ?? '').slice(0, 7);
  const m = /^(\d{4})-(\d{2})$/.exec(mes);
  const mesTxt = m ? `${MESES[Number(m[2]) - 1] ?? m[2]} de ${m[1]}` : mes;
  const [ent = '0', dec = ''] = Decimal.desdeTexto(l.monto)
    .absoluto()
    .redondear(2)
    .toString()
    .split('.');
  const valor = `$ ${ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${dec.padEnd(2, '0')}`;
  const mov = `${l.monto.startsWith('-') ? 'salida' : 'entrada'} de ${valor}`;
  const fecha = l.fecha
    ? ` del ${l.fecha.slice(8, 10)}/${l.fecha.slice(5, 7)}/${l.fecha.slice(0, 4)}`
    : '';
  return (
    `No se puede modificar ni anular el recibo ${ref} porque su ${mov} en ${l.banco}${fecha} ya está conciliada en la conciliación de ${mesTxt} de ese banco. ` +
    'Si el documento mueve varios bancos, basta con que uno esté conciliado para que se bloquee. ' +
    `Qué hacer: abra el movimiento ${l.id} de ${l.banco}, desmarque la conciliación y vuelva a anular el recibo; después concilie otra vez el movimiento.`
  );
}

/** Orden de setAsientosContables: por grupo (en el orden en que aparece) y cuenta. */
function ordenar<T extends { grupo: string; cuenta: string }>(filas: T[]): T[] {
  const grupos = new Map<string, Map<string, T[]>>();
  for (const f of filas) {
    const cuentas = grupos.get(f.grupo) ?? new Map<string, T[]>();
    cuentas.set(f.cuenta, [...(cuentas.get(f.cuenta) ?? []), f]);
    grupos.set(f.grupo, cuentas);
  }
  return [...grupos.values()].flatMap((c) => [...c.values()].flat());
}

/**
 * Motor de los recibos de caja libres de integros (llx_integros_recibo_caja*) para usarlo DENTRO de
 * una transacción ajena: registrar un recibo libre validado (guardarPago tipo 3 + validarPago) y
 * anularlo (anularPago). Quien llama abre la transacción con el candado `CANDADO_RECIBOS`. Lo usa
 * Gastos y viáticos (reintegro del saldo), sin importar el módulo de facturación completo.
 */
@Injectable()
export class MotorRecibosCajaService {
  constructor(
    private readonly repositorio: MotorRecibosCajaRepositorio,
    private readonly constantes: ConstantesService,
    private readonly periodos: PeriodosCerradosService,
    private readonly reloj: Reloj,
  ) {}

  /** Antes de abrir la transacción: periodo abierto y máscara de numeración configurada. */
  async previo(actor: UsuarioAutenticado, fecha: string, origen: string): Promise<PrevioRecibo> {
    const cerrado = await this.periodos.validarFecha(
      actor.entity,
      fecha,
      DOC_TYPE_RECIBO,
      'crear un documento con esa fecha',
      { idUsuario: actor.id, origen },
    );
    if (cerrado) throw new ConflictException({ error: cerrado });
    const cfg = await this.constantes.valores(['INTEGROS_RECIBOCAJA_MASCARA']);
    const mascara = (cfg.get('INTEGROS_RECIBOCAJA_MASCARA') ?? '').trim();
    if (mascara === '') {
      throw new ConflictException({
        error: 'Por favor configure la MASCARA de numeración en el módulo.',
      });
    }
    // validarPago numera con la fecha de hoy (get_next_value sin fecha).
    const hoy = formatearFechaHora(this.reloj.ahora()).slice(0, 10);
    const prueba = armarConsecutivo(mascara, hoy, []);
    if (!prueba) {
      throw new ConflictException({
        error: `La máscara de numeración ${mascara} no la maneja aún la aplicación web: registre el recibo en integros.`,
      });
    }
    return { mascara, prueba };
  }

  /**
   * Registra y valida un recibo libre dentro de `tx`: encabezado, medios, líneas, consecutivo,
   * asiento recibo_caja, entrada al banco y auditoría. `tx` debe tener el candado `CANDADO_RECIBOS`.
   */
  async registrarLibreEnTx(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    r: ReciboLibreMotor,
    previo: PrevioRecibo,
  ): Promise<{ idRecibo: number; ref: string }> {
    const ahora = formatearFechaHora(this.reloj.ahora());
    const idsCuentas = r.medios.map((m) => m.idCuenta);
    if (idsCuentas.length === 0) {
      throw new BadRequestException({ error: 'Elige al menos un medio de pago con valor.' });
    }
    if (new Set(idsCuentas).size !== idsCuentas.length) {
      throw new BadRequestException({ error: 'Una cuenta está repetida en los medios de pago.' });
    }
    const suma = (xs: Decimal[]) => xs.reduce((s, x) => s.sumar(x), CERO);
    const entrada = suma(r.medios.map((m) => Decimal.desdeTexto(m.valor)));
    const debitos = suma(r.lineas.map((l) => l.debito)).sumar(entrada);
    const creditos = suma(r.lineas.map((l) => l.credito));
    if (debitos.restar(creditos).redondear(2).absoluto().mayorQue(CERO)) {
      throw new BadRequestException({
        error: `El recibo no cuadra: débitos (con lo que entra a los bancos) ${dineroRecibo(debitos.toString())}, créditos ${dineroRecibo(creditos.toString())}.`,
      });
    }

    const tercero = await this.repositorio.usuario(tx, r.idUsuarioTercero);
    if (!tercero) {
      throw new NotFoundException({ error: 'El usuario del recibo no existe o está inactivo.' });
    }

    // Cuentas bancarias a donde entra el dinero: existen, abiertas y con cuenta contable.
    const bancos = new Map(
      (await this.repositorio.cuentasBancarias(tx, idsCuentas, actor.entity)).map((c) => [c.id, c]),
    );
    for (const id of idsCuentas) {
      const c = bancos.get(id);
      if (!c || c.cerrada) {
        throw new BadRequestException({
          error: 'La cuenta a donde entra el dinero no existe o está cerrada.',
        });
      }
      if (!c.contable) {
        throw new ConflictException({
          error: `La cuenta ${c.nombre} no tiene cuenta contable (${c.numeroCuenta || 'vacía'}): configúrela antes de usarla.`,
        });
      }
    }

    // Líneas: cuenta del PUC hoja y activa.
    const puc = await this.repositorio.cuentasPuc(tx, [...new Set(r.lineas.map((l) => l.cuenta))]);
    const cuentaDe = (l: LineaReciboMotor, n: number): CuentaPucRecibo => {
      const c = puc.get(l.cuenta);
      // Corrige integros: no revisaba que la cuenta existiera, fuera hoja ni estuviera activa.
      if (!c) {
        throw new ConflictException({
          error: `Línea ${n}: la cuenta ${l.cuenta} no existe en el plan de cuentas.`,
        });
      }
      if (!c.activa) {
        throw new ConflictException({ error: `Línea ${n}: la cuenta ${l.cuenta} está inactiva.` });
      }
      if (!c.hoja) {
        throw new ConflictException({
          error: `Línea ${n}: la cuenta ${l.cuenta} tiene subcuentas; use una de ellas.`,
        });
      }
      return c;
    };
    const lineas = r.lineas.map((l, i) => ({ ...l, puc: cuentaDe(l, i + 1) }));

    // Encabezado, medios y líneas (guardarPago tipo 3).
    const idRecibo = await this.repositorio.crearRecibo(tx, {
      idUsuarioTercero: tercero.id,
      total: entrada.toString(),
      observacion: r.observacion,
      fecha: r.fecha,
      idUsuario: actor.id,
      ahora,
    });
    for (const m of r.medios) {
      await this.repositorio.metodo(tx, {
        idRecibo,
        valor: m.valor,
        idCuenta: m.idCuenta,
        cuentaContable: bancos.get(m.idCuenta)?.numeroCuenta ?? null,
        ahora,
      });
    }
    for (const l of lineas) {
      await this.repositorio.movimiento(tx, {
        idRecibo,
        cuenta: l.puc.codigo,
        detalle: l.detalle,
        descripcion: l.descripcion,
        debito: l.debito.toString(),
        credito: l.credito.toString(),
        ahora,
      });
    }

    // Validación: consecutivo bajo el candado y estado 10.
    const existentes = await this.repositorio.refs(tx, previo.prueba.like);
    const ref = (armarConsecutivo(previo.mascara, ahora.slice(0, 10), existentes) ?? previo.prueba)
      .ref;
    await this.repositorio.validar(tx, { id: idRecibo, ref, idUsuario: actor.id, ahora });

    // Asiento recibo_caja: los bancos al débito y las líneas como getMovimientoLibre.
    const filas = [
      ...r.medios.map((m) => {
        const c = bancos.get(m.idCuenta)?.contable;
        return {
          grupo: c?.grupo === null || c?.grupo === undefined ? '' : String(c.grupo),
          cuenta: c?.codigo ?? '',
          mov: {
            cuenta: c?.codigo ?? '',
            nombre: c?.nombre ?? '',
            naturaleza: 'D' as const,
            valor: m.valor,
            etiqueta: r.observacion,
            detalle: null,
          },
        };
      }),
      ...lineas.map((l) => {
        const credito = l.credito.mayorQue(CERO);
        return {
          grupo: l.puc.grupo === null ? '' : String(l.puc.grupo),
          cuenta: l.puc.codigo,
          mov: {
            cuenta: l.puc.codigo,
            nombre: l.puc.nombre,
            naturaleza: credito ? ('C' as const) : ('D' as const),
            valor: (credito ? l.credito : l.debito).toString(),
            etiqueta: l.descripcion,
            detalle: l.detalle || null,
          },
        };
      }),
    ];
    const movimientos: MovimientoRecibo[] = ordenar(filas)
      .map((f) => f.mov)
      .filter((m) => Decimal.desdeTexto(m.valor).mayorQue(CERO));
    const fecha = await this.periodos.fechaParaContabilizar(
      tx,
      actor.entity,
      r.fecha,
      DOC_TYPE_RECIBO,
      { idUsuario: actor.id, origen: r.origen, idDoc: idRecibo, docRef: ref },
    );
    if ('error' in fecha) throw new ConflictException({ error: fecha.error });
    try {
      await this.repositorio.asiento(tx, {
        idRecibo,
        ref,
        fecha: fecha.fecha,
        fechaDocumento: fecha.original ?? fecha.fecha,
        idUsuarioTercero: tercero.id,
        idUsuario: actor.id,
        ahora,
        movimientos,
      });
    } catch (err) {
      const msg = await this.periodos.mensajeDesdeError(
        actor.entity,
        err,
        'contabilizar este documento',
      );
      if (msg) throw new ConflictException({ error: msg });
      throw err;
    }

    // Banco: lo que entra por cada medio (una línea por cuenta bancaria).
    // Corrige integros: la etiqueta podía traer el HTML de la observación.
    const etiqueta =
      r.observacion.trim() !== '' ? r.observacion.trim().slice(0, 250) : `Recibo ${ref}`;
    for (const m of r.medios) {
      if (!Decimal.desdeTexto(m.valor).mayorQue(CERO)) continue;
      await this.repositorio.lineaBanco(tx, {
        idRecibo,
        ref,
        idCuenta: m.idCuenta,
        fecha: r.fecha,
        valor: m.valor,
        codigoModo: bancos.get(m.idCuenta)?.caja ? 'LIQ' : 'VIR',
        etiqueta,
        idUsuario: actor.id,
        ahora,
      });
    }

    // Auditoría del recibo (foto de integrosPagosTabsFoto).
    const cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }> = [];
    const poner = (campo: string, et: string, v: string) => {
      if (v !== '') cambios.push({ campo, etiqueta: et, antes: '', despues: v });
    };
    poner('ref', 'Referencia', ref);
    poner('estado', 'Estado', 'Validado');
    poner('fecha_recibido', 'Fecha de elaboración', r.fecha);
    poner('tipo', 'Tipo', 'Libre');
    poner('fk_soc', 'Cliente', tercero.nombre);
    poner('amount', 'Valor recibido', dineroRecibo(entrada.toString()));
    poner('observacion', 'Observaciones', r.observacion);
    poner('fk_user_creat', 'Creado por', actor.login);
    for (const m of r.medios) {
      poner(
        `metodo_${m.idCuenta}`,
        `Método de pago: ${bancos.get(m.idCuenta)?.nombre || `#${m.idCuenta}`}`,
        dineroRecibo(m.valor),
      );
    }
    const orden = new Map<string, number>();
    for (const l of lineas) {
      const cta = l.puc.codigo;
      const k = (orden.get(cta) ?? 0) + 1;
      orden.set(cta, k);
      const partes = [
        ...(l.debito.mayorQue(CERO) ? [`Débito ${dineroRecibo(l.debito.toString())}`] : []),
        ...(l.credito.mayorQue(CERO) ? [`Crédito ${dineroRecibo(l.credito.toString())}`] : []),
        `Detalle: ${l.detalle}`,
        `Descripción: ${l.descripcion}`,
      ];
      poner(
        `mov_${cta}_${k}`,
        // Como integros: sin recortar (el nombre de la cuenta puede traer espacios al final).
        `Línea contable ${cta} ${l.puc.nombre}${k > 1 ? ` (${k})` : ''}`,
        partes.join(' · '),
      );
    }
    await this.repositorio.auditoria(tx, { idRecibo, idUsuario: actor.id, ahora, cambios });

    return { idRecibo, ref };
  }

  /**
   * Anula un recibo libre dentro de `tx` (anularPago + _revertirEfectosPago): quita la entrada al
   * banco y el asiento. Si el asiento es de un periodo cerrado registra el asiento y el movimiento
   * de banco contrarios con fecha de hoy. `tx` debe tener el candado `CANDADO_RECIBOS`.
   */
  async anularEnTx(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    idRecibo: number,
    origen: string,
  ): Promise<ReciboAnulado> {
    if (!Number.isInteger(idRecibo) || idRecibo <= 0) {
      throw new BadRequestException({ error: 'Recibo inválido.' });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    const hoy = ahora.slice(0, 10);

    const rc = await this.repositorio.reciboParaAnular(tx, idRecibo);
    if (!rc) throw new NotFoundException({ error: 'El recibo de caja no existe.' });
    if (rc.estado === 20) throw new ConflictException({ error: 'Este documento ya está anulado.' });
    if (rc.estado !== 10) {
      throw new ConflictException({ error: `El recibo ${rc.ref} no está validado.` });
    }
    if (rc.tipo !== 3 || rc.tipoTercero !== 3 || rc.complejo) {
      throw new ConflictException({
        error: `El recibo ${rc.ref} no es un recibo libre de un usuario: anúlelo en integros.`,
      });
    }

    // Periodo: con el asiento en un mes cerrado se anula por reversa (hoy debe estar abierto).
    const cerrado = await this.periodos.asientoCerrado(
      actor.entity,
      await this.repositorio.fechasAsiento(tx, idRecibo),
      DOC_TYPE_RECIBO,
    );
    if (cerrado) {
      const msg = await this.periodos.validarFecha(
        actor.entity,
        hoy,
        DOC_TYPE_RECIBO,
        'anular este documento con fecha de hoy',
        { idUsuario: actor.id, origen, idDoc: idRecibo, docRef: rc.ref },
      );
      if (msg) throw new ConflictException({ error: msg });
    }

    // Banco: ninguna línea conciliada.
    const lineas = await this.repositorio.lineasBanco(tx, idRecibo);
    const conciliada = lineas.find((l) => l.conciliada);
    if (conciliada) {
      throw new ConflictException({ error: mensajeConciliadoRecibo(conciliada, rc.ref) });
    }

    if (cerrado) {
      await this.repositorio.asientoContrario(tx, {
        id: idRecibo,
        hoy: `${hoy} 00:00:00`,
        idUsuario: actor.id,
        ahora,
      });
      for (const l of lineas) {
        await this.repositorio.reversarLineaBanco(tx, {
          linea: l,
          idRecibo,
          ref: rc.ref,
          hoy,
          idUsuario: actor.id,
          ahora,
        });
      }
      await this.periodos.anotarReversa(tx, actor.entity, {
        idBloqueo: cerrado.idBloqueo,
        docType: DOC_TYPE_RECIBO,
        idUsuario: actor.id,
        origen,
        idDoc: idRecibo,
        docRef: rc.ref,
        detalle: `Asiento contrario con fecha ${hoy}`,
      });
    } else {
      try {
        await this.repositorio.borrarAsiento(tx, idRecibo);
      } catch (err) {
        const msg = await this.periodos.mensajeDesdeError(
          actor.entity,
          err,
          'anular este documento',
        );
        if (msg) throw new ConflictException({ error: msg });
        throw err;
      }
      for (const l of lineas) await this.repositorio.borrarLineaBanco(tx, l.id);
    }

    await this.repositorio.marcarAnulado(tx, { id: idRecibo, idUsuario: actor.id, ahora });
    await this.repositorio.auditoria(tx, {
      idRecibo,
      idUsuario: actor.id,
      ahora,
      cambios: [{ campo: 'estado', etiqueta: 'Estado', antes: 'Validado', despues: 'Anulado' }],
    });

    return {
      idRecibo,
      ref: rc.ref,
      mensaje: cerrado
        ? `Registro anulado. Como ${cerrado.periodo} está cerrado, su contabilidad no se tocó: se registró el asiento contrario con fecha de hoy.`
        : 'Registro anulado correctamente.',
    };
  }
}
