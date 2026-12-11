import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { TransaccionesLegado, validarConsulta, type LegacyEjecutor } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { armarConsecutivo } from '@erp/dolibarr';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { diferencias } from './informacion-tributaria.reglas.js';
import {
  DOC_TYPE_NOTA,
  dosDecimales,
  errorPartidaDobleNota,
  fotoNota,
  type LineaNota,
  origenNota,
  textoPlano,
  totalesNota,
  type Totales,
} from './notas-contables.reglas.js';
import {
  bancoDeLinea,
  mensajeBancoConciliadoNota,
  movimientosBancoNota,
} from './notas-banco.reglas.js';
import {
  CAMPOS_NOTA,
  type CabeceraNota,
  type NotaFila,
  NotasContablesRepositorio,
} from './notas-contables.repositorio.js';
import { PeriodosCerradosService } from './periodos-cerrados.service.js';

const ORIGEN = 'notas-contables-web';
const CANDADO = 'notas-contables-consecutivo';

/** Monto: texto o número, positivo o cero, hasta 2 decimales. */
const montoTexto = z.preprocess(
  (v) => (v === '' || v === null || v === undefined ? '0' : typeof v === 'number' ? String(v) : v),
  z
    .string()
    .trim()
    .regex(/^\d{1,15}(\.\d{1,2})?$/, 'Monto inválido (use punto decimal y hasta 2 decimales)'),
);

const ESQUEMA_LINEA = z
  .object({
    cuenta: z
      .string()
      .trim()
      .regex(/^\d{1,10}$/, 'Elija una cuenta del plan de cuentas'),
    tipoTercero: z.union([z.literal(0), z.literal(2), z.literal(3)], {
      error: 'Elija el tercero',
    }),
    idTercero: z.coerce.number().int().min(0).default(0),
    idCentroCostos: z.preprocess(
      (v) => (v === '' || v === null ? undefined : v),
      z.coerce.number().int().positive().nullable().default(null),
    ),
    base: montoTexto,
    detalle: z.string().trim().min(1, 'Escriba el detalle').max(128),
    descripcion: z.string().trim().min(1, 'Escriba la descripción').max(128),
    debito: montoTexto,
    credito: montoTexto,
    /** Banco del movimiento cuando la cuenta la tienen varios bancos conciliables. */
    idBanco: z.preprocess(
      (v) => (v === '' || v === null || v === 0 ? undefined : v),
      z.coerce.number().int().positive().nullable().default(null),
    ),
  })
  .strict();

const ESQUEMA_NOTA = z
  .object({
    fecha: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha inválida'),
    observacion: z.string().max(5000).default(''),
    lineas: z.array(ESQUEMA_LINEA).min(1, 'Agregue al menos un movimiento').max(2000),
  })
  .strict();

export interface Nota extends CabeceraNota {
  lineas: LineaNota[];
  totales: Totales;
}

function validar<T>(esquema: z.ZodType<T>, entrada: unknown): T {
  const r = esquema.safeParse(entrada ?? {});
  if (!r.success) {
    const p = r.error.issues[0];
    const donde =
      p && p.path[0] === 'lineas' && typeof p.path[1] === 'number'
        ? `Movimiento ${p.path[1] + 1}${p.path[2] ? ` (${String(p.path[2])})` : ''}`
        : p?.path.join('.') || 'Datos';
    throw new BadRequestException({ error: p ? `${donde}: ${p.message}.` : 'Datos inválidos.' });
  }
  return r.data;
}

const fechaReal = (f: string) => !Number.isNaN(new Date(`${f}T00:00:00`).getTime());

/**
 * Notas contables de la aplicación web (reemplaza notasContables_form.php y validarPago /
 * modificarPago / anularPago de la API de integros con diferenciador 2): listado, borrador (crear y
 * editar), validar (consecutivo con INTEGROS_NOTACONTABLE_MASCARA y asiento nota_contable),
 * modificar (vuelve a borrador), anular (con asiento contrario si el mes está cerrado) y clonar.
 * Auditoría global (módulo notas_contables) en la misma transacción. Permiso integros.notas.write.
 *
 * Movimientos de banco (lib/nota_contable_banco.lib.php de integros): al validar, cada línea en la
 * cuenta contable de un banco conciliable deja su movimiento en llx_bank (enlace nota_contable); si
 * varios bancos comparten la cuenta, la línea dice cuál. Modificar y anular los borran (o, con el
 * asiento en un mes cerrado, anular deja el movimiento contrario de hoy); si alguno está conciliado
 * no se puede.
 *
 * Aún no: cruces con facturas y anticipos, cargue desde Excel, soportes y tipos de nota con
 * numeración propia. Una nota que ya los tiene (hecha en integros) se rechaza con un mensaje: se
 * gestiona en integros.
 *
 * Corrige integros: guardar solo en borrador y validar solo un borrador (integros reescribía notas
 * validadas y revalidaba anuladas); una anulada no vuelve a borrador; la partida doble es exacta
 * (integros ajustaba en silencio hasta $2) y no hay montos negativos ni débito y crédito a la vez;
 * tercero, detalle y descripción obligatorios en el servidor (integros solo en el navegador); la
 * cuenta debe existir, estar activa y no tener subcuentas; el consecutivo se toma bajo candado y
 * con el mes y año de la nota (integros usaba la fecha del día en que se validaba); permisos en
 * cada acción.
 */
@Injectable()
export class NotasContablesService {
  constructor(
    private readonly repositorio: NotasContablesRepositorio,
    private readonly periodos: PeriodosCerradosService,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  consultar(entrada: unknown): Promise<{ filas: NotaFila[]; total: number }> {
    return this.repositorio.consultar(validarConsulta(CAMPOS_NOTA, entrada));
  }

  async catalogos(): Promise<{
    centros: Array<{ id: number; nombre: string }>;
    centrosActivos: boolean;
    empresa: string;
    bancos: Array<{ id: number; label: string; cuenta: string }>;
  }> {
    const v = await this.constantes.valores(['MAIN_INFO_COSTCENTER', 'MAIN_INFO_SOCIETE_NOM']);
    return {
      bancos: await this.repositorio.bancosConciliables(),
      centros: await this.repositorio.centros(),
      centrosActivos: v.get('MAIN_INFO_COSTCENTER') === '1',
      empresa: v.get('MAIN_INFO_SOCIETE_NOM') ?? 'Empresa',
    };
  }

  buscarCuentas(q: unknown) {
    const texto = typeof q === 'string' ? q.trim() : '';
    return texto.length < 2 ? Promise.resolve([]) : this.repositorio.buscarCuentas(texto);
  }

  buscarTerceros(q: unknown) {
    const texto = typeof q === 'string' ? q.trim() : '';
    return texto.length < 2 ? Promise.resolve([]) : this.repositorio.buscarTerceros(texto);
  }

  async ficha(id: number): Promise<Nota> {
    const c = await this.repositorio.cabecera(id);
    if (!c) throw new NotFoundException({ error: 'La nota contable no existe.' });
    const lineas = await this.repositorio.lineas(id);
    return { ...c, lineas, totales: totalesNota(lineas) };
  }

  /** Nombre de la empresa (la línea de tercero 0 en la auditoría). */
  async empresa(): Promise<string> {
    return (
      (await this.constantes.valores(['MAIN_INFO_SOCIETE_NOM'])).get('MAIN_INFO_SOCIETE_NOM') ??
      'Empresa'
    );
  }

  /** Foto de la nota para la auditoría (integrosNotaContableTabsFoto). */
  async foto(tx: LegacyEjecutor, id: number, empresa: string) {
    const c = await this.repositorio.cabecera(id, tx);
    return fotoNota(
      c && {
        ref: c.ref,
        estado: c.estado,
        fecha: c.fecha,
        tipoNotaEtiqueta: c.tipoNotaEtiqueta,
        tipoNota: c.origen,
        periodoInicio: c.periodoInicio,
        periodoFin: c.periodoFin,
        observacion: c.observacion,
      },
      await this.repositorio.lineas(id, tx),
      await this.repositorio.asientosPorCuenta(id, tx),
      empresa,
    );
  }

  /** Revisa las líneas contra el PUC, los bancos, los terceros y los centros de costos. */
  private async revisarLineas(lineas: z.infer<typeof ESQUEMA_LINEA>[]): Promise<LineaNota[]> {
    const codigos = [...new Set(lineas.map((l) => l.cuenta))];
    const [puc, bancos] = await Promise.all([
      this.repositorio.cuentas(codigos),
      this.repositorio.cuentasConciliables(codigos),
    ]);
    const terceros = new Map<string, boolean>();
    const centros = new Map<number, boolean>();
    const salida: LineaNota[] = [];
    for (const [i, l] of lineas.entries()) {
      const donde = `Movimiento ${i + 1}`;
      const c = puc.get(l.cuenta);
      if (!c)
        throw new BadRequestException({
          error: `${donde}: la cuenta ${l.cuenta} no existe en el plan de cuentas.`,
        });
      if (!c.activa)
        throw new BadRequestException({ error: `${donde}: la cuenta ${l.cuenta} está inactiva.` });
      if (c.conHijas) {
        throw new BadRequestException({
          error: `${donde}: la cuenta ${l.cuenta} tiene subcuentas; use una cuenta auxiliar.`,
        });
      }
      const banco = bancoDeLinea(l.cuenta, l.idBanco, bancos);
      if ('error' in banco) throw new BadRequestException({ error: `${donde}: ${banco.error}` });
      const d = Decimal.desdeTexto(l.debito);
      const cr = Decimal.desdeTexto(l.credito);
      const conD = d.mayorQue(Decimal.CERO);
      const conC = cr.mayorQue(Decimal.CERO);
      if (conD === conC) {
        throw new BadRequestException({
          error: `${donde}: escriba un valor en débito o en crédito (solo uno).`,
        });
      }
      if (l.tipoTercero !== 0) {
        const clave = `${l.tipoTercero}:${l.idTercero}`;
        if (!terceros.has(clave)) {
          terceros.set(
            clave,
            l.idTercero > 0 && (await this.repositorio.terceroExiste(l.tipoTercero, l.idTercero)),
          );
        }
        if (!terceros.get(clave))
          throw new BadRequestException({ error: `${donde}: el tercero no existe.` });
      }
      if (l.idCentroCostos !== null) {
        if (!centros.has(l.idCentroCostos)) {
          centros.set(l.idCentroCostos, await this.repositorio.centroExiste(l.idCentroCostos));
        }
        if (!centros.get(l.idCentroCostos)) {
          throw new BadRequestException({ error: `${donde}: el centro de costos no existe.` });
        }
      }
      salida.push({
        cuenta: l.cuenta,
        nombreCuenta: c.nombre,
        tipoTercero: l.tipoTercero,
        idTercero: l.tipoTercero === 0 ? 0 : l.idTercero,
        tercero: null,
        idCentroCostos: l.idCentroCostos,
        centroCostos: null,
        base: l.base,
        detalle: l.detalle,
        descripcion: l.descripcion,
        debito: conD ? dosDecimales(d) : '0.00',
        credito: conC ? dosDecimales(cr) : '0.00',
        idBanco: banco.idBanco,
        banco: banco.idBanco
          ? (bancos.get(l.cuenta)?.find((o) => o.id === banco.idBanco)?.label ?? null)
          : null,
      });
    }
    return salida;
  }

  /** Nota bloqueada y gestionable desde aquí (sin origen especial ni vínculos de integros). */
  private async notaGestionable(tx: LegacyEjecutor, id: number): Promise<CabeceraNota> {
    const c = await this.repositorio.cabecera(id, tx, true);
    if (!c) throw new NotFoundException({ error: 'La nota contable no existe.' });
    if (c.origen) {
      throw new ConflictException({
        error: `La nota ${c.ref} la generó ${origenNota(c.origen)}: se gestiona desde allí.`,
      });
    }
    // Las notas que generó Nómina se gestionan desde Nómina (NominaEgresos::origenNota).
    const nomina = await this.repositorio.origenNomina(tx, id);
    if (nomina !== '') {
      throw new ConflictException({
        error: `La nota ${c.ref} la generó Nómina (${nomina}): se gestiona desde Nómina, no desde Notas contables.`,
      });
    }
    const v = await this.repositorio.vinculos(tx, id);
    const motivos = [
      v.conciliacion > 0 ? 'es de una conciliación bancaria' : null,
      v.pagos > 0 || v.cruces > 0 ? 'tiene cruces con facturas' : null,
      v.anticipos > 0 ? 'tiene anticipos' : null,
    ].filter((m): m is string => m !== null);
    if (motivos.length > 0) {
      throw new ConflictException({
        error: `La nota ${c.ref} ${motivos.join(', ')}: gestiónela en integros.`,
      });
    }
    return c;
  }

  /** Guarda un borrador (id null = nuevo). */
  async guardar(actor: UsuarioAutenticado, id: number | null, entrada: unknown): Promise<Nota> {
    const d = validar(ESQUEMA_NOTA, entrada);
    if (!fechaReal(d.fecha)) throw new BadRequestException({ error: 'Fecha inválida.' });
    const lineas = await this.revisarLineas(d.lineas);
    const cerrado = await this.periodos.validarFecha(
      actor.entity,
      d.fecha,
      DOC_TYPE_NOTA,
      'crear un documento con esa fecha',
      { idUsuario: actor.id, origen: ORIGEN, idDoc: id },
    );
    if (cerrado) throw new ConflictException({ error: cerrado });
    const ahora = formatearFechaHora(this.reloj.ahora());
    const empresa = await this.empresa();
    const datos = {
      fecha: d.fecha,
      observacion: d.observacion,
      idUsuario: actor.id,
      ahora,
      entidad: actor.entity,
    };
    const idNota = await this.transacciones.ejecutar(async (tx) => {
      let idNota: number;
      let antes = fotoNota(null, [], [], empresa);
      if (id === null) {
        idNota = await this.repositorio.insertarNota(tx, datos);
      } else {
        const c = await this.notaGestionable(tx, id);
        if (c.estado !== 0) {
          throw new ConflictException({
            error: `La nota ${c.ref} no está en borrador: use «Modificar» para editarla.`,
          });
        }
        antes = await this.foto(tx, id, empresa);
        idNota = id;
        await this.repositorio.actualizarNota(tx, id, datos);
      }
      await this.repositorio.reemplazarLineas(tx, idNota, lineas, actor.entity);
      const cambios = diferencias(antes, await this.foto(tx, idNota, empresa));
      if (cambios.length > 0) {
        await this.repositorio.registrarAuditoria(tx, {
          id: idNota,
          idUsuario: actor.id,
          ahora,
          pestana: 'ficha',
          cambios,
        });
      }
      return idNota;
    });
    return this.ficha(idNota);
  }

  /** validarPago: referencia definitiva, estado 10 y asiento nota_contable. */
  async validarNota(actor: UsuarioAutenticado, id: number): Promise<Nota> {
    const cfg = await this.constantes.valores(['INTEGROS_NOTACONTABLE_MASCARA']);
    const mascara = (cfg.get('INTEGROS_NOTACONTABLE_MASCARA') ?? '').trim();
    const ahora = formatearFechaHora(this.reloj.ahora());
    const empresa = await this.empresa();
    await this.transacciones.ejecutarConBloqueo(CANDADO, async (tx) => {
      const c = await this.notaGestionable(tx, id);
      if (c.estado !== 0) {
        throw new ConflictException({
          error:
            c.estado === 10
              ? `La nota ${c.ref} ya está validada.`
              : `La nota ${c.ref} está anulada: clónela para hacer una nueva.`,
        });
      }
      const fecha = c.fecha ?? ahora.slice(0, 10);
      const guardadas = await this.repositorio.lineas(id, tx);
      // Las cuentas y terceros pudieron cambiar desde que se guardó el borrador.
      const lineas = await this.revisarLineas(
        guardadas.map((l) => ({
          cuenta: l.cuenta,
          tipoTercero: l.tipoTercero,
          idTercero: l.idTercero,
          idCentroCostos: l.idCentroCostos,
          base: l.base,
          detalle: l.detalle || '-',
          descripcion: l.descripcion || '-',
          debito: l.debito,
          credito: l.credito,
          idBanco: l.idBanco ?? null,
        })),
      );
      const partida = errorPartidaDobleNota(lineas);
      if (partida) throw new ConflictException({ error: partida });
      const antes = await this.foto(tx, id, empresa);

      // Referencia: la provisional se cambia por el consecutivo; al revalidar se conserva.
      let ref = c.ref;
      if (ref === '' || /^\(?PROV/i.test(ref)) {
        if (mascara === '') {
          throw new ConflictException({
            error:
              'Configure la máscara de numeración de las notas contables (INTEGROS_NOTACONTABLE_MASCARA).',
          });
        }
        const prueba = armarConsecutivo(mascara, fecha, []);
        if (!prueba) {
          throw new ConflictException({
            error: `La máscara de numeración ${mascara} no la maneja aún la aplicación web: valide la nota en integros.`,
          });
        }
        const existentes = await this.repositorio.refsNota(tx, prueba.like);
        ref = (armarConsecutivo(mascara, fecha, existentes) ?? prueba).ref;
      }
      await this.repositorio.cambiarEstado(tx, id, { estado: 10, idUsuario: actor.id, ahora, ref });

      const contable = await this.periodos.fechaParaContabilizar(
        tx,
        actor.entity,
        fecha,
        DOC_TYPE_NOTA,
        {
          idUsuario: actor.id,
          origen: ORIGEN,
          idDoc: id,
          docRef: ref,
        },
      );
      if ('error' in contable) throw new ConflictException({ error: contable.error });
      const ids = [...new Set(lineas.filter((l) => l.tipoTercero === 2).map((l) => l.idTercero))];
      try {
        await this.repositorio.borrarAsiento(tx, id);
        await this.repositorio.asiento(tx, {
          idNota: id,
          entidad: actor.entity,
          ref,
          fecha: `${contable.fecha} 00:00:00`,
          fechaDocumento: `${contable.original ?? contable.fecha} 00:00:00`,
          observacion: textoPlano(c.observacion),
          idUsuario: actor.id,
          lineas,
          codigosCliente: await this.repositorio.codigosCliente(ids, tx),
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
      await this.generarBanco(tx, actor, {
        idNota: id,
        ref,
        fecha,
        lineas,
        observacion: textoPlano(c.observacion),
        ahora,
      });
      await this.auditar(tx, actor, id, antes, empresa, ahora, 'ficha');
    });
    return this.ficha(id);
  }

  /**
   * integrosNotaBancoGenerar: los movimientos de banco de una nota recién validada, dentro de la
   * transacción de la validación. No hace nada si la nota ya los tiene.
   */
  async generarBanco(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    n: {
      idNota: number;
      ref: string;
      fecha: string;
      lineas: LineaNota[];
      observacion: string;
      ahora: string;
    },
  ): Promise<void> {
    if ((await this.repositorio.movimientosBanco(tx, n.idNota)).length > 0) return;
    const codigos = [...new Set(n.lineas.map((l) => l.cuenta))];
    const mapa = await this.repositorio.cuentasConciliables(codigos, tx);
    if (mapa.size === 0) return;
    const r = movimientosBancoNota(n.lineas, mapa, n.observacion, n.ref);
    if (r.errores.length > 0) {
      throw new ConflictException({
        error: `La nota mueve cuentas de bancos conciliables. ${r.errores.join(' ')}`,
      });
    }
    for (const m of r.movimientos) {
      await this.repositorio.insertarMovimientoBanco(tx, {
        idNota: n.idNota,
        ref: n.ref,
        fecha: n.fecha,
        idBanco: m.idBanco,
        monto: m.monto,
        etiqueta: m.etiqueta,
        idUsuario: actor.id,
        ahora: n.ahora,
        idTercero: m.tipoTercero === 2 && m.idTercero > 0 ? m.idTercero : null,
      });
    }
  }

  /**
   * Quita los movimientos de banco de la nota al modificarla o anularla (integrosNotaBancoRevertir);
   * con `reversar` (asiento en mes cerrado) deja un movimiento contrario de hoy en vez de borrar.
   * Si alguno está conciliado no toca nada y responde 409.
   */
  private async revertirBanco(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    c: CabeceraNota,
    ahora: string,
    reversar: boolean,
  ): Promise<void> {
    const movs = await this.repositorio.movimientosBanco(tx, c.id);
    const conciliado = movs.find((m) => m.conciliado);
    if (conciliado) {
      throw new ConflictException({ error: mensajeBancoConciliadoNota(conciliado, c.ref) });
    }
    if (!reversar) {
      await this.repositorio.borrarMovimientosBanco(
        tx,
        movs.map((m) => m.id),
      );
      return;
    }
    for (const m of movs) {
      await this.repositorio.reversarMovimientoBanco(tx, m, {
        idNota: c.id,
        ref: c.ref,
        hoy: ahora.slice(0, 10),
        idUsuario: actor.id,
        ahora,
      });
    }
  }

  /** Registra en la auditoría lo que cambió la nota desde `antes`. */
  async auditar(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    id: number,
    antes: ReturnType<typeof fotoNota>,
    empresa: string,
    ahora: string,
    pestana: 'ficha' | 'lista',
  ): Promise<void> {
    const cambios = diferencias(antes, await this.foto(tx, id, empresa));
    if (cambios.length > 0) {
      await this.repositorio.registrarAuditoria(tx, {
        id,
        idUsuario: actor.id,
        ahora,
        pestana,
        cambios,
      });
    }
  }

  /** modificarPago: una nota validada vuelve a borrador (se borra su asiento). */
  async modificar(actor: UsuarioAutenticado, id: number): Promise<Nota> {
    const ahora = formatearFechaHora(this.reloj.ahora());
    const empresa = await this.empresa();
    await this.transacciones.ejecutar(async (tx) => {
      const c = await this.notaGestionable(tx, id);
      if (c.estado !== 10) {
        throw new ConflictException({
          error:
            c.estado === 0
              ? `La nota ${c.ref} ya está en borrador.`
              : `La nota ${c.ref} está anulada: clónela para hacer una nueva.`,
        });
      }
      const cerrado = await this.periodos.asientoCerrado(
        actor.entity,
        await this.repositorio.fechasAsiento(tx, id),
        DOC_TYPE_NOTA,
      );
      if (cerrado) {
        throw new ConflictException({
          error: `El asiento de la nota ${c.ref} está en un periodo cerrado (${cerrado.periodo}): no se puede modificar. Puede anularla (queda un asiento contrario con fecha de hoy).`,
        });
      }
      const antes = await this.foto(tx, id, empresa);
      await this.revertirBanco(tx, actor, c, ahora, false);
      try {
        await this.repositorio.borrarAsiento(tx, id);
      } catch (err) {
        const msg = await this.periodos.mensajeDesdeError(
          actor.entity,
          err,
          'modificar este documento',
        );
        if (msg) throw new ConflictException({ error: msg });
        throw err;
      }
      await this.repositorio.cambiarEstado(tx, id, { estado: 0, idUsuario: actor.id, ahora });
      await this.auditar(tx, actor, id, antes, empresa, ahora, 'ficha');
    });
    return this.ficha(id);
  }

  /** anularPago: estado 20; el asiento se borra o, si su mes está cerrado, se reversa con fecha de hoy. */
  async anular(actor: UsuarioAutenticado, id: number): Promise<Nota> {
    const ahora = formatearFechaHora(this.reloj.ahora());
    const empresa = await this.empresa();
    await this.transacciones.ejecutar(async (tx) => {
      const c = await this.notaGestionable(tx, id);
      await this.anularEn(tx, actor, c, empresa, ahora, ORIGEN);
    });
    return this.ficha(id);
  }

  /**
   * Anula, dentro de la transacción de otro proceso, una nota que ese proceso generó (p. ej. la
   * consolidación de retenciones): mismas reglas que «Anular». No hace nada si ya está anulada.
   */
  async anularGenerada(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    id: number,
    origen: string,
    /**
     * Con un mensaje: si el asiento está en un periodo cerrado no se reversa, se responde 409 con
     * ese mensaje (pagos de nómina).
     */
    soloPeriodoAbierto?: string,
  ): Promise<void> {
    const c = await this.repositorio.cabecera(id, tx, true);
    if (!c || c.estado === 20) return;
    await this.anularEn(
      tx,
      actor,
      c,
      await this.empresa(),
      formatearFechaHora(this.reloj.ahora()),
      origen,
      soloPeriodoAbierto,
    );
  }

  private async anularEn(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    c: CabeceraNota,
    empresa: string,
    ahora: string,
    origenBloqueo: string,
    soloPeriodoAbierto?: string,
  ): Promise<void> {
    const id = c.id;
    const hoy = ahora.slice(0, 10);
    if (c.estado === 20) throw new ConflictException({ error: 'Este documento ya está anulado.' });
    const antes = await this.foto(tx, id, empresa);
    if (c.estado === 10) {
      const cerrado = await this.periodos.asientoCerrado(
        actor.entity,
        await this.repositorio.fechasAsiento(tx, id),
        DOC_TYPE_NOTA,
      );
      if (cerrado && soloPeriodoAbierto) {
        throw new ConflictException({ error: soloPeriodoAbierto });
      }
      if (cerrado) {
        const msg = await this.periodos.validarFecha(
          actor.entity,
          hoy,
          DOC_TYPE_NOTA,
          'anular este documento con fecha de hoy',
          { idUsuario: actor.id, origen: origenBloqueo, idDoc: id, docRef: c.ref },
        );
        if (msg) throw new ConflictException({ error: msg });
        await this.revertirBanco(tx, actor, c, ahora, true);
        await this.repositorio.asientoContrario(tx, id, `${hoy} 00:00:00`, actor.id, ahora);
        await this.periodos.anotarReversa(tx, actor.entity, {
          idBloqueo: cerrado.idBloqueo,
          docType: DOC_TYPE_NOTA,
          idUsuario: actor.id,
          origen: origenBloqueo,
          idDoc: id,
          docRef: c.ref,
          detalle: `Asiento contrario con fecha ${hoy}`,
        });
      } else {
        await this.revertirBanco(tx, actor, c, ahora, false);
        try {
          await this.repositorio.borrarAsiento(tx, id);
        } catch (err) {
          const msg = await this.periodos.mensajeDesdeError(
            actor.entity,
            err,
            'anular este documento',
          );
          if (msg) throw new ConflictException({ error: msg });
          throw err;
        }
      }
    }
    await this.repositorio.cambiarEstado(tx, id, { estado: 20, idUsuario: actor.id, ahora });
    await this.repositorio.liberarInventario(tx, id);
    await this.auditar(tx, actor, id, antes, empresa, ahora, 'lista');
  }

  /** clonarNotaContable: borrador nuevo con la misma fecha, observación y movimientos. */
  async clonar(actor: UsuarioAutenticado, id: number): Promise<Nota> {
    const ahora = formatearFechaHora(this.reloj.ahora());
    const empresa = await this.empresa();
    const nuevo = await this.transacciones.ejecutar(async (tx) => {
      const c = await this.repositorio.cabecera(id, tx);
      if (!c) throw new NotFoundException({ error: 'La nota contable no existe.' });
      const lineas = await this.repositorio.lineas(id, tx);
      const nuevo = await this.repositorio.insertarNota(tx, {
        fecha: c.fecha ?? ahora.slice(0, 10),
        observacion: c.observacion,
        idUsuario: actor.id,
        ahora,
        entidad: actor.entity,
      });
      await this.repositorio.reemplazarLineas(tx, nuevo, lineas, actor.entity);
      await this.auditar(
        tx,
        actor,
        nuevo,
        fotoNota(null, [], [], empresa),
        empresa,
        ahora,
        'ficha',
      );
      return nuevo;
    });
    return this.ficha(nuevo);
  }
}
