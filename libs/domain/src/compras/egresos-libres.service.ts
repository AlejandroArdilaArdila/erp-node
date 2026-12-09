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
import { errorPartidaDobleEgreso, type LibreEgreso, movimientosEgreso } from './asiento-egreso.js';
import {
  type CuentaLibre,
  EgresosLibresRepositorio,
  type TipoTerceroEgreso,
} from './egresos-libres.repositorio.js';
import {
  EgresosProveedorRepositorio,
  type FacturaParaPagar,
} from './egresos-proveedor.repositorio.js';
import {
  dineroEgreso,
  type EgresoAnulado,
  EgresosProveedorService,
} from './egresos-proveedor.service.js';
import type { FotoFactura } from './factura-proveedor-auditoria.js';
import { FacturasProveedorEdicionService } from './facturas-proveedor-edicion.service.js';

const VALOR = /^\d{1,15}(\.\d{1,2})?$/;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const DOC_TYPE = 'certificado_egreso';
const CERO = Decimal.CERO;
const TIPOS: Record<string, TipoTerceroEgreso> = { cliente: 1, proveedor: 2, empleado: 3 };
const NOMBRE_TIPO: Record<TipoTerceroEgreso, string> = {
  1: 'Cliente',
  2: 'Proveedor',
  3: 'Usuario',
};

const dinero = (mensaje: string) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim().replace(',', '.'))
    .refine((v) => v === '' || VALOR.test(v), mensaje);

const esquema = z
  .object({
    tipoTercero: z.enum(['proveedor', 'cliente', 'empleado'], {
      error: 'Elija el tipo de tercero',
    }),
    idTercero: z.number({ error: 'Elija el tercero' }).int().positive(),
    fecha: z.string().regex(FECHA, 'Fecha inválida'),
    observacion: z
      .string()
      .trim()
      .max(2000)
      .nullish()
      .transform((v) => v ?? ''),
    medios: z
      .array(
        z
          .object({
            idCuenta: z
              .number({ error: 'Elija la cuenta de donde sale el dinero' })
              .int()
              .positive(),
            valor: dinero('Valor de medio de pago inválido').refine(
              (v) => Number(v) > 0,
              'El valor de cada medio de pago debe ser mayor que cero',
            ),
          })
          .strict(),
      )
      .max(10, 'Máximo 10 medios de pago')
      .default([]),
    lineas: z
      .array(
        z
          .object({
            cuenta: z.string().trim().min(1, 'Cada línea debe tener su cuenta contable').max(50),
            detalle: z
              .string()
              .trim()
              .min(1, 'El campo "detalle" no puede estar vacío en una línea libre.')
              .max(128, 'El detalle de una línea admite 128 caracteres'),
            descripcion: z
              .string()
              .trim()
              .min(1, 'Cada línea debe tener su descripción')
              .max(128, 'La descripción de una línea admite 128 caracteres'),
            debito: dinero('Débito inválido').nullish(),
            credito: dinero('Crédito inválido').nullish(),
            base: dinero('Base inválida').nullish(),
            /** Banco de la línea si su cuenta contable es de varias cuentas bancarias. */
            idCuentaBancaria: z.number().int().positive().nullish(),
            /** Factura de proveedor que cruza (débito a su cuenta por pagar). */
            idFactura: z.number().int().positive().nullish(),
          })
          .strict(),
      )
      .min(1, 'Un egreso libre debe tener líneas contables.')
      .max(200, 'Máximo 200 líneas'),
  })
  .strict();

export interface EgresoLibreRegistrado {
  idEgreso: number;
  ref: string;
  /** Facturas de proveedor que quedaron pagadas por sus líneas amarradas. */
  pagadas: number[];
}

const esquemaAnticipo = z
  .object({
    idProveedor: z.number({ error: 'Elija el proveedor' }).int().positive(),
    fecha: z.string().regex(FECHA, 'Fecha inválida'),
    observacion: z
      .string()
      .trim()
      .max(2000)
      .nullish()
      .transform((v) => v ?? ''),
    medios: z
      .array(
        z
          .object({
            idCuenta: z
              .number({ error: 'Elija la cuenta de donde sale el dinero' })
              .int()
              .positive(),
            valor: dinero('Valor de medio de pago inválido').refine(
              (v) => Number(v) > 0,
              'El valor de cada medio de pago debe ser mayor que cero',
            ),
          })
          .strict(),
      )
      .min(1, 'No hay métodos de pago asignados.')
      .max(10, 'Máximo 10 medios de pago'),
  })
  .strict();

const SIN_CUENTA_ANTICIPO =
  'Debe configurar la cuenta contable de anticipo de Egreso en Configuración > Integros antes de continuar.';

/** Línea ya revisada, con su cuenta del PUC y su banco (si mueve uno). */
interface LineaRevisada {
  cuenta: CuentaLibre;
  detalle: string;
  descripcion: string;
  debito: Decimal;
  credito: Decimal;
  base: string | null;
  idCuentaBancaria: number | null;
  /** Banco que mueve la línea (su cuenta contable es de una cuenta bancaria). */
  banco: { id: number; nombre: string; caja: boolean } | null;
  factura: FacturaParaPagar | null;
}

/**
 * Comprobante de egreso libre (tipo 3): integros egresos_form.php con "Libre" (guardarPago y luego
 * validarPago, aquí en una transacción). El dinero sale de una o varias cuentas bancarias (o de
 * ninguna) y las líneas contables dicen a qué cuentas va. Decisiones del usuario (2026-12-05):
 * terceros proveedor, cliente o empleado (la pantalla de integros solo deja proveedor); registrar y
 * validar en un paso; partida doble exacta (integros absorbe hasta $2); líneas amarradas a facturas
 * de proveedor, que cuentan como pagado (sin pago de Dolibarr).
 */
@Injectable()
export class EgresosLibresService {
  constructor(
    private readonly libres: EgresosLibresRepositorio,
    private readonly repositorio: EgresosProveedorRepositorio,
    private readonly egresos: EgresosProveedorService,
    private readonly edicion: FacturasProveedorEdicionService,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly periodos: PeriodosCerradosService,
    private readonly reloj: Reloj,
  ) {}

  /** integros.egresos.write ("Egresos Contables"): integros solo lo usa en el menú. */
  private exigir(actor: UsuarioAutenticado, tiene: TienePermisoCompras) {
    if (!actor.admin && !tiene('integros.egresos.write')) {
      throw new ForbiddenException({
        error: 'No tiene permiso para hacer comprobantes de egreso.',
      });
    }
  }

  puede(actor: UsuarioAutenticado, tiene: TienePermisoCompras): boolean {
    return actor.admin || tiene('integros.egresos.write');
  }

  /** Cuentas bancarias, bancos por cuenta contable (para pedir el de la línea) y la máscara. */
  async opciones(actor: UsuarioAutenticado, tiene: TienePermisoCompras) {
    this.exigir(actor, tiene);
    const [cuentas, bancos, cfg] = await Promise.all([
      this.repositorio.cuentasBancarias(actor.entity),
      this.transacciones.ejecutar((tx) => this.libres.bancosPorCuenta(tx, actor.entity)),
      this.constantes.valores(['INTEGROS_COMPROBANTEEGRESOS_MASCARA']),
    ]);
    return {
      cuentas: cuentas.map((c) => ({
        id: c.id,
        nombre: c.nombre,
        cuentaContable: c.numeroCuenta,
        conCuentaContable: c.contable !== null,
      })),
      /** Cuenta contable → cuentas bancarias que la comparten (más de una: hay que elegir). */
      bancosPorCuenta: Object.fromEntries(
        [...bancos].map(([c, bs]) => [c, bs.map((b) => ({ id: b.id, nombre: b.nombre }))]),
      ),
      motivo:
        (cfg.get('INTEGROS_COMPROBANTEEGRESOS_MASCARA') ?? '').trim() === ''
          ? 'Por favor configure la MASCARA de numeración en el módulo (INTEGROS_COMPROBANTEEGRESOS_MASCARA).'
          : null,
      hoy: formatearFechaHora(this.reloj.ahora()).slice(0, 10),
    };
  }

  /** Últimos comprobantes de egreso (para buscar y anular). */
  async recientes(actor: UsuarioAutenticado, q: string, tiene: TienePermisoCompras) {
    this.exigir(actor, tiene);
    return this.libres.recientes(q.trim().slice(0, 100));
  }

  async terceros(actor: UsuarioAutenticado, tipo: string, q: string, tiene: TienePermisoCompras) {
    this.exigir(actor, tiene);
    const t = TIPOS[tipo];
    if (!t) throw new BadRequestException({ error: 'Tipo de tercero inválido.' });
    return q.trim().length < 2 ? [] : this.libres.buscarTerceros(t, q.trim());
  }

  async cuentas(actor: UsuarioAutenticado, q: string, tiene: TienePermisoCompras) {
    this.exigir(actor, tiene);
    return q.trim().length < 2 ? [] : this.libres.buscarCuentas(q.trim());
  }

  /** Facturas de proveedor con saldo del tercero (para amarrar una línea). */
  async facturasPendientes(
    actor: UsuarioAutenticado,
    idProveedor: number,
    tiene: TienePermisoCompras,
  ) {
    this.exigir(actor, tiene);
    return (await this.repositorio.pendientesDeProveedor(idProveedor, actor.entity))
      .map((f) => ({
        id: f.id,
        ref: f.ref,
        refProveedor: f.refProveedor,
        pendiente: pendiente(f).toString(),
      }))
      .filter((f) => Decimal.desdeTexto(f.pendiente).mayorQue(CERO));
  }

  async registrar(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoCompras,
    /** Efectos del módulo que genera el egreso (Nómina), en la misma transacción. */
    alRegistrar?: (
      tx: Parameters<Parameters<TransaccionesLegado['ejecutar']>[0]>[0],
      egreso: { idEgreso: number; ref: string },
    ) => Promise<void>,
    /** terceroActivo: acepta cualquier tercero activo como proveedor (entidades de Nómina). */
    opciones: { terceroActivo?: boolean } = {},
  ): Promise<EgresoLibreRegistrado> {
    this.exigir(actor, tiene);
    const r = esquema.safeParse(entrada);
    if (!r.success) {
      throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos inválidos.' });
    }
    const e = r.data;
    const tipoTercero = TIPOS[e.tipoTercero];
    const idsCuentas = e.medios.map((m) => m.idCuenta);
    if (new Set(idsCuentas).size !== idsCuentas.length) {
      throw new BadRequestException({ error: 'Una cuenta está repetida en los medios de pago.' });
    }
    const lineas = e.lineas.map((l, i) => {
      const debito = Decimal.desdeTexto(l.debito || '0');
      const credito = Decimal.desdeTexto(l.credito || '0');
      // Corrige integros: guardaba débito y crédito juntos y el asiento perdía el débito.
      if (debito.mayorQue(CERO) === credito.mayorQue(CERO)) {
        throw new BadRequestException({
          error: `Línea ${i + 1}: debe tener un valor en débito o en crédito (solo uno).`,
        });
      }
      return { ...l, debito, credito };
    });

    // Partida doble exacta (corrige integros, que absorbía hasta $2 en la línea más grande):
    // débitos de las líneas = dinero que sale + créditos de las líneas.
    const suma = (xs: Decimal[]) => xs.reduce((s, x) => s.sumar(x), CERO);
    const salida = suma(e.medios.map((m) => Decimal.desdeTexto(m.valor)));
    const debitos = suma(lineas.map((l) => l.debito));
    const creditos = suma(lineas.map((l) => l.credito)).sumar(salida);
    if (debitos.restar(creditos).redondear(2).absoluto().mayorQue(CERO)) {
      throw new BadRequestException({
        error: `El egreso no cuadra: débitos ${dineroEgreso(debitos.toString())}, créditos (con lo que sale de los bancos) ${dineroEgreso(creditos.toString())}; diferencia ${dineroEgreso(debitos.restar(creditos).absoluto().toString())}.`,
      });
    }

    const cerrado = await this.periodos.validarFecha(
      actor.entity,
      e.fecha,
      DOC_TYPE,
      'crear un documento con esa fecha',
      { idUsuario: actor.id, origen: 'egresos-libres' },
    );
    if (cerrado) throw new ConflictException({ error: cerrado });
    const cfg = await this.constantes.valores([
      'INTEGROS_COMPROBANTEEGRESOS_MASCARA',
      'INTEGROS_CUENTA_ANTICIPO_EGRESO',
    ]);
    const mascara = (cfg.get('INTEGROS_COMPROBANTEEGRESOS_MASCARA') ?? '').trim();
    if (mascara === '') {
      throw new ConflictException({
        error: 'Por favor configure la MASCARA de numeración en el módulo.',
      });
    }
    // Decisión del usuario: un anticipo se hace con "Nuevo anticipo", no con una línea a su cuenta
    // (integros generaba un anticipo suelto, "ANTICIPO-GENERADO", que quedaba huérfano al anular).
    const cuentaAnticipo = (cfg.get('INTEGROS_CUENTA_ANTICIPO_EGRESO') ?? '').trim();
    const aAnticipo = lineas.findIndex((l) => cuentaAnticipo !== '' && l.cuenta === cuentaAnticipo);
    if (aAnticipo >= 0) {
      throw new ConflictException({
        error: `Línea ${aAnticipo + 1}: la cuenta ${cuentaAnticipo} es la de anticipos a proveedores; para un anticipo use "Nuevo anticipo".`,
      });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    // validarPago numera con la fecha de hoy (get_next_value sin fecha).
    const prueba = armarConsecutivo(mascara, ahora.slice(0, 10), []);
    if (!prueba) {
      throw new ConflictException({
        error: `La máscara de numeración ${mascara} no la maneja aún la aplicación web: registre el egreso en integros.`,
      });
    }

    return this.transacciones.ejecutarConBloqueo('egresos-consecutivo', async (tx) => {
      const tercero = await this.libres.tercero(
        tx,
        tipoTercero,
        e.idTercero,
        opciones.terceroActivo === true,
      );
      if (!tercero) {
        throw new NotFoundException({
          error: `El ${NOMBRE_TIPO[tipoTercero].toLowerCase()} del egreso no existe o está inactivo.`,
        });
      }

      // Cuentas bancarias de donde sale el dinero.
      const cuentasBanco = new Map(
        (await this.repositorio.cuentasBancariasPorId(tx, idsCuentas, actor.entity)).map((c) => [
          c.id,
          c,
        ]),
      );
      for (const m of e.medios) {
        const c = cuentasBanco.get(m.idCuenta);
        if (!c || c.cerrada) {
          throw new BadRequestException({
            error: 'La cuenta de donde sale el dinero no existe o está cerrada.',
          });
        }
        if (!c.contable) {
          throw new ConflictException({
            error: `La cuenta ${c.nombre} no tiene cuenta contable (${c.numeroCuenta || 'vacía'}): configúrela antes de usarla.`,
          });
        }
      }

      // Líneas: cuenta del PUC (hoja y activa), banco que mueven y factura que cruzan.
      const puc = await this.libres.cuentas(tx, [...new Set(lineas.map((l) => l.cuenta))]);
      const bancos = await this.libres.bancosPorCuenta(tx, actor.entity);
      const idsFacturas = [
        ...new Set(lineas.flatMap((l) => (l.idFactura ? [l.idFactura] : []))),
      ].sort((a, b) => a - b);
      const facturas = new Map(
        (await this.repositorio.facturas(tx, idsFacturas, actor.entity, true)).map((f) => [
          f.id,
          f,
        ]),
      );
      const revisadas: LineaRevisada[] = [];
      for (const [i, l] of lineas.entries()) {
        const n = i + 1;
        const cuenta = puc.get(l.cuenta);
        // Corrige integros: no revisaba que la cuenta existiera, fuera hoja ni estuviera activa.
        if (!cuenta)
          throw new ConflictException({
            error: `Línea ${n}: la cuenta ${l.cuenta} no existe en el plan de cuentas.`,
          });
        if (!cuenta.activa)
          throw new ConflictException({
            error: `Línea ${n}: la cuenta ${l.cuenta} está inactiva.`,
          });
        if (!cuenta.hoja) {
          throw new ConflictException({
            error: `Línea ${n}: la cuenta ${l.cuenta} tiene subcuentas; use una de ellas.`,
          });
        }
        let factura: FacturaParaPagar | null = null;
        let banco: LineaRevisada['banco'] = null;
        if (l.idFactura) {
          factura = facturas.get(l.idFactura) ?? null;
          if (!factura)
            throw new NotFoundException({
              error: `La factura de proveedor #${l.idFactura} no existe.`,
            });
          await this.revisarCruce(tx, n, l, factura, tipoTercero, e.idTercero);
        } else {
          const candidatos = bancos.get(l.cuenta.trim()) ?? [];
          if (candidatos.length === 1) banco = candidatos[0] ?? null;
          if (candidatos.length > 1) {
            banco = candidatos.find((b) => b.id === l.idCuentaBancaria) ?? null;
            if (!banco) {
              throw new ConflictException({
                error: `El comprobante mueve cuentas de bancos. Línea libre ${n} (cuenta ${l.cuenta}): elige a qué banco corresponde (${candidatos.map((b) => b.nombre).join(', ')}).`,
              });
            }
          }
        }
        revisadas.push({
          cuenta,
          detalle: factura ? factura.ref : l.detalle,
          descripcion: l.descripcion,
          debito: l.debito,
          credito: l.credito,
          base: l.base || null,
          idCuentaBancaria:
            banco && (bancos.get(l.cuenta.trim()) ?? []).length > 1 ? banco.id : null,
          banco,
          factura,
        });
      }
      // Lo cruzado de cada factura no pasa de su saldo.
      for (const f of facturas.values()) {
        const cruzado = suma(revisadas.filter((l) => l.factura?.id === f.id).map((l) => l.debito));
        const falta = pendiente(f);
        if (cruzado.mayorQue(falta)) {
          throw new ConflictException({
            error: `${f.ref}: cruza ${dineroEgreso(cruzado.toString())} y su saldo es ${dineroEgreso(falta.toString())}.`,
          });
        }
      }

      // Encabezado, medios y líneas (guardarPago tipo 3).
      const antes = new Map<number, FotoFactura>();
      for (const id of idsFacturas)
        antes.set(id, await this.edicion.fotoAuditoria(tx, id, actor.entity));
      const idEgreso = await this.repositorio.crearEgreso(tx, {
        idProveedor: e.idTercero,
        total: salida.toString(),
        observacion: e.observacion,
        fecha: `${e.fecha} 00:00:00`,
        idUsuario: actor.id,
        ahora,
        tipo: 3,
        tipoTercero,
      });
      for (const m of e.medios) {
        await this.repositorio.metodoEgreso(tx, {
          idEgreso,
          idCuenta: m.idCuenta,
          valor: m.valor,
          cuentaContable: cuentasBanco.get(m.idCuenta)?.numeroCuenta ?? null,
        });
      }
      for (const l of revisadas) {
        await this.repositorio.movimientoEgreso(tx, {
          idEgreso,
          cuenta: l.cuenta.codigo,
          detalle: l.detalle,
          descripcion: l.descripcion,
          debito: l.debito.toString(),
          credito: l.credito.toString(),
          idFactura: l.factura?.id ?? null,
          base: l.base,
          idCuentaBancaria: l.idCuentaBancaria,
        });
      }

      // Validación: consecutivo bajo el candado y estado 10.
      const existentes = await this.repositorio.refsEgreso(tx, prueba.like);
      const ref = (armarConsecutivo(mascara, ahora.slice(0, 10), existentes) ?? prueba).ref;
      await this.repositorio.validarEgreso(tx, { id: idEgreso, ref, idUsuario: actor.id, ahora });

      // Asiento certificado_egreso: bancos al crédito y las líneas como getMovimientoLibre.
      const libresAsiento: LibreEgreso[] = revisadas.map((l) => ({
        cuenta: l.cuenta.codigo,
        nombre: l.cuenta.nombre,
        grupo: l.cuenta.grupo,
        debito: l.debito.toString(),
        credito: l.credito.toString(),
        detalle: l.detalle,
        descripcion: l.descripcion,
        idFactura: l.factura?.id ?? null,
        base: l.base,
      }));
      const movimientos = movimientosEgreso({
        idEgreso,
        // Subcuenta: integros pone el code_client en las líneas si el tercero es proveedor y en los
        // bancos si es cliente.
        codigoTercero: tipoTercero === 2 ? tercero.codigo : null,
        subcuentaBancos: tipoTercero === 1 ? tercero.codigo : null,
        medios: e.medios.map((m) => {
          const c = cuentasBanco.get(m.idCuenta)?.contable;
          return {
            cuenta: c?.codigo ?? '',
            nombre: c?.nombre ?? null,
            grupo: c?.grupo ?? null,
            valor: m.valor,
          };
        }),
        facturas: [],
        libres: libresAsiento,
      });
      const partida = errorPartidaDobleEgreso(movimientos);
      if (partida) throw new ConflictException({ error: partida });
      const fecha = await this.periodos.fechaParaContabilizar(tx, actor.entity, e.fecha, DOC_TYPE, {
        idUsuario: actor.id,
        origen: 'egresos-libres',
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
          idProveedor: e.idTercero,
          descripcion: e.observacion,
          idUsuario: actor.id,
          movimientos,
          tipoTercero,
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

      // Banco: lo que sale por cada medio más lo que mueven las líneas en cuentas de bancos, una
      // línea por cuenta bancaria (integros: una por medio y luego "cuadra" con UPDATE o líneas
      // sueltas; aquí el valor sale directo del asiento).
      const porBanco = new Map<number, { monto: Decimal; caja: boolean }>();
      for (const m of e.medios) {
        const c = cuentasBanco.get(m.idCuenta);
        porBanco.set(m.idCuenta, {
          monto: CERO.restar(Decimal.desdeTexto(m.valor)),
          caja: c?.caja ?? false,
        });
      }
      for (const l of revisadas) {
        if (!l.banco) continue;
        const x = porBanco.get(l.banco.id) ?? { monto: CERO, caja: l.banco.caja };
        porBanco.set(l.banco.id, { ...x, monto: x.monto.sumar(l.debito).restar(l.credito) });
      }
      // Corrige integros: la etiqueta llevaba el HTML de la observación y el enlace iba a Nómina.
      const etiqueta =
        e.observacion.trim() !== '' ? e.observacion.trim().slice(0, 250) : `Egreso ${ref}`;
      for (const [idCuenta, b] of porBanco) {
        if (!b.monto.redondear(2).absoluto().mayorQue(CERO)) continue;
        await this.repositorio.lineaBanco(tx, {
          idEgreso,
          ref,
          idCuenta,
          fecha: e.fecha,
          valor: b.monto.absoluto().toString(),
          monto: b.monto.redondear(2).toString(),
          codigoModo: b.caja ? 'LIQ' : 'VIR',
          idProveedor: e.idTercero,
          nombreProveedor: tercero.nombre,
          idUsuario: actor.id,
          ahora,
          etiqueta,
          tipoTercero,
        });
      }

      // Facturas que sus líneas dejan saldadas: pagadas, con su evento y auditoría.
      const pagadas: number[] = [];
      for (const f of facturas.values()) {
        const cruzado = suma(revisadas.filter((l) => l.factura?.id === f.id).map((l) => l.debito));
        if (pendiente(f).restar(cruzado).mayorQue(CERO)) continue;
        await this.repositorio.marcarPagada(tx, f.id, actor.id, ahora);
        await this.edicion.auditarPagada(tx, actor, f, antes.get(f.id) as FotoFactura, ahora);
        pagadas.push(f.id);
      }

      // Auditoría del egreso (foto de integrosPagosTabsFoto).
      const cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }> =
        [];
      const poner = (campo: string, et: string, v: string) => {
        if (v !== '') cambios.push({ campo, etiqueta: et, antes: '', despues: v });
      };
      poner('ref', 'Referencia', ref);
      poner('estado', 'Estado', 'Validado');
      poner('fecha_recibido', 'Fecha de elaboración', e.fecha);
      poner('tipo', 'Tipo', 'Libre');
      poner(
        'fk_soc',
        'Tercero',
        tercero.nombre ? `${NOMBRE_TIPO[tipoTercero]}: ${tercero.nombre}` : '',
      );
      poner('amount', 'Valor a pagar', dineroEgreso(salida.toString()));
      poner('observacion', 'Observaciones', e.observacion);
      poner('fk_user_creat', 'Creado por', actor.login);
      for (const m of e.medios) {
        poner(
          `metodo_${m.idCuenta}`,
          `Método de pago: ${cuentasBanco.get(m.idCuenta)?.nombre || `#${m.idCuenta}`}`,
          dineroEgreso(m.valor),
        );
      }
      const orden = new Map<string, number>();
      for (const l of revisadas) {
        const cta = l.cuenta.codigo;
        const k = (orden.get(cta) ?? 0) + 1;
        orden.set(cta, k);
        const partes = [
          ...(l.debito.mayorQue(CERO) ? [`Débito ${dineroEgreso(l.debito.toString())}`] : []),
          ...(l.credito.mayorQue(CERO) ? [`Crédito ${dineroEgreso(l.credito.toString())}`] : []),
          `Detalle: ${l.detalle}`,
          `Descripción: ${l.descripcion}`,
          ...(l.base && Decimal.desdeTexto(l.base).mayorQue(CERO)
            ? [`Base: ${dineroEgreso(l.base)}`]
            : []),
          ...(l.factura ? [`Documento: ${l.factura.ref}`] : []),
        ];
        poner(
          `mov_${cta}_${k}`,
          `Línea contable ${`${cta} ${l.cuenta.nombre}`.trim()}${k > 1 ? ` (${k})` : ''}`,
          partes.join(' · '),
        );
      }
      await this.repositorio.auditoriaEgreso(tx, { idEgreso, idUsuario: actor.id, ahora, cambios });
      if (alRegistrar) await alRegistrar(tx, { idEgreso, ref });

      return { idEgreso, ref, pagadas };
    });
  }

  /**
   * Anticipo a proveedor (egreso tipo 2: guardarPago tipo 2 y validarPago): el dinero sale de los
   * bancos y queda como anticipo (débito a INTEGROS_CUENTA_ANTICIPO_EGRESO) para aplicarlo después al
   * pagar sus facturas. Sin líneas contables ni la regla de integros "no si hay facturas pendientes"
   * (decisiones del usuario, 2026-12-05).
   */
  async registrarAnticipo(
    actor: UsuarioAutenticado,
    entrada: unknown,
    tiene: TienePermisoCompras,
  ): Promise<EgresoLibreRegistrado> {
    this.exigir(actor, tiene);
    const r = esquemaAnticipo.safeParse(entrada);
    if (!r.success) {
      throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos inválidos.' });
    }
    const e = r.data;
    const idsCuentas = e.medios.map((m) => m.idCuenta);
    if (new Set(idsCuentas).size !== idsCuentas.length) {
      throw new BadRequestException({ error: 'Una cuenta está repetida en los medios de pago.' });
    }
    const valor = e.medios.reduce((s, m) => s.sumar(Decimal.desdeTexto(m.valor)), CERO);

    const cerrado = await this.periodos.validarFecha(
      actor.entity,
      e.fecha,
      DOC_TYPE,
      'crear un documento con esa fecha',
      { idUsuario: actor.id, origen: 'anticipos-proveedor' },
    );
    if (cerrado) throw new ConflictException({ error: cerrado });
    const cfg = await this.constantes.valores([
      'INTEGROS_COMPROBANTEEGRESOS_MASCARA',
      'INTEGROS_CUENTA_ANTICIPO_EGRESO',
    ]);
    const mascara = (cfg.get('INTEGROS_COMPROBANTEEGRESOS_MASCARA') ?? '').trim();
    if (mascara === '') {
      throw new ConflictException({
        error: 'Por favor configure la MASCARA de numeración en el módulo.',
      });
    }
    const cuentaAnticipo = (cfg.get('INTEGROS_CUENTA_ANTICIPO_EGRESO') ?? '').trim();
    if (cuentaAnticipo === '' || cuentaAnticipo === '-1') {
      throw new ConflictException({ error: SIN_CUENTA_ANTICIPO });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    const prueba = armarConsecutivo(mascara, ahora.slice(0, 10), []);
    if (!prueba) {
      throw new ConflictException({
        error: `La máscara de numeración ${mascara} no la maneja aún la aplicación web: registre el anticipo en integros.`,
      });
    }

    return this.transacciones.ejecutarConBloqueo('egresos-consecutivo', async (tx) => {
      const proveedor = await this.libres.tercero(tx, 2, e.idProveedor);
      if (!proveedor)
        throw new NotFoundException({ error: 'El proveedor no existe o está inactivo.' });
      // Corrige integros: no revisaba que la cuenta de anticipos existiera ni fuera de movimiento.
      const puc = (await this.libres.cuentas(tx, [cuentaAnticipo])).get(cuentaAnticipo);
      if (!puc || !puc.activa || !puc.hoja) {
        throw new ConflictException({
          error: `La cuenta de anticipos a proveedores (${cuentaAnticipo}) no existe en el plan de cuentas, está inactiva o tiene subcuentas.`,
        });
      }
      const cuentasBanco = new Map(
        (await this.repositorio.cuentasBancariasPorId(tx, idsCuentas, actor.entity)).map((c) => [
          c.id,
          c,
        ]),
      );
      for (const m of e.medios) {
        const c = cuentasBanco.get(m.idCuenta);
        if (!c || c.cerrada) {
          throw new BadRequestException({
            error: 'La cuenta de donde sale el dinero no existe o está cerrada.',
          });
        }
        if (!c.contable) {
          throw new ConflictException({
            error: `La cuenta ${c.nombre} no tiene cuenta contable (${c.numeroCuenta || 'vacía'}): configúrela antes de usarla.`,
          });
        }
      }

      const idEgreso = await this.repositorio.crearEgreso(tx, {
        idProveedor: e.idProveedor,
        total: valor.toString(),
        observacion: e.observacion,
        fecha: `${e.fecha} 00:00:00`,
        idUsuario: actor.id,
        ahora,
        tipo: 2,
        tipoTercero: 2,
      });
      for (const m of e.medios) {
        await this.repositorio.metodoEgreso(tx, {
          idEgreso,
          idCuenta: m.idCuenta,
          valor: m.valor,
          cuentaContable: cuentasBanco.get(m.idCuenta)?.numeroCuenta ?? null,
        });
      }
      const existentes = await this.repositorio.refsEgreso(tx, prueba.like);
      const ref = (armarConsecutivo(mascara, ahora.slice(0, 10), existentes) ?? prueba).ref;
      await this.repositorio.validarEgreso(tx, { id: idEgreso, ref, idUsuario: actor.id, ahora });

      const movimientos = movimientosEgreso({
        idEgreso,
        codigoTercero: proveedor.codigo,
        medios: e.medios.map((m) => {
          const c = cuentasBanco.get(m.idCuenta)?.contable;
          return {
            cuenta: c?.codigo ?? '',
            nombre: c?.nombre ?? null,
            grupo: c?.grupo ?? null,
            valor: m.valor,
          };
        }),
        facturas: [],
        anticipo: { cuenta: cuentaAnticipo, valor: valor.toString() },
      });
      const partida = errorPartidaDobleEgreso(movimientos);
      if (partida) throw new ConflictException({ error: partida });
      const fecha = await this.periodos.fechaParaContabilizar(tx, actor.entity, e.fecha, DOC_TYPE, {
        idUsuario: actor.id,
        origen: 'anticipos-proveedor',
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
          tipoTercero: 2,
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

      // Banco (crearLineaBancoComprobante): una línea por medio, enlazada al egreso y al proveedor.
      const etiqueta =
        e.observacion.trim() !== '' ? e.observacion.trim().slice(0, 250) : `Egreso ${ref}`;
      for (const m of e.medios) {
        const c = cuentasBanco.get(m.idCuenta);
        await this.repositorio.lineaBanco(tx, {
          idEgreso,
          ref,
          idCuenta: m.idCuenta,
          fecha: e.fecha,
          valor: m.valor,
          codigoModo: c?.caja ? 'LIQ' : 'VIR',
          idProveedor: e.idProveedor,
          nombreProveedor: proveedor.nombre,
          idUsuario: actor.id,
          ahora,
          etiqueta,
          tipoTercero: 2,
        });
      }

      const cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }> =
        [];
      const poner = (campo: string, et: string, v: string) => {
        if (v !== '') cambios.push({ campo, etiqueta: et, antes: '', despues: v });
      };
      poner('ref', 'Referencia', ref);
      poner('estado', 'Estado', 'Validado');
      poner('fecha_recibido', 'Fecha de elaboración', e.fecha);
      poner('tipo', 'Tipo', 'Anticipo');
      poner('fk_soc', 'Tercero', proveedor.nombre ? `Proveedor: ${proveedor.nombre}` : '');
      poner('amount', 'Valor a pagar', dineroEgreso(valor.toString()));
      poner('observacion', 'Observaciones', e.observacion);
      poner('fk_user_creat', 'Creado por', actor.login);
      for (const m of e.medios) {
        poner(
          `metodo_${m.idCuenta}`,
          `Método de pago: ${cuentasBanco.get(m.idCuenta)?.nombre || `#${m.idCuenta}`}`,
          dineroEgreso(m.valor),
        );
      }
      await this.repositorio.auditoriaEgreso(tx, { idEgreso, idUsuario: actor.id, ahora, cambios });
      return { idEgreso, ref, pagadas: [] };
    });
  }

  /** Anticipos del proveedor con saldo (para aplicarlos al pagar sus facturas). */
  async anticiposConSaldo(
    actor: UsuarioAutenticado,
    idProveedor: number,
    tiene: TienePermisoCompras,
  ) {
    this.exigir(actor, tiene);
    return this.repositorio.anticiposConSaldo(idProveedor);
  }

  /**
   * Línea amarrada a una factura de proveedor (procesarCrucesLineasComprobante): al débito de su
   * cuenta por pagar principal, del mismo proveedor del egreso, factura validada con saldo.
   */
  private async revisarCruce(
    tx: Parameters<EgresosProveedorRepositorio['cuentasPorPagarDelAsiento']>[0],
    n: number,
    l: { cuenta: string; debito: Decimal },
    f: FacturaParaPagar,
    tipoTercero: TipoTerceroEgreso,
    idTercero: number,
  ) {
    if (tipoTercero !== 2 || f.idTercero !== idTercero) {
      throw new ConflictException({
        error: `Línea ${n}: la factura ${f.ref} no es del proveedor del egreso.`,
      });
    }
    if (f.estado !== 1 || f.pagada || f.tipo !== 0) {
      throw new ConflictException({
        error: `Línea ${n}: la factura ${f.ref} no está pendiente de pago.`,
      });
    }
    if (!l.debito.mayorQue(CERO)) {
      throw new ConflictException({
        error: `${f.ref}: la línea está al crédito y eso aumenta su saldo; para cruzarla va al débito.`,
      });
    }
    const cuentas = await this.repositorio.cuentasPorPagarDelAsiento(tx, f.id, f.ref);
    const principal = cuentas.reduce<(typeof cuentas)[number] | null>(
      (m, c) =>
        !m ||
        Decimal.desdeTexto(c.neto ?? '0')
          .absoluto()
          .mayorQue(Decimal.desdeTexto(m.neto ?? '0').absoluto())
          ? c
          : m,
      null,
    );
    if (!principal || principal.codigo !== l.cuenta) {
      throw new ConflictException({
        error: `Línea ${n}: para cruzar la factura ${f.ref} use su cuenta por pagar${principal ? ` (${principal.codigo})` : ''}.`,
      });
    }
  }

  /**
   * Anular un egreso libre o un anticipo (api_contabilidad anularPago): no los que generó Nómina o
   * Gastos y viáticos; un anticipo, tampoco si ya está aplicado (decisión del usuario: integros lo
   * dejaba y la cuenta de anticipos del proveedor quedaba negativa).
   */
  async anular(
    actor: UsuarioAutenticado,
    idEgreso: number,
    tiene: TienePermisoCompras,
  ): Promise<EgresoAnulado> {
    this.exigir(actor, tiene);
    return this.egresos.anularEgreso(actor, idEgreso, [2, 3], async (tx, eg) => {
      const origen = await this.libres.origen(tx, idEgreso);
      if (origen || eg.tipo !== 2) return origen;
      return this.repositorio.motivoAnticipoNoAnulable(tx, idEgreso, eg.ref);
    });
  }
}

function pendiente(f: FacturaParaPagar): Decimal {
  return Decimal.desdeTexto(f.total).restar(Decimal.desdeTexto(f.pagado)).redondear(2);
}
