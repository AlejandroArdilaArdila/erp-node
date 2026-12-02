import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { esClaveDuplicada, type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { AvisosPosService } from '@erp/domain/tiempo-real';
import { formatearFechaHora, phpStrnatcasecmp, Reloj } from '@erp/shared';
import { z } from 'zod';
import {
  CajasWebRepositorio,
  type ColumnaResolucionCaja,
  type DatosCaja,
  type FilaCaja,
  RESOLUCIONES_CAJA,
} from './cajas-web.repositorio.js';
import {
  type CambioConfiguracionPos,
  ConfiguracionPosWebRepositorio,
} from './configuracion-pos-web.repositorio.js';

const ENTIDAD = 1;
const CARD = '/custom/integrospos/admin/cajas.php';
const MASCARA_PREDETERMINADA = 'T{00}';

/** Una caja como la devuelve integrospos (CajasApi::getCaja): es lo que reciben las cajas. */
export interface CajaWeb {
  rowid: number;
  code: string;
  name: string;
  activo: number;
  fkWarehouseSucursal: number | null;
  datafonoCodigoTerminal: string | null;
  datafonoCodigoComercio: string | null;
  datafonoIdCajero: string | null;
  datafonoNumeroCaja: string | null;
  resolucionFactura: number | null;
  resolucionPos: number | null;
  resolucionBorrador: number | null;
  almacenes: number[];
}

export interface PantallaCajas {
  /** SUCURSALES y stock activos: la caja pertenece a una sucursal y usa sus almacenes. */
  sucursales: boolean;
  /** Stock activo: hay que elegir al menos un almacén. */
  conStock: boolean;
  /** SELECCIONAR_CAJA: el POS deja elegir la caja (si no, la pestaña es solo informativa). */
  seleccionarCaja: boolean;
  codigoSugerido: string | null;
  cajas: CajaWeb[];
  catalogo: {
    almacenes: Array<{ id: number; nombre: string }>;
    sucursales: Array<{ id: number; nombre: string; hijos: Array<{ id: number; nombre: string }> }>;
    resolucionesFactura: Array<{ id: number; texto: string }>;
    resolucionesPos: Array<{ id: number; texto: string }>;
    resolucionesBorrador: Array<{ id: number; texto: string }>;
  };
}

const texto = (max: number, nombre: string) =>
  z
    .string()
    .nullish()
    .transform((v) => (v ?? '').trim())
    .refine((v) => v.length <= max, `${nombre}: máximo ${max} caracteres`);
const idOpcional = z.coerce
  .number()
  .int()
  .nullish()
  .transform((v) => (v && v > 0 ? v : null));
const esquema = z.object({
  name: texto(60, 'Nombre'),
  activo: z.boolean().optional().default(true),
  fkWarehouseSucursal: idOpcional,
  almacenes: z.array(z.coerce.number().int().positive()).optional().default([]),
  datafonoCodigoTerminal: texto(30, 'Código de terminal'),
  datafonoCodigoComercio: texto(30, 'Código de comercio'),
  datafonoIdCajero: texto(30, 'Id cajero'),
  datafonoNumeroCaja: texto(10, 'Número de caja'),
  resolucionFactura: idOpcional,
  resolucionPos: idOpcional,
  resolucionBorrador: idOpcional,
});

/**
 * Siguiente código con la máscara MASK_CODIGO (getNextValue de integrospos / get_next_value de
 * Dolibarr) para máscaras de contador fijo: prefijo{000}sufijo.
 *
 * Corrige integrospos: al pasar del máximo de dígitos (T{00} después de T99) generaba T100, que el
 * LIKE de la máscara no vuelve a ver, y la siguiente caja repetía T100; ahora es un error claro.
 */
export function mascaraCodigo(mascara: string): {
  like: string;
  inicio: number;
  largo: number;
  armar: (contadorActual: string | null) => string;
} {
  const m = /^([^{}]*)\{(0+)\}([^{}]*)$/.exec(mascara);
  if (!m) {
    throw new BadRequestException({
      error:
        'La máscara del código de caja (MASK_CODIGO) usa fechas u otros códigos que la web aún no maneja. Cree la caja en el ERP actual.',
    });
  }
  const [, prefijo, ceros, sufijo] = m;
  const largo = ceros.length;
  return {
    like: `${prefijo}${'_'.repeat(largo)}${sufijo}`.replace(/%/g, '_'),
    // Posición (desde 1) de los ceros en la máscara sin llaves, como mb_strrpos de Dolibarr.
    inicio: `${prefijo}${ceros}${sufijo}`.lastIndexOf(ceros) + 1,
    largo,
    armar: (actual) => {
      const n = actual && /^\d+$/.test(actual) ? Number(actual) : 0;
      const siguiente = String(n + 1).padStart(largo, '0');
      if (siguiente.length > largo) {
        throw new ConflictException({
          error: `Se acabaron los códigos de la máscara ${mascara}: amplíe sus dígitos en Configuración del POS.`,
        });
      }
      return `${prefijo}${siguiente}${sufijo}`;
    },
  };
}

const ETIQUETAS_RESOLUCION: Record<ColumnaResolucionCaja, string> = {
  fk_resolucion_factura: 'Resolución factura electrónica',
  fk_resolucion_pos: 'Resolución POS',
  fk_resolucion_borrador: 'Resolución borrador',
};

/**
 * Cajas del POS (custom/integrospos/admin/cajas.php con class/api_cajas.class.php): catálogo de
 * registradoras independiente de las terminales, cada una con su sucursal y almacenes, datáfono y
 * resoluciones. Solo administradores. Auditoría config_pos (pestaña cajas) y aviso CajaCambiada a las
 * cajas (como los triggers CAJA_* de integrospos).
 *
 * Corrige integrospos:
 *  - Abrir la pantalla creaba almacenes ("<sucursal> - Almacén Principal") en cada sucursal sin
 *    almacenes hijos: ahora solo se crea al guardar una caja de esa sucursal.
 *  - No validaba que los almacenes fueran de la sucursal elegida ni que existieran, ni las
 *    resoluciones (cualquier id); sin sucursales permitía varios almacenes aunque la caja usa uno.
 *  - Los textos del datáfono no se recortaban y un texto largo era un error 500.
 *  - Activar / desactivar invertía el valor (dos clics a la vez se anulaban): ahora se guarda el
 *    valor pedido.
 *  - Crear y guardar los almacenes iban en transacciones separadas: una caja podía quedar sin
 *    almacenes. Ahora todo va en una transacción, con el código calculado bajo candado.
 *  - Con la máscara vacía guardaba el código "ErrorBadMask": ahora usa T{00} (la de pos.php).
 */
@Injectable()
export class CajasWebService {
  constructor(
    private readonly repositorio: CajasWebRepositorio,
    private readonly auditoria: ConfiguracionPosWebRepositorio,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly avisos: AvisosPosService,
    private readonly reloj: Reloj,
  ) {}

  private exigirAdmin(actor: UsuarioAutenticado): void {
    if (!actor.admin) {
      throw new ForbiddenException({ error: 'Solo un administrador configura las cajas.' });
    }
  }

  private async configuracion() {
    const v = await this.constantes.valores([
      'SUCURSALES',
      'MAIN_MODULE_STOCK',
      'SELECCIONAR_CAJA',
      'MASK_CODIGO',
    ]);
    const activo = (k: string) => !['', '0'].includes((v.get(k) ?? '').trim());
    const conStock = activo('MAIN_MODULE_STOCK');
    return {
      conStock,
      sucursales: activo('SUCURSALES') && conStock,
      seleccionarCaja: activo('SELECCIONAR_CAJA'),
      mascara: (v.get('MASK_CODIGO') ?? '').trim() || MASCARA_PREDETERMINADA,
    };
  }

  private static aWeb(c: FilaCaja): CajaWeb {
    return {
      rowid: c.rowid,
      code: c.code,
      name: c.name,
      activo: c.activo,
      fkWarehouseSucursal: c.fk_warehouse_sucursal,
      datafonoCodigoTerminal: c.datafono_codigo_terminal,
      datafonoCodigoComercio: c.datafono_codigo_comercio,
      datafonoIdCajero: c.datafono_id_cajero,
      datafonoNumeroCaja: c.datafono_numero_caja,
      resolucionFactura: c.fk_resolucion_factura,
      resolucionPos: c.fk_resolucion_pos,
      resolucionBorrador: c.fk_resolucion_borrador,
      almacenes: c.almacenes,
    };
  }

  async pantalla(actor: UsuarioAutenticado): Promise<PantallaCajas> {
    this.exigirAdmin(actor);
    const cfg = await this.configuracion();
    const [cajas, almacenes, rf, rp, rb] = await Promise.all([
      this.repositorio.listar(ENTIDAD),
      this.repositorio.almacenes(ENTIDAD),
      this.repositorio.resolucionesPos('fk_resolucion_factura'),
      this.repositorio.resolucionesPos('fk_resolucion_pos'),
      this.repositorio.resolucionesPos('fk_resolucion_borrador'),
    ]);
    let codigoSugerido: string | null;
    try {
      const m = mascaraCodigo(cfg.mascara);
      codigoSugerido = m.armar(
        await this.repositorio.mayorContadorLectura(ENTIDAD, m.like, m.inicio, m.largo),
      );
    } catch {
      codigoSugerido = null;
    }
    return {
      sucursales: cfg.sucursales,
      conStock: cfg.conStock,
      seleccionarCaja: cfg.seleccionarCaja,
      codigoSugerido,
      cajas: cajas.map((c) => CajasWebService.aWeb(c)),
      catalogo: {
        almacenes: almacenes.map((a) => ({ id: a.id, nombre: a.ref })),
        sucursales: almacenes
          .filter((a) => a.padre === null)
          .map((suc) => ({
            id: suc.id,
            nombre: suc.ref,
            hijos: almacenes
              .filter((h) => h.padre === suc.id)
              .map((h) => ({ id: h.id, nombre: h.ref })),
          })),
        resolucionesFactura: rf,
        resolucionesPos: rp,
        resolucionesBorrador: rb,
      },
    };
  }

  /** Crea (id null) o edita una caja. */
  async guardar(actor: UsuarioAutenticado, id: number | null, cuerpo: unknown): Promise<CajaWeb> {
    this.exigirAdmin(actor);
    const p = esquema.safeParse(cuerpo ?? {});
    if (!p.success) {
      const e = p.error.issues[0];
      throw new BadRequestException({
        error:
          e?.code === 'custom' ? `${e.message}.` : `Dato inválido (${e?.path.join('.') ?? ''}).`,
      });
    }
    const b = p.data;
    if (b.name === '') throw new BadRequestException({ error: 'El nombre es obligatorio' });
    const cfg = await this.configuracion();
    const [almacenes, rf, rp, rb] = await Promise.all([
      this.repositorio.almacenes(ENTIDAD),
      this.repositorio.resolucionesPos('fk_resolucion_factura'),
      this.repositorio.resolucionesPos('fk_resolucion_pos'),
      this.repositorio.resolucionesPos('fk_resolucion_borrador'),
    ]);
    const ids = [...new Set(b.almacenes)];
    let sucursal: { id: number; ref: string } | null = null;
    if (cfg.sucursales) {
      const s = almacenes.find((a) => a.id === b.fkWarehouseSucursal && a.padre === null);
      if (!s) throw new BadRequestException({ error: 'Debe seleccionar una sucursal' });
      sucursal = s;
      if (ids.some((i) => !almacenes.some((a) => a.id === i && a.padre === s.id))) {
        throw new BadRequestException({
          error: `Los almacenes deben ser de la sucursal ${s.ref}.`,
        });
      }
    } else {
      if (ids.some((i) => !almacenes.some((a) => a.id === i))) {
        throw new BadRequestException({ error: 'El almacén no existe o está inactivo.' });
      }
      if (ids.length > 1) {
        throw new BadRequestException({ error: 'Sin sucursales la caja usa un solo almacén.' });
      }
    }
    // Una sucursal sin almacenes hijos: se crea el principal al guardar (antes, al abrir la página).
    const crearHijo =
      sucursal !== null && ids.length === 0 && !almacenes.some((a) => a.padre === sucursal.id);
    if (cfg.conStock && ids.length === 0 && !crearHijo) {
      throw new BadRequestException({ error: 'Debe seleccionar al menos un almacén' });
    }
    const datos: DatosCaja = {
      name: b.name,
      activo: b.activo,
      fkSucursal: sucursal?.id ?? null,
      datafonoCodigoTerminal: b.datafonoCodigoTerminal,
      datafonoCodigoComercio: b.datafonoCodigoComercio,
      datafonoIdCajero: b.datafonoIdCajero,
      datafonoNumeroCaja: b.datafonoNumeroCaja,
      resolucionFactura: b.resolucionFactura,
      resolucionPos: b.resolucionPos,
      resolucionBorrador: b.resolucionBorrador,
    };
    const ahora = formatearFechaHora(this.reloj.ahora());
    const mascara = id === null ? mascaraCodigo(cfg.mascara) : null;
    const nombreRepetido = new BadRequestException({ error: 'Ya existe una caja con ese nombre' });
    let resultado: { id: number; tipo: 'create' | 'modify' };
    try {
      resultado = await this.transacciones.ejecutarConBloqueo(
        'erp_integrospos_cajas',
        async (tx) => {
          const antes = id === null ? null : await this.repositorio.una(tx, ENTIDAD, id, true);
          if (id !== null && !antes) throw new NotFoundException({ error: 'Caja no encontrada' });
          // Una resolución que la caja ya tenía se conserva aunque ya no esté activa.
          const listas: Record<ColumnaResolucionCaja, Array<{ id: number }>> = {
            fk_resolucion_factura: rf,
            fk_resolucion_pos: rp,
            fk_resolucion_borrador: rb,
          };
          const pedidas: Record<ColumnaResolucionCaja, number | null> = {
            fk_resolucion_factura: datos.resolucionFactura,
            fk_resolucion_pos: datos.resolucionPos,
            fk_resolucion_borrador: datos.resolucionBorrador,
          };
          for (const col of Object.keys(RESOLUCIONES_CAJA) as ColumnaResolucionCaja[]) {
            const v = pedidas[col];
            if (v !== null && v !== antes?.[col] && !listas[col].some((r) => r.id === v)) {
              throw new BadRequestException({
                error: `${ETIQUETAS_RESOLUCION[col]}: elija una resolución POS activa.`,
              });
            }
          }
          if (await this.repositorio.nombreExiste(tx, ENTIDAD, datos.name, id ?? 0)) {
            throw nombreRepetido;
          }
          let almacenesFinal = ids;
          if (crearHijo && sucursal) {
            almacenesFinal = [
              await this.repositorio.crearAlmacenHijo(tx, {
                entidad: ENTIDAD,
                sucursal: sucursal.id,
                ref: `${sucursal.ref} - Almacén Principal`,
                idUsuario: actor.id,
                ahora,
              }),
            ];
          }
          let nuevoId = id ?? 0;
          if (id === null && mascara) {
            const codigo = mascara.armar(
              await this.repositorio.mayorContador(
                tx,
                ENTIDAD,
                mascara.like,
                mascara.inicio,
                mascara.largo,
              ),
            );
            nuevoId = await this.repositorio.crear(tx, {
              entidad: ENTIDAD,
              codigo,
              datos,
              idUsuario: actor.id,
              ahora,
            });
          } else {
            await this.repositorio.actualizar(tx, {
              id: nuevoId,
              datos,
              idUsuario: actor.id,
              ahora,
            });
          }
          await this.repositorio.guardarAlmacenes(tx, nuevoId, almacenesFinal);
          await this.auditar(tx, actor, ahora, antes, nuevoId);
          return { id: nuevoId, tipo: id === null ? ('create' as const) : ('modify' as const) };
        },
      );
    } catch (e) {
      if (esClaveDuplicada(e)) throw nombreRepetido;
      throw e;
    }
    const caja = await this.repositorio.leer(ENTIDAD, resultado.id);
    if (!caja) throw new NotFoundException({ error: 'Caja no encontrada' });
    this.avisarCajas(
      resultado.tipo,
      resultado.tipo === 'create' ? 'Caja creada' : 'Caja modificada',
      caja,
    );
    return CajasWebService.aWeb(caja);
  }

  async activar(actor: UsuarioAutenticado, id: number, cuerpo: unknown): Promise<CajaWeb> {
    this.exigirAdmin(actor);
    const p = z.object({ activo: z.boolean() }).safeParse(cuerpo);
    if (!p.success) throw new BadRequestException({ error: 'Datos incompletos.' });
    const activo = p.data.activo;
    const ahora = formatearFechaHora(this.reloj.ahora());
    const cambio = await this.transacciones.ejecutar(async (tx) => {
      const antes = await this.repositorio.una(tx, ENTIDAD, id, true);
      if (!antes) throw new NotFoundException({ error: 'Caja no encontrada' });
      if ((antes.activo === 1) === activo) return false;
      await this.repositorio.ponerActivo(tx, { id, activo, ahora });
      await this.auditar(tx, actor, ahora, antes, id);
      return true;
    });
    const caja = await this.repositorio.leer(ENTIDAD, id);
    if (!caja) throw new NotFoundException({ error: 'Caja no encontrada' });
    if (cambio) {
      this.avisarCajas('toggle', activo ? 'Caja activada' : 'Caja desactivada', caja);
    }
    return CajasWebService.aWeb(caja);
  }

  async eliminar(actor: UsuarioAutenticado, id: number): Promise<{ status: 0; message: string }> {
    this.exigirAdmin(actor);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const antes = await this.transacciones.ejecutar(async (tx) => {
      const c = await this.repositorio.una(tx, ENTIDAD, id, true);
      if (!c) throw new NotFoundException({ error: 'Caja no encontrada' });
      await this.repositorio.eliminar(tx, id);
      await this.auditar(tx, actor, ahora, c, null);
      return c;
    });
    this.avisarCajas('delete', 'Caja eliminada', null, antes);
    return { status: 0, message: 'Caja eliminada' };
  }

  // ── Auditoría ──

  /** Campos de una caja en la foto de integros (integrosConfigPosTabsFoto, sección Cajas). */
  private async foto(
    tx: LegacyEjecutor,
    c: FilaCaja,
  ): Promise<Array<{ campo: string; etiqueta: string; valor: string }>> {
    const refs = await this.repositorio.refsAlmacenes(tx, [
      ...c.almacenes,
      ...(c.fk_warehouse_sucursal ? [c.fk_warehouse_sucursal] : []),
    ]);
    const almacenes = c.almacenes.map((a) => refs.get(a) ?? '').sort(phpStrnatcasecmp);
    const titulo = `Caja ${c.code} (#${c.rowid})`;
    const k = `caja_${c.rowid}`;
    const pre = `${titulo} - `;
    const f = [
      {
        campo: k,
        etiqueta: titulo,
        valor: `${c.code} · ${c.name} · ${c.activo ? 'activa' : 'inactiva'}`,
      },
      { campo: `${k}_name`, etiqueta: `${pre}Nombre`, valor: c.name },
      { campo: `${k}_activo`, etiqueta: `${pre}Activa`, valor: c.activo ? 'Sí' : 'No' },
      {
        campo: `${k}_sucursal`,
        etiqueta: `${pre}Sucursal`,
        valor: c.fk_warehouse_sucursal ? (refs.get(c.fk_warehouse_sucursal) ?? '') : '',
      },
      { campo: `${k}_almacenes`, etiqueta: `${pre}Almacenes`, valor: almacenes.join(', ') },
      {
        campo: `${k}_dat_terminal`,
        etiqueta: `${pre}Datáfono: código de terminal`,
        valor: c.datafono_codigo_terminal ?? '',
      },
      {
        campo: `${k}_dat_comercio`,
        etiqueta: `${pre}Datáfono: código de comercio`,
        valor: c.datafono_codigo_comercio ?? '',
      },
      {
        campo: `${k}_dat_cajero`,
        etiqueta: `${pre}Datáfono: id cajero`,
        valor: c.datafono_id_cajero ?? '',
      },
      {
        campo: `${k}_dat_caja`,
        etiqueta: `${pre}Datáfono: número de caja`,
        valor: c.datafono_numero_caja ?? '',
      },
    ];
    for (const col of Object.keys(RESOLUCIONES_CAJA) as ColumnaResolucionCaja[]) {
      const v = c[col];
      f.push({
        campo: `${k}_${col}`,
        etiqueta: `${pre}${ETIQUETAS_RESOLUCION[col]}`,
        valor: v ? (await this.repositorio.textoResolucion(tx, col, v)) || `#${v}` : '',
      });
    }
    return f.map((x) => ({ ...x, valor: x.valor.trim() }));
  }

  /** Diff de la foto de la caja antes / después (integrosAuditoriaDiff, vacío = 0). */
  private async auditar(
    tx: LegacyEjecutor,
    actor: UsuarioAutenticado,
    ahora: string,
    antes: FilaCaja | null,
    idDespues: number | null,
  ): Promise<void> {
    const despues = idDespues === null ? null : await this.repositorio.una(tx, ENTIDAD, idDespues);
    const fa = antes ? await this.foto(tx, antes) : [];
    const fd = despues ? await this.foto(tx, despues) : [];
    const mapaA = new Map(fa.map((x) => [x.campo, x]));
    const mapaD = new Map(fd.map((x) => [x.campo, x]));
    const campos = [...new Set([...mapaA.keys(), ...mapaD.keys()])];
    const cambios: CambioConfiguracionPos[] = [];
    for (const campo of campos) {
      const a = mapaA.get(campo)?.valor ?? '';
      const d = mapaD.get(campo)?.valor ?? '';
      if (a === d || (['', '0'].includes(a) && ['', '0'].includes(d))) continue;
      const etiqueta = (mapaD.get(campo) ?? mapaA.get(campo))!.etiqueta;
      cambios.push({ campo, etiqueta, antes: a, despues: d });
    }
    if (cambios.length === 0) return;
    await this.auditoria.registrarAuditoria(tx, {
      entidad: ENTIDAD,
      idUsuario: actor.id,
      ahora,
      cambios,
      card: CARD,
    });
  }

  /**
   * Triggers CAJA_* → integrospos_wss_emit_caja: evento CajaCambiada con la caja completa (en
   * delete, solo rowid y code). El mensaje lleva HTML con los datos escapados (el toast usa innerHTML).
   */
  private avisarCajas(
    tipo: 'create' | 'modify' | 'toggle' | 'delete',
    etiqueta: string,
    caja: FilaCaja | null,
    borrada?: FilaCaja,
  ): void {
    const base = caja ?? borrada!;
    const esc = (v: string) =>
      v
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
    this.avisos.avisar({
      evento: 'CajaCambiada',
      tipo,
      entidad: 'caja',
      datos: {
        type: tipo,
        mensaje: `${etiqueta}: <b>${esc(base.name)}</b> — <i>${esc(base.code)}</i>`,
        caja: caja ? CajasWebService.aWeb(caja) : { rowid: base.rowid, code: base.code },
      },
    });
  }
}
