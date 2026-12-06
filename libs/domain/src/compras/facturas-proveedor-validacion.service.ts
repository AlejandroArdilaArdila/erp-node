import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { type LegacyTx, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { PeriodosCerradosService } from '@erp/domain/contabilidad';
import { DocumentosService } from '@erp/domain/documentos';
import { TransaccionesDianService } from '@erp/domain/facturacion';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { AlcanceComprasService, type TienePermisoCompras } from './alcance-compras.service.js';
import { AsientoCompraService } from './asiento-compra.service.js';
import {
  DocumentoSoporteService,
  type OpcionResolucionSoporte,
} from './documento-soporte.service.js';
import { EfectosValidacionCompraService } from './efectos-validacion-compra.service.js';
import { EgresosProveedorService } from './egresos-proveedor.service.js';
import {
  type FacturaBloqueada,
  FacturasProveedorEdicionRepositorio,
} from './facturas-proveedor-edicion.repositorio.js';
import { FacturasProveedorValidacionRepositorio } from './facturas-proveedor-validacion.repositorio.js';
import { FacturasProveedorRepositorio } from './facturas-proveedor.repositorio.js';
import { errorIvaPlantilla } from './lineas-factura-proveedor.js';
import { abandonoNoSoportado, CONSTANTES_ABANDONO } from './abandono-factura-proveedor.service.js';
import { FacturasProveedorEdicionService } from './facturas-proveedor-edicion.service.js';
import { errorTopeNota, fechaHoraDolibarr } from './nota-credito-proveedor.js';
import { RetencionesCompraService } from './retenciones-compra.service.js';
import {
  aammFactura,
  errorFlete,
  esProvisional,
  esRefCopia,
  prefijoCactus,
  revisarTercero,
} from './validacion-factura-proveedor.js';

const CANDADO_NUMERACION = 'facturas-proveedor-numeracion';

/** Configuración con la que esta validación todavía no reproduce a integros: se valida en Dolibarr. */
const CONSTANTES_NO_SOPORTADAS = [
  'MAIN_MODULE_INTEGROSPRESTA',
  'PRECIOS_MASCARA_COMPRA_POR_ALMACEN',
  'STOCK_CALCULATE_ON_SUPPLIER_BILL',
  'INTEGROS_STOCK_INCREASE_ON_INVOICE',
  'INTEGROS_STOCK_INCREASE_ON_BOTH',
  'SOCIETE_IDPROF1_INVOICE_MANDATORY',
  'SOCIETE_IDPROF2_INVOICE_MANDATORY',
  'SOCIETE_IDPROF3_INVOICE_MANDATORY',
  'SOCIETE_IDPROF4_INVOICE_MANDATORY',
  'SOCIETE_IDPROF5_INVOICE_MANDATORY',
  'SOCIETE_IDPROF6_INVOICE_MANDATORY',
  'SOCIETE_EMAIL_INVOICE_MANDATORY',
  'SOCIETE_ACCOUNTANCY_CODE_SUPPLIER_INVOICE_MANDATORY',
] as const;

/**
 * Clasificaciones tributarias (llx_c_clasificacion_tributaria) de quien no está obligado a facturar
 * electrónicamente: a ellos se les hace el documento soporte (no responsable de IVA, régimen
 * simple, régimen simple no responsable y tercero del exterior).
 */
const CLASIFICACIONES_NO_OBLIGADO = new Set(['3', '5', '6', '9']);

const ENTRADA_VALIDAR = z
  .object({
    /** Documento soporte: la resolución de la DIAN con que se numera (rowid). */
    resolucion: z.number().int().positive().nullable().optional(),
  })
  .strict();

const activa = (v: string | undefined) => !['', '0'].includes((v ?? '').trim());
/** getDolGlobalInt: el entero del valor (0 si no hay). */
const entero = (v: string | undefined) => Number.parseInt((v ?? '').trim(), 10) || 0;

export interface ResultadoValidacion {
  ok: true;
  ref: string;
  /** Avisos de validInfoTercero (no impiden validar) y del cruce de la nota de anulación. */
  avisos: string[];
  /** Documento soporte: el JSON para la DIAN quedó listo para enviar (cola). */
  dian?: { listo: boolean; mensaje: string };
  /** Nota de anulación: el comprobante de egreso con que se cruzó con su factura. */
  cruce?: { idEgreso: number; ref: string };
}

/**
 * Validar una factura de proveedor (custom/integros/fourn/card.php, confirm_valid): revisiones
 * previas, consecutivo, los triggers de BILL_SUPPLIER_VALIDATE y el recálculo de totales y
 * retenciones y el asiento contable de compra (AsientoCompraService), todo en una transacción.
 *
 * Corrige integros:
 *  - Los activos fijos de las líneas pasan a "en uso" dentro de la transacción: integros los
 *    cambiaba antes de las revisiones, y quedaban en uso aunque la validación fallara.
 *  - El periodo cerrado se revisa antes de numerar (integros lo revisaba en el trigger, ya numerada
 *    la factura, y deshacía todo).
 *  - La fecha de validación es la local (integros la tomaba del PHP en UTC).
 *  - El consecutivo se toma con un candado: dos validaciones a la vez podían tomar el mismo.
 */
@Injectable()
export class FacturasProveedorValidacionService {
  private readonly logger = new Logger(FacturasProveedorValidacionService.name);

  constructor(
    private readonly repositorio: FacturasProveedorValidacionRepositorio,
    private readonly edicion: FacturasProveedorEdicionRepositorio,
    private readonly consulta: FacturasProveedorRepositorio,
    private readonly efectos: EfectosValidacionCompraService,
    private readonly retenciones: RetencionesCompraService,
    private readonly asiento: AsientoCompraService,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly alcances: AlcanceComprasService,
    private readonly periodos: PeriodosCerradosService,
    private readonly documentos: DocumentosService,
    private readonly reloj: Reloj,
    private readonly egresos: EgresosProveedorService,
    private readonly edicionServicio: FacturasProveedorEdicionService,
    private readonly soporte: DocumentoSoporteService,
    private readonly dian: TransaccionesDianService,
  ) {}

  /**
   * Las resoluciones de documento soporte (o de nota de ajuste) que se pueden usar hoy, con la ref
   * que daría cada una: el selector del diálogo de validar (fourn/card.php de integros).
   */
  async resolucionesSoporte(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoCompras,
  ): Promise<OpcionResolucionSoporte[]> {
    const alcance = await this.alcances.alcance(actor, tiene);
    if (!(await this.consulta.ficha(id, alcance))) {
      throw new NotFoundException({ error: 'La factura de proveedor no existe.' });
    }
    return this.transacciones.ejecutar(async (tx) => {
      const f = await this.edicion.facturaOrigenNota(tx, id, actor.entity);
      return this.soporte.opciones(tx, f?.tipo === 2, actor.entity);
    });
  }

  /** $usercanvalidate de la ficha de integros. */
  async puedeValidar(actor: UsuarioAutenticado, tiene: TienePermisoCompras): Promise<boolean> {
    if (actor.admin) return true;
    const v = await this.constantes.valores(['MAIN_USE_ADVANCED_PERMS']);
    if (activa(v.get('MAIN_USE_ADVANCED_PERMS'))) {
      return tiene('fournisseur.supplier_invoice_advance.validate');
    }
    return tiene('fournisseur.facture.creer') || tiene('supplier_invoice.creer');
  }

  async validar(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoCompras,
    entrada: unknown = {},
  ): Promise<ResultadoValidacion> {
    const e = ENTRADA_VALIDAR.safeParse(entrada ?? {});
    if (!e.success) {
      throw new BadRequestException({ error: e.error.issues[0]?.message ?? 'Datos inválidos.' });
    }
    if (!(await this.puedeValidar(actor, tiene))) {
      throw new ForbiddenException({
        error: 'No tiene permiso para validar facturas de proveedor.',
      });
    }
    const alcance = await this.alcances.alcance(actor, tiene);
    if (!(await this.consulta.ficha(id, alcance))) {
      throw new NotFoundException({ error: 'La factura de proveedor no existe.' });
    }
    const cfg = await this.configuracion();
    const ahora = formatearFechaHora(this.reloj.ahora());
    let refVieja = '';
    /** Nota de anulación: la factura con que se cruza al terminar. */
    let anulacion: { idFactura: number; ref: string; idProveedor: number } | null = null;
    /** Documento soporte: la resolución con que se numeró (para el JSON de la DIAN). */
    let soporte: { idResolucion: number | null; nota: boolean } | null = null;

    const r = await this.transacciones.ejecutarConBloqueo(CANDADO_NUMERACION, async (tx) => {
      const f = await this.edicion.bloquear(tx, id, actor.entity);
      if (!f) throw new NotFoundException({ error: 'La factura de proveedor no existe.' });
      if (f.estado !== 0) {
        throw new ConflictException({ error: 'La solicitud ya se encuentra validada' });
      }
      if (f.tipo !== 0 && f.tipo !== 2) {
        throw new ConflictException({
          error: 'Los anticipos y facturas de reemplazo se validan por ahora en Dolibarr.',
        });
      }
      refVieja = f.ref;
      const n = await this.validarBorrador(tx, actor, f, cfg, ahora, undefined, {
        idResolucion: e.data.resolucion ?? null,
      });
      anulacion = n.anulacion;
      soporte = n.soporte;
      const resultado: ResultadoValidacion = { ok: true, ref: n.ref, avisos: n.avisos };
      return resultado;
    });

    // integrosAnulacionNCCruzar, después de validar (si falla, la nota queda validada y se avisa).
    // Corrige integros: el cruce es un comprobante de egreso por $0 con asiento (decisión del
    // usuario), no dos pagos de Dolibarr sin asiento.
    if (anulacion) {
      const a: { idFactura: number; ref: string; idProveedor: number } = anulacion;
      try {
        const c = await this.egresos.cruzarNotaConFactura(actor, {
          idProveedor: a.idProveedor,
          idFactura: a.idFactura,
          idNota: id,
          fecha: ahora.slice(0, 10),
          observacion: `Cruce de la nota crédito ${r.ref} con la factura ${a.ref} (anulación).`,
        });
        if (c) {
          r.cruce = { idEgreso: c.idEgreso, ref: c.ref };
          r.avisos.push(`Nota crédito cruzada con la factura ${a.ref} en el egreso ${c.ref}.`);
        } else {
          r.avisos.push(
            'La factura ya no tiene saldo pendiente: la nota crédito queda como saldo a favor.',
          );
        }
      } catch (e) {
        const msg =
          (e as { response?: { error?: string } }).response?.error ?? (e as Error).message;
        r.avisos.push(
          `La nota crédito se validó, pero no se pudo cruzar con la factura ${a.ref}: ${msg}`,
        );
      }
    }

    // SEND_FACTURE_DIAN de integros (GENERAR_JSON_SP = SP): el JSON del documento soporte para la
    // cola de la DIAN. Corrige integros: va después de confirmar la validación, en su propia
    // transacción (integros lo armaba dentro y, si fallaba, deshacía toda la validación); si falla,
    // el documento queda validado y se avisa (se vuelve a armar al reenviarlo).
    if (soporte) {
      const s: { idResolucion: number | null; nota: boolean } = soporte;
      try {
        const j = await this.dian.armarJsonDocumentoSoporte(id, s.nota, {
          idResolucion: s.idResolucion,
          idUsuario: actor.id,
          ahora,
        });
        r.dian = { listo: j.status === 1, mensaje: j.message };
        if (j.status !== 1) {
          r.avisos.push(
            `El documento soporte se validó, pero no quedó listo para la DIAN: ${j.message}`,
          );
        }
      } catch (err) {
        const msg = (err as Error).message;
        this.logger.error(`JSON DIAN del documento soporte ${id}: ${msg}`);
        r.dian = { listo: false, mensaje: msg };
        r.avisos.push(
          'El documento soporte se validó, pero no quedó listo para la DIAN: vuelva a enviarlo desde la ficha.',
        );
      }
    }

    if (refVieja !== r.ref) {
      try {
        await this.documentos.renombrarCarpeta(
          {
            modulo: `fournisseur/facture/${id % 10}/${Math.floor(id / 10) % 10}`,
            id,
            subcarpeta: refVieja,
            tipoObjeto: 'invoice_supplier',
          },
          r.ref,
          actor.entity,
        );
      } catch (e) {
        this.logger.warn(
          `No se renombró la carpeta de documentos ${refVieja} → ${r.ref}: ${(e as Error).message}`,
        );
      }
    }
    return r;
  }

  /**
   * "Reabrir" de integros (custom/integros/lib/reabrir_factura_fourn.lib.php): la factura abandonada
   * se valida de nuevo como la primera vez. Se elimina la nota crédito de anulación que siga en
   * borrador; pasa a borrador (evento), se borra su asiento, se quita el motivo de cierre y se valida
   * (mismo consecutivo, triggers, retenciones y asiento "Reapertura de factura de proveedor"). Los
   * pagos que se desvincularon no se recuperan. Todo en una transacción.
   */
  async reabrir(
    actor: UsuarioAutenticado,
    id: number,
    tiene: TienePermisoCompras,
  ): Promise<ResultadoValidacion> {
    if (!(await this.puedeValidar(actor, tiene))) {
      throw new ForbiddenException({
        error: 'No tiene permiso para validar facturas de proveedor.',
      });
    }
    const alcance = await this.alcances.alcance(actor, tiene);
    if (!(await this.consulta.ficha(id, alcance))) {
      throw new NotFoundException({ error: 'La factura de proveedor no existe.' });
    }
    if (abandonoNoSoportado(await this.constantes.valores([...CONSTANTES_ABANDONO]))) {
      throw new ConflictException({
        error:
          'Con stock al validar la factura o el módulo de contabilidad de Dolibarr, la factura se reabre por ahora en Dolibarr.',
      });
    }
    const cfg = await this.configuracion();
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutarConBloqueo(CANDADO_NUMERACION, async (tx) => {
      const f = await this.edicion.bloquear(tx, id, actor.entity);
      if (!f) throw new NotFoundException({ error: 'La factura de proveedor no existe.' });
      const cierre = await this.edicion.cierreFactura(tx, id);
      const notas = await this.edicion.notasDeFactura(tx, id);
      // integrosReabrirFacturaFournBloqueos
      let bloqueos: string[] = [];
      if (f.estado !== 3) bloqueos = ['Solo se puede reabrir una factura anulada.'];
      else if (f.tipo !== 0) {
        bloqueos = ['Solo se pueden reabrir facturas de compra, no notas crédito ni anticipos.'];
      } else {
        if (cierre.codigoCierre === 'replaced') bloqueos.push('Fue reemplazada por otra factura.');
        const reemplazo = await this.edicion.reemplazoDe(tx, id);
        if (reemplazo) bloqueos.push(`Fue reemplazada por la factura ${reemplazo}.`);
        if (cierre.cuentaCobro) {
          bloqueos.push('Es un documento soporte electrónico: ya se reportó a la DIAN.');
        }
        for (const n of notas) {
          if (n.estado === 0) continue;
          const estado = ({ 1: 'validada', 2: 'pagada', 3: 'anulada' } as Record<number, string>)[
            n.estado
          ];
          bloqueos.push(
            `La nota crédito ${n.ref} (${estado ?? 'validada'}) ya reversa esta factura en contabilidad y stock.`,
          );
        }
      }
      if (bloqueos.length > 0) {
        throw new ConflictException({ error: `No se puede reabrir: ${bloqueos.join(' ')}` });
      }
      // setDraft: el trigger de integros revisa que el asiento no esté en un mes cerrado.
      const intento = {
        idUsuario: actor.id,
        origen: 'BILL_SUPPLIER_UNVALIDATE',
        idDoc: id,
        docRef: f.ref,
      };
      for (const fecha of await this.edicion.fechasAsientoDocumento(tx, id)) {
        for (const dt of ['supplier_invoice', 'credit_note_supplier']) {
          const cerrado = await this.periodos.validarFecha(
            actor.entity,
            fecha,
            dt,
            'pasar esta factura a borrador',
            intento,
          );
          if (cerrado) throw new ConflictException({ error: cerrado });
        }
      }
      const antes = await this.edicionServicio.fotoAuditoria(tx, id, actor.entity);
      // 1. La nota crédito automática de "Anular", aún en borrador.
      for (const n of notas) {
        await this.edicionServicio.borrarEnTx(
          tx,
          actor,
          { id: n.id, idProveedor: n.idProveedor },
          ahora,
        );
      }
      // 2. Como "Modificar": borrador sin asiento y sin motivo de cierre.
      await this.edicion.pasarABorrador(tx, id);
      await this.edicionServicio.eventoABorrador(
        tx,
        actor,
        { id, ref: f.ref, idTercero: f.idProveedor },
        ahora,
      );
      await this.edicion.borrarAsientoFactura(tx, id);
      await this.edicion.limpiarCierre(tx, id);
      // 3. Como "Validar", con el asiento de reapertura.
      const borrador = await this.edicion.bloquear(tx, id, actor.entity);
      const n = await this.validarBorrador(
        tx,
        actor,
        borrador!,
        cfg,
        ahora,
        'Reapertura de factura de proveedor',
      );
      await this.edicion.anteponerNotaPrivada(
        tx,
        id,
        `=== FACTURA REABIERTA ${fechaHoraDolibarr(ahora)} por ${actor.login} (ID:${actor.id}) ===\n` +
          'Se validó de nuevo: stock (no aplica), retenciones y asientos. Los pagos desvinculados al anular no se recuperan.\n' +
          '================================\n',
      );
      // La auditoría de la ficha: el cambio completo, con el evento de la validación.
      await this.edicionServicio.auditarConEvento(tx, actor, id, antes, ahora, n.idEvento);
      const resultado: ResultadoValidacion = { ok: true, ref: n.ref, avisos: n.avisos };
      return resultado;
    });
  }

  /**
   * El núcleo de confirm_valid sobre la factura ya bloqueada y en borrador (validar y reabrir):
   * revisiones, consecutivo, triggers de BILL_SUPPLIER_VALIDATE, totales, retenciones y asiento.
   */
  private async validarBorrador(
    tx: LegacyTx,
    actor: UsuarioAutenticado,
    f: FacturaBloqueada,
    cfg: Awaited<ReturnType<FacturasProveedorValidacionService['configuracion']>>,
    ahora: string,
    descripcion = 'Validación de factura de proveedor',
    opcionesSoporte: { idResolucion: number | null } = { idResolucion: null },
  ): Promise<{
    ref: string;
    avisos: string[];
    anulacion: { idFactura: number; ref: string; idProveedor: number } | null;
    /** Documento soporte: la resolución con que se numeró (null si no lo es). */
    soporte: { idResolucion: number | null; nota: boolean } | null;
    /** El evento de agenda de la validación (0 sin agenda). */
    idEvento: number;
  }> {
    const id = f.id;
    const nota = f.tipo === 2;
    const extras = await this.repositorio.extrasCabecera(tx, id);
    const soporte = extras.cuentaCobro;
    // getTipoFactura (IVA de la plantilla y retenciones): compra (1), documento soporte (3) o nota
    // crédito (5, también la nota de ajuste). El asiento de la nota de ajuste usa el tipo 12.
    const tipoDoc = nota ? 5 : soporte ? 3 : 1;
    const notaAjuste = soporte && nota;
    const docType = nota ? ('credit_note_supplier' as const) : ('supplier_invoice' as const);
    const anulacion = nota ? await this.revisarNota(tx, f, actor.entity) : null;
    const lineas = await this.repositorio.lineas(tx, id);
    const tercero = await this.repositorio.tercero(tx, f.idProveedor);

    // validarIvaPlantillaLineasFactura: cada producto con su IVA, una vez.
    const clasificacion = Math.trunc(Number(tercero?.clasificacion ?? 0)) || 0;
    const erroresIva: string[] = [];
    const revisados = new Set<string>();
    for (const l of lineas) {
      if (!((l.idProducto ?? 0) > 0)) continue;
      const iva = Math.round(Number(l.ivaTasa) * 10000) / 10000;
      const clave = `${l.idProducto}|${iva}`;
      if (revisados.has(clave)) continue;
      revisados.add(clave);
      let msg: string | null;
      if (clasificacion <= 0) {
        msg =
          'El tercero del documento no cuenta con una clasificación tributaria asignada. Configúrela antes de agregar productos.';
      } else {
        const p = await this.edicion.ivaPlantilla(tx, l.idProducto!, tipoDoc, clasificacion);
        msg = p
          ? errorIvaPlantilla(p, String(iva))
          : 'No se encontró el producto para validar el IVA de su plantilla contable.';
      }
      if (msg) {
        const ref = l.refProducto ?? '';
        const etiqueta = l.etiquetaProducto ?? '';
        erroresIva.push(`Línea ${ref}${etiqueta !== '' ? ` - ${etiqueta}` : ''}: ${msg}`);
      }
    }
    if (erroresIva.length > 0) {
      throw new ConflictException({
        error: `No se puede validar la factura porque el IVA de algunas líneas no corresponde a la plantilla contable del producto. ${erroresIva.join(' ')}`,
      });
    }

    const { error: errorTercero, avisos } = revisarTercero(
      tercero,
      f.idProveedor,
      await this.repositorio.paisColombia(tx),
    );
    if (errorTercero) throw new ConflictException({ error: errorTercero, avisos });
    if (nota) await this.revisarNotaAjuste(tx, f, actor.entity, notaAjuste, avisos);
    if (soporte && !nota) {
      const aviso = await this.revisarProveedorSoporte(tx, tercero, f.idProveedor);
      if (aviso && !actor.admin) throw new ConflictException({ error: aviso });
      if (aviso) avisos.push(`${aviso} Se validó porque usted es administrador.`);
    }

    const flete = errorFlete(
      extras.flete,
      lineas.map((l) => l.fleteLinea),
    );
    if (flete) throw new ConflictException({ error: flete });

    if (!f.fecha) throw new ConflictException({ error: 'La factura no tiene fecha.' });
    if (cfg.modoPeriodo === 'rechazar') {
      const cerrado = await this.periodos.validarFecha(
        actor.entity,
        f.fecha,
        docType,
        `validar esta ${nota ? 'nota crédito' : 'factura'} con fecha del ${f.fecha.slice(8, 10)}/${f.fecha.slice(5, 7)}/${f.fecha.slice(0, 4)}`,
        { idUsuario: actor.id, origen: 'BILL_SUPPLIER_VALIDATE', idDoc: id, docRef: f.ref },
      );
      if (cerrado) throw new ConflictException({ error: cerrado });
    }

    // FactureFournisseur::validate
    if (esRefCopia(f.refProveedor)) {
      throw new ConflictException({
        error: 'La ref. del proveedor tiene un formato incorrecto: quite el texto "Copia de".',
      });
    }
    if (lineas.length === 0) {
      throw new ConflictException({
        error: `La ${nota ? 'nota crédito' : 'factura'} ${f.ref} no tiene líneas: agregue al menos una antes de validarla.`,
      });
    }

    await this.repositorio.activarActivosFijos(
      tx,
      lineas.map((l) => l.activoFijo).filter((x): x is number => x !== null),
    );

    let ref = f.ref;
    let idResolucion: number | null = null;
    if (soporte) {
      // getNextRefCC con la resolución elegida en el diálogo (candado de la numeración tomado); la
      // nota de ajuste con las resoluciones de nota.
      const s = await this.soporte.siguiente(tx, nota, actor.entity, opcionesSoporte.idResolucion);
      idResolucion = s.resolucion.id;
      if (esProvisional(f.ref)) ref = s.ref;
      if (ref !== f.ref && (await this.repositorio.refExiste(tx, ref, actor.entity))) {
        throw new ConflictException({
          error: `La numeración dio ${ref}, que ya existe: revise las facturas de proveedor.`,
        });
      }
    } else if (esProvisional(f.ref)) {
      ref = await this.repositorio.siguienteRef(
        tx,
        prefijoCactus(f.tipo),
        aammFactura(f.fecha),
        actor.entity,
      );
      if (await this.repositorio.refExiste(tx, ref, actor.entity)) {
        throw new ConflictException({
          error: `La numeración dio ${ref}, que ya existe: revise las facturas de proveedor.`,
        });
      }
    }
    if (!(await this.repositorio.marcarValidada(tx, id, ref, actor.id, ahora.slice(0, 10)))) {
      throw new ConflictException({ error: 'La solicitud ya se encuentra validada' });
    }

    // Triggers de BILL_SUPPLIER_VALIDATE: agenda, EWM, integros y Precios.
    let idEvento = 0;
    if (cfg.agenda) {
      idEvento = await this.edicion.registrarEvento(tx, {
        codigo: 'AC_BILL_SUPPLIER_VALIDATE',
        etiqueta: `Factura ${ref} validada`,
        nota: `Factura ${ref} validada`,
        idFactura: id,
        idTercero: f.idProveedor,
        idUsuario: actor.id,
        entidad: actor.entity,
        ahora,
      });
    }
    await this.efectos.aplicar(
      tx,
      { id, idProveedor: f.idProveedor, tipo: f.tipo, tasaMoneda: extras.multicurrencyTx },
      lineas,
      {
        idUsuario: actor.id,
        entidad: actor.entity,
        ahora,
        tipoMargen: cfg.tipoMargen,
        ewm: cfg.ewm,
        precios: cfg.precios,
      },
    );

    // personalized_update_price, validarConfiguracionRetencionProductos y calcularRetencionesFactura.
    await this.edicion.recalcularTotales(tx, id, null);
    await this.edicion.sumarImpuestosAdicionales(tx, id);
    if (cfg.modoRetencion !== 'general') {
      const productos = [
        ...new Set(lineas.map((l) => l.idProducto).filter((x): x is number => (x ?? 0) > 0)),
      ];
      const sin = await this.repositorio.retencionPropiaSinCuenta(tx, productos, tipoDoc);
      if (sin) {
        throw new ConflictException({
          error: `El producto [${sin.ref}] tiene retención en la fuente propia (${Math.round(sin.tarifa * 10000) / 10000}%, ${Math.round(sin.base * 10000) / 10000} UVT) pero su plantilla contable no tiene cuenta de Retefuente (grupo 11) para este tipo de documento. Agregue la cuenta a la plantilla antes de validar.`,
        });
      }
    }
    await this.retenciones.recalcular(tx, id, actor.entity, cfg.retenciones);
    const { plantillasRespaldo } = await this.asiento.contabilizar(
      tx,
      id,
      {
        entidad: actor.entity,
        idUsuario: actor.id,
        clasificacion,
        // createAsientosContables2 con idDoc 12 para la nota de ajuste; sin cuentas tipo 12 en la
        // plantilla, las de nota crédito (5) con aviso (decisión del usuario; integros fallaba).
        tipoDoc: notaAjuste ? 12 : tipoDoc,
        ...(notaAjuste ? { tipoDocRespaldo: 5 } : {}),
        docType,
        hoy: ahora.slice(0, 10),
        plantillasDescuento: cfg.plantillasDescuento,
        sinDecimales: cfg.sinDecimales,
      },
      descripcion,
    );
    if (plantillasRespaldo.length > 0) {
      const varias = plantillasRespaldo.length > 1;
      avisos.push(
        `${varias ? 'Las plantillas contables' : 'La plantilla contable'} #${plantillasRespaldo.join(', #')} no ${varias ? 'tienen' : 'tiene'} cuentas para la nota de ajuste del documento soporte: se contabilizó con las de nota crédito. Configúrelas en la plantilla.`,
      );
    }
    return {
      ref,
      avisos,
      anulacion,
      idEvento,
      soporte: soporte ? { idResolucion, nota } : null,
    };
  }

  /**
   * Nota crédito: con factura de origen, que siga validada o pagada y que la nota quepa en lo que
   * queda por acreditar (contra las otras notas ya validadas). La de una factura abandonada se cruza
   * con ella al validar (pendiente): se valida en Dolibarr. Devuelve la factura de una nota de
   * anulación ("Anular" de integros o de erp-node), que se cruza con ella al terminar.
   */
  private async revisarNota(
    tx: LegacyTx,
    f: { id: number; idOrigen: number | null; idProveedor: number },
    entidad: number,
  ): Promise<{ idFactura: number; ref: string; idProveedor: number } | null> {
    const deAnulacion = await this.repositorio.esNotaDeAnulacion(tx, f.id);
    if (f.idOrigen === null) return null;
    const o = await this.edicion.facturaOrigenNota(tx, f.idOrigen, entidad);
    if (!o) throw new ConflictException({ error: 'La factura de origen de la nota no existe.' });
    if (o.estado === 3) {
      throw new ConflictException({
        error: `La factura de origen ${o.ref} está abandonada: la nota se cruza con ella al validar y por ahora se valida en Dolibarr.`,
      });
    }
    if (o.estado !== 1 && o.estado !== 2) {
      throw new ConflictException({ error: `La factura de origen ${o.ref} no está validada.` });
    }
    const [origen, otras, lineas] = await Promise.all([
      this.edicion.lineasOrigenNota(tx, o.id),
      this.edicion.lineasDeNotas(tx, o.id, f.id, true),
      this.edicion.lineasDeNota(tx, f.id),
    ]);
    const error = errorTopeNota(origen, otras, lineas, o.totalSinIva);
    if (error) throw new ConflictException({ error });
    return deAnulacion ? { idFactura: o.id, ref: o.ref, idProveedor: f.idProveedor } : null;
  }

  /**
   * La nota de ajuste corrige un documento soporte (la DIAN la referencia por su CUDE) y una nota
   * crédito corriente no puede corregirlo (integros no lo revisaba: la marca se ponía a mano). Si el
   * documento soporte aún no fue aceptado por la DIAN, se avisa: la nota se rechazará hasta entonces.
   */
  private async revisarNotaAjuste(
    tx: LegacyTx,
    f: { idOrigen: number | null },
    entidad: number,
    notaAjuste: boolean,
    avisos: string[],
  ): Promise<void> {
    const o =
      f.idOrigen === null ? null : await this.edicion.facturaOrigenNota(tx, f.idOrigen, entidad);
    if (notaAjuste && !o) {
      throw new ConflictException({
        error:
          'La nota de ajuste necesita el documento soporte que corrige: créela desde la ficha del documento soporte.',
      });
    }
    if (!o) return;
    if (notaAjuste && !o.cuentaCobro) {
      throw new ConflictException({
        error: `${o.ref} no es un documento soporte: esta nota no puede ser nota de ajuste.`,
      });
    }
    if (!notaAjuste && o.cuentaCobro) {
      throw new ConflictException({
        error: `${o.ref} es un documento soporte: se corrige con su nota de ajuste, no con una nota crédito.`,
      });
    }
    if (notaAjuste && (await this.consulta.documentoSoporte(o.id))?.estado !== 'aceptado') {
      avisos.push(
        `El documento soporte ${o.ref} todavía no ha sido aceptado por la DIAN: la nota de ajuste se rechazará hasta que lo sea.`,
      );
    }
  }

  /**
   * Documento soporte: solo para proveedores no obligados a facturar electrónicamente (decisión del
   * usuario; integros no lo revisaba). Devuelve el motivo si el proveedor sí está obligado.
   */
  private async revisarProveedorSoporte(
    tx: LegacyTx,
    tercero: Awaited<ReturnType<FacturasProveedorValidacionRepositorio['tercero']>>,
    idProveedor: number,
  ): Promise<string | null> {
    const clasificacion = (tercero?.clasificacion ?? '').trim();
    const exterior =
      (tercero?.pais ?? 0) > 0 && tercero!.pais !== (await this.repositorio.paisColombia(tx));
    if (exterior || CLASIFICACIONES_NO_OBLIGADO.has(clasificacion)) return null;
    const nombre = await this.repositorio.nombreClasificacion(tx, clasificacion);
    return `El documento soporte es solo para proveedores no obligados a facturar electrónicamente (no responsables de IVA, régimen simple o del exterior), y el proveedor #${idProveedor} es ${nombre ? `"${nombre}"` : 'sin clasificación tributaria'}: pídale su factura electrónica.`;
  }

  private async configuracion() {
    const [retenciones, v, modoPeriodo] = await Promise.all([
      this.retenciones.constantesEmpresa(),
      this.constantes.valores([
        'INVOICE_SUPPLIER_ADDON_NUMBER',
        'INTEGROS_STOCK_INCREASE_ON_ORDER',
        'INTEGROS_MODO_RETENCION',
        'PRECIOS_TIPO_MARGEN',
        'MAIN_MODULE_AGENDA',
        'MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_VALIDATE',
        'MAIN_MODULE_INTEGROSEWM',
        'MAIN_MODULE_PRECIOS',
        'MAIN_INFO_COSTCENTER',
        'INTEGROS_CC_REGLAS',
        'PRECIOS_SIN_DECIMALES',
        'INTEGROS_PLANTILLA_DESCUENTO_EXENTO',
        'INTEGROS_PLANTILLA_DESCUENTO_5',
        'INTEGROS_PLANTILLA_DESCUENTO_19',
        ...CONSTANTES_NO_SOPORTADAS,
      ]),
      this.periodos.modoSinContabilizar(),
    ]);
    const numeracion = (v.get('INVOICE_SUPPLIER_ADDON_NUMBER') ?? '').trim();
    if (numeracion !== 'mod_facture_fournisseur_cactus') {
      throw new ConflictException({
        error: numeracion
          ? 'La numeración de facturas de proveedor configurada no está disponible aquí: valide la factura en Dolibarr.'
          : 'No está configurada la numeración de facturas de proveedor.',
      });
    }
    // integrosDebePedirBodegaAlValidarCompra: con stock al validar la factura se pide bodega.
    const stockAlValidar =
      !activa(v.get('INTEGROS_STOCK_INCREASE_ON_ORDER')) &&
      [
        'INTEGROS_STOCK_INCREASE_ON_INVOICE',
        'INTEGROS_STOCK_INCREASE_ON_BOTH',
        'STOCK_CALCULATE_ON_SUPPLIER_BILL',
      ].some((c) => activa(v.get(c)));
    const otra = CONSTANTES_NO_SOPORTADAS.filter(
      (c) => !c.startsWith('INTEGROS_STOCK') && c !== 'STOCK_CALCULATE_ON_SUPPLIER_BILL',
    ).find((c) => activa(v.get(c)));
    // integrosCentrosCostoActivos: con las reglas de centro de costo, integros sincroniza el centro
    // de la bodega en la factura antes del asiento y el libro decide en qué cuentas queda.
    const reglasCentroCostos =
      (v.get('MAIN_INFO_COSTCENTER') ?? '').trim() === '1' &&
      entero(v.get('INTEGROS_CC_REGLAS')) === 1;
    if (stockAlValidar || otra || reglasCentroCostos) {
      throw new ConflictException({
        error:
          'La configuración de la empresa para validar facturas de proveedor no está disponible aquí: valide la factura en Dolibarr.',
      });
    }
    return {
      retenciones,
      modoPeriodo,
      sinDecimales: entero(v.get('PRECIOS_SIN_DECIMALES')) !== 0,
      plantillasDescuento: {
        exento: entero(v.get('INTEGROS_PLANTILLA_DESCUENTO_EXENTO')),
        cinco: entero(v.get('INTEGROS_PLANTILLA_DESCUENTO_5')),
        diecinueve: entero(v.get('INTEGROS_PLANTILLA_DESCUENTO_19')),
      },
      modoRetencion: (v.get('INTEGROS_MODO_RETENCION') ?? '').trim() || 'general',
      tipoMargen: (v.get('PRECIOS_TIPO_MARGEN') ?? '').trim() || 'utilidad',
      ewm: activa(v.get('MAIN_MODULE_INTEGROSEWM')),
      precios: activa(v.get('MAIN_MODULE_PRECIOS')),
      agenda:
        activa(v.get('MAIN_MODULE_AGENDA')) &&
        activa(v.get('MAIN_AGENDA_ACTIONAUTO_BILL_SUPPLIER_VALIDATE')),
    };
  }
}
