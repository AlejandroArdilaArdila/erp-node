import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { PeriodosCerradosService } from '@erp/domain/contabilidad';
import { armarConsecutivo } from '@erp/domain/facturacion';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import type { TienePermisoCompras } from './alcance-compras.service.js';
import {
  type CuentaPorPagar,
  errorPartidaDobleEgreso,
  type FacturaEgreso,
  type LibreEgreso,
  movimientosEgreso,
} from './asiento-egreso.js';
import { type LineaDescuento, lineasDescuentoProveedor } from './descuento-egreso.js';
import {
  type CuentaBancariaEgreso,
  type DescuentoDeOrden,
  EgresosProveedorRepositorio,
  type FacturaParaPagar,
} from './egresos-proveedor.repositorio.js';
import type { FotoFactura } from './factura-proveedor-auditoria.js';
import { FacturasProveedorEdicionService } from './facturas-proveedor-edicion.service.js';

const VALOR = /^\d{1,15}(\.\d{1,2})?$/;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const DOC_TYPE = 'certificado_egreso';

const valor = (mensaje: string) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim().replace(',', '.'))
    .refine((v) => VALOR.test(v) && Number(v) > 0, mensaje);

const esquema = z
  .object({
    idProveedor: z.number({ error: 'Elija el proveedor' }).int().positive(),
    facturas: z
      .array(
        z
          .object({
            id: z.number().int().positive(),
            valor: valor('Cada valor a pagar debe ser mayor que cero'),
            /** Descuento por pronto pago, antes de IVA (4c). */
            descuento: valor('El descuento debe ser mayor que cero').nullish(),
          })
          .strict(),
      )
      .min(1, 'Elija al menos una factura')
      .max(100, 'Máximo 100 facturas por egreso'),
    medios: z
      .array(
        z
          .object({
            idCuenta: z
              .number({ error: 'Elija la cuenta de donde sale el dinero' })
              .int()
              .positive(),
            valor: valor('El valor de cada medio de pago debe ser mayor que cero'),
          })
          .strict(),
      )
      .max(10, 'Máximo 10 medios de pago'),
    /** Anticipos del proveedor que se aplican (4c): lo que no sale de los bancos. */
    anticipos: z
      .array(
        z
          .object({
            id: z.number().int().positive(),
            valor: valor('El valor de cada anticipo aplicado debe ser mayor que cero'),
          })
          .strict(),
      )
      .max(20, 'Máximo 20 anticipos por egreso')
      .default([]),
    fecha: z.string().regex(FECHA, 'Fecha inválida'),
    observacion: z
      .string()
      .trim()
      .max(2000)
      .nullish()
      .transform((v) => v ?? ''),
  })
  .strict();

/** integrosPagosTabsDinero: $ 1.234.567 (con dos decimales solo si los tiene). */
export function dineroEgreso(v: string): string {
  const d = Decimal.desdeTexto(v).redondear(2);
  const negativo = Decimal.CERO.mayorQue(d);
  const [ent = '0', dec = '00'] = d.absoluto().toString().split('.');
  const decimales = dec.padEnd(2, '0').slice(0, 2);
  const miles = ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `$ ${negativo ? '-' : ''}${miles}${decimales === '00' ? '' : `,${decimales}`}`;
}

/** number_format(x, 2) de PHP (formato en-US) para los mensajes de integros. */
const formatoEn = (v: Decimal) =>
  v.aNumero().toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export interface EgresoRegistrado {
  idEgreso: number;
  ref: string;
  /** Facturas que quedaron pagadas del todo. */
  pagadas: number[];
}

export interface EgresoAnulado {
  idEgreso: number;
  ref: string;
  /** Facturas que volvieron a quedar pendientes. */
  reabiertas: number[];
  mensaje: string;
}

export interface FacturaPendienteEgreso {
  id: number;
  ref: string;
  refProveedor: string | null;
  fecha: string | null;
  vencimiento: string | null;
  total: string;
  pagado: string;
  pendiente: string;
}

/**
 * Pago de facturas de proveedor con comprobante de egreso de integros (decisión 2026-12-04: el
 * egreso es el documento de pago; desde el 2026-12-08 lleva también los pagos de Dolibarr). Hace en una transacción lo que
 * en integros son dos pasos (guardar el egreso, custom/integros/src/contabilidad/egresos_form.php
 * action=save → ContabilidadPagos::guardarPago, y validarlo, api_contabilidad validarPago): egreso
 * tipo 1 (pago) con su detalle de facturas y sus medios de pago, consecutivo con
 * INTEGROS_COMPROBANTEEGRESOS_MASCARA, estado 10, asiento certificado_egreso, salida de dinero de
 * cada cuenta bancaria, facturas saldadas cerradas (setPaid con su evento) y auditoría. Ver
 * docs/egresos-proveedor.md.
 *
 * Corrige integros:
 *  - no se paga más de lo pendiente (integros solo lo revisaba en el navegador y cerraba facturas
 *    sobrepagadas) y las facturas se bloquean por id: dos pagos a la vez no pagan dos veces;
 *  - cada medio de pago saca su valor de su cuenta (integros sacaba todo de la primera cuenta y
 *    luego "cuadraba" con UPDATE o líneas sueltas);
 *  - una cuenta bancaria sin cuenta contable en el PUC se rechaza (integros la omitía sin aviso y el
 *    asiento quedaba descuadrado);
 *  - con varias cuentas por pagar en la plantilla de los productos se rechaza (integros ponía el
 *    valor completo en cada una);
 *  - el consecutivo se toma bajo candado (integros: MAX+1 sin candado ni índice único) y con la
 *    fecha del egreso (integros usaba la de hoy);
 *  - todo en una sola transacción (integros confirmaba el pago antes del asiento en fourn/paiement.php).
 *
 * La línea de banco se enlaza al egreso como los egresos libres de integros (bank_url
 * payment_egreso_libre). Además, desde el 2026-12-08 (convivencia con integros) cada factura o nota
 * crédito lleva su pago de Dolibarr (paiementfourn, su relación con la factura e
 * integros_paiement_rel, naturaleza normal, sin línea de banco propia): integros, Dolibarr y los
 * informes que restan paiementfourn ven lo pagado. Lo pendiente en erp-node sigue saliendo de los
 * egresos validados.
 */
@Injectable()
export class EgresosProveedorService {
  constructor(
    private readonly repositorio: EgresosProveedorRepositorio,
    private readonly edicion: FacturasProveedorEdicionService,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly periodos: PeriodosCerradosService,
    private readonly reloj: Reloj,
  ) {}

  private exigir(actor: UsuarioAutenticado, tiene: TienePermisoCompras) {
    if (!actor.admin && !tiene('fournisseur.facture.creer') && !tiene('supplier_invoice.creer')) {
      throw new ForbiddenException({ error: 'No tiene permiso para pagar facturas de proveedor.' });
    }
  }

  /** La ficha ofrece "Pagar": factura (o documento soporte) validada con saldo y el permiso. */
  puedePagar(
    actor: UsuarioAutenticado,
    f: { estado: string; tipo: string },
    tiene: TienePermisoCompras,
  ): boolean {
    return (
      (f.estado === 'pendiente' || f.estado === 'parcial') &&
      (f.tipo === 'factura' || f.tipo === 'soporte') &&
      (actor.admin || tiene('fournisseur.facture.creer') || tiene('supplier_invoice.creer'))
    );
  }

  /** Datos de la pantalla de pago: facturas pendientes del proveedor y cuentas bancarias. */
  async opciones(actor: UsuarioAutenticado, idProveedor: number, tiene: TienePermisoCompras) {
    this.exigir(actor, tiene);
    const [facturas, cuentas, cfg] = await Promise.all([
      idProveedor > 0
        ? this.repositorio.pendientesDeProveedor(idProveedor, actor.entity)
        : Promise.resolve([]),
      this.repositorio.cuentasBancarias(actor.entity),
      this.constantes.valores([
        'INTEGROS_COMPROBANTEEGRESOS_MASCARA',
        'INTEGROS_CUENTA_DESCUENTO_PAGO_PROVEEDOR',
      ]),
    ]);
    const mascara = (cfg.get('INTEGROS_COMPROBANTEEGRESOS_MASCARA') ?? '').trim();
    const anticipos = idProveedor > 0 ? await this.repositorio.anticiposConSaldo(idProveedor) : [];
    const notas =
      idProveedor > 0 ? await this.repositorio.notasDeProveedor(idProveedor, actor.entity) : [];
    const descuentosOrden = await this.repositorio.descuentosDeOrdenes(facturas.map((f) => f.id));
    return {
      /** Notas crédito validadas del proveedor con saldo, para aplicarlas en el pago (restan). */
      notas: notas
        .map((n) => ({
          id: n.id,
          ref: n.ref,
          refProveedor: n.refProveedor,
          fecha: n.fecha,
          origen: n.origen,
          total: Decimal.desdeTexto(n.total).absoluto().redondear(2).toString(),
          saldo: pendiente(n).toString(),
        }))
        .filter((n) => Decimal.desdeTexto(n.saldo).mayorQue(Decimal.CERO)),
      /** Anticipos del proveedor con saldo, para aplicarlos en el pago. */
      anticipos: anticipos.map((a) => ({
        id: a.id,
        ref: a.ref,
        fecha: a.fecha,
        total: Decimal.desdeTexto(a.total).redondear(2).toString(),
        saldo: Decimal.desdeTexto(a.saldo).redondear(2).toString(),
      })),
      /** Hay cuenta de descuento por pronto pago configurada. */
      descuento: (cfg.get('INTEGROS_CUENTA_DESCUENTO_PAGO_PROVEEDOR') ?? '').trim() !== '',
      facturas: facturas
        .map((f) => ({
          id: f.id,
          ref: f.ref,
          refProveedor: f.refProveedor,
          fecha: f.fecha,
          vencimiento: f.vencimiento,
          total: Decimal.desdeTexto(f.total).redondear(2).toString(),
          pagado: Decimal.desdeTexto(f.pagado).redondear(2).toString(),
          pendiente: pendiente(f).toString(),
          descuentoOrden: descuentoDeOrden(f.subtotal, descuentosOrden.get(f.id) ?? []),
        }))
        .filter((f) => Decimal.desdeTexto(f.pendiente).mayorQue(Decimal.CERO)),
      cuentas: cuentas.map((c) => ({
        id: c.id,
        nombre: c.nombre,
        cuentaContable: c.numeroCuenta,
        conCuentaContable: c.contable !== null,
      })),
      motivo:
        mascara === ''
          ? 'Por favor configure la MASCARA de numeración en el módulo (INTEGROS_COMPROBANTEEGRESOS_MASCARA).'
          : null,
      hoy: formatearFechaHora(this.reloj.ahora()).slice(0, 10),
    };
  }

  /**
   * Lo que el descuento por pronto pago le baja a la factura (con IVA y retenciones) y lo que hay
   * que pagar para saldarla: para que la pantalla llene el valor antes de registrar.
   */
  async calcularDescuento(
    actor: UsuarioAutenticado,
    idFactura: number,
    descuentoTexto: string,
    tiene: TienePermisoCompras,
  ): Promise<{ ajuste: string; valor: string; lineas: LineaDescuento[] }> {
    this.exigir(actor, tiene);
    const d = descuentoTexto.trim().replace(',', '.');
    if (!VALOR.test(d) || Number(d) <= 0) {
      throw new BadRequestException({ error: 'El descuento debe ser mayor que cero' });
    }
    const cfg = await this.constantes.valores(['INTEGROS_CUENTA_DESCUENTO_PAGO_PROVEEDOR']);
    const cuentaDescuento = (cfg.get('INTEGROS_CUENTA_DESCUENTO_PAGO_PROVEEDOR') ?? '').trim();
    if (cuentaDescuento === '') {
      throw new ConflictException({
        error:
          'Falta configurar la cuenta del descuento recibido de proveedores en Integros › Configuración › Contabilidad.',
      });
    }
    return this.transacciones.ejecutar(async (tx) => {
      const [f] = await this.repositorio.facturas(tx, [idFactura], actor.entity, false);
      if (!f)
        throw new NotFoundException({ error: `La factura de proveedor #${idFactura} no existe.` });
      const r = lineasDescuentoProveedor({
        ref: f.ref,
        subtotal: f.subtotal,
        descuento: d,
        cuentaDescuento,
        asiento: await this.repositorio.asientoFactura(tx, f.id),
      });
      if ('error' in r) throw new ConflictException({ error: r.error });
      const valor = pendiente(f).restar(Decimal.desdeTexto(r.ajuste)).redondear(2);
      if (!valor.mayorQue(Decimal.CERO)) {
        throw new ConflictException({
          error: `El descuento le baja ${dineroEgreso(r.ajuste)} a la factura ${f.ref}: no deja nada por pagar.`,
        });
      }
      return { ajuste: r.ajuste, valor: valor.toString(), lineas: r.lineas };
    });
  }

  async registrar(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<EgresoRegistrado> {
    this.exigir(actor, tiene);
    const r = esquema.safeParse(entrada);
    if (!r.success) {
      throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos inválidos.' });
    }
    return this.registrarEgreso(actor, r.data);
  }

  /**
   * Cruce de una nota crédito con su factura sin dinero (decisión del usuario 2026-12-06: en vez de
   * los dos pagos de Dolibarr sin asiento de integros, cruzarNotaCreditoConFacturaDirecto): un
   * comprobante de egreso por $0 con la factura y la nota en el detalle y su asiento (la cuenta por
   * pagar de la factura al débito y la de la nota al crédito). Lo llama la validación de la nota de
   * anulación, sin el permiso de pagar (como integros).
   */
  async cruzarNotaConFactura(
    actor: UsuarioAutenticado,
    c: {
      idProveedor: number;
      idFactura: number;
      idNota: number;
      /** Sin valor: lo menor entre lo que queda de la nota y lo pendiente de la factura. */
      valor?: string;
      fecha: string;
      observacion: string;
    },
  ): Promise<EgresoRegistrado | null> {
    let valor = c.valor;
    if (valor === undefined) {
      // integrosAnulacionNCCruzar: solo con la factura validada sin pagar; el resto de la nota
      // queda como saldo a favor.
      const docs = await this.transacciones.ejecutar((tx) =>
        this.repositorio.facturas(tx, [c.idFactura, c.idNota], actor.entity, false),
      );
      const f = docs.find((d) => d.id === c.idFactura);
      const n = docs.find((d) => d.id === c.idNota);
      if (!f || !n || f.estado !== 1 || f.pagada || n.estado !== 1 || n.pagada) return null;
      const a = pendiente(f);
      const b = pendiente(n);
      const monto = a.mayorQue(b) ? b : a;
      if (!monto.mayorQue(Decimal.CERO)) return null;
      valor = monto.toString();
    }
    return this.registrarEgreso(actor, {
      idProveedor: c.idProveedor,
      fecha: c.fecha,
      observacion: c.observacion,
      facturas: [
        { id: c.idFactura, valor },
        { id: c.idNota, valor },
      ],
      medios: [],
      anticipos: [],
    });
  }

  private async registrarEgreso(
    actor: UsuarioAutenticado,
    e: z.infer<typeof esquema>,
  ): Promise<EgresoRegistrado> {
    const ids = e.facturas.map((f) => f.id);
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException({ error: 'Una factura está repetida en el egreso.' });
    }
    const idsCuentas = e.medios.map((m) => m.idCuenta);
    if (new Set(idsCuentas).size !== idsCuentas.length) {
      throw new BadRequestException({ error: 'Una cuenta está repetida en los medios de pago.' });
    }
    const suma = (xs: Array<{ valor: string }>) =>
      xs.reduce((s, x) => s.sumar(Decimal.desdeTexto(x.valor)), Decimal.CERO);
    const totalMedios = suma(e.medios);
    const totalAnticipos = suma(e.anticipos);
    const idsAnticipos = e.anticipos.map((a) => a.id);
    if (new Set(idsAnticipos).size !== idsAnticipos.length) {
      throw new BadRequestException({ error: 'Un anticipo está repetido en el egreso.' });
    }
    /**
     * Lo que se paga = lo que sale de los bancos + los anticipos que se aplican, donde lo que se
     * paga son las facturas menos las notas crédito (se sabe al leerlas: dentro de la transacción).
     */
    const cuadre = (total: Decimal) => {
      if (Decimal.CERO.mayorQue(total)) {
        throw new BadRequestException({
          error: `Las notas crédito pasan el valor de las facturas ($${formatoEn(total.absoluto())} de más).`,
        });
      }
      if (e.medios.length === 0 && e.anticipos.length === 0 && total.mayorQue(Decimal.CERO)) {
        throw new BadRequestException({ error: 'No hay métodos de pago asignados.' });
      }
      if (
        total
          .restar(totalMedios)
          .restar(totalAnticipos)
          .absoluto()
          .mayorQue(Decimal.desdeTexto('0.01'))
      ) {
        throw new BadRequestException({
          error:
            e.anticipos.length === 0
              ? `La suma de métodos ($${formatoEn(totalMedios)}) debe ser igual al valor del egreso ($${formatoEn(total)}).`
              : `La suma de métodos y anticipos ($${formatoEn(totalMedios.sumar(totalAnticipos))}) debe ser igual al valor de las facturas ($${formatoEn(total)}).`,
        });
      }
    };

    // Periodo cerrado por contabilidad: se corta antes de escribir (guardarPago de integros).
    const cerrado = await this.periodos.validarFecha(
      actor.entity,
      e.fecha,
      DOC_TYPE,
      'crear un documento con esa fecha',
      { idUsuario: actor.id, origen: 'egresos-proveedor' },
    );
    if (cerrado) throw new ConflictException({ error: cerrado });

    const cfg = await this.constantes.valores([
      'INTEGROS_COMPROBANTEEGRESOS_MASCARA',
      'PREDEFINED_PAYMENT_MODE',
      'INTEGROS_CUENTA_DESCUENTO_PAGO_PROVEEDOR',
      'INTEGROS_CUENTA_ANTICIPO_EGRESO',
      'SUPPLIER_PAYMENT_ADDON',
    ]);
    // Numeración de los pagos de Dolibarr del egreso: solo la de fábrica (SPAYaamm-nnnn).
    const numeracionPagos = (cfg.get('SUPPLIER_PAYMENT_ADDON') ?? '').trim();
    if (numeracionPagos !== '' && numeracionPagos !== 'mod_supplier_payment_bronan') {
      throw new ConflictException({
        error: `La numeración de pagos a proveedores (${numeracionPagos}) no la maneja aún la aplicación web: registre el pago en integros.`,
      });
    }
    const cuentaAnticipo = (cfg.get('INTEGROS_CUENTA_ANTICIPO_EGRESO') ?? '').trim();
    if (e.anticipos.length > 0 && (cuentaAnticipo === '' || cuentaAnticipo === '-1')) {
      throw new ConflictException({
        error:
          'Debe configurar la cuenta contable de anticipo de Egreso en Configuración > Integros antes de continuar.',
      });
    }
    const cuentaDescuento = (cfg.get('INTEGROS_CUENTA_DESCUENTO_PAGO_PROVEEDOR') ?? '').trim();
    const conDescuento = e.facturas.some((f) => f.descuento);
    if (conDescuento && cuentaDescuento === '') {
      throw new ConflictException({
        error:
          'Falta configurar la cuenta del descuento recibido de proveedores en Integros › Configuración › Contabilidad.',
      });
    }
    const mascara = (cfg.get('INTEGROS_COMPROBANTEEGRESOS_MASCARA') ?? '').trim();
    if (mascara === '') {
      throw new ConflictException({
        error: 'Por favor configure la MASCARA de numeración en el módulo.',
      });
    }
    // validarPago numera con get_next_value sin fecha: la de hoy, aunque el egreso sea de otro mes.
    const ahora = formatearFechaHora(this.reloj.ahora());
    const prueba = armarConsecutivo(mascara, ahora.slice(0, 10), []);
    if (!prueba) {
      throw new ConflictException({
        error: `La máscara de numeración ${mascara} no la maneja aún la aplicación web: registre el pago en integros.`,
      });
    }
    const fechaEgreso = `${e.fecha} 00:00:00`;

    return this.transacciones.ejecutarConBloqueo('egresos-consecutivo', async (tx) => {
      // 1. Facturas bloqueadas y revisadas.
      const facturas = await this.repositorio.facturas(tx, ids, actor.entity, true);
      const porId = new Map(facturas.map((f) => [f.id, f]));
      for (const p of e.facturas) {
        const f = porId.get(p.id);
        if (!f)
          throw new NotFoundException({ error: `La factura de proveedor #${p.id} no existe.` });
        if (f.idTercero !== e.idProveedor) {
          throw new BadRequestException({
            error: `La factura ${f.ref} no es del proveedor del egreso.`,
          });
        }
        const nota = f.tipo === 2;
        if (f.estado !== 1 || f.pagada) {
          throw new ConflictException({
            error: nota
              ? `La nota crédito ${f.ref} no está validada o ya se aplicó del todo.`
              : `La factura ${f.ref} no está pendiente de pago.`,
          });
        }
        if (f.tipo !== 0 && !nota) {
          throw new ConflictException({
            error: `La factura ${f.ref} no es una factura estándar: los anticipos y facturas de reemplazo se pagan por ahora en integros.`,
          });
        }
        const falta = pendiente(f);
        // Corrige integros: la nota no se aplica por más de su saldo (integros no lo revisaba).
        if (nota) {
          if (p.descuento) {
            throw new BadRequestException({
              error: `La nota crédito ${f.ref} no lleva descuento por pronto pago.`,
            });
          }
          if (Decimal.desdeTexto(p.valor).mayorQue(falta)) {
            throw new ConflictException({
              error: `A la nota crédito ${f.ref} le quedan ${dineroEgreso(falta.toString())} por aplicar: no se puede aplicar ${dineroEgreso(p.valor)}.`,
            });
          }
          continue;
        }
        // Con descuento, valor + ajuste debe ser lo pendiente (se revisa con el ajuste, en el paso 3).
        if (!p.descuento && Decimal.desdeTexto(p.valor).mayorQue(falta)) {
          throw new ConflictException({
            error: `A la factura ${f.ref} le faltan ${dineroEgreso(falta.toString())}: no se puede pagar ${dineroEgreso(p.valor)}.`,
          });
        }
      }
      cuadre(
        e.facturas.reduce(
          (s, p) =>
            porId.get(p.id)?.tipo === 2
              ? s.restar(Decimal.desdeTexto(p.valor))
              : s.sumar(Decimal.desdeTexto(p.valor)),
          Decimal.CERO,
        ),
      );
      const proveedor = await this.repositorio.proveedor(tx, e.idProveedor);
      if (!proveedor) throw new NotFoundException({ error: 'El proveedor no existe.' });

      // 2. Cuentas bancarias con su cuenta contable.
      const cuentas = new Map(
        (await this.repositorio.cuentasBancariasPorId(tx, idsCuentas, actor.entity)).map((c) => [
          c.id,
          c,
        ]),
      );
      for (const m of e.medios) {
        const c = cuentas.get(m.idCuenta);
        if (!c || c.cerrada) {
          throw new BadRequestException({
            error: 'La cuenta de donde sale el dinero no existe o está cerrada.',
          });
        }
        if (!c.contable) {
          throw new ConflictException({
            error: `La cuenta ${c.nombre} no tiene cuenta contable (${c.numeroCuenta || 'vacía'}): configúrela antes de pagar con ella.`,
          });
        }
      }
      const codigoModo = await this.repositorio.codigoModoPago(
        tx,
        Number(cfg.get('PREDEFINED_PAYMENT_MODE') ?? 0),
      );

      // 2b. Anticipos que se aplican (bloqueados por id): del proveedor, validados y con saldo.
      // Corrige integros: no revisaba de quién era el anticipo ni que alcanzara su saldo.
      const anticipos = new Map(
        (await this.repositorio.anticiposPorId(tx, idsAnticipos)).map((a) => [a.id, a]),
      );
      for (const x of e.anticipos) {
        const a = anticipos.get(x.id);
        if (!a || a.idTercero !== e.idProveedor) {
          throw new ConflictException({
            error: `El anticipo #${x.id} no existe, no está validado o no es del proveedor.`,
          });
        }
        if (Decimal.desdeTexto(x.valor).mayorQue(Decimal.desdeTexto(a.saldo).redondear(2))) {
          throw new ConflictException({
            error: `El anticipo ${a.ref} tiene un saldo de ${dineroEgreso(a.saldo)}: no se puede aplicar ${dineroEgreso(x.valor)}.`,
          });
        }
      }
      const pucAnticipo =
        e.anticipos.length > 0 ? await this.repositorio.cuentaPuc(tx, cuentaAnticipo) : null;
      if (e.anticipos.length > 0 && !pucAnticipo) {
        throw new ConflictException({
          error: `La cuenta de anticipos a proveedores (${cuentaAnticipo}) no existe en el plan de cuentas.`,
        });
      }

      // 3. Cuenta por pagar de cada factura (antes de escribir nada).
      const facturasAsiento: FacturaEgreso[] = [];
      for (const p of e.facturas) {
        const f = porId.get(p.id) as FacturaParaPagar;
        facturasAsiento.push({
          id: f.id,
          ref: f.ref,
          tipo: f.tipo,
          subtotal: f.subtotal,
          centroCostos: f.centroCostos,
          valor: p.valor,
          cuentas: await this.cuentasPorPagar(tx, f, proveedor.clasificacion),
        });
      }

      // 3b. Descuento por pronto pago: líneas de integrosMovimientosDescuentoPago (la factura no se toca).
      const descuentos = new Map<number, { lineas: LineaDescuento[]; ajuste: string }>();
      const libres: LibreEgreso[] = [];
      if (conDescuento) {
        const puc = await this.repositorio.cuentaPuc(tx, cuentaDescuento);
        if (!puc) {
          throw new ConflictException({
            error: `La cuenta del descuento recibido de proveedores (${cuentaDescuento}) no existe en el plan de cuentas.`,
          });
        }
      }
      for (const p of e.facturas) {
        if (!p.descuento) continue;
        const f = porId.get(p.id) as FacturaParaPagar;
        const d = lineasDescuentoProveedor({
          ref: f.ref,
          subtotal: f.subtotal,
          descuento: p.descuento,
          cuentaDescuento,
          asiento: await this.repositorio.asientoFactura(tx, f.id),
        });
        if ('error' in d) throw new ConflictException({ error: d.error });
        const cxp = facturasAsiento.find((x) => x.id === f.id)?.cuentas ?? [];
        if (cxp.length !== 1 || cxp[0]?.codigo !== d.cuentaPorPagar) {
          throw new ConflictException({
            error: `La factura ${f.ref} tiene varias cuentas por pagar: registre el descuento en integros.`,
          });
        }
        // Pronto pago: el descuento cierra la factura (decisión del usuario, como en ventas).
        const falta = pendiente(f);
        const conAjuste = Decimal.desdeTexto(p.valor).sumar(Decimal.desdeTexto(d.ajuste));
        if (conAjuste.restar(falta).absoluto().mayorQue(Decimal.desdeTexto('0.005'))) {
          throw new ConflictException({
            error: `Con el descuento, la factura ${f.ref} baja ${dineroEgreso(d.ajuste)} (con IVA y retenciones): debe pagar ${dineroEgreso(falta.restar(Decimal.desdeTexto(d.ajuste)).toString())} para saldarla.`,
          });
        }
        descuentos.set(f.id, d);
        for (const l of d.lineas) {
          const c = await this.repositorio.cuentaPuc(tx, l.cuenta);
          libres.push({
            cuenta: l.cuenta,
            nombre: c?.nombre ?? null,
            grupo: c?.grupo ?? null,
            debito: l.debito,
            credito: l.credito,
            detalle: l.detalle,
            descripcion: l.descripcion,
            idFactura: l.amarrada ? f.id : null,
          });
        }
      }

      // 4. Egreso (guardarPago): encabezado, detalle y medios de pago.
      const antes = new Map<number, FotoFactura>();
      for (const id of ids) antes.set(id, await this.edicion.fotoAuditoria(tx, id, actor.entity));
      const idEgreso = await this.repositorio.crearEgreso(tx, {
        idProveedor: e.idProveedor,
        // Como integros: el valor del egreso es lo que sale de los bancos (sin los anticipos).
        total: totalMedios.toString(),
        observacion: e.observacion,
        fecha: fechaEgreso,
        idUsuario: actor.id,
        ahora,
      });
      for (const p of e.facturas) await this.repositorio.detalleEgreso(tx, idEgreso, p.id, p.valor);
      for (const x of e.anticipos) {
        await this.repositorio.aplicarAnticipo(tx, {
          idEgreso,
          idAnticipo: x.id,
          valor: x.valor,
          idUsuario: actor.id,
          ahora,
        });
      }
      for (const m of e.medios) {
        await this.repositorio.metodoEgreso(tx, {
          idEgreso,
          idCuenta: m.idCuenta,
          valor: m.valor,
          cuentaContable: (cuentas.get(m.idCuenta) as CuentaBancariaEgreso).numeroCuenta,
        });
      }

      for (const l of libres) {
        await this.repositorio.movimientoEgreso(tx, {
          idEgreso,
          cuenta: l.cuenta,
          detalle: l.detalle,
          descripcion: l.descripcion,
          debito: l.debito,
          credito: l.credito,
          idFactura: l.idFactura,
        });
      }

      // 5. Validación (validarPago): consecutivo bajo el candado y estado 10.
      const existentes = await this.repositorio.refsEgreso(tx, prueba.like);
      const ref = (armarConsecutivo(mascara, ahora.slice(0, 10), existentes) ?? prueba).ref;
      await this.repositorio.validarEgreso(tx, { id: idEgreso, ref, idUsuario: actor.id, ahora });

      // 6. Asiento certificado_egreso.
      const movimientos = movimientosEgreso({
        idEgreso,
        codigoTercero: proveedor.codigoCliente,
        medios: e.medios.map((m) => {
          const c = (cuentas.get(m.idCuenta) as CuentaBancariaEgreso).contable!;
          return { cuenta: c.codigo, nombre: c.nombre, grupo: c.grupo, valor: m.valor };
        }),
        facturas: facturasAsiento,
        libres,
        aplicados:
          pucAnticipo && e.anticipos.length > 0
            ? {
                cuenta: pucAnticipo,
                anticipos: e.anticipos.map((x) => ({
                  id: x.id,
                  ref: anticipos.get(x.id)?.ref ?? '',
                  valor: x.valor,
                })),
              }
            : null,
      });
      const partida = errorPartidaDobleEgreso(movimientos);
      if (partida) throw new ConflictException({ error: partida });
      const fecha = await this.periodos.fechaParaContabilizar(tx, actor.entity, e.fecha, DOC_TYPE, {
        idUsuario: actor.id,
        origen: 'egresos-proveedor',
        idDoc: idEgreso,
        docRef: ref,
      });
      if ('error' in fecha) throw new ConflictException({ error: fecha.error });
      try {
        await this.repositorio.asiento(tx, {
          idEgreso,
          ref,
          fecha: `${fecha.fecha} 00:00:00`,
          fechaDocumento: `${fecha.original ?? fecha.fecha} 00:00:00`,
          idProveedor: e.idProveedor,
          descripcion: e.observacion,
          idUsuario: actor.id,
          movimientos,
        });
      } catch (err) {
        // El trigger de la base rechaza el asiento si el periodo se cerró mientras tanto.
        const msg = await this.periodos.mensajeDesdeError(
          actor.entity,
          err,
          'contabilizar este documento',
        );
        if (msg) throw new ConflictException({ error: msg });
        throw err;
      }

      // 7. Salida de dinero de cada cuenta.
      for (const m of e.medios) {
        const c = cuentas.get(m.idCuenta) as CuentaBancariaEgreso;
        await this.repositorio.lineaBanco(tx, {
          idEgreso,
          ref,
          idCuenta: c.id,
          fecha: e.fecha,
          valor: m.valor,
          codigoModo: codigoModo ?? (c.caja ? 'LIQ' : 'VIR'),
          idProveedor: e.idProveedor,
          nombreProveedor: proveedor.nombre,
          idUsuario: actor.id,
          ahora,
        });
      }

      // 7b. Pagos de Dolibarr (convivencia, decisión 2026-12-08): uno por factura o nota crédito,
      // como registrarPagoFactura de integros, para que integros, Dolibarr y los informes que
      // restan paiementfourn vean lo pagado. Sin línea de banco propia (ya salió en el paso 7).
      const idModo =
        Number(cfg.get('PREDEFINED_PAYMENT_MODE') ?? 0) > 0
          ? Number(cfg.get('PREDEFINED_PAYMENT_MODE'))
          : await this.repositorio.idModoPago(tx, codigoModo ?? 'VIR');
      if (!idModo) {
        throw new ConflictException({
          error: 'Configure el modo de pago por defecto (PREDEFINED_PAYMENT_MODE) antes de pagar.',
        });
      }
      const aamm = `${e.fecha.slice(2, 4)}${e.fecha.slice(5, 7)}`;
      const pagosDolibarr: Array<{
        id: number;
        ref: string;
        factura: FacturaParaPagar;
        valor: Decimal;
      }> = [];
      for (const p of e.facturas) {
        const f = porId.get(p.id) as FacturaParaPagar;
        const nota = f.tipo === 2;
        // Lo que erp-node cuenta como pagado por este egreso: el valor, más el ajuste del descuento
        // por pronto pago (cierra la factura); en la nota crédito, en negativo.
        const valor = nota
          ? Decimal.CERO.restar(Decimal.desdeTexto(p.valor))
          : Decimal.desdeTexto(p.valor).sumar(
              Decimal.desdeTexto(descuentos.get(f.id)?.ajuste ?? '0'),
            );
        if (!valor.absoluto().mayorQue(Decimal.CERO)) continue;
        const refPago = await this.repositorio.siguienteRefPagoProveedor(tx, aamm, actor.entity);
        const idPago = await this.repositorio.pagoDolibarr(tx, {
          ref: refPago,
          entity: actor.entity,
          ahora,
          fechaPago: `${e.fecha} 12:00:00`,
          valor: valor.toString(),
          idModo,
          refEgreso: ref,
          idEgreso,
          idFactura: f.id,
          notaCredito: nota,
          idUsuario: actor.id,
        });
        pagosDolibarr.push({ id: idPago, ref: refPago, factura: f, valor });
      }

      // 8. Facturas saldadas: pagadas (setPaid), con su evento y auditoría.
      const pagadas: number[] = [];
      for (const p of e.facturas) {
        const f = porId.get(p.id) as FacturaParaPagar;
        const ajuste = Decimal.desdeTexto(descuentos.get(f.id)?.ajuste ?? '0');
        const queda = pendiente(f).restar(Decimal.desdeTexto(p.valor)).restar(ajuste);
        if (queda.mayorQue(Decimal.CERO)) continue;
        await this.repositorio.marcarPagada(tx, f.id, actor.id, ahora);
        await this.edicion.auditarPagada(tx, actor, f, antes.get(f.id) as FotoFactura, ahora);
        pagadas.push(f.id);
      }

      // 9. Auditoría del egreso (foto de integrosPagosTabsFoto como "después").
      const cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }> =
        [];
      const poner = (campo: string, etiqueta: string, v: string) => {
        if (v !== '') cambios.push({ campo, etiqueta, antes: '', despues: v });
      };
      poner('ref', 'Referencia', ref);
      poner('estado', 'Estado', 'Validado');
      poner('fecha_recibido', 'Fecha de elaboración', e.fecha);
      poner('tipo', 'Tipo', 'Pago');
      poner(
        'fk_soc',
        'Tercero',
        proveedor.nombre.trim() ? `Proveedor: ${proveedor.nombre.trim()}` : '',
      );
      poner('amount', 'Valor a pagar', dineroEgreso(totalMedios.toString()));
      poner('observacion', 'Observaciones', e.observacion);
      poner('fk_user_creat', 'Creado por', actor.login);
      for (const p of e.facturas) {
        poner(
          `det_fac_${p.id}`,
          `Factura ${porId.get(p.id)?.ref || `#${p.id}`}`,
          dineroEgreso(p.valor),
        );
      }
      for (const m of e.medios) {
        poner(
          `metodo_${m.idCuenta}`,
          `Método de pago: ${cuentas.get(m.idCuenta)?.nombre || `#${m.idCuenta}`}`,
          dineroEgreso(m.valor),
        );
      }
      for (const x of e.anticipos) {
        const refAnticipo = anticipos.get(x.id)?.ref;
        poner(
          `anticipo_${x.id}`,
          `Anticipo aplicado ${refAnticipo || `#${x.id}`}`,
          dineroEgreso(x.valor),
        );
      }
      // Líneas contables (integrosPagosTabsFoto: clave cuenta + orden, en el orden en que se guardan).
      const orden = new Map<string, number>();
      for (const l of libres) {
        const k = (orden.get(l.cuenta) ?? 0) + 1;
        orden.set(l.cuenta, k);
        const partes = [
          ...(Decimal.desdeTexto(l.debito).mayorQue(Decimal.CERO)
            ? [`Débito ${dineroEgreso(l.debito)}`]
            : []),
          ...(Decimal.desdeTexto(l.credito).mayorQue(Decimal.CERO)
            ? [`Crédito ${dineroEgreso(l.credito)}`]
            : []),
          `Detalle: ${l.detalle.trim()}`,
          `Descripción: ${l.descripcion.trim()}`,
          ...(l.idFactura
            ? [`Documento: ${porId.get(l.idFactura)?.ref || `#${l.idFactura}`}`]
            : []),
        ];
        poner(
          `mov_${l.cuenta}_${k}`,
          `Línea contable ${`${l.cuenta} ${l.nombre ?? ''}`.trim()}${k > 1 ? ` (${k})` : ''}`,
          partes.join(' · '),
        );
      }
      // Pagos de Dolibarr del egreso (integrosPagosTabsFoto: "Pago registrado …").
      for (const x of pagosDolibarr) {
        poner(
          `pago_${x.id}_${x.factura.id}_normal`,
          `Pago registrado ${x.ref} - factura ${x.factura.ref || `#${x.factura.id}`}`,
          dineroEgreso(x.valor.toString()),
        );
      }
      await this.repositorio.auditoriaEgreso(tx, { idEgreso, idUsuario: actor.id, ahora, cambios });

      return { idEgreso, ref, pagadas };
    });
  }

  /** La ficha ofrece "Anular" en los egresos de pago validados (el permiso de pagar). */
  puedeAnular(actor: UsuarioAutenticado, tiene: TienePermisoCompras): boolean {
    return actor.admin || tiene('fournisseur.facture.creer') || tiene('supplier_invoice.creer');
  }

  /**
   * Anula un egreso de pago a proveedor (api_contabilidad anularPago + _revertirEfectosPago, una
   * transacción): quita sus pagos de Dolibarr, el dinero que salió del banco y el asiento, y las
   * facturas vuelven a quedar pendientes. Si el asiento es de un periodo cerrado no se toca: se
   * registra el asiento contrario (y el movimiento de banco contrario) con fecha de hoy.
   */
  async anular(
    actor: UsuarioAutenticado,
    idEgreso: number,
    tiene: TienePermisoCompras,
  ): Promise<EgresoAnulado> {
    this.exigir(actor, tiene);
    return this.anularEgreso(actor, idEgreso, [1]);
  }

  /**
   * Anulación común al pago a proveedor (tipo 1), al anticipo (tipo 2) y al egreso libre (tipo 3;
   * EgresosLibresService revisa el permiso y pasa en `revisar` el bloqueo de Nómina, viáticos y
   * anticipos aplicados).
   */
  async anularEgreso(
    actor: UsuarioAutenticado,
    idEgreso: number,
    tipos: Array<1 | 2 | 3>,
    revisar?: (
      tx: Parameters<Parameters<TransaccionesLegado['ejecutar']>[0]>[0],
      egreso: { tipo: number; ref: string },
    ) => Promise<string | null>,
    /** Efectos del módulo que generó el egreso (Nómina), en la misma transacción. */
    alAnular?: (tx: Parameters<Parameters<TransaccionesLegado['ejecutar']>[0]>[0]) => Promise<void>,
  ): Promise<EgresoAnulado> {
    if (!Number.isInteger(idEgreso) || idEgreso <= 0) {
      throw new BadRequestException({ error: 'Egreso inválido.' });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    const hoy = ahora.slice(0, 10);

    // Bajo el mismo candado que registrar: lo pagado de una factura no cambia a medias.
    return this.transacciones.ejecutarConBloqueo('egresos-consecutivo', async (tx) => {
      // 1. El egreso, bloqueado, y lo que no se anula desde aquí.
      const eg = await this.repositorio.egresoParaAnular(tx, idEgreso);
      if (!eg) throw new NotFoundException({ error: 'El comprobante de egreso no existe.' });
      if (eg.estado === 20)
        throw new ConflictException({ error: 'Este documento ya está anulado.' });
      // Borrador (los deja integros): sin asiento, banco ni pagos; anularlo solo cambia el estado,
      // de cualquier tipo, salvo que lo gestione otro módulo (Nómina, viáticos).
      if (eg.estado === 0 && revisar) {
        const motivo = await revisar(tx, eg);
        if (motivo) throw new ConflictException({ error: motivo });
        await this.repositorio.marcarAnulado(tx, idEgreso, actor.id, ahora);
        await this.repositorio.auditoriaEgreso(tx, {
          idEgreso,
          idUsuario: actor.id,
          ahora,
          cambios: [{ campo: 'estado', etiqueta: 'Estado', antes: 'Borrador', despues: 'Anulado' }],
        });
        if (alAnular) await alAnular(tx);
        return { idEgreso, ref: eg.ref, reabiertas: [], mensaje: 'Borrador anulado.' };
      }
      if (eg.estado !== 10) {
        throw new ConflictException({ error: `El egreso ${eg.ref} no está validado.` });
      }
      const deProveedor = tipos.includes(1);
      const noSimple = `El egreso ${eg.ref} no es un pago simple de facturas de proveedor (tiene anticipos, cruces, notas crédito o líneas libres): anúlelo en integros.`;
      if (!tipos.includes(eg.tipo as 1 | 2 | 3)) {
        throw new ConflictException({
          error: deProveedor
            ? noSimple
            : `El egreso ${eg.ref} es un pago de facturas: anúlelo desde la factura.`,
        });
      }
      if ((eg.tipo === 1 && eg.tipoTercero !== 2) || eg.complejo || eg.idPagoEncabezado > 0) {
        throw new ConflictException({
          error: deProveedor
            ? noSimple
            : `El egreso ${eg.ref} tiene anticipos, cruces o notas crédito: anúlelo en integros.`,
        });
      }
      const motivo = revisar ? await revisar(tx, eg) : null;
      if (motivo) throw new ConflictException({ error: motivo });
      const detalle = await this.repositorio.facturasDelEgreso(tx, idEgreso);
      const ids = [...new Set(detalle.map((d) => d.id))].sort((a, b) => a - b);
      const facturasAntes = await this.repositorio.facturas(tx, ids, actor.entity, true);
      const fotos = new Map<number, FotoFactura>();
      for (const id of ids) fotos.set(id, await this.edicion.fotoAuditoria(tx, id, actor.entity));

      // 2. Periodo: con el asiento en un mes cerrado se anula por reversa (hoy debe estar abierto).
      const asiento = await this.repositorio.fechasAsiento(tx, idEgreso);
      const cerrado = await this.periodos.asientoCerrado(
        actor.entity,
        asiento.map((a) => a.fecha),
        DOC_TYPE,
      );
      if (cerrado) {
        const msg = await this.periodos.validarFecha(
          actor.entity,
          hoy,
          DOC_TYPE,
          'anular este documento con fecha de hoy',
          { idUsuario: actor.id, origen: 'egresos-proveedor', idDoc: idEgreso, docRef: eg.ref },
        );
        if (msg) throw new ConflictException({ error: msg });
      }

      // 3. Movimientos de banco: ninguno conciliado.
      const lineas = await this.repositorio.lineasBanco(tx, idEgreso, eg.ref);
      const conciliada = lineas.find((l) => l.conciliada);
      if (conciliada) throw new ConflictException({ error: mensajeConciliado(conciliada, eg.ref) });

      // 4. Pagos de Dolibarr (egresos validados por integros): enlace, banco y pago.
      const pagos = await this.repositorio.pagosDolibarr(tx, idEgreso);
      const lineasPorId = new Map(lineas.map((l) => [l.id, l]));
      const quitadas = new Set<number>();
      for (const p of pagos) {
        if (p.idBanco > 0 && !quitadas.has(p.idBanco)) {
          quitadas.add(p.idBanco);
          const l = lineasPorId.get(p.idBanco);
          if (cerrado && l) {
            await this.repositorio.reversarLineaBanco(tx, {
              linea: l,
              idEgreso,
              ref: eg.ref,
              hoy,
              idUsuario: actor.id,
              ahora,
            });
          } else if (!cerrado) {
            await this.repositorio.borrarLineaBanco(tx, p.idBanco);
          }
        }
        if (
          p.idPago > 0 &&
          (await this.repositorio.borrarPagoDolibarr(tx, p.idPago, p.idFactura)) !== 1
        ) {
          throw new ConflictException({
            error: `No se pudo eliminar el pago ${p.idPago} de paiementfourn. Se canceló la operación.`,
          });
        }
      }
      if (pagos.length > 0) await this.repositorio.borrarRelacionesPago(tx, idEgreso);

      // 5. Asiento y dinero enlazado al egreso (los de erp-node): se borran o se reversan.
      const libres = lineas.filter((l) => l.libre && !quitadas.has(l.id));
      if (cerrado) {
        await this.repositorio.asientoContrario(tx, idEgreso, `${hoy} 00:00:00`, actor.id, ahora);
        for (const l of libres) {
          await this.repositorio.reversarLineaBanco(tx, {
            linea: l,
            idEgreso,
            ref: eg.ref,
            hoy,
            idUsuario: actor.id,
            ahora,
          });
        }
        await this.periodos.anotarReversa(tx, actor.entity, {
          idBloqueo: cerrado.idBloqueo,
          docType: DOC_TYPE,
          idUsuario: actor.id,
          origen: 'egresos-proveedor',
          idDoc: idEgreso,
          docRef: eg.ref,
          detalle: `Asiento contrario con fecha ${hoy}`,
        });
      } else {
        try {
          await this.repositorio.borrarAsiento(tx, idEgreso);
        } catch (err) {
          const msg = await this.periodos.mensajeDesdeError(
            actor.entity,
            err,
            'anular este documento',
          );
          if (msg) throw new ConflictException({ error: msg });
          throw err;
        }
        for (const l of libres) await this.repositorio.borrarLineaBanco(tx, l.id);
      }

      // 6. Anulado (estado 20).
      await this.repositorio.marcarAnulado(tx, idEgreso, actor.id, ahora);

      // 7. Facturas con saldo otra vez: pendientes. Corrige integros: recalculaba solo con los pagos
      // de Dolibarr, así que un egreso sin ellos dejaba la factura "pagada" sin pago.
      const reabiertas: number[] = [];
      for (const f of await this.repositorio.facturas(tx, ids, actor.entity, false)) {
        if (!f.pagada || !pendiente(f).mayorQue(Decimal.CERO)) continue;
        if (f.cerradaConCodigo) continue;
        await this.repositorio.reabrirFactura(tx, f.id);
        await this.edicion.auditarReabierta(tx, actor, f.id, fotos.get(f.id) as FotoFactura, ahora);
        reabiertas.push(f.id);
      }

      // 8. Auditoría del egreso: estado y pagos de Dolibarr que se quitaron.
      const cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }> = [
        { campo: 'estado', etiqueta: 'Estado', antes: 'Validado', despues: 'Anulado' },
      ];
      // Los anticipos que aplicaba vuelven a tener saldo (sus filas quedan, como en integros: dejan
      // de contar porque el egreso queda anulado).
      for (const a of await this.repositorio.anticiposDelEgreso(tx, idEgreso)) {
        cambios.push({
          campo: `anticipo_${a.id}`,
          etiqueta: `Anticipo aplicado ${a.ref || `#${a.id}`}`,
          antes: dineroEgreso(a.valor),
          despues: '',
        });
      }
      const refFactura = new Map(facturasAntes.map((f) => [f.id, f.ref]));
      const porPago = new Map<string, { etiqueta: string; monto: Decimal }>();
      for (const p of pagos) {
        const clave = `pago_${p.idPago}_${p.idFactura}_${p.naturaleza}`;
        const previo = porPago.get(clave);
        const monto = Decimal.desdeTexto(p.monto);
        if (previo) {
          previo.monto = previo.monto.sumar(monto);
          continue;
        }
        const refF = p.refFactura || refFactura.get(p.idFactura) || `#${p.idFactura}`;
        porPago.set(clave, {
          etiqueta: `Pago registrado ${p.refPago || `#${p.idPago}`}${p.idFactura > 0 ? ` - factura ${refF}` : ''}`,
          monto,
        });
      }
      for (const [campo, v] of [...porPago].sort(([a], [b]) => a.localeCompare(b))) {
        cambios.push({
          campo,
          etiqueta: v.etiqueta,
          antes: dineroEgreso(v.monto.toString()),
          despues: '',
        });
      }
      await this.repositorio.auditoriaEgreso(tx, { idEgreso, idUsuario: actor.id, ahora, cambios });
      if (alAnular) await alAnular(tx);

      return {
        idEgreso,
        ref: eg.ref,
        reabiertas,
        mensaje: cerrado
          ? `Registro anulado. Como ${cerrado.periodo} está cerrado, su contabilidad no se tocó: se registró el asiento contrario con fecha de hoy.`
          : 'Registro anulado correctamente.',
      };
    });
  }

  /**
   * Cuenta por pagar: la del asiento de la factura; si no tiene, la de la plantilla de sus
   * productos (una sola) o la de su saldo inicial.
   */
  private async cuentasPorPagar(
    tx: Parameters<EgresosProveedorRepositorio['cuentasPorPagarDelAsiento']>[0],
    f: FacturaParaPagar,
    clasificacion: number,
  ): Promise<CuentaPorPagar[]> {
    const delAsiento = await this.repositorio.cuentasPorPagarDelAsiento(tx, f.id, f.ref);
    if (delAsiento.length > 0) return delAsiento;
    const plantilla = await this.repositorio.cuentasPorPagarDePlantilla(tx, f, clasificacion);
    if (plantilla.length > 1) {
      throw new ConflictException({
        error: `La factura ${f.ref} no tiene asiento y sus productos tienen distintas cuentas por pagar en la plantilla contable: contabilícela antes de pagarla.`,
      });
    }
    if (plantilla.length === 1) return plantilla;
    const si = await this.repositorio.cuentaSaldoInicial(tx, f.id, f.ref);
    if (si) return [si];
    throw new ConflictException({
      error: `Error: No se puede procesar el certificado de egreso. La factura [${f.ref}] no tiene cuenta por pagar configurada (sin plantilla contable en sus productos ni saldo inicial).`,
    });
  }
}

/** Lo que le falta a la factura (total sin retenciones − egresos validados y descuentos). */
/** Lo pendiente de una factura; de una nota crédito (total negativo), lo que queda por aplicar. */
function pendiente(f: FacturaParaPagar): Decimal {
  const total = Decimal.desdeTexto(f.total);
  return (f.tipo === 2 ? total.absoluto() : total)
    .restar(Decimal.desdeTexto(f.pagado))
    .redondear(2);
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

/** $ 1.234.567,89 (number_format(abs, 2, ',', '.')). */
function pesos(v: string): string {
  const [ent = '0', dec = ''] = Decimal.desdeTexto(v).absoluto().redondear(2).toString().split('.');
  return `$ ${ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${dec.padEnd(2, '0')}`;
}

/**
 * mensajeBancoConciliado de integros, en texto plano (la web no pinta HTML en los errores).
 */
export function mensajeConciliado(
  l: { id: number; monto: string; banco: string; fecha: string | null; extracto: string | null },
  ref: string,
): string {
  const mes = /^\d{4}-\d{2}$/.test(l.extracto ?? '')
    ? (l.extracto as string)
    : (l.fecha ?? '').slice(0, 7);
  const m = /^(\d{4})-(\d{2})$/.exec(mes);
  const mesTxt = m ? `${MESES[Number(m[2]) - 1] ?? m[2]} de ${m[1]}` : mes;
  const mov = `${l.monto.startsWith('-') ? 'salida' : 'entrada'} de ${pesos(l.monto)}`;
  const fecha = l.fecha
    ? ` del ${l.fecha.slice(8, 10)}/${l.fecha.slice(5, 7)}/${l.fecha.slice(0, 4)}`
    : '';
  return (
    `No se puede modificar ni anular el egreso ${ref} porque su ${mov} en ${l.banco}${fecha} ya está conciliada en la conciliación de ${mesTxt} de ese banco. ` +
    'Si el documento mueve varios bancos, basta con que uno esté conciliado para que se bloquee. ' +
    `Qué hacer: abra el movimiento ${l.id} de ${l.banco}, desmarque la conciliación y vuelva a anular el egreso; después concilie otra vez el movimiento.`
  );
}

/**
 * Descuento global de las órdenes de compra de la factura para avisarlo en el egreso: las órdenes con
 * su % y nota, y el descuento sugerido antes de IVA (subtotal × %) si todas tienen el mismo %.
 * Null: la factura no viene de una orden con descuento.
 */
export function descuentoDeOrden(
  subtotal: string,
  ordenes: DescuentoDeOrden[],
): { ordenes: DescuentoDeOrden[]; sugerido: string | null } | null {
  if (ordenes.length === 0) return null;
  const pcts = new Set(ordenes.map((o) => Decimal.desdeTexto(o.porcentaje).toString()));
  const [pct] = [...pcts];
  const sugerido =
    pcts.size === 1 && pct !== undefined
      ? Decimal.desdeTexto(subtotal)
          .absoluto()
          .multiplicar(Decimal.desdeTexto(pct))
          .dividir(Decimal.desdeTexto('100'))
          .redondear(2)
      : null;
  return {
    ordenes: ordenes.map((o) => ({
      ...o,
      porcentaje: Decimal.desdeTexto(o.porcentaje).toString(),
    })),
    sugerido: sugerido && sugerido.mayorQue(Decimal.CERO) ? sugerido.toString() : null,
  };
}
