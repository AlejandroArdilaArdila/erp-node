import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { AppConfig, Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { candadoPagos } from './venta-pos-pasos.js';
import {
  type CuentaContable,
  type FacturaPorPagar,
  type LineaAsiento,
  PagosFacturasRepositorio,
} from './pagos-facturas.repositorio.js';

const VALOR = /^\d{1,15}(\.\d{1,2})?$/;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

const esquema = z
  .object({
    facturas: z
      .array(
        z
          .object({
            id: z.number().int().positive(),
            valor: z
              .union([z.string(), z.number()])
              .transform((v) => String(v).trim().replace(',', '.'))
              .refine(
                (v) => VALOR.test(v) && Number(v) > 0,
                'Cada valor a pagar debe ser mayor que cero',
              ),
          })
          .strict(),
      )
      .min(1, 'Elija al menos una factura')
      .max(100, 'Máximo 100 facturas por pago'),
    idCuenta: z.number({ error: 'Elija la cuenta donde entra el dinero' }).int().positive(),
    modo: z
      .string({ error: 'Elija el modo de pago' })
      .trim()
      .min(1, 'Elija el modo de pago')
      .max(6),
    fecha: z.string().regex(FECHA, 'Fecha inválida'),
    numero: z
      .string()
      .trim()
      .max(50)
      .nullish()
      .transform((v) => v ?? ''),
    nota: z
      .string()
      .trim()
      .max(2000)
      .nullish()
      .transform((v) => v ?? ''),
  })
  .strict();

/** Dinero como la auditoría de integros (integrosPagosTabsDinero): $ 1.234.567,5 */
export function dineroAuditoria(valor: string): string {
  const d = Decimal.desdeTexto(valor).redondear(2);
  const [ent = '0', dec = ''] = d.absoluto().toString().split('.');
  const miles = ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const decimales = dec ? `,${dec.padEnd(2, '0')}` : '';
  return `$ ${d.mayorQue(Decimal.CERO) || d.toString() === '0' ? '' : '-'}${miles}${decimales}`;
}

/**
 * Reparte el abono entre las cuentas por cobrar en proporción a su saldo; la última toma el residuo
 * (repartirAbonoCuentas de integros, en decimal exacto).
 */
export function repartirAbono(
  valor: string,
  cuentas: CuentaContable[],
): Array<[CuentaContable, string]> {
  const v = Decimal.desdeTexto(valor);
  if (cuentas.length === 1) return [[cuentas[0], v.toString()]];
  const total = cuentas.reduce((s, c) => s.sumar(Decimal.desdeTexto(c.neto ?? '0')), Decimal.CERO);
  let asignado = Decimal.CERO;
  return cuentas.map((c, i) => {
    const parte =
      i === cuentas.length - 1
        ? v.restar(asignado).redondear(2)
        : v
            .multiplicar(Decimal.desdeTexto(c.neto ?? '0'))
            .dividir(total)
            .redondear(2);
    asignado = asignado.sumar(parte);
    return [c, parte.toString()];
  });
}

/**
 * Consecutivo del recibo con la máscara de integros (INTEGROS_RECIBOCAJA_MASCARA, motor
 * get_next_value de Dolibarr): texto fijo, {yy} {yyyy} {mm} {dd} y un contador {000…} global.
 * Devuelve null si la máscara usa algo que aquí no se maneja (reinicios {@…}, tercero, etc.).
 */
export function armarConsecutivo(
  mascara: string,
  fecha: string,
  existentes: string[],
): { like: string; ref: string } | null {
  const [a = '', m = '', d = ''] = fecha.split('-');
  const partes = mascara.split(/(\{[^}]*\})/).filter((x) => x !== '');
  let like = '';
  let regex = '';
  const armar: Array<(n: number) => string> = [];
  let ancho = 0;
  for (const p of partes) {
    const token = /^\{(.*)\}$/.exec(p)?.[1];
    if (token === undefined) {
      like += p.replace(/[\\%_]/g, (c) => `\\${c}`);
      regex += p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      armar.push(() => p);
    } else if (/^0+$/.test(token)) {
      ancho = token.length;
      like += '%';
      regex += '(\\d+)';
      armar.push((n) => String(n).padStart(ancho, '0'));
    } else if (token === 'yy' || token === 'yyyy' || token === 'mm' || token === 'dd') {
      const valor = token === 'yy' ? a.slice(2) : token === 'yyyy' ? a : token === 'mm' ? m : d;
      like += '_'.repeat(valor.length);
      regex += `\\d{${valor.length}}`;
      armar.push(() => valor);
    } else {
      return null;
    }
  }
  if (ancho === 0) return null;
  const re = new RegExp(`^${regex}$`);
  const maximo = existentes.reduce((mx, r) => {
    const x = re.exec(r)?.[1];
    return x ? Math.max(mx, Number(x)) : mx;
  }, 0);
  return { like, ref: armar.map((f) => f(maximo + 1)).join('') };
}

export interface PagoRegistrado {
  idPago: number;
  refPago: string;
  idRecibo: number;
  refRecibo: string;
  /** Avisos para quien registró (p. ej. recibo sin numeración configurada). */
  avisos: string[];
}

/**
 * Registrar el pago de facturas de cliente con su recibo de caja (custom/integros/facture/paiement.php,
 * pago normal: sin descuento ni reembolso de notas crédito). Mismos datos que integros: pago de
 * Dolibarr (PAYaamm-nnnn), factura pagada con su evento, línea de banco, recibo de caja validado con
 * su detalle y método, asiento contable (motor de integros, diario y terceros igual que integros por
 * ahora: decisión 2026-12-01) y auditoría. Todo en una transacción. Permiso facture.paiement. Ver
 * docs/pagos-facturas.md.
 *
 * Corrige integros:
 *  - no se paga más de lo pendiente (integros solo avisaba) y las facturas se bloquean por id: dos
 *    pagos a la vez no la pagan dos veces;
 *  - la cuenta donde entra el dinero debe tener cuenta contable (si no, integros dejaba el asiento
 *    descuadrado, solo con el crédito a la cartera);
 *  - la cuenta por cobrar de la plantilla contable se busca bien (la consulta de integros falla con
 *    ONLY_FULL_GROUP_BY);
 *  - el consecutivo del recibo se toma bajo el candado de pagos (integros: MAX+1 sin candado); sin
 *    máscara queda (PROVn) como integros, con aviso;
 *  - no se regenera el PDF de la factura (se genera al abrirlo, siempre actualizado).
 */
@Injectable()
export class PagosFacturasService {
  constructor(
    private readonly repositorio: PagosFacturasRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly config: AppConfig,
    private readonly reloj: Reloj,
  ) {}

  /** ¿El motor contable de integros corre para esta empresa? (NIT = licencia). */
  private async contabilidadActiva(): Promise<boolean> {
    const licencia = this.config.licenciaContableNit;
    if (!licencia) return false;
    const v = await this.constantes.valores(['MAIN_INFO_SIREN']);
    return (v.get('MAIN_INFO_SIREN') ?? '').trim() === licencia;
  }

  /** Datos para la pantalla de pago: facturas pendientes del tercero, cuentas y modos. */
  async opciones(actor: UsuarioAutenticado, idTercero: number) {
    const [facturas, cuentas, modos, activa] = await Promise.all([
      idTercero > 0
        ? this.repositorio.pendientesDeTercero(idTercero, actor.entity)
        : Promise.resolve([]),
      this.repositorio.cuentasBancarias(actor.entity),
      this.repositorio.modosPago(),
      this.contabilidadActiva(),
    ]);
    return {
      facturas,
      cuentas,
      modos,
      contabilidadActiva: activa,
      motivo: activa
        ? null
        : 'La contabilidad de integros no está habilitada para el NIT de la empresa: los pagos con recibo de caja no se pueden registrar.',
    };
  }

  async registrar(
    actor: UsuarioAutenticado,
    entrada: unknown,
    puedePagar: boolean,
  ): Promise<PagoRegistrado> {
    if (!actor.admin && !puedePagar) {
      throw new ForbiddenException({ error: 'No tiene permiso para registrar pagos de facturas.' });
    }
    const r = esquema.safeParse(entrada);
    if (!r.success) {
      throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos inválidos.' });
    }
    const e = r.data;
    const ids = e.facturas.map((f) => f.id);
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException({ error: 'Una factura está repetida en el pago.' });
    }
    if (!(await this.contabilidadActiva())) {
      // Igual que integros: sin la licencia contable el pago con recibo de caja no se registra.
      throw new ConflictException({
        error:
          'La contabilidad de integros no está habilitada para el NIT de la empresa: no se puede registrar el pago con su recibo de caja.',
      });
    }
    const mascara =
      (await this.constantes.valores(['INTEGROS_RECIBOCAJA_MASCARA'])).get(
        'INTEGROS_RECIBOCAJA_MASCARA',
      ) ?? '';
    const ahora = formatearFechaHora(this.reloj.ahora());
    const fechaPago = `${e.fecha} 12:00:00`;
    const aamm = `${e.fecha.slice(2, 4)}${e.fecha.slice(5, 7)}`;
    const total = e.facturas
      .reduce((s, f) => s.sumar(Decimal.desdeTexto(f.valor)), Decimal.CERO)
      .toString();

    return this.transacciones.ejecutarConBloqueo(candadoPagos(`PAY${aamm}-`), async (tx) => {
      const avisos: string[] = [];
      const facturas = await this.repositorio.facturas(tx, ids, actor.entity, true);
      const porId = new Map(facturas.map((f) => [f.id, f]));
      const idTercero = facturas[0]?.idTercero ?? 0;
      for (const p of e.facturas) {
        const f = porId.get(p.id);
        if (!f) throw new BadRequestException({ error: `La factura #${p.id} no existe.` });
        if (f.estado !== 1 || f.pagada) {
          throw new ConflictException({ error: `La factura ${f.ref} no está pendiente de pago.` });
        }
        if (f.tipo !== 0 && f.tipo !== 1) {
          throw new ConflictException({
            error: `La factura ${f.ref} no es una factura de venta (las notas crédito y anticipos siguen en Dolibarr).`,
          });
        }
        if (f.idTercero !== idTercero) {
          throw new BadRequestException({
            error: 'Todas las facturas del pago deben ser del mismo cliente.',
          });
        }
        const pendiente = Decimal.desdeTexto(f.total)
          .restar(Decimal.desdeTexto(f.pagado))
          .redondear(2);
        if (Decimal.desdeTexto(p.valor).mayorQue(pendiente)) {
          throw new ConflictException({
            error: `A la factura ${f.ref} le faltan ${dineroAuditoria(pendiente.toString())}: no se puede pagar ${dineroAuditoria(p.valor)}.`,
          });
        }
      }
      const tercero = await this.repositorio.tercero(tx, idTercero);
      if (!tercero) throw new BadRequestException({ error: 'El cliente de la factura no existe.' });
      const cuenta = await this.repositorio.cuentaBancaria(tx, e.idCuenta, actor.entity);
      if (!cuenta || cuenta.cerrada)
        throw new BadRequestException({
          error: 'La cuenta donde entra el dinero no existe o está cerrada.',
        });
      if (!cuenta.contable) {
        throw new ConflictException({
          error: `La cuenta ${cuenta.nombre} no tiene cuenta contable (${cuenta.numeroCuenta || 'vacía'}): configúrela antes de recibir pagos en ella.`,
        });
      }
      const modo = await this.repositorio.modoPago(tx, e.modo);
      if (!modo)
        throw new BadRequestException({ error: 'El modo de pago no existe o está inactivo.' });

      // Cuenta por cobrar de cada factura (antes de escribir nada).
      const cxc = new Map<number, CuentaContable[]>();
      for (const p of e.facturas) {
        const f = porId.get(p.id) as FacturaPorPagar;
        let cuentas = await this.repositorio.cuentasPorCobrarDelAsiento(tx, f.id, f.ref);
        if (cuentas.length === 0) {
          const plantilla = await this.repositorio.cuentasPorCobrarDePlantilla(
            tx,
            f.id,
            f.tipo,
            tercero.clasificacion,
          );
          if (plantilla.length > 1) {
            throw new ConflictException({
              error: `La factura ${f.ref} tiene productos con distintas cuentas por cobrar en su plantilla contable: regístrela en Dolibarr.`,
            });
          }
          cuentas = plantilla;
        }
        if (cuentas.length === 0) {
          const si = await this.repositorio.cuentaSaldoInicial(tx, f.id, f.ref);
          if (si) cuentas = [si];
        }
        if (cuentas.length === 0) {
          throw new ConflictException({
            error: `La factura ${f.ref} no tiene cuenta por cobrar: ni en su asiento, ni en la plantilla contable de sus productos, ni en un saldo inicial.`,
          });
        }
        cxc.set(f.id, cuentas);
      }

      // 1. Pago de Dolibarr (Paiement::create) y facturas pagadas.
      const refPago = await this.repositorio.siguienteRefPago(tx, aamm, actor.entity);
      const idPago = await this.repositorio.crearPago(tx, {
        ref: refPago,
        entity: actor.entity,
        ahora,
        fechaPago,
        total,
        idModo: modo.id,
        numero: e.numero,
        nota: e.nota,
        idUsuario: actor.id,
      });
      const agenda = await this.constantes.valores([
        'MAIN_MODULE_AGENDA',
        'MAIN_AGENDA_ACTIONAUTO_BILL_PAYED',
      ]);
      const eventoPagada = Boolean(
        agenda.get('MAIN_MODULE_AGENDA') && agenda.get('MAIN_AGENDA_ACTIONAUTO_BILL_PAYED'),
      );
      for (const p of e.facturas) {
        const f = porId.get(p.id) as FacturaPorPagar;
        await this.repositorio.lineaPago(tx, {
          idPago,
          idFactura: f.id,
          valor: p.valor,
          monedaCodigo: f.monedaCodigo,
          monedaTasa: f.monedaTasa,
        });
        const resta = Decimal.desdeTexto(f.total)
          .restar(Decimal.desdeTexto(f.pagado))
          .restar(Decimal.desdeTexto(p.valor))
          .redondear(2);
        if (!resta.mayorQue(Decimal.CERO)) {
          await this.repositorio.marcarPagada(tx, f.id, actor.id, ahora);
          if (eventoPagada) {
            const titulo = `La factura ${f.ref} cambió a pagada`;
            await this.repositorio.evento(tx, {
              codigo: 'AC_BILL_PAYED',
              titulo,
              nota: `${titulo}\nInvoice set to paid by the payment->create() of payment ${refPago} because the remain to pay is 0`,
              idTercero: f.idTercero,
              idElemento: f.id,
              tipoElemento: 'invoice',
              idUsuario: actor.id,
              ahora,
              entity: actor.entity,
            });
          }
        }
      }

      // 2. Recibo de caja (ContabilidadPagos::guardarPago), su método y su validación.
      const idRecibo = await this.repositorio.crearRecibo(tx, {
        idTercero,
        idPago,
        total,
        observacion: e.nota,
        fechaRecibido: fechaPago,
        idUsuario: actor.id,
        ahora,
      });
      for (const p of e.facturas)
        await this.repositorio.detalleRecibo(tx, idRecibo, p.id, p.valor, ahora);
      await this.repositorio.metodoRecibo(tx, {
        idRecibo,
        total,
        idCuenta: cuenta.id,
        cuentaContable: cuenta.numeroCuenta,
        ahora,
      });
      let refRecibo = `(PROV${idRecibo})`;
      if (mascara.trim() === '') {
        avisos.push(
          'El recibo de caja quedó con número provisional: falta configurar la numeración (INTEGROS_RECIBOCAJA_MASCARA).',
        );
      } else {
        const prueba = armarConsecutivo(mascara.trim(), e.fecha, []);
        if (!prueba) {
          avisos.push(
            'La numeración de recibos de caja usa una máscara que la aplicación web aún no maneja: el recibo quedó con número provisional.',
          );
        } else {
          const existentes = await this.repositorio.refsRecibo(tx, prueba.like);
          refRecibo = (armarConsecutivo(mascara.trim(), e.fecha, existentes) ?? prueba).ref;
        }
      }
      await this.repositorio.validarRecibo(tx, idRecibo, refRecibo, actor.id, ahora);

      // 3. Asiento (motor de integros, caso recibo_caja): débito a la cuenta del dinero, crédito a la
      //    cartera de cada factura. Agrupado por grupo y cuenta en el orden en que aparecen.
      const lineas: LineaAsiento[] = [
        {
          grupo: cuenta.contable.grupo ?? '',
          cuenta: cuenta.contable.codigo,
          nombre: cuenta.contable.nombre,
          valor: total,
          naturaleza: 'D',
          fkDoc: idRecibo,
          amarreRef: null,
          amarreTipo: null,
          tipoTercero: 2,
          codigoTercero: tercero.codigoCliente,
          base: '0',
        },
      ];
      for (const p of e.facturas) {
        const f = porId.get(p.id) as FacturaPorPagar;
        for (const [c, valor] of repartirAbono(p.valor, cxc.get(f.id) ?? [])) {
          const grupo = c.grupo ?? 12;
          lineas.push({
            grupo,
            cuenta: c.codigo,
            nombre: c.nombre ?? 'Deudores nacionales',
            valor,
            naturaleza: 'C',
            fkDoc: f.id,
            amarreRef: f.ref,
            amarreTipo: 'customer_invoice',
            tipoTercero: 1,
            codigoTercero: null,
            base: [4, 6, 7, 8, 9, 10, 11].includes(Number(grupo)) ? f.subtotal : '0',
          });
        }
      }
      const ordenadas = ordenarComoIntegros(lineas).filter((l) =>
        Decimal.desdeTexto(l.valor).mayorQue(Decimal.CERO),
      );
      try {
        await this.repositorio.asiento(tx, {
          idRecibo,
          ref: refRecibo,
          fecha: e.fecha,
          idTercero,
          observacion: e.nota,
          idUsuario: actor.id,
          ahora,
          lineas: ordenadas,
        });
      } catch (err) {
        // El trigger de la base rechaza asientos en periodos cerrados por contabilidad.
        const msg = String(
          (err as { cause?: { sqlMessage?: string } }).cause?.sqlMessage ?? (err as Error).message,
        );
        if (/cerrad/i.test(msg)) {
          throw new ConflictException({
            error: `No se puede registrar el pago con fecha ${e.fecha}: el periodo está cerrado por contabilidad.`,
          });
        }
        throw err;
      }

      // 4. Banco (Paiement::addPaymentToBank).
      await this.repositorio.lineaBanco(tx, {
        idPago,
        idCuenta: cuenta.id,
        fecha: e.fecha,
        total,
        codigoModo: modo.codigo,
        numero: e.numero,
        idTercero,
        nombreTercero: tercero.nombre,
        idUsuario: actor.id,
        ahora,
      });

      // 5. Auditoría del recibo (foto de integrosPagosTabsFoto como "después").
      const cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }> =
        [];
      const poner = (campo: string, etiqueta: string, valor: string) => {
        if (valor !== '') cambios.push({ campo, etiqueta, antes: '', despues: valor });
      };
      poner('ref', 'Referencia', refRecibo);
      poner('estado', 'Estado', 'Validado');
      poner('fecha_recibido', 'Fecha de elaboración', fechaPago.slice(0, 16));
      poner('tipo', 'Tipo', 'Abono');
      poner('fk_soc', 'Cliente', tercero.nombre);
      poner('amount', 'Valor recibido', dineroAuditoria(total));
      poner('observacion', 'Observaciones', e.nota);
      poner('fk_paiement', 'Pago de Dolibarr', refPago);
      poner('fk_user_creat', 'Creado por', actor.login);
      for (const p of e.facturas) {
        poner(
          `det_fac_${p.id}`,
          `Factura ${porId.get(p.id)?.ref ?? `#${p.id}`}`,
          dineroAuditoria(p.valor),
        );
      }
      poner(`metodo_${cuenta.id}`, `Método de pago: ${cuenta.nombre}`, dineroAuditoria(total));
      await this.repositorio.auditoriaRecibo(tx, { idRecibo, idUsuario: actor.id, ahora, cambios });

      return { idPago, refPago, idRecibo, refRecibo, avisos };
    });
  }
}

/** Orden de setAsientosContables: por grupo (en el orden en que aparece) y dentro, por cuenta. */
export function ordenarComoIntegros(lineas: LineaAsiento[]): LineaAsiento[] {
  const grupos = new Map<string, Map<string, LineaAsiento[]>>();
  for (const l of lineas) {
    const g = String(l.grupo);
    const cuentas = grupos.get(g) ?? new Map<string, LineaAsiento[]>();
    cuentas.set(l.cuenta, [...(cuentas.get(l.cuenta) ?? []), l]);
    grupos.set(g, cuentas);
  }
  return [...grupos.values()].flatMap((c) => [...c.values()].flat());
}
