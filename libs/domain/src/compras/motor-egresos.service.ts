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
import { armarConsecutivo } from '@erp/domain/facturacion';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { errorPartidaDobleEgreso, type LibreEgreso, movimientosEgreso } from './asiento-egreso.js';
import {
  DOC_TYPE_EGRESO,
  dineroEgreso,
  type EgresoAnulado,
  mensajeConciliado,
} from './egresos-comun.js';
import {
  type CuentaLibre,
  EgresosLibresRepositorio,
  type TipoTerceroEgreso,
} from './egresos-libres.repositorio.js';
import {
  type CuentaBancariaEgreso,
  EgresosProveedorRepositorio,
  type FacturaParaPagar,
} from './egresos-proveedor.repositorio.js';
import type { FotoFactura } from './factura-proveedor-auditoria.js';

const CERO = Decimal.CERO;
const NOMBRE_TIPO: Record<TipoTerceroEgreso, string> = {
  1: 'Cliente',
  2: 'Proveedor',
  3: 'Usuario',
};

/** Candado del consecutivo de los comprobantes de egreso (lo toma quien llama a los `...EnTx`). */
export const CANDADO_EGRESOS = 'egresos-consecutivo';

/**
 * Auditoría de las facturas de proveedor que cruza o reabre un egreso. La pone compras
 * (FacturasProveedorEdicionService); sin ella el motor no acepta egresos con facturas, así quien
 * lo usa desde otro dominio (nómina) no arrastra el módulo de compras completo.
 */
export interface AuditoriaFacturasEgreso {
  fotoAuditoria(tx: LegacyTx, id: number, entidad: number): Promise<FotoFactura>;
  auditarPagada(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    f: { id: number; ref: string; idTercero: number },
    antes: FotoFactura,
    ahora: string,
  ): Promise<void>;
  auditarReabierta(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    id: number,
    antes: FotoFactura,
    ahora: string,
  ): Promise<void>;
}

/** Tercero propio de una línea (fk_soc y tipo_tercero de la línea; integros reinicializado). */
export interface TerceroLineaEgreso {
  tipo: 2 | 3;
  id: number;
}

/** Línea contable de un egreso libre, ya con su débito o crédito. */
export interface LineaEgresoMotor {
  cuenta: string;
  detalle: string;
  descripcion: string;
  debito: Decimal;
  credito: Decimal;
  base?: string | null;
  /** Banco de la línea si su cuenta contable es de varias cuentas bancarias. */
  idCuentaBancaria?: number | null;
  /** Factura de proveedor que cruza (solo con `AuditoriaFacturasEgreso`). */
  idFactura?: number | null;
  /** Tercero de la línea si no es el del encabezado (p. ej. el empleado en el pago al fondo). */
  tercero?: TerceroLineaEgreso | null;
  centroCostos?: number | null;
}

/** Egreso libre (tipo 3) ya validado por quien llama (montos con Decimal, sin zod). */
export interface EgresoLibreMotor {
  tipoTercero: TipoTerceroEgreso;
  idTercero: number;
  /**
   * Con tipo 2, aceptar cualquier tercero activo aunque no esté marcado como proveedor (fondos y
   * entidades de seguridad social de Nómina).
   */
  terceroSinRol?: boolean;
  fecha: string;
  observacion: string;
  medios: Array<{ idCuenta: number; valor: string }>;
  lineas: LineaEgresoMotor[];
  /** Quién genera el egreso, para el registro de periodos cerrados ('egresos-libres', 'nomina-pagos'). */
  origen: string;
}

/** Revisión previa (fuera de la transacción): periodo, máscara y consecutivo de prueba. */
export interface PrevioEgreso {
  mascara: string;
  prueba: { like: string; ref: string };
}

export interface EgresoLibreRegistrado {
  idEgreso: number;
  ref: string;
  /** Facturas de proveedor que quedaron pagadas por sus líneas amarradas. */
  pagadas: number[];
}

export interface OpcionesAnulacion {
  /** Tipos de egreso que se anulan desde quien llama (1 pago, 2 anticipo, 3 libre). */
  tipos: Array<1 | 2 | 3>;
  /** Motivo para no anular (p. ej. lo generó otro módulo); null si se puede. */
  revisar?: (tx: LegacyTx, egreso: { tipo: number; ref: string }) => Promise<string | null>;
  facturas?: AuditoriaFacturasEgreso;
  /**
   * Con un mensaje: si el asiento está en un periodo cerrado no se anula por asiento contrario,
   * se responde 409 con ese mensaje (Nómina: decisión pendiente del equipo).
   */
  soloPeriodoAbierto?: string;
  /** Origen para el registro de periodos cerrados. */
  origen?: string;
}

type Tx = LegacyTx;

/**
 * Motor de los comprobantes de egreso de integros (llx_integros_comprobantes_egresos*) para usarlo
 * DENTRO de una transacción ajena: registrar un egreso libre validado (guardarPago tipo 3 +
 * validarPago) y anular un egreso (anularPago). Quien llama abre la transacción con el candado
 * `CANDADO_EGRESOS` (y, si además genera notas contables, con el de notas DESPUÉS: orden fijo
 * egresos → notas; ver docs/nomina-pagos.md). Lo usan compras (egresos libres, pagos y anticipos a
 * proveedores) y el orquestador de pagos de nómina, sin que nómina importe el módulo de compras.
 */
@Injectable()
export class MotorEgresosService {
  constructor(
    private readonly libres: EgresosLibresRepositorio,
    private readonly repositorio: EgresosProveedorRepositorio,
    private readonly constantes: ConstantesService,
    private readonly periodos: PeriodosCerradosService,
    private readonly reloj: Reloj,
  ) {}

  /**
   * Antes de abrir la transacción: la fecha en un periodo abierto y la máscara de numeración
   * configurada y manejada por la aplicación.
   */
  async previo(actor: UsuarioAutenticado, fecha: string, origen: string): Promise<PrevioEgreso> {
    const cerrado = await this.periodos.validarFecha(
      actor.entity,
      fecha,
      DOC_TYPE_EGRESO,
      'crear un documento con esa fecha',
      { idUsuario: actor.id, origen },
    );
    if (cerrado) throw new ConflictException({ error: cerrado });
    const cfg = await this.constantes.valores(['INTEGROS_COMPROBANTEEGRESOS_MASCARA']);
    const mascara = (cfg.get('INTEGROS_COMPROBANTEEGRESOS_MASCARA') ?? '').trim();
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
        error: `La máscara de numeración ${mascara} no la maneja aún la aplicación web: registre el egreso en integros.`,
      });
    }
    return { mascara, prueba };
  }

  /** Cuentas del PUC por código, con si son hoja y si están activas (para revisar líneas). */
  cuentasPuc(tx: Tx, codigos: string[]): Promise<Map<string, CuentaLibre>> {
    return this.libres.cuentas(tx, codigos);
  }

  /**
   * Cuentas bancarias de donde sale el dinero: existen, están abiertas y tienen cuenta contable
   * válida en el PUC. Devuelve las cuentas por id.
   */
  async cuentasDeMedios(
    tx: Tx,
    actor: UsuarioAutenticado,
    idsCuentas: number[],
  ): Promise<Map<number, CuentaBancariaEgreso>> {
    const cuentas = new Map(
      (await this.repositorio.cuentasBancariasPorId(tx, idsCuentas, actor.entity)).map((c) => [
        c.id,
        c,
      ]),
    );
    for (const id of idsCuentas) {
      const c = cuentas.get(id);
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
    return cuentas;
  }

  /**
   * Registra y valida un egreso libre (tipo 3) dentro de `tx`: encabezado, medios, líneas,
   * consecutivo, asiento certificado_egreso, banco, facturas saldadas y auditoría. `tx` debe tener
   * el candado `CANDADO_EGRESOS` (el consecutivo se arma bajo él).
   */
  async registrarLibreEnTx(
    tx: Tx,
    actor: UsuarioAutenticado,
    e: EgresoLibreMotor,
    previo: PrevioEgreso,
    auditoria?: AuditoriaFacturasEgreso,
  ): Promise<EgresoLibreRegistrado> {
    const ahora = formatearFechaHora(this.reloj.ahora());
    const tipoTercero = e.tipoTercero;
    const idsCuentas = e.medios.map((m) => m.idCuenta);
    if (new Set(idsCuentas).size !== idsCuentas.length) {
      throw new BadRequestException({ error: 'Una cuenta está repetida en los medios de pago.' });
    }
    const suma = (xs: Decimal[]) => xs.reduce((s, x) => s.sumar(x), CERO);
    const salida = suma(e.medios.map((m) => Decimal.desdeTexto(m.valor)));
    const debitos = suma(e.lineas.map((l) => l.debito));
    const creditos = suma(e.lineas.map((l) => l.credito)).sumar(salida);
    if (debitos.restar(creditos).redondear(2).absoluto().mayorQue(CERO)) {
      throw new BadRequestException({
        error: `El egreso no cuadra: débitos ${dineroEgreso(debitos.toString())}, créditos (con lo que sale de los bancos) ${dineroEgreso(creditos.toString())}; diferencia ${dineroEgreso(debitos.restar(creditos).absoluto().toString())}.`,
      });
    }
    if (!auditoria && e.lineas.some((l) => l.idFactura)) {
      throw new BadRequestException({
        error: 'Este egreso no puede cruzar facturas de proveedor.',
      });
    }

    const tercero = e.terceroSinRol
      ? await this.libres.tercero(tx, tipoTercero, e.idTercero, true)
      : await this.libres.tercero(tx, tipoTercero, e.idTercero);
    if (!tercero) {
      throw new NotFoundException({
        error: `El ${NOMBRE_TIPO[tipoTercero].toLowerCase()} del egreso no existe o está inactivo.`,
      });
    }

    // Cuentas bancarias de donde sale el dinero.
    const cuentasBanco = await this.cuentasDeMedios(tx, actor, idsCuentas);

    // Líneas: cuenta del PUC (hoja y activa), banco que mueven y factura que cruzan.
    const puc = await this.libres.cuentas(tx, [...new Set(e.lineas.map((l) => l.cuenta))]);
    const bancos = await this.libres.bancosPorCuenta(tx, actor.entity);
    const idsFacturas = [
      ...new Set(e.lineas.flatMap((l) => (l.idFactura ? [l.idFactura] : []))),
    ].sort((a, b) => a - b);
    const facturas = new Map(
      (await this.repositorio.facturas(tx, idsFacturas, actor.entity, true)).map((f) => [f.id, f]),
    );
    // Código (subcuenta) de los terceros propios de las líneas que son sociedades.
    const codigosLinea = new Map<number, string | null>();
    for (const id of new Set(
      e.lineas.flatMap((l) => (l.tercero?.tipo === 2 ? [l.tercero.id] : [])),
    )) {
      codigosLinea.set(id, (await this.libres.tercero(tx, 2, id, true))?.codigo ?? null);
    }
    const revisadas: LineaRevisada[] = [];
    for (const [i, l] of e.lineas.entries()) {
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
        idCuentaBancaria: banco && (bancos.get(l.cuenta.trim()) ?? []).length > 1 ? banco.id : null,
        banco,
        factura,
        tercero: l.tercero ?? null,
        centroCostos: l.centroCostos ?? null,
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
    if (auditoria) {
      for (const id of idsFacturas)
        antes.set(id, await auditoria.fotoAuditoria(tx, id, actor.entity));
    }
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
        ...(l.tercero ? { tercero: l.tercero } : {}),
        ...(l.centroCostos ? { centroCostos: l.centroCostos } : {}),
      });
    }

    // Validación: consecutivo bajo el candado y estado 10.
    const existentes = await this.repositorio.refsEgreso(tx, previo.prueba.like);
    const ref = (armarConsecutivo(previo.mascara, ahora.slice(0, 10), existentes) ?? previo.prueba)
      .ref;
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
      ...(l.tercero
        ? {
            tercero: {
              ...l.tercero,
              codigo: l.tercero.tipo === 2 ? (codigosLinea.get(l.tercero.id) ?? null) : null,
            },
          }
        : {}),
      ...(l.centroCostos ? { centroCostos: l.centroCostos } : {}),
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
    const fecha = await this.periodos.fechaParaContabilizar(
      tx,
      actor.entity,
      e.fecha,
      DOC_TYPE_EGRESO,
      { idUsuario: actor.id, origen: e.origen, idDoc: idEgreso, docRef: ref },
    );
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
      await auditoria?.auditarPagada(tx, actor, f, antes.get(f.id) as FotoFactura, ahora);
      pagadas.push(f.id);
    }

    // Auditoría del egreso (foto de integrosPagosTabsFoto).
    const cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }> = [];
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

    return { idEgreso, ref, pagadas };
  }

  /**
   * Línea amarrada a una factura de proveedor (procesarCrucesLineasComprobante): al débito de su
   * cuenta por pagar principal, del mismo proveedor del egreso, factura validada con saldo.
   */
  private async revisarCruce(
    tx: Tx,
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
   * Anula un egreso dentro de `tx` (api_contabilidad anularPago + _revertirEfectosPago): quita sus
   * pagos de Dolibarr, el dinero que salió del banco y el asiento; las facturas vuelven a quedar
   * pendientes. Si el asiento es de un periodo cerrado se registra el asiento contrario (y el
   * movimiento de banco contrario) con fecha de hoy, salvo `soloPeriodoAbierto`. `tx` debe tener el
   * candado `CANDADO_EGRESOS`.
   */
  async anularEnTx(
    tx: Tx,
    actor: UsuarioAutenticado,
    idEgreso: number,
    o: OpcionesAnulacion,
  ): Promise<EgresoAnulado> {
    if (!Number.isInteger(idEgreso) || idEgreso <= 0) {
      throw new BadRequestException({ error: 'Egreso inválido.' });
    }
    const { tipos, revisar } = o;
    const origen = o.origen ?? 'egresos-proveedor';
    const ahora = formatearFechaHora(this.reloj.ahora());
    const hoy = ahora.slice(0, 10);

    // 1. El egreso, bloqueado, y lo que no se anula desde aquí.
    const eg = await this.repositorio.egresoParaAnular(tx, idEgreso);
    if (!eg) throw new NotFoundException({ error: 'El comprobante de egreso no existe.' });
    if (eg.estado === 20) throw new ConflictException({ error: 'Este documento ya está anulado.' });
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
    if (ids.length > 0 && !o.facturas) {
      throw new ConflictException({
        error: `El egreso ${eg.ref} paga facturas de proveedor: anúlelo desde Compras.`,
      });
    }
    const facturasAntes = await this.repositorio.facturas(tx, ids, actor.entity, true);
    const fotos = new Map<number, FotoFactura>();
    for (const id of ids)
      fotos.set(
        id,
        await (o.facturas as AuditoriaFacturasEgreso).fotoAuditoria(tx, id, actor.entity),
      );

    // 2. Periodo: con el asiento en un mes cerrado se anula por reversa (hoy debe estar abierto).
    const asiento = await this.repositorio.fechasAsiento(tx, idEgreso);
    const cerrado = await this.periodos.asientoCerrado(
      actor.entity,
      asiento.map((a) => a.fecha),
      DOC_TYPE_EGRESO,
    );
    if (cerrado && o.soloPeriodoAbierto) {
      throw new ConflictException({ error: o.soloPeriodoAbierto });
    }
    if (cerrado) {
      const msg = await this.periodos.validarFecha(
        actor.entity,
        hoy,
        DOC_TYPE_EGRESO,
        'anular este documento con fecha de hoy',
        { idUsuario: actor.id, origen, idDoc: idEgreso, docRef: eg.ref },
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
        docType: DOC_TYPE_EGRESO,
        idUsuario: actor.id,
        origen,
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
      await o.facturas?.auditarReabierta(tx, actor, f.id, fotos.get(f.id) as FotoFactura, ahora);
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

    return {
      idEgreso,
      ref: eg.ref,
      reabiertas,
      mensaje: cerrado
        ? `Registro anulado. Como ${cerrado.periodo} está cerrado, su contabilidad no se tocó: se registró el asiento contrario con fecha de hoy.`
        : 'Registro anulado correctamente.',
    };
  }
}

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
  tercero: TerceroLineaEgreso | null;
  centroCostos: number | null;
}

/** Lo pendiente de una factura; de una nota crédito (total negativo), lo que queda por aplicar. */
function pendiente(f: FacturaParaPagar): Decimal {
  const total = Decimal.desdeTexto(f.total);
  return (f.tipo === 2 ? total.absoluto() : total)
    .restar(Decimal.desdeTexto(f.pagado))
    .redondear(2);
}
