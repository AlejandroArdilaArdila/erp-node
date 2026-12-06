import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import type { UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { formatearFechaHora, Reloj } from '@erp/shared';
import { type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  type ActividadIca,
  type Ciiu,
  type ConceptoRetencion,
  InformacionTributariaRepositorio,
  type ReteicaCiudad,
  type Smmlv,
  type TablaTributaria,
  type Uvt,
} from './informacion-tributaria.repositorio.js';
import {
  basePesosRetencion,
  diferencias,
  type Foto,
  fotoFila,
  limpiarTexto,
  PERIODICIDAD_ICA,
  PERIODICIDAD_IVA,
  TARJETAS_TRIBUTARIA,
} from './informacion-tributaria.reglas.js';

/** Entidad de la configuración (como Configuración general). */
const ENTIDAD = 1;

export interface PantallaTributaria {
  periodicidad: { iva: string; ica: string };
  anioActual: number;
  /** UVT del año actual (0 si no está definida): la usan los conceptos de retención. */
  uvtActual: number;
  uvt: Uvt[];
  smmlv: Smmlv[];
  ciiu: Ciiu[];
  ica: ActividadIca[];
  retenciones: ConceptoRetencion[];
  reteica: ReteicaCiudad[];
}

/** Vacío o null cuentan como "no llegó" (z.coerce los volvería 0). */
const sinVacio = (v: unknown) => (v === '' || v === null ? undefined : v);
const entero = (min: number, max = 2_147_483_647) =>
  z.preprocess(sinVacio, z.coerce.number().int().min(min).max(max));
const decimal = (min: number, max: number) =>
  z.preprocess(sinVacio, z.coerce.number().finite().min(min).max(max));
const anio = entero(1900, 2999);
const cuenta = z
  .string()
  .trim()
  .regex(/^\d{1,32}$/, 'La cuenta contable debe ser un código numérico');
const cuentaOpcional = z
  .union([cuenta, z.literal(''), z.null()])
  .optional()
  .transform((v) => (v ? v : null));

const ESQUEMAS = {
  periodicidad: z.object({ iva: z.enum(['1', '2']), ica: z.enum(['1', '2']) }).strict(),
  uvt: z.object({ anio, valor: entero(1) }).strict(),
  smmlv: z.object({ anio, smmlv: entero(1), auxilioTransporte: entero(0) }).strict(),
  ciiu: z
    .object({
      codigo: z
        .string()
        .trim()
        .regex(/^\d{1,8}$/, 'El código CIIU debe tener de 1 a 8 dígitos'),
      descripcion: z.string().trim().min(1).max(400),
      agrupacion: entero(0),
    })
    .strict(),
  ica: z
    .object({
      actividad: z.string().trim().min(1).max(300),
      agrupacion: entero(1),
      tarifa: decimal(0, 1000),
      baseImponible: decimal(0, 1e15),
      cuentaVenta: cuenta.refine((v) => v.length <= 9, 'Cuenta demasiado larga'),
      cuentaCompra: cuenta.refine((v) => v.length <= 9, 'Cuenta demasiado larga'),
    })
    .strict(),
  retencion: z
    .object({
      concepto: z.string().trim().min(1).max(1000),
      baseUvt: entero(0, 1_000_000),
      porcentaje: decimal(0, 100),
      cuentaVenta: cuentaOpcional,
      cuentaCompra: cuentaOpcional,
    })
    .strict(),
  reteica: z
    .object({
      idCiudad: entero(1),
      agrupacion: entero(0),
      tarifa: decimal(0, 1000),
      baseUvt: z
        .union([z.null(), z.literal(''), z.coerce.number().finite().min(0).max(1e9)])
        .optional()
        .transform((v) => (v === '' || v === null || v === undefined ? null : v)),
      cuentaVenta: cuentaOpcional,
      cuentaCompra: cuentaOpcional,
    })
    .strict(),
};

function leer<T extends z.ZodTypeAny>(esquema: T, entrada: unknown): z.infer<T> {
  const r = esquema.safeParse(entrada ?? {});
  if (!r.success) {
    const p = r.error.issues[0];
    throw new BadRequestException({
      error: p ? `${p.path.join('.') || 'Datos'}: ${p.message}.` : 'Datos inválidos.',
    });
  }
  return r.data;
}

/**
 * Información tributaria de la aplicación web (reemplaza integros_global_conf_tributaria.php y su
 * API conftributaria): periodicidad de IVA e ICA, UVT, salario mínimo, actividades económicas (CIIU),
 * actividades ICA, conceptos de retención (ReteIVA) y ReteICA por ciudad. Cada cambio queda en la
 * auditoría de integros (config_tributaria). Permiso integros.configuracion.write (el controlador).
 *
 * Corrige integros: valida tipos y valores en el servidor (antes SQL armado con lo que llegaba),
 * calcula el total del SMMLV, revisa que el código CIIU no se repita (integros revisaba la
 * descripción), no borra lo que está en uso (CIIU de terceros, ReteIVA de terceros, ReteICA de
 * facturas, agrupación ICA de una tarifa por ciudad), y sin UVT del año el concepto de retención no
 * se guarda (al editar, integros decía que sí).
 */
@Injectable()
export class InformacionTributariaService {
  constructor(
    private readonly repositorio: InformacionTributariaRepositorio,
    private readonly constantes: ConstantesService,
    private readonly transacciones: TransaccionesLegado,
    private readonly reloj: Reloj,
  ) {}

  private anioActual(): number {
    return this.reloj.ahora().getFullYear();
  }

  async pantalla(): Promise<PantallaTributaria> {
    const anioActual = this.anioActual();
    const [v, uvtActual, uvt, smmlv, ciiu, ica, retenciones, reteica] = await Promise.all([
      this.constantes.valores(['PERIODICIDAD_IVA', 'PERIODICIDAD_ICA']),
      this.repositorio.valorUvt(anioActual),
      this.repositorio.uvt(),
      this.repositorio.smmlv(),
      this.repositorio.ciiu(),
      this.repositorio.actividadesIca(),
      this.repositorio.retenciones(),
      this.repositorio.reteica(),
    ]);
    const per = (k: string) => (['1', '2'].includes(v.get(k) ?? '') ? (v.get(k) as string) : '1');
    return {
      periodicidad: { iva: per('PERIODICIDAD_IVA'), ica: per('PERIODICIDAD_ICA') },
      anioActual,
      uvtActual,
      uvt,
      smmlv,
      ciiu,
      ica,
      retenciones,
      reteica,
    };
  }

  buscarCuentas(q: unknown): Promise<Array<{ codigo: string; nombre: string }>> {
    const texto = typeof q === 'string' ? q.trim() : '';
    return texto.length < 2 ? Promise.resolve([]) : this.repositorio.buscarCuentas(texto);
  }

  buscarCiudades(q: unknown): Promise<Array<{ id: number; nombre: string }>> {
    const texto = typeof q === 'string' ? q.trim() : '';
    return texto.length < 2 ? Promise.resolve([]) : this.repositorio.buscarCiudades(texto);
  }

  // ── Periodicidad ────────────────────────────────────────────────────────────────────────

  async guardarPeriodicidad(
    actor: UsuarioAutenticado,
    entrada: unknown,
  ): Promise<PantallaTributaria> {
    const d = leer(ESQUEMAS.periodicidad, entrada);
    const actuales = await this.constantes.valores(['PERIODICIDAD_IVA', 'PERIODICIDAD_ICA']);
    const nuevos: Array<[string, string, string, Record<string, string>]> = [
      ['PERIODICIDAD_IVA', d.iva, 'Periodicidad IVA', PERIODICIDAD_IVA],
      ['PERIODICIDAD_ICA', d.ica, 'Periodicidad ICA', PERIODICIDAD_ICA],
    ];
    const cambiados = nuevos.filter(([k, v]) => (actuales.get(k) ?? '') !== v);
    if (cambiados.length > 0) {
      const ahora = formatearFechaHora(this.reloj.ahora());
      await this.transacciones.ejecutar(async (tx) => {
        for (const [k, v] of cambiados) await this.constantes.guardar(tx, k, v, ENTIDAD);
        await this.repositorio.registrarAuditoria(tx, {
          entidad: ENTIDAD,
          idUsuario: actor.id,
          ahora,
          card: TARJETAS_TRIBUTARIA.periodicidad,
          cambios: cambiados.map(([k, v, etiqueta, nombres]) => ({
            campo: k,
            etiqueta,
            antes: nombres[actuales.get(k) ?? ''] ?? '',
            despues: nombres[v] ?? v,
          })),
        });
      });
    }
    return this.pantalla();
  }

  // ── Registro genérico con auditoría ─────────────────────────────────────────────────────

  /** Nombres legibles de las cuentas y ciudades de las filas, para la foto. */
  private async legibles(filas: Array<Record<string, unknown> | null>) {
    const cuentas = new Map<string, string>();
    const ciudades = new Map<number, string | null>();
    for (const f of filas) {
      if (!f) continue;
      for (const c of ['cuenta_contable', 'cuenta_contable_compra', 'cuenta_contable_default']) {
        const x = f[c];
        const v = typeof x === 'string' || typeof x === 'number' ? String(x).trim() : '';
        if (v !== '' && v !== '0' && !cuentas.has(v)) {
          const nombre = await this.repositorio.nombreCuenta(v);
          cuentas.set(v, nombre ? `${v} - ${nombre}` : v);
        }
      }
      if (f.fk_ciudad !== undefined && !ciudades.has(Number(f.fk_ciudad))) {
        ciudades.set(Number(f.fk_ciudad), await this.repositorio.nombreCiudad(Number(f.fk_ciudad)));
      }
    }
    return {
      cuenta: (c: string) => (c === '' || c === '0' ? '' : (cuentas.get(c) ?? c)),
      ciudad: (id: number) => ciudades.get(id) ?? null,
    };
  }

  /**
   * Crea (id null), edita o borra (valores null) un registro dentro de una transacción y anota en
   * la auditoría lo que cambió.
   */
  private async escribir(
    actor: UsuarioAutenticado,
    tabla: TablaTributaria,
    tarjeta: string,
    id: number | null,
    valores: Record<string, unknown> | null,
    validarEnTx?: (tx: LegacyEjecutor) => Promise<void>,
  ): Promise<number> {
    const ahora = formatearFechaHora(this.reloj.ahora());
    const r = await this.transacciones.ejecutar(async (tx) => {
      const antes = id === null ? null : await this.repositorio.fila(tabla, id, tx);
      if (id !== null && !antes) throw new NotFoundException({ error: 'El registro no existe.' });
      if (validarEnTx) await validarEnTx(tx);
      let nuevoId = id ?? 0;
      if (valores === null) await this.repositorio.borrar(tx, tabla, id as number);
      else if (id === null) nuevoId = await this.repositorio.insertar(tx, tabla, valores);
      else await this.repositorio.actualizar(tx, tabla, id, valores);
      const despues = valores === null ? null : await this.repositorio.fila(tabla, nuevoId, tx);
      // Nombres legibles (lecturas de catálogos) y auditoría en la misma transacción.
      const leg = await this.legibles([antes, despues]);
      const cambios = diferencias(
        antes ? fotoFila(tabla, antes, leg) : (new Map() as Foto),
        despues ? fotoFila(tabla, despues, leg) : (new Map() as Foto),
      );
      if (cambios.length > 0) {
        await this.repositorio.registrarAuditoria(tx, {
          entidad: ENTIDAD,
          idUsuario: actor.id,
          ahora,
          card: tarjeta,
          cambios,
        });
      }
      return nuevoId;
    });
    return r;
  }

  private async exigirUnico(
    tabla: TablaTributaria,
    condicion: SQL,
    id: number | null,
    mensaje: string,
    tx: LegacyEjecutor,
  ): Promise<void> {
    if (await this.repositorio.repetido(tabla, condicion, id, tx)) {
      throw new ConflictException({ error: mensaje });
    }
  }

  private async exigirCuenta(codigo: string | null): Promise<void> {
    if (codigo !== null && !(await this.repositorio.cuentaExiste(codigo))) {
      throw new BadRequestException({ error: `La cuenta contable ${codigo} no existe en el PUC.` });
    }
  }

  // ── UVT ─────────────────────────────────────────────────────────────────────────────────

  async guardarUvt(actor: UsuarioAutenticado, id: number | null, entrada: unknown) {
    const d = leer(ESQUEMAS.uvt, entrada);
    const valores: Record<string, unknown> = { anio: d.anio, valor: d.valor };
    if (id === null) valores.active = 1;
    await this.escribir(actor, 'c_uvt', TARJETAS_TRIBUTARIA.uvt_smmlv, id, valores, (tx) =>
      this.exigirUnico(
        'c_uvt',
        sql`anio = ${d.anio} AND active = 1`,
        id,
        'Ya existe un UVT asociado al año ingresado.',
        tx,
      ),
    );
    return this.pantalla();
  }

  async borrarUvt(actor: UsuarioAutenticado, id: number) {
    await this.escribir(actor, 'c_uvt', TARJETAS_TRIBUTARIA.uvt_smmlv, id, null);
    return this.pantalla();
  }

  // ── SMMLV ───────────────────────────────────────────────────────────────────────────────

  async guardarSmmlv(actor: UsuarioAutenticado, id: number | null, entrada: unknown) {
    const d = leer(ESQUEMAS.smmlv, entrada);
    const valores: Record<string, unknown> = {
      anio: d.anio,
      smmlv: d.smmlv,
      auxilio_transportes: d.auxilioTransporte,
      // Corrige integros: el total lo calcula el servidor (antes llegaba del navegador).
      total_smmlv: d.smmlv + d.auxilioTransporte,
    };
    await this.escribir(
      actor,
      'c_salario_minimo_legal_vigente',
      TARJETAS_TRIBUTARIA.uvt_smmlv,
      id,
      valores,
      (tx) =>
        this.exigirUnico(
          'c_salario_minimo_legal_vigente',
          sql`anio = ${d.anio}`,
          id,
          'Ya existe un SMMLV asociado al año ingresado.',
          tx,
        ),
    );
    return this.pantalla();
  }

  async borrarSmmlv(actor: UsuarioAutenticado, id: number) {
    await this.escribir(
      actor,
      'c_salario_minimo_legal_vigente',
      TARJETAS_TRIBUTARIA.uvt_smmlv,
      id,
      null,
    );
    return this.pantalla();
  }

  // ── Actividades económicas (CIIU) ───────────────────────────────────────────────────────

  async guardarCiiu(actor: UsuarioAutenticado, id: number | null, entrada: unknown) {
    const d = leer(ESQUEMAS.ciiu, entrada);
    const valores: Record<string, unknown> = {
      codigo: d.codigo,
      descripcion: limpiarTexto(d.descripcion),
      agrupacion: d.agrupacion,
    };
    if (id === null) valores.active = 1;
    const actual = id === null ? null : await this.repositorio.fila('c_codigos_ciiu', id);
    await this.escribir(
      actor,
      'c_codigos_ciiu',
      TARJETAS_TRIBUTARIA.actividad,
      id,
      valores,
      async (tx) => {
        // Solo si el código es nuevo o cambia (ya hay códigos repetidos de antes que se pueden editar).
        if (!actual || String(actual.codigo) !== d.codigo) {
          await this.exigirUnico(
            'c_codigos_ciiu',
            sql`codigo = ${d.codigo}`,
            id,
            `Ya existe la actividad económica ${d.codigo}.`,
            tx,
          );
        }
        if (actual && String(actual.codigo) !== d.codigo) {
          const usos = await this.repositorio.usosCiiu(String(actual.codigo));
          if (usos > 0) {
            throw new ConflictException({
              error: `El código ${String(actual.codigo)} lo tienen ${usos} terceros: no se puede cambiar.`,
            });
          }
        }
      },
    );
    return this.pantalla();
  }

  async borrarCiiu(actor: UsuarioAutenticado, id: number) {
    const actual = await this.repositorio.fila('c_codigos_ciiu', id);
    if (!actual) throw new NotFoundException({ error: 'El registro no existe.' });
    const usos = await this.repositorio.usosCiiu(String(actual.codigo));
    if (usos > 0) {
      throw new ConflictException({
        error: `La actividad ${String(actual.codigo)} la tienen ${usos} terceros: no se puede eliminar.`,
      });
    }
    await this.escribir(actor, 'c_codigos_ciiu', TARJETAS_TRIBUTARIA.actividad, id, null);
    return this.pantalla();
  }

  // ── Actividades ICA ─────────────────────────────────────────────────────────────────────

  async guardarIca(actor: UsuarioAutenticado, id: number | null, entrada: unknown) {
    const d = leer(ESQUEMAS.ica, entrada);
    await this.exigirCuenta(d.cuentaVenta);
    await this.exigirCuenta(d.cuentaCompra);
    const valores: Record<string, unknown> = {
      actividad: limpiarTexto(d.actividad),
      agrupacion: d.agrupacion,
      cuenta_contable: Number(d.cuentaVenta),
      tarifa: d.tarifa,
      cuenta_contable_compra: Number(d.cuentaCompra),
      base_imponible: d.baseImponible,
    };
    if (id === null) valores.active = 1;
    await this.escribir(
      actor,
      'c_actividad_economica_ica',
      TARJETAS_TRIBUTARIA.actividad_ica,
      id,
      valores,
    );
    return this.pantalla();
  }

  async borrarIca(actor: UsuarioAutenticado, id: number) {
    const actual = await this.repositorio.fila('c_actividad_economica_ica', id);
    if (!actual) throw new NotFoundException({ error: 'El registro no existe.' });
    const usos = await this.repositorio.usosAgrupacionIca(Number(actual.agrupacion), id);
    if (usos > 0) {
      throw new ConflictException({
        error: `La agrupación ${Number(actual.agrupacion)} tiene ${usos} tarifas de ReteICA por ciudad: elimínelas primero.`,
      });
    }
    await this.escribir(
      actor,
      'c_actividad_economica_ica',
      TARJETAS_TRIBUTARIA.actividad_ica,
      id,
      null,
    );
    return this.pantalla();
  }

  // ── Conceptos de retención (ReteIVA) ────────────────────────────────────────────────────

  async guardarRetencion(actor: UsuarioAutenticado, id: number | null, entrada: unknown) {
    const d = leer(ESQUEMAS.retencion, entrada);
    const anioFiscal = this.anioActual();
    const uvt = await this.repositorio.valorUvt(anioFiscal);
    if (uvt <= 0) {
      throw new BadRequestException({
        error: `Defina primero el valor de la UVT de ${anioFiscal} (pestaña UVT / SMMLV).`,
      });
    }
    await this.exigirCuenta(d.cuentaVenta);
    await this.exigirCuenta(d.cuentaCompra);
    const concepto = limpiarTexto(d.concepto);
    const valores: Record<string, unknown> = {
      concepto,
      base_uvt: d.baseUvt,
      base_imponible: basePesosRetencion(uvt, d.baseUvt),
      porcentaje: d.porcentaje,
      cuenta_contable_default: d.cuentaVenta,
      cuenta_contable_compra: d.cuentaCompra,
      accion: 1,
      tipo: 2,
      // Como integros: el concepto queda con la UVT y el año actuales al guardarlo.
      ['año']: anioFiscal,
    };
    await this.escribir(
      actor,
      'retenciones_conf',
      TARJETAS_TRIBUTARIA.retenciones,
      id,
      valores,
      (tx) =>
        this.exigirUnico(
          'retenciones_conf',
          sql`concepto = ${concepto} AND ${sql.raw('`año`')} = ${anioFiscal}`,
          id,
          'Este concepto de retención ya existe.',
          tx,
        ),
    );
    return this.pantalla();
  }

  async borrarRetencion(actor: UsuarioAutenticado, id: number) {
    const usos = await this.repositorio.usosReteiva(id);
    if (usos > 0) {
      throw new ConflictException({
        error:
          'Este concepto de retención no puede eliminarse porque hay terceros que están relacionados a él.',
      });
    }
    await this.escribir(actor, 'retenciones_conf', TARJETAS_TRIBUTARIA.retenciones, id, null);
    return this.pantalla();
  }

  // ── ReteICA por ciudad ──────────────────────────────────────────────────────────────────

  async guardarReteica(actor: UsuarioAutenticado, id: number | null, entrada: unknown) {
    const d = leer(ESQUEMAS.reteica, entrada);
    if (!(await this.repositorio.ciudadExiste(d.idCiudad))) {
      throw new BadRequestException({ error: 'La ciudad escogida no existe.' });
    }
    if (d.agrupacion > 0 && !(await this.repositorio.agrupacionIcaExiste(d.agrupacion))) {
      throw new BadRequestException({ error: 'La actividad escogida no existe.' });
    }
    await this.exigirCuenta(d.cuentaVenta);
    await this.exigirCuenta(d.cuentaCompra);
    const valores: Record<string, unknown> = {
      fk_ciudad: d.idCiudad,
      agrupacion: d.agrupacion,
      tarifa: d.tarifa,
      base_imponible: d.baseUvt,
      cuenta_contable: d.cuentaVenta,
      cuenta_contable_compra: d.cuentaCompra,
    };
    if (id === null) {
      valores.active = 1;
      valores.datec = formatearFechaHora(this.reloj.ahora());
      valores.fk_user = actor.id;
    }
    await this.escribir(
      actor,
      'c_reteica_ciudad',
      TARJETAS_TRIBUTARIA.reteica_ciudad,
      id,
      valores,
      (tx) =>
        this.exigirUnico(
          'c_reteica_ciudad',
          sql`fk_ciudad = ${d.idCiudad} AND agrupacion = ${d.agrupacion}`,
          id,
          'Esa ciudad ya tiene una tarifa para esa actividad. Edite la existente.',
          tx,
        ),
    );
    return this.pantalla();
  }

  async borrarReteica(actor: UsuarioAutenticado, id: number) {
    const usos = await this.repositorio.usosReteica(id);
    if (usos > 0) {
      throw new ConflictException({
        error: `Esta tarifa la usan ${usos} facturas: no se puede eliminar.`,
      });
    }
    await this.escribir(actor, 'c_reteica_ciudad', TARJETAS_TRIBUTARIA.reteica_ciudad, id, null);
    return this.pantalla();
  }
}
