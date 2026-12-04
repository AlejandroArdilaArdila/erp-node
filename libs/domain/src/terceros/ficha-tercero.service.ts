import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { type LegacyEjecutor, TransaccionesLegado } from '@erp/database';
import { DirectorioUsuariosService, type UsuarioAutenticado } from '@erp/domain/auth';
import { ConstantesService } from '@erp/domain/configuracion';
import { CarteraService } from '@erp/domain/facturacion';
import { type AvisoPos, AvisosPosService, escaparHtml } from '@erp/domain/tiempo-real';
import { Decimal, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { ClientesService } from './clientes.service.js';
import {
  digitoVerificacion,
  normalizarDocumento,
  PREFIJO_CLIENTE,
  PREFIJO_PROVEEDOR,
  siguienteCodigoTercero,
} from './codigos-tercero.js';
import {
  type DatosTercero,
  ETIQUETAS_TERCERO,
  FichaTerceroRepositorio,
  type OpcionTercero,
  type TerceroFicha,
} from './ficha-tercero.repositorio.js';

/** País de la empresa (MAIN_INFO_SOCIETE_COUNTRY = 70:CO). Ciudad y DANE solo aplican aquí. */
export const ID_COLOMBIA = 70;
const MAX_CIIU = 10;

/** Ficha con lo que se calcula para mostrar. */
export interface TerceroVista extends TerceroFicha {
  /** DV DIAN del documento (solo NIT). */
  dv: number | null;
}

export interface CatalogosTercero {
  tiposDocumento: Array<{ codigo: string; texto: string }>;
  paises: Array<{ id: number; codigo: string | null; texto: string }>;
  departamentos: OpcionTercero[];
  ciudades: Array<{
    id: number;
    codigo: string | null;
    texto: string;
    departamento: string;
    idDepartamento: number | null;
  }>;
  tiposTercero: OpcionTercero[];
  empleados: OpcionTercero[];
  clasificacionesTributarias: OpcionTercero[];
  retencionesIva: OpcionTercero[];
  ciiu: Array<{ codigo: string; texto: string }>;
  comerciales: OpcionTercero[];
  /** Categorías con su ruta ("Padre › Hija") y su código rápido. */
  categoriasCliente: CategoriaTercero[];
  categoriasProveedor: CategoriaTercero[];
}

export interface CategoriaTercero {
  id: number;
  texto: string;
  codigo: string | null;
}

/**
 * Lo que llega del formulario: sin las listas de categorías (undefined o null) se conservan las
 * que el tercero ya tiene, así un cliente que no las conoce no las borra.
 */
type EntradaTercero = Omit<DatosTercero, 'idsCategoriasCliente' | 'idsCategoriasProveedor'> & {
  idsCategoriasCliente: number[] | null;
  idsCategoriasProveedor: number[] | null;
};

export interface EliminableTercero {
  eliminable: boolean;
  motivos: string[];
}

/** Nombres en español de c_typent (Dolibarr los traduce con sus archivos de idioma). */
const TIPOS_TERCERO: Record<string, string> = {
  TE_GROUP: 'Gran empresa',
  TE_MEDIUM: 'Mediana empresa (PYME)',
  TE_SMALL: 'Pequeña empresa',
  TE_ADMIN: 'Entidad pública',
  TE_PRIVATE: 'Persona natural',
  TE_OTHER: 'Otro',
};

/** Nombres legibles de las tablas más comunes para explicar por qué no se puede eliminar. */
const NOMBRE_TABLA: Record<string, string> = {
  facture: 'facturas de venta',
  facture_rec: 'facturas recurrentes',
  facture_fourn: 'facturas de proveedor',
  facture_fourn_rec: 'facturas recurrentes de proveedor',
  propal: 'presupuestos',
  commande: 'pedidos de venta',
  commande_fournisseur: 'pedidos a proveedor',
  supplier_proposal: 'cotizaciones de proveedor',
  expedition: 'envíos',
  reception: 'recepciones',
  delivery: 'entregas',
  contrat: 'contratos',
  fichinter: 'intervenciones',
  projet: 'proyectos',
  pos_ticket: 'tickets del POS',
  socpeople: 'contactos',
  societe: 'filiales (es su casa matriz)',
  societe_rib: 'cuentas bancarias',
  societe_remise_except: 'descuentos y notas crédito',
  societe_account: 'cuentas de acceso',
  societe_contacts: 'contactos asignados',
  product_customer_price: 'precios por cliente',
  integros_remision: 'remisiones',
  integros_remision_fourn: 'remisiones de proveedor',
  integros_promociones_customers: 'promociones',
  integros_promociones_suppliers: 'promociones de proveedor',
  integros_recibo_caja: 'recibos de caja',
  integros_comprobantes_egresos: 'comprobantes de egreso',
  pos_puntos_fidelizacion: 'puntos de fidelización',
  adherent: 'membresías',
  integrosecommerce_customer: 'la tienda en línea (ya se envió)',
};

const textoOpcional = (max: number, etiqueta: string) =>
  z
    .string()
    .trim()
    .max(max, `${etiqueta}: máximo ${max} caracteres`)
    .nullish()
    .transform((v) => (v ? v : null));
const idOpcional = z
  .number()
  .int()
  .positive()
  .nullish()
  .transform((v) => v ?? null);
const decimal = (etiqueta: string) =>
  z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim().replace(',', '.'))
    .refine((v) => /^\d{1,15}(\.\d{1,2})?$/.test(v), `${etiqueta}: valor inválido`);
const codigo = (etiqueta: string) =>
  z
    .string()
    .trim()
    .max(24, `${etiqueta}: máximo 24 caracteres`)
    .nullish()
    .transform((v) => (v ? v.toUpperCase() : null));

/** Ids de categorías, sin repetir y en orden; ausente o null: se conservan las que tiene. */
const idsCategorias = z
  .array(z.number().int().positive())
  .max(200, 'Máximo 200 categorías')
  .nullish()
  .transform((l) => (l ? [...new Set(l)].sort((a, b) => a - b) : null));

const esquema = z
  .object({
    nombre: z
      .string()
      .trim()
      .min(1, 'El nombre es obligatorio')
      .max(128, 'Nombre: máximo 128 caracteres'),
    alias: textoOpcional(128, 'Alias'),
    tipoDocumento: textoOpcional(30, 'Tipo de identificación'),
    documento: textoOpcional(128, 'Número de identificación').transform(normalizarDocumento),
    cliente: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]),
    proveedor: z.boolean(),
    codigoCliente: codigo('Código cliente'),
    codigoProveedor: codigo('Código proveedor'),
    activo: z.boolean().default(true),
    direccion: textoOpcional(255, 'Dirección'),
    idPais: z.number().int().positive().default(ID_COLOMBIA),
    idDepartamento: idOpcional,
    idCiudad: idOpcional,
    codigoPostal: textoOpcional(25, 'Código postal'),
    ciudadExtranjera: textoOpcional(250, 'Ciudad'),
    telefono: textoOpcional(30, 'Teléfono'),
    movil: textoOpcional(30, 'Móvil'),
    fax: textoOpcional(30, 'Fax'),
    correo: textoOpcional(128, 'Correo').refine(
      (v) => v === null || z.email().safeParse(v).success,
      'Correo inválido',
    ),
    web: textoOpcional(255, 'Web').refine(
      (v) => v === null || /^(https?:\/\/)?[^\s/$.?#][^\s]*\.[^\s]{2,}$/i.test(v),
      'Dirección web inválida',
    ),
    ciiu: z
      .array(z.string().trim().min(1).max(8))
      .max(MAX_CIIU, `Máximo ${MAX_CIIU} códigos CIIU`)
      .default([])
      .transform((l) => [...new Set(l)]),
    sujetoIva: z.boolean().default(true),
    idTipoTercero: idOpcional,
    idEmpleados: idOpcional,
    capital: decimal('Capital')
      .nullish()
      .transform((v) => v ?? null),
    idRetencionIva: idOpcional,
    idsComerciales: z
      .array(z.number().int().positive())
      .default([])
      .transform((l) => [...new Set(l)].sort((a, b) => a - b)),
    idsCategoriasCliente: idsCategorias,
    idsCategoriasProveedor: idsCategorias,
    idClasificacionTributaria: idOpcional,
    cupoBase: decimal('Cupo base').default('0'),
    diasPlazoCupo: z.number().int().min(0).max(3650).default(0),
    retefuente: z.boolean().default(true),
    reteica: z.boolean().default(true),
    reteiva: z.boolean().default(true),
    reteicaCiudadTercero: z.boolean().default(false),
    accionista: z.boolean().default(false),
    asociado: z.boolean().default(false),
    aplicaPuntos: z.boolean().default(false),
    aplicaFlete: z.boolean().default(false),
    venderSinCupo: z.boolean().default(false),
    venderConFacturasVencidas: z.boolean().default(false),
    porActualizar: z.boolean().default(false),
    sincronizarEcommerce: z.boolean().default(false),
  })
  .strict();

function validar(entrada: unknown): EntradaTercero {
  const r = esquema.safeParse(entrada);
  if (!r.success) {
    throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos inválidos.' });
  }
  return r.data;
}

/** Nombre de departamento comparable (sin tildes, espacios ni signos). */
export function claveDepartamento(nombre: string): string {
  const k = nombre
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
  // Nombres de llx_c_departements que no coinciden con los de llx_c_ciudades_fe
  // (getCiudadesDepartamentoMap de integros).
  const alias: Record<string, string> = {
    risalda: 'risaralda',
    sanandresprovidenciaysantacatalina: 'archipielagodesanandres',
    bogota: 'bogotadc',
  };
  return alias[k] ?? k;
}

/** Valor de un campo para el detalle de la auditoría. */
type Legible = (campo: keyof DatosTercero, valor: unknown) => string;

/**
 * Ficha de terceros de la aplicación web: ver, crear, editar, recalcular el cupo y eliminar.
 * Equivale a custom/integros/societe/card.php (la ficha que reemplaza a la de Dolibarr en esta
 * instalación) con los efectos de Societe::create/update/delete y de sus triggers: evento de
 * agenda AC_COMPANY_*, detalle de cambios de la auditoría de integros, cola de la tienda en línea
 * (integrosecommerce) y aviso `TerceroCambiado` a los POS (integrospos).
 *
 * Corrige la ficha de integros (ver docs/pendientes-equipo.md):
 *  - el código de cliente/proveedor se asigna al guardar con un candado (antes se proponía al
 *    abrir el formulario y dos usuarios recibían el mismo);
 *  - el departamento sale de la ciudad (antes el POS dejaba "Mascara", de Argelia);
 *  - no deja guardar un documento que ya tiene otro tercero, ni un correo o una web inválidos;
 *  - el número de documento se guarda sin puntos ni espacios;
 *  - guardar la ficha ya no apaga "Sincronizar a e-commerce" ni borra los campos adicionales que
 *    no se editan aquí; los CIIU se guardan bien (antes "[0081]");
 *  - recalcular el cupo deja auditoría;
 *  - eliminar explica por qué no se puede (antes fallaba en silencio o con un error de la base).
 */
@Injectable()
export class FichaTerceroService {
  constructor(
    private readonly repositorio: FichaTerceroRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly directorio: DirectorioUsuariosService,
    private readonly constantes: ConstantesService,
    private readonly cartera: CarteraService,
    private readonly clientes: ClientesService,
    private readonly avisos: AvisosPosService,
    private readonly reloj: Reloj,
  ) {}

  // ── Lectura ──────────────────────────────────────────────────────────────────────────────

  async ficha(actor: UsuarioAutenticado, id: number): Promise<TerceroVista> {
    const f = await this.repositorio.ficha(this.repositorio.ejecutorLectura(), id, actor.entity);
    if (!f) throw new NotFoundException({ error: 'El tercero no existe.' });
    return this.vista(f);
  }

  private async vista(f: TerceroFicha): Promise<TerceroVista> {
    if (f.idCreadoPor) {
      const u = (await this.directorio.nombresPorIds([f.idCreadoPor])).get(f.idCreadoPor);
      f.creadoPor = u ? [u.nombre, u.apellido].filter(Boolean).join(' ') || u.login : null;
    }
    // CIIU guardados por la ficha de integros como "[0081]" o '"0081"'.
    f.ciiu = [...new Set(f.ciiu.flatMap((c) => c.replace(/[[\]"\s]/g, '').split(',')))].filter(
      Boolean,
    );
    return { ...f, dv: f.tipoDocumento === 'NIT' ? digitoVerificacion(f.documento) : null };
  }

  async catalogos(actor: UsuarioAutenticado): Promise<CatalogosTercero> {
    const [c, departamentos, comerciales, categorias] = await Promise.all([
      this.repositorio.catalogos(actor.entity),
      this.repositorio.departamentos(ID_COLOMBIA),
      this.directorio.activos(actor.entity),
      this.repositorio.categorias(actor.entity),
    ]);
    const rutas = rutasCategorias(categorias);
    const porNombre = new Map(departamentos.map((d) => [claveDepartamento(d.texto), d.id]));
    return {
      tiposDocumento: c.tiposDocumento,
      paises: c.paises,
      departamentos,
      ciudades: c.ciudades.map((x) => ({
        ...x,
        idDepartamento: porNombre.get(claveDepartamento(x.departamento)) ?? null,
      })),
      tiposTercero: c.tiposTercero.map((x) => ({
        id: x.id,
        texto: TIPOS_TERCERO[x.codigo ?? ''] ?? x.texto,
      })),
      empleados: c.empleados,
      clasificacionesTributarias: c.clasificacionesTributarias,
      retencionesIva: c.retencionesIva,
      ciiu: c.ciiu,
      comerciales: comerciales.map((u) => ({
        id: u.id,
        texto: [u.nombre, u.apellido].filter(Boolean).join(' ') || u.login,
      })),
      categoriasCliente: rutas.filter((x) => x.tipo === 2).map(({ tipo: _, ...x }) => x),
      categoriasProveedor: rutas.filter((x) => x.tipo === 1).map(({ tipo: _, ...x }) => x),
    };
  }

  /** Departamentos de otro país (para terceros del exterior). */
  departamentos(idPais: number): Promise<OpcionTercero[]> {
    return this.repositorio.departamentos(idPais);
  }

  // ── Escritura ────────────────────────────────────────────────────────────────────────────

  async crear(actor: UsuarioAutenticado, entrada: unknown): Promise<TerceroVista> {
    const datos = await this.normalizar(actor, validar(entrada), null);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const agenda = await this.agendaActiva();
    // Los códigos se asignan dentro de un candado: dos altas a la vez no reciben el mismo.
    const id = await this.transacciones.ejecutarConBloqueo('codigos-tercero', async (tx) => {
      await this.validarUnicos(tx, datos, actor.entity, null);
      await this.asignarCodigos(tx, datos, null, actor.entity);
      const nuevo = await this.repositorio.crear(tx, datos, actor.entity, actor.id, ahora);
      await this.guardarRelacionados(tx, nuevo, datos, ahora);
      if (agenda.has('CREATE')) {
        await this.repositorio.registrarEvento(tx, {
          codigo: 'AC_COMPANY_CREATE',
          titulo: `Tercero ${datos.nombre} creado`,
          nota: `Tercero ${datos.nombre} creado desde la aplicación web.`,
          idTercero: nuevo,
          idAutor: actor.id,
          ahora,
          entity: actor.entity,
        });
      }
      return nuevo;
    });
    this.avisarPos('create', id, datos.nombre);
    return this.ficha(actor, id);
  }

  async actualizar(actor: UsuarioAutenticado, id: number, entrada: unknown): Promise<TerceroVista> {
    const entradaValida = validar(entrada);
    const ahora = formatearFechaHora(this.reloj.ahora());
    const agenda = await this.agendaActiva();
    const legible = await this.legible(actor);
    const hubo = await this.transacciones.ejecutarConBloqueo('codigos-tercero', async (tx) => {
      await this.repositorio.bloquear(tx, id);
      const antes = await this.repositorio.ficha(tx, id, actor.entity);
      if (!antes) throw new NotFoundException({ error: 'El tercero no existe.' });
      const datos = await this.normalizar(actor, entradaValida, antes);
      await this.validarUnicos(tx, datos, actor.entity, antes);
      await this.asignarCodigos(tx, datos, antes, actor.entity);
      const cambios = diferencias(antes, datos, legible);
      if (cambios.length === 0) return null;
      await this.repositorio.actualizar(tx, id, datos, actor.id);
      await this.guardarRelacionados(tx, id, datos, ahora, antes);
      const idEvento = agenda.has('MODIFY')
        ? await this.repositorio.registrarEvento(tx, {
            codigo: 'AC_COMPANY_MODIFY',
            titulo: `Tercero ${datos.nombre} modificado`,
            nota: [
              `Tercero ${datos.nombre}${datos.alias ? ` - ${datos.alias}` : ''}`,
              'Pestaña: Tercero (aplicación web)',
              ...cambios.map(
                (c) => `${c.etiqueta}: ${c.antes || '(vacío)'} -> ${c.despues || '(vacío)'}`,
              ),
            ].join('\n'),
            idTercero: id,
            idAutor: actor.id,
            ahora,
            entity: actor.entity,
          })
        : null;
      await this.repositorio.registrarCambios(tx, {
        idTercero: id,
        idEvento,
        idAutor: actor.id,
        ahora,
        cambios,
      });
      return datos.nombre;
    });
    if (hubo !== null) this.avisarPos('modify', id, hubo);
    return this.ficha(actor, id);
  }

  /**
   * Cupo actual = cupo base − saldo pendiente de las facturas sin pagar (vencidas o no), igual que
   * la acción "Recalcular" de la ficha de integros y sp_pos_validar_cupo_credito.
   */
  async recalcularCupo(actor: UsuarioAutenticado, id: number): Promise<TerceroVista> {
    const ahora = formatearFechaHora(this.reloj.ahora());
    const pendientes = (await this.cartera.noPagadasPorCliente([id])).get(id) ?? [];
    const uno = Decimal.desdeTexto('1');
    const saldo = pendientes
      .map((f) =>
        Decimal.desdeTexto(f.total)
          .restar(Decimal.desdeTexto(f.pagos))
          .restar(Decimal.desdeTexto(f.notasCredito)),
      )
      .filter((s) => s.mayorQue(uno))
      .reduce((a, b) => a.sumar(b), Decimal.CERO);
    await this.transacciones.ejecutar(async (tx) => {
      await this.repositorio.bloquear(tx, id);
      const antes = await this.repositorio.ficha(tx, id, actor.entity);
      if (!antes) throw new NotFoundException({ error: 'El tercero no existe.' });
      const nuevo = dosDecimales(Decimal.desdeTexto(antes.cupoBase).restar(saldo));
      if (nuevo === dosDecimales(Decimal.desdeTexto(antes.cupoActual))) return;
      await this.repositorio.actualizarCupoActual(tx, id, nuevo);
      await this.repositorio.registrarCambios(tx, {
        idTercero: id,
        idEvento: null,
        idAutor: actor.id,
        ahora,
        cambios: [
          {
            campo: 'cupo_actual',
            etiqueta: 'Cupo actual (recalculado)',
            antes: antes.cupoActual,
            despues: nuevo,
          },
        ],
      });
    });
    return this.ficha(actor, id);
  }

  async eliminable(actor: UsuarioAutenticado, id: number): Promise<EliminableTercero> {
    await this.ficha(actor, id);
    const { tablas, sinRevisar } = await this.repositorio.registrosDe(id);
    const motivos = tablas.map((t) => NOMBRE_TABLA[t] ?? t);
    if (await this.repositorio.enEcommerce(this.repositorio.ejecutorLectura(), id)) {
      motivos.push(NOMBRE_TABLA.integrosecommerce_customer);
    }
    if (sinRevisar.length > 0) {
      motivos.push(`no se pudo revisar: ${sinRevisar.join(', ')} (intente de nuevo)`);
    }
    return { eliminable: motivos.length === 0, motivos: [...new Set(motivos)] };
  }

  async eliminar(actor: UsuarioAutenticado, id: number): Promise<void> {
    const { eliminable, motivos } = await this.eliminable(actor, id);
    if (!eliminable) {
      throw new ConflictException({
        error: `Tiene registros en: ${motivos.join(', ')}. Desactívelo (estado Cerrado) en su lugar.`,
      });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    const agenda = await this.agendaActiva();
    const nombre = await this.transacciones.ejecutar(async (tx) => {
      await this.repositorio.bloquear(tx, id);
      const antes = await this.repositorio.ficha(tx, id, actor.entity);
      if (!antes) throw new NotFoundException({ error: 'El tercero no existe.' });
      await this.repositorio.eliminar(tx, id);
      if (agenda.has('DELETE')) {
        await this.repositorio.registrarEvento(tx, {
          codigo: 'AC_COMPANY_DELETE',
          titulo: `Tercero ${antes.nombre} eliminado`,
          nota: `Tercero ${antes.nombre} (id ${id}, documento ${antes.documento ?? '-'}) eliminado desde la aplicación web.`,
          idTercero: null,
          idAutor: actor.id,
          ahora,
          entity: actor.entity,
        });
      }
      return antes.nombre;
    });
    this.avisarPos('delete', id, nombre);
  }

  // ── Reglas ───────────────────────────────────────────────────────────────────────────────

  /** Valida contra los catálogos y completa ciudad, departamento y código postal. */
  private async normalizar(
    actor: UsuarioAutenticado,
    entrada: EntradaTercero,
    antes: TerceroFicha | null,
  ): Promise<DatosTercero> {
    const ej = this.repositorio.ejecutorLectura();
    // Como Societe::setCategories en la ficha de Dolibarr: las de cliente solo se cambian si es
    // cliente (o potencial) y las de proveedor si es proveedor; si no, quedan como estaban.
    const previasCliente = antes?.idsCategoriasCliente ?? [];
    const previasProveedor = antes?.idsCategoriasProveedor ?? [];
    const d: DatosTercero = {
      ...entrada,
      idsCategoriasCliente:
        entrada.cliente > 0 && entrada.idsCategoriasCliente !== null
          ? entrada.idsCategoriasCliente
          : previasCliente,
      idsCategoriasProveedor:
        entrada.proveedor && entrada.idsCategoriasProveedor !== null
          ? entrada.idsCategoriasProveedor
          : previasProveedor,
    };
    if (
      d.tipoDocumento &&
      !(await this.repositorio.tiposDocumentoValidos(ej)).has(d.tipoDocumento)
    ) {
      throw new BadRequestException({ error: 'El tipo de identificación no existe.' });
    }
    if (d.tipoDocumento === 'NIT' && d.documento && !/^\d{1,15}$/.test(d.documento)) {
      throw new BadRequestException({
        error: 'El NIT debe tener solo números (sin el dígito de verificación).',
      });
    }
    if (!(await this.repositorio.existePais(ej, d.idPais))) {
      throw new BadRequestException({ error: 'El país no existe.' });
    }
    if (d.idPais === ID_COLOMBIA) {
      d.ciudadExtranjera = null;
      if (d.idCiudad !== null) {
        const ciudad = await this.repositorio.existeCiudad(ej, d.idCiudad);
        if (!ciudad) throw new BadRequestException({ error: 'La ciudad no existe.' });
        // En Colombia el código postal es el código DANE de la ciudad (lo usa la DIAN) y el
        // departamento es el de la ciudad.
        d.codigoPostal = ciudad.codigo;
        const deptos = await this.repositorio.departamentos(ID_COLOMBIA);
        const clave = claveDepartamento(ciudad.departamento);
        d.idDepartamento = deptos.find((x) => claveDepartamento(x.texto) === clave)?.id ?? null;
      }
    } else {
      d.idCiudad = null;
    }
    if (d.idDepartamento !== null && !(d.idPais === ID_COLOMBIA && d.idCiudad !== null)) {
      const deptos = await this.repositorio.departamentos(d.idPais);
      if (!deptos.some((x) => x.id === d.idDepartamento)) {
        throw new BadRequestException({ error: 'El departamento no es de ese país.' });
      }
    }
    const catalogo = async (
      tabla: 'c_typent' | 'c_effectif' | 'c_clasificacion_tributaria' | 'retenciones_conf',
      id: number | null,
      error: string,
    ) => {
      if (id !== null && !(await this.repositorio.existentes(ej, tabla, [id])).has(id)) {
        throw new BadRequestException({ error });
      }
    };
    await catalogo('c_typent', d.idTipoTercero, 'El tipo de tercero no existe.');
    await catalogo('c_effectif', d.idEmpleados, 'El rango de empleados no existe.');
    await catalogo(
      'c_clasificacion_tributaria',
      d.idClasificacionTributaria,
      'La clasificación tributaria no existe.',
    );
    await catalogo('retenciones_conf', d.idRetencionIva, 'La retención de IVA no existe.');
    if (d.ciiu.length > 0) {
      const validos = await this.repositorio.ciiuValidos(ej, d.ciiu);
      const malo = d.ciiu.find((c) => !validos.has(c));
      if (malo) throw new BadRequestException({ error: `El código CIIU ${malo} no existe.` });
    }
    if (
      d.idsCategoriasCliente.join(',') !== previasCliente.join(',') ||
      d.idsCategoriasProveedor.join(',') !== previasProveedor.join(',')
    ) {
      const existentes = await this.repositorio.categorias(actor.entity);
      const de = (tipo: number) =>
        new Set(existentes.filter((c) => c.tipo === tipo).map((c) => c.id));
      const cliente = de(2);
      const proveedor = de(1);
      if (d.idsCategoriasCliente.some((c) => !cliente.has(c))) {
        throw new BadRequestException({ error: 'Una categoría de cliente no existe.' });
      }
      if (d.idsCategoriasProveedor.some((c) => !proveedor.has(c))) {
        throw new BadRequestException({ error: 'Una categoría de proveedor no existe.' });
      }
    }
    if (d.idsComerciales.length > 0) {
      const activos = new Set((await this.directorio.activos(actor.entity)).map((u) => u.id));
      // Un comercial que ya estaba asignado se conserva aunque hoy esté inactivo.
      const previos = new Set(antes?.idsComerciales ?? []);
      if (d.idsComerciales.some((u) => !activos.has(u) && !previos.has(u))) {
        throw new BadRequestException({ error: 'Un comercial elegido no existe o está inactivo.' });
      }
    }
    return d;
  }

  /** Documento y códigos que no pueden repetirse. */
  private async validarUnicos(
    tx: LegacyEjecutor,
    d: DatosTercero,
    entity: number,
    antes: TerceroFicha | null,
  ): Promise<void> {
    const excepto = antes?.id ?? null;
    // Solo si el documento cambió: hay duplicados viejos que no deben impedir editar otros datos.
    if (d.documento && d.documento !== antes?.documento) {
      const [otro] = await this.repositorio.conDocumento(tx, d.documento, entity, excepto);
      if (otro) {
        throw new ConflictException({
          error: `Ya existe un tercero con el documento ${d.documento}: ${otro.nombre} (id ${otro.id}).`,
        });
      }
    }
    for (const [columna, valor, etiqueta] of [
      ['code_client', d.codigoCliente, 'cliente'],
      ['code_fournisseur', d.codigoProveedor, 'proveedor'],
    ] as const) {
      if (valor && (await this.repositorio.codigoEnUso(tx, columna, valor, entity, excepto))) {
        throw new ConflictException({ error: `El código de ${etiqueta} ${valor} ya está en uso.` });
      }
    }
  }

  /**
   * Códigos de cliente y proveedor (mod_codeclient_monkey): vacío y con la naturaleza → el
   * siguiente. Al crear, un tercero que no es cliente (o proveedor) queda sin ese código; al
   * editar se conserva el que tenía, como Dolibarr.
   */
  private async asignarCodigos(
    tx: LegacyEjecutor,
    d: DatosTercero,
    antes: TerceroFicha | null,
    entity: number,
  ): Promise<void> {
    const ahora = this.reloj.ahora();
    if (d.cliente > 0) {
      d.codigoCliente ??= siguienteCodigoTercero(
        PREFIJO_CLIENTE,
        await this.repositorio.maxConsecutivo(tx, 'code_client', PREFIJO_CLIENTE, entity),
        ahora,
      );
    } else {
      d.codigoCliente = antes ? (d.codigoCliente ?? antes.codigoCliente) : null;
    }
    if (d.proveedor) {
      d.codigoProveedor ??= siguienteCodigoTercero(
        PREFIJO_PROVEEDOR,
        await this.repositorio.maxConsecutivo(tx, 'code_fournisseur', PREFIJO_PROVEEDOR, entity),
        ahora,
      );
    } else {
      d.codigoProveedor = antes ? (d.codigoProveedor ?? antes.codigoProveedor) : null;
    }
  }

  private async guardarRelacionados(
    tx: LegacyEjecutor,
    id: number,
    d: DatosTercero,
    ahora: string,
    antes?: TerceroFicha,
  ): Promise<void> {
    await this.repositorio.guardarExtras(tx, id, d);
    await this.repositorio.guardarCiiu(tx, id, d.ciiu, ahora);
    if (!antes || antes.idsComerciales.join(',') !== d.idsComerciales.join(',')) {
      await this.repositorio.guardarComerciales(tx, id, d.idsComerciales);
    }
    if (!antes || antes.idsCategoriasCliente.join(',') !== d.idsCategoriasCliente.join(',')) {
      await this.repositorio.guardarCategorias(tx, id, 'cliente', d.idsCategoriasCliente);
    }
    if (!antes || antes.idsCategoriasProveedor.join(',') !== d.idsCategoriasProveedor.join(',')) {
      await this.repositorio.guardarCategorias(tx, id, 'proveedor', d.idsCategoriasProveedor);
    }
    // Trigger de integrosecommerce: marcado, o ya enviado antes (para dejar constancia).
    if (d.sincronizarEcommerce || (antes && (await this.repositorio.enEcommerce(tx, id)))) {
      await this.repositorio.marcarEcommerce(tx, id);
    }
  }

  /** MAIN_AGENDA_ACTIONAUTO_COMPANY_* activas. */
  private async agendaActiva(): Promise<Set<string>> {
    const nombres = ['CREATE', 'MODIFY', 'DELETE'].map(
      (a) => `MAIN_AGENDA_ACTIONAUTO_COMPANY_${a}`,
    );
    const valores = await this.constantes.valores([...nombres, 'MAIN_MODULE_AGENDA']);
    if (!valores.get('MAIN_MODULE_AGENDA')) return new Set();
    return new Set(
      nombres.filter((c) => (valores.get(c) ?? '') !== '').map((c) => c.split('_').at(-1) ?? ''),
    );
  }

  /** Valores legibles (nombres de catálogo, Sí/No) para el detalle de auditoría. */
  private async legible(actor: UsuarioAutenticado): Promise<Legible> {
    const c = await this.catalogos(actor);
    const mapa = <T extends { texto: string }>(l: T[], k: (x: T) => string | number) =>
      new Map(l.map((x) => [String(k(x)), x.texto]));
    const tablas: Partial<Record<keyof DatosTercero, Map<string, string>>> = {
      tipoDocumento: mapa(c.tiposDocumento, (x) => x.codigo),
      idPais: mapa(c.paises, (x) => x.id),
      idDepartamento: mapa(c.departamentos, (x) => x.id),
      idCiudad: mapa(c.ciudades, (x) => x.id),
      idTipoTercero: mapa(c.tiposTercero, (x) => x.id),
      idEmpleados: mapa(c.empleados, (x) => x.id),
      idRetencionIva: mapa(c.retencionesIva, (x) => x.id),
      idClasificacionTributaria: mapa(c.clasificacionesTributarias, (x) => x.id),
      idsComerciales: mapa(c.comerciales, (x) => x.id),
      idsCategoriasCliente: mapa(c.categoriasCliente, (x) => x.id),
      idsCategoriasProveedor: mapa(c.categoriasProveedor, (x) => x.id),
    };
    const cliente = ['No', 'Cliente', 'Cliente potencial', 'Cliente y potencial'];
    return (campo, valor) => {
      if (valor === null || valor === undefined) return '';
      if (campo === 'cliente') return cliente[Number(valor)] ?? '';
      if (campo === 'activo') return valor ? 'Abierto' : 'Cerrado';
      if (typeof valor === 'boolean') return valor ? 'Sí' : 'No';
      const tabla = tablas[campo];
      const unValor = (v: unknown) => {
        const k = typeof v === 'string' || typeof v === 'number' ? String(v) : JSON.stringify(v);
        return tabla?.get(k) ?? k;
      };
      return Array.isArray(valor) ? valor.map(unValor).join(', ') : unValor(valor);
    };
  }

  /** TerceroCambiado a los POS, después del commit (integrospos_wss_emit_tercero). */
  avisarPos(tipo: 'create' | 'modify' | 'delete', id: number, nombre: string): void {
    const textos = {
      create: 'Nuevo tercero registrado',
      modify: 'Tercero modificado',
      delete: 'Tercero eliminado',
    };
    this.avisos.avisar(async (): Promise<AvisoPos> => {
      const [tercero] = tipo === 'delete' ? [] : await this.clientes.listar({ byId: String(id) });
      return {
        evento: 'TerceroCambiado',
        tipo,
        entidad: 'tercero',
        datos: {
          type: tipo,
          mensaje: `${textos[tipo]}: <b>${escaparHtml(nombre)}</b>`,
          tercero: tercero ?? { rowid: id, nom: nombre },
        },
      };
    });
  }
}

/** Texto con exactamente dos decimales ('1500.00', '-20.50'). */
export function dosDecimales(x: Decimal): string {
  const [ent, dec = ''] = x.redondear(2).toString().split('.');
  return `${ent}.${dec.padEnd(2, '0')}`;
}

/** Cambios entre la ficha guardada y los datos nuevos, con valores legibles. */
export function diferencias(
  antes: TerceroFicha,
  d: DatosTercero,
  legible: Legible,
): Array<{ campo: string; etiqueta: string; antes: string; despues: string }> {
  const cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }> = [];
  for (const campo of Object.keys(ETIQUETAS_TERCERO) as Array<keyof DatosTercero>) {
    let a: unknown = antes[campo];
    let b: unknown = d[campo];
    if (campo === 'capital' || campo === 'cupoBase') {
      a = a === null ? null : dosDecimales(Decimal.desdeTexto(a as string));
      b = b === null ? null : dosDecimales(Decimal.desdeTexto(b as string));
    }
    const va = legible(campo, a);
    const vb = legible(campo, b);
    if (va.trim() !== vb.trim()) {
      cambios.push({ campo, etiqueta: ETIQUETAS_TERCERO[campo], antes: va, despues: vb });
    }
  }
  return cambios;
}

/** Ruta "Padre › Hija" de cada categoría, en orden de ruta. */
function rutasCategorias(
  lista: Array<{
    id: number;
    tipo: number;
    nombre: string;
    codigo: string | null;
    idPadre: number;
  }>,
): Array<CategoriaTercero & { tipo: number }> {
  const porId = new Map(lista.map((c) => [c.id, c]));
  return lista
    .map((c) => {
      const partes: string[] = [];
      const vistos = new Set<number>();
      for (let x: typeof c | undefined = c; x && !vistos.has(x.id); x = porId.get(x.idPadre)) {
        vistos.add(x.id);
        partes.unshift(x.nombre);
      }
      return { id: c.id, tipo: c.tipo, texto: partes.join(' › '), codigo: c.codigo };
    })
    .sort((a, b) => a.texto.localeCompare(b.texto, 'es'));
}
