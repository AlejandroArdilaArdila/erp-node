import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyEjecutor, PREFIJO_LEGADO } from '@erp/database';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);

type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);
const nOnulo = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
const si = (v: unknown) => n(v) === 1;

/** Opción de un catálogo para los select de la ficha. */
export interface OpcionTercero {
  id: number;
  texto: string;
}

/**
 * Campos que se escriben desde la ficha (crear y editar). Lo demás de llx_societe y de
 * llx_societe_extrafields (casa matriz, forma jurídica, condiciones de pago, autorización de
 * crédito, prospecto rápido…) no se toca.
 */
export interface DatosTercero {
  nombre: string;
  alias: string | null;
  /** llx_societe.siret: CC, NIT, CE… (llx_c_tipos_identificacion.tipo). */
  tipoDocumento: string | null;
  /** llx_societe.siren, sin DV. */
  documento: string | null;
  /** 0 ninguno, 1 cliente, 2 cliente potencial, 3 los dos. */
  cliente: 0 | 1 | 2 | 3;
  proveedor: boolean;
  codigoCliente: string | null;
  codigoProveedor: string | null;
  activo: boolean;
  direccion: string | null;
  idPais: number;
  idDepartamento: number | null;
  /** rowid de llx_c_ciudades_fe (Colombia); se guarda en `town`. */
  idCiudad: number | null;
  /** Código DANE de la ciudad (Colombia) o el que se escriba (exterior); se guarda en `zip`. */
  codigoPostal: string | null;
  /** Fuera de Colombia: nombre de la ciudad (extrafield ciudad_extranjera). */
  ciudadExtranjera: string | null;
  telefono: string | null;
  movil: string | null;
  fax: string | null;
  correo: string | null;
  web: string | null;
  /** Códigos CIIU; el primero también va en `ape`. */
  ciiu: string[];
  sujetoIva: boolean;
  idTipoTercero: number | null;
  idEmpleados: number | null;
  /** Texto decimal o null. */
  capital: string | null;
  /** llx_retenciones_conf (tipo 2) → extrafield fk_reteiva. */
  idRetencionIva: number | null;
  idsComerciales: number[];
  /** Categorías de cliente (llx_categorie_societe, tipo 2). */
  idsCategoriasCliente: number[];
  /** Categorías de proveedor (llx_categorie_fournisseur, tipo 1). */
  idsCategoriasProveedor: number[];
  // Extrafields
  idClasificacionTributaria: number | null;
  /** Texto decimal. */
  cupoBase: string;
  diasPlazoCupo: number;
  retefuente: boolean;
  reteica: boolean;
  reteiva: boolean;
  reteicaCiudadTercero: boolean;
  accionista: boolean;
  asociado: boolean;
  aplicaPuntos: boolean;
  aplicaFlete: boolean;
  venderSinCupo: boolean;
  venderConFacturasVencidas: boolean;
  porActualizar: boolean;
  sincronizarEcommerce: boolean;
}

/** Evento de la agenda del tercero (misma forma que los eventos de la ficha de usuario). */
export interface EventoTercero {
  id: number;
  fecha: string;
  fin: string | null;
  codigo: string | null;
  tipo: string | null;
  titulo: string;
  nota: string | null;
  porcentaje: number;
  autor: string | null;
  asignado: string | null;
  /** Contacto del evento, si tiene. */
  tercero: string | null;
}

/** Ficha completa: lo que se edita más lo que solo se muestra. */
export interface TerceroFicha extends DatosTercero {
  id: number;
  pais: string | null;
  codigoPais: string | null;
  departamento: string | null;
  ciudad: string | null;
  /** Texto decimal (se recalcula con su acción; no se edita a mano). */
  cupoActual: string;
  /** 'Y-m-d H:i:s', hora local. */
  creado: string | null;
  modificado: string | null;
  idCreadoPor: number | null;
  /** Lo completa el servicio con el directorio de usuarios. */
  creadoPor: string | null;
}

/** Campo de la ficha → etiqueta (para el detalle de la auditoría). */
export const ETIQUETAS_TERCERO: Record<keyof DatosTercero, string> = {
  nombre: 'Nombre',
  alias: 'Alias',
  tipoDocumento: 'Tipo de identificación',
  documento: 'Número de identificación',
  cliente: 'Cliente / potencial',
  proveedor: 'Proveedor',
  codigoCliente: 'Código cliente',
  codigoProveedor: 'Código proveedor',
  activo: 'Estado',
  direccion: 'Dirección',
  idPais: 'País',
  idDepartamento: 'Departamento',
  idCiudad: 'Ciudad',
  codigoPostal: 'Código postal',
  ciudadExtranjera: 'Ciudad extranjera',
  telefono: 'Teléfono',
  movil: 'Móvil',
  fax: 'Fax',
  correo: 'Correo',
  web: 'Web',
  ciiu: 'CIIU',
  sujetoIva: 'Sujeto a IVA',
  idTipoTercero: 'Tipo de tercero',
  idEmpleados: 'Empleados',
  capital: 'Capital',
  idRetencionIva: 'Retención IVA',
  idsComerciales: 'Comerciales',
  idsCategoriasCliente: 'Categorías de cliente',
  idsCategoriasProveedor: 'Categorías de proveedor',
  idClasificacionTributaria: 'Clasificación tributaria',
  cupoBase: 'Cupo base',
  diasPlazoCupo: 'Días plazo cupo',
  retefuente: 'Aplica retefuente',
  reteica: 'Aplica reteICA',
  reteiva: 'Aplica reteIVA',
  reteicaCiudadTercero: 'ReteICA con tarifa de la ciudad del tercero',
  accionista: 'Accionista',
  asociado: 'Asociado',
  aplicaPuntos: 'Aplica puntos',
  aplicaFlete: 'Aplica flete',
  venderSinCupo: 'Vender sin cupo disponible',
  venderConFacturasVencidas: 'Vender con facturas vencidas',
  porActualizar: 'Por actualizar',
  sincronizarEcommerce: 'Sincronizar a e-commerce',
};

/**
 * Tablas con datos PROPIOS del tercero, que se borran con él (como Societe::delete): campos
 * adicionales, CIIU, comerciales, categorías y su agenda. Cualquier otra fila que apunte al
 * tercero (facturas, tickets, contactos, precios, promociones…) impide eliminarlo.
 */
export const TABLAS_PROPIAS_TERCERO = [
  'societe_ciiu',
  'societe_commerciaux',
  'categorie_societe',
  'categorie_fournisseur',
  'actioncomm',
] as const;

/** Nombres de columna que apuntan a un tercero en Dolibarr y en los módulos propios. */
const COLUMNAS_TERCERO = [
  'fk_soc',
  'fk_societe',
  'fk_client',
  'fk_cliente',
  'fk_tercero',
  'fk_tercero_fijo',
  'fk_proveedor',
  'fk_soc_destino',
  'fk_soc_cliente',
];

/** Columnas con esos nombres que NO apuntan a un tercero. */
const NO_SON_TERCERO: Record<string, string[]> = {
  // fk_soc de las terminales del POS guarda el id del USUARIO cajero.
  pos_cash: ['fk_soc'],
};

/** Tiempo máximo por consulta de referencias: en tablas grandes sin índice no puede trabar la base. */
const MS_POR_CONSULTA = 5000;
const EN_PARALELO = 6;
const VIGENCIA_MS = 10 * 60_000;

/** Acceso a llx_societe y sus tablas para la ficha de terceros de la aplicación web. */
@Injectable()
export class FichaTerceroRepositorio {
  private cacheColumnas: { hasta: number; columnas: Map<string, string[]> } | null = null;

  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  ejecutorLectura(): LegacyEjecutor {
    return this.db;
  }

  private async filas(ej: LegacyEjecutor, consulta: SQL): Promise<Fila[]> {
    const [r] = await ej.execute(consulta);
    return r as unknown as Fila[];
  }

  // ── Lectura ──────────────────────────────────────────────────────────────────────────────

  async ficha(ej: LegacyEjecutor, id: number, entity: number): Promise<TerceroFicha | null> {
    const [f] = await this.filas(
      ej,
      sql`SELECT s.rowid AS id, s.nom, s.name_alias, s.siret, s.siren, s.client, s.fournisseur,
                 s.code_client, s.code_fournisseur, s.status, s.address, s.fk_pays, s.fk_departement,
                 s.town, s.zip, s.phone, s.phone_mobile, s.fax, s.email, s.url, s.ape, s.tva_assuj,
                 s.fk_typent, s.fk_effectif, CAST(s.capital AS DECIMAL(24,2)) AS capital,
                 DATE_FORMAT(s.datec, '%Y-%m-%d %H:%i:%s') AS creado,
                 DATE_FORMAT(s.tms, '%Y-%m-%d %H:%i:%s') AS modificado,
                 s.fk_user_creat AS idCreadoPor,
                 p.label AS pais, p.code AS codigoPais, d.nom AS departamento,
                 cf.ciudad, cf.depto AS deptoCiudad,
                 se.fk_reteiva, se.clasificacion_tributaria,
                 CAST(se.cupo_base AS DECIMAL(24,2)) AS cupo_base,
                 CAST(se.cupo_actual AS DECIMAL(24,2)) AS cupo_actual,
                 se.dias_plazo_cupo, se.retefuente, se.reteica, se.reteiva, se.reteica_ciudad_tercero,
                 se.accionista, se.asociado, se.aplica_puntos, se.aplica_flete, se.vender_sin_cupon,
                 se.vender_con_facturas_vencidas, se.por_actualizar, se.sync_ecommerce,
                 se.ciudad_extranjera, se.rowid AS conExtras
          FROM ${t('societe')} s
          LEFT JOIN ${t('societe_extrafields')} se ON se.fk_object = s.rowid
          LEFT JOIN ${t('c_country')} p ON p.rowid = s.fk_pays
          LEFT JOIN ${t('c_departements')} d ON d.rowid = s.fk_departement
          LEFT JOIN ${t('c_ciudades_fe')} cf ON s.fk_pays = 70 AND s.town REGEXP '^[0-9]+$'
                                             AND cf.rowid = CAST(s.town AS UNSIGNED)
          WHERE s.rowid = ${id} AND s.entity IN (0, ${entity})`,
    );
    if (!f) return null;
    const ciiu = await this.filas(
      ej,
      sql`SELECT codigo FROM ${t('societe_ciiu')} WHERE fk_soc = ${id} ORDER BY rowid`,
    );
    const comerciales = await this.filas(
      ej,
      sql`SELECT fk_user FROM ${t('societe_commerciaux')} WHERE fk_soc = ${id} ORDER BY fk_user`,
    );
    const [catCliente, catProveedor] = await Promise.all([
      this.filas(
        ej,
        sql`SELECT fk_categorie FROM ${t('categorie_societe')} WHERE fk_soc = ${id}
            ORDER BY fk_categorie`,
      ),
      this.filas(
        ej,
        sql`SELECT fk_categorie FROM ${t('categorie_fournisseur')} WHERE fk_soc = ${id}
            ORDER BY fk_categorie`,
      ),
    ]);
    const extras = f.conExtras !== null && f.conExtras !== undefined;
    const esColombia = n(f.fk_pays) === 70;
    const codigos = ciiu.map((c) => String(c.codigo));
    const ape = texto(f.ape);
    return {
      id: n(f.id),
      nombre: texto(f.nom) ?? '',
      alias: texto(f.name_alias),
      tipoDocumento: texto(f.siret),
      documento: texto(f.siren),
      cliente: Math.min(Math.max(n(f.client), 0), 3) as 0 | 1 | 2 | 3,
      proveedor: si(f.fournisseur),
      codigoCliente: texto(f.code_client),
      codigoProveedor: texto(f.code_fournisseur),
      activo: si(f.status),
      direccion: texto(f.address),
      idPais: n(f.fk_pays),
      pais: texto(f.pais),
      codigoPais: texto(f.codigoPais),
      idDepartamento: nOnulo(f.fk_departement) || null,
      departamento: texto(f.departamento),
      idCiudad: esColombia && texto(f.ciudad) ? Number(f.town) : null,
      ciudad: esColombia ? texto(f.ciudad) : texto(f.ciudad_extranjera),
      codigoPostal: texto(f.zip),
      ciudadExtranjera: esColombia ? null : texto(f.ciudad_extranjera),
      telefono: texto(f.phone),
      movil: texto(f.phone_mobile),
      fax: texto(f.fax),
      correo: texto(f.email),
      web: texto(f.url),
      // Sin filas en llx_societe_ciiu se muestra `ape` (terceros anteriores a la lista de CIIU).
      ciiu: codigos.length > 0 ? codigos : ape ? [ape] : [],
      sujetoIva: si(f.tva_assuj),
      idTipoTercero: nOnulo(f.fk_typent) || null,
      idEmpleados: nOnulo(f.fk_effectif) || null,
      capital: texto(f.capital),
      idRetencionIva: nOnulo(f.fk_reteiva) || null,
      idsComerciales: comerciales.map((c) => n(c.fk_user)),
      idsCategoriasCliente: catCliente.map((c) => n(c.fk_categorie)),
      idsCategoriasProveedor: catProveedor.map((c) => n(c.fk_categorie)),
      idClasificacionTributaria: nOnulo(f.clasificacion_tributaria) || null,
      cupoBase: texto(f.cupo_base) ?? '0.00',
      cupoActual: texto(f.cupo_actual) ?? '0.00',
      diasPlazoCupo: n(f.dias_plazo_cupo),
      // Sin fila de extrafields valen los valores por defecto de Dolibarr.
      retefuente: extras ? si(f.retefuente) : true,
      reteica: extras ? si(f.reteica) : true,
      reteiva: extras ? si(f.reteiva) : true,
      reteicaCiudadTercero: si(f.reteica_ciudad_tercero),
      accionista: si(f.accionista),
      asociado: si(f.asociado),
      aplicaPuntos: si(f.aplica_puntos),
      aplicaFlete: si(f.aplica_flete),
      venderSinCupo: si(f.vender_sin_cupon),
      venderConFacturasVencidas: si(f.vender_con_facturas_vencidas),
      porActualizar: si(f.por_actualizar),
      sincronizarEcommerce: si(f.sync_ecommerce),
      creado: texto(f.creado),
      modificado: texto(f.modificado),
      idCreadoPor: nOnulo(f.idCreadoPor) || null,
      creadoPor: null,
    };
  }

  /** Bloquea la fila del tercero hasta el fin de la transacción. */
  async bloquear(ej: LegacyEjecutor, id: number): Promise<void> {
    await ej.execute(sql`SELECT rowid FROM ${t('societe')} WHERE rowid = ${id} FOR UPDATE`);
  }

  /** Otro tercero con ese código de cliente o de proveedor (índices únicos con entity). */
  async codigoEnUso(
    ej: LegacyEjecutor,
    columna: 'code_client' | 'code_fournisseur',
    codigo: string,
    entity: number,
    excepto: number | null,
  ): Promise<boolean> {
    const [f] = await this.filas(
      ej,
      sql`SELECT 1 AS hay FROM ${t('societe')} WHERE ${sql.raw(columna)} = ${codigo}
          AND entity = ${entity} ${excepto ? sql`AND rowid <> ${excepto}` : sql``} LIMIT 1`,
    );
    return Boolean(f);
  }

  /** Mayor consecutivo de los códigos `<prefijo>yymm-NNNNN` (mod_codeclient_monkey). */
  async maxConsecutivo(
    ej: LegacyEjecutor,
    columna: 'code_client' | 'code_fournisseur',
    prefijo: string,
    entity: number,
  ): Promise<number> {
    const desde = prefijo.length + 6;
    const [f] = await this.filas(
      ej,
      sql`SELECT MAX(CAST(SUBSTRING(${sql.raw(columna)} FROM ${desde}) AS SIGNED)) AS max
          FROM ${t('societe')} WHERE ${sql.raw(columna)} LIKE ${`${prefijo}____-%`}
          AND entity IN (0, ${entity})`,
    );
    return n(f?.max);
  }

  /** Terceros con el mismo documento (para avisar de duplicados). */
  async conDocumento(
    ej: LegacyEjecutor,
    documento: string,
    entity: number,
    excepto: number | null,
  ): Promise<Array<{ id: number; nombre: string }>> {
    const filas = await this.filas(
      ej,
      sql`SELECT rowid AS id, nom FROM ${t('societe')}
          WHERE entity IN (0, ${entity}) AND siren = ${documento}
          ${excepto ? sql`AND rowid <> ${excepto}` : sql``} ORDER BY rowid LIMIT 5`,
    );
    return filas.map((f) => ({ id: n(f.id), nombre: texto(f.nom) ?? '' }));
  }

  // ── Escritura ────────────────────────────────────────────────────────────────────────────

  /** Columnas de llx_societe que escribe la ficha. */
  private columnas(d: DatosTercero, idAutor: number): SQL {
    return sql`nom = ${d.nombre}, name_alias = ${d.alias}, siret = ${d.tipoDocumento},
      siren = ${d.documento}, client = ${d.cliente}, fournisseur = ${d.proveedor ? 1 : 0},
      code_client = ${d.codigoCliente}, code_fournisseur = ${d.codigoProveedor},
      status = ${d.activo ? 1 : 0}, address = ${d.direccion}, fk_pays = ${d.idPais},
      fk_departement = ${d.idDepartamento ?? 0},
      town = ${d.idCiudad === null ? null : String(d.idCiudad)}, zip = ${d.codigoPostal},
      phone = ${d.telefono}, phone_mobile = ${d.movil}, fax = ${d.fax}, email = ${d.correo},
      url = ${d.web}, ape = ${d.ciiu[0] ?? null}, tva_assuj = ${d.sujetoIva ? 1 : 0},
      fk_typent = ${d.idTipoTercero}, fk_effectif = ${d.idEmpleados ?? 0},
      capital = ${d.capital}, fk_user_modif = ${idAutor}`;
  }

  async crear(
    tx: LegacyEjecutor,
    d: DatosTercero,
    entity: number,
    idAutor: number,
    ahora: string,
  ): Promise<number> {
    const [r] = await tx.execute(
      sql`INSERT INTO ${t('societe')} SET ${this.columnas(d, idAutor)}, entity = ${entity},
          datec = ${ahora}, fk_user_creat = ${idAutor}, fk_stcomm = 0`,
    );
    return (r as unknown as { insertId: number }).insertId;
  }

  async actualizar(tx: LegacyEjecutor, id: number, d: DatosTercero, idAutor: number) {
    await tx.execute(
      sql`UPDATE ${t('societe')} SET ${this.columnas(d, idAutor)} WHERE rowid = ${id}`,
    );
  }

  /**
   * Campos adicionales de la ficha. Solo se escriben estas columnas: las demás (autorización de
   * crédito, departamento POS, prospecto rápido, cupo actual) se conservan.
   */
  async guardarExtras(tx: LegacyEjecutor, id: number, d: DatosTercero): Promise<void> {
    const valores = sql`clasificacion_tributaria = ${
      d.idClasificacionTributaria === null ? null : String(d.idClasificacionTributaria)
    }, fk_reteiva = ${d.idRetencionIva}, cupo_base = ${d.cupoBase},
      dias_plazo_cupo = ${d.diasPlazoCupo}, retefuente = ${d.retefuente ? 1 : 0},
      reteica = ${d.reteica ? 1 : 0}, reteiva = ${d.reteiva ? 1 : 0},
      reteica_ciudad_tercero = ${d.reteicaCiudadTercero ? 1 : 0},
      accionista = ${d.accionista ? 1 : 0}, asociado = ${d.asociado ? 1 : 0},
      aplica_puntos = ${d.aplicaPuntos ? 1 : 0}, aplica_flete = ${d.aplicaFlete ? 1 : 0},
      vender_sin_cupon = ${d.venderSinCupo ? 1 : 0},
      vender_con_facturas_vencidas = ${d.venderConFacturasVencidas ? 1 : 0},
      por_actualizar = ${d.porActualizar ? 1 : 0}, sync_ecommerce = ${d.sincronizarEcommerce ? 1 : 0},
      ciudad_extranjera = ${d.ciudadExtranjera}`;
    await tx.execute(
      sql`INSERT INTO ${t('societe_extrafields')} SET fk_object = ${id}, ${valores}
          ON DUPLICATE KEY UPDATE ${valores}`,
    );
  }

  /** Reemplaza los CIIU (llx_societe_ciiu, único por fk_soc + código). */
  async guardarCiiu(tx: LegacyEjecutor, id: number, codigos: string[], ahora: string) {
    await tx.execute(
      codigos.length === 0
        ? sql`DELETE FROM ${t('societe_ciiu')} WHERE fk_soc = ${id}`
        : sql`DELETE FROM ${t('societe_ciiu')} WHERE fk_soc = ${id} AND codigo NOT IN (${sql.join(
            codigos.map((c) => sql`${c}`),
            sql`, `,
          )})`,
    );
    for (const c of codigos) {
      await tx.execute(
        sql`INSERT IGNORE INTO ${t('societe_ciiu')} (fk_soc, codigo, datec) VALUES (${id}, ${c}, ${ahora})`,
      );
    }
  }

  /** Reemplaza los comerciales asignados (llx_societe_commerciaux). */
  async guardarComerciales(tx: LegacyEjecutor, id: number, ids: number[]) {
    await tx.execute(sql`DELETE FROM ${t('societe_commerciaux')} WHERE fk_soc = ${id}`);
    for (const u of ids) {
      await tx.execute(
        sql`INSERT INTO ${t('societe_commerciaux')} (fk_soc, fk_user) VALUES (${id}, ${u})`,
      );
    }
  }

  /**
   * Reemplaza las categorías de cliente o de proveedor del tercero (Societe::setCategories de
   * Dolibarr: categorie_societe o categorie_fournisseur).
   */
  async guardarCategorias(
    tx: LegacyEjecutor,
    id: number,
    cual: 'cliente' | 'proveedor',
    ids: number[],
  ) {
    const tabla = t(cual === 'cliente' ? 'categorie_societe' : 'categorie_fournisseur');
    await tx.execute(sql`DELETE FROM ${tabla} WHERE fk_soc = ${id}`);
    for (const c of ids) {
      await tx.execute(sql`INSERT INTO ${tabla} (fk_categorie, fk_soc) VALUES (${c}, ${id})`);
    }
  }

  /**
   * Categorías de clientes (tipo 2) y de proveedores (tipo 1) de la empresa, con su código rápido.
   */
  async categorias(
    entity: number,
  ): Promise<
    Array<{ id: number; tipo: number; nombre: string; codigo: string | null; idPadre: number }>
  > {
    const r = await this.filas(
      this.db,
      sql`SELECT rowid, type, label, codigo, fk_parent FROM ${t('categorie')}
          WHERE type IN (1, 2) AND entity IN (0, ${entity}) ORDER BY label`,
    );
    return r.map((f) => ({
      id: n(f.rowid),
      tipo: n(f.type),
      nombre: texto(f.label) ?? '',
      codigo: texto(f.codigo),
      idPadre: n(f.fk_parent),
    }));
  }

  async actualizarCupoActual(tx: LegacyEjecutor, id: number, cupo: string) {
    await tx.execute(
      sql`INSERT INTO ${t('societe_extrafields')} SET fk_object = ${id}, cupo_actual = ${cupo}
          ON DUPLICATE KEY UPDATE cupo_actual = ${cupo}`,
    );
  }

  /** ¿Está (o estuvo) en la tienda en línea? (llx_integrosecommerce_customer) */
  async enEcommerce(ej: LegacyEjecutor, id: number): Promise<boolean> {
    const [f] = await this.filas(
      ej,
      sql`SELECT 1 AS hay FROM ${t('integrosecommerce_customer')}
          WHERE element = 'societe' AND fk_object = ${id} LIMIT 1`,
    );
    return Boolean(f);
  }

  /**
   * Cola de la tienda en línea (integrosecommerce_mark_customer): la tarea programada del módulo
   * lo envía. La hora va en UTC porque así la escribe y compara ese módulo.
   */
  async marcarEcommerce(tx: LegacyEjecutor, id: number): Promise<void> {
    await tx.execute(
      sql`INSERT INTO ${t('integrosecommerce_customer')} (element, fk_object, pending, date_change)
          VALUES ('societe', ${id}, 1, UTC_TIMESTAMP())
          ON DUPLICATE KEY UPDATE pending = 1, date_change = UTC_TIMESTAMP(), error_type = NULL`,
    );
  }

  /** Evento de agenda del tercero (AC_COMPANY_*), como el trigger de la agenda de Dolibarr. */
  async registrarEvento(
    tx: LegacyEjecutor,
    e: {
      codigo: string;
      titulo: string;
      nota: string;
      idTercero: number | null;
      idAutor: number;
      ahora: string;
      entity: number;
    },
  ): Promise<number | null> {
    const [tipo] = await this.filas(
      tx,
      sql`SELECT id FROM ${t('c_actioncomm')} WHERE code = 'AC_OTH_AUTO' LIMIT 1`,
    );
    if (!tipo) return null;
    const [r] = await tx.execute(sql`
      INSERT INTO ${t('actioncomm')} (ref, datec, datep, datep2, durationp, fk_action, code, note,
        fk_user_author, fk_user_action, label, percent, priority, fulldayevent, location,
        transparency, fk_soc, fk_element, elementtype, entity, status)
      VALUES ('(PROV)', ${e.ahora}, ${e.ahora}, ${e.ahora}, 0, ${n(tipo.id)}, ${e.codigo},
        ${e.nota}, ${e.idAutor}, ${e.idAutor}, ${e.titulo.slice(0, 255)}, -1, 0, 0, '', 0,
        ${e.idTercero}, ${e.idTercero}, 'societe', ${e.entity}, 0)`);
    const idEvento = (r as unknown as { insertId: number }).insertId;
    await tx.execute(
      sql`UPDATE ${t('actioncomm')} SET ref = ${String(idEvento)} WHERE id = ${idEvento}`,
    );
    await tx.execute(sql`
      INSERT INTO ${t('actioncomm_resources')} (fk_actioncomm, element_type, fk_element, mandatory,
        transparency, answer_status)
      VALUES (${idEvento}, 'user', ${e.idAutor}, 0, 0, 0)`);
    return idEvento;
  }

  /** Detalle de cambios del módulo de auditoría de integros (pestaña "tercero"). */
  async registrarCambios(
    tx: LegacyEjecutor,
    a: {
      idTercero: number;
      idEvento: number | null;
      idAutor: number;
      ahora: string;
      cambios: Array<{ campo: string; etiqueta: string; antes: string; despues: string }>;
      /** Página equivalente de Dolibarr (pestaña); por defecto la ficha. */
      card?: string;
    },
  ): Promise<void> {
    await tx.execute(sql`
      INSERT INTO ${t('integros_auditoria_cambios')} (modulo, card, elementtype, fk_element,
        fk_actioncomm, fk_user, datec, cambios)
      VALUES ('terceros', ${a.card ?? '/societe/card.php'}, 'societe', ${a.idTercero}, ${a.idEvento},
        ${a.idAutor}, ${a.ahora}, ${JSON.stringify(a.cambios)})`);
  }

  /** Borra el tercero y sus datos propios (se llama solo si no tiene registros). */
  async eliminar(tx: LegacyEjecutor, id: number): Promise<void> {
    const eventos = sql`SELECT id FROM ${t('actioncomm')} WHERE fk_soc = ${id}`;
    await tx.execute(
      sql`DELETE FROM ${t('actioncomm_resources')} WHERE fk_actioncomm IN (SELECT id FROM (${eventos}) e)`,
    );
    await tx.execute(
      sql`DELETE FROM ${t('actioncomm_extrafields')} WHERE fk_object IN (SELECT id FROM (${eventos}) e)`,
    );
    for (const tabla of TABLAS_PROPIAS_TERCERO) {
      await tx.execute(sql`DELETE FROM ${t(tabla)} WHERE fk_soc = ${id}`);
    }
    await tx.execute(sql`DELETE FROM ${t('societe_extrafields')} WHERE fk_object = ${id}`);
    await tx.execute(sql`DELETE FROM ${t('societe')} WHERE rowid = ${id}`);
  }

  // ── Notas y eventos (pestañas) ───────────────────────────────────────────────────────────

  async notas(
    ej: LegacyEjecutor,
    id: number,
  ): Promise<{ publica: string | null; privada: string | null }> {
    const [f] = await this.filas(
      ej,
      sql`SELECT note_public, note_private FROM ${t('societe')} WHERE rowid = ${id}`,
    );
    return { publica: texto(f?.note_public), privada: texto(f?.note_private) };
  }

  async guardarNotas(
    tx: LegacyEjecutor,
    id: number,
    notas: { publica: string | null; privada: string | null },
    idAutor: number,
  ): Promise<void> {
    await tx.execute(
      sql`UPDATE ${t('societe')} SET note_public = ${notas.publica}, note_private = ${notas.privada},
            fk_user_modif = ${idAutor}
          WHERE rowid = ${id}`,
    );
  }

  /**
   * Eventos de la agenda del tercero (llx_actioncomm.fk_soc), del más nuevo al más viejo.
   * `soloDe` = id de usuario: solo los que creó, tiene asignados o en los que participa (sin el
   * permiso de ver toda la agenda).
   */
  async eventos(
    id: number,
    soloDe: number | null,
    desde: number,
    cantidad: number,
  ): Promise<{ eventos: EventoTercero[]; total: number }> {
    const propio =
      soloDe === null
        ? sql``
        : sql`AND (a.fk_user_author = ${soloDe} OR a.fk_user_action = ${soloDe} OR EXISTS (
              SELECT 1 FROM ${t('actioncomm_resources')} r
              WHERE r.fk_actioncomm = a.id AND r.element_type = 'user' AND r.fk_element = ${soloDe}))`;
    const nombre = (alias: string) =>
      sql.raw(
        `COALESCE(NULLIF(TRIM(CONCAT_WS(' ', ${alias}.firstname, ${alias}.lastname)), ''), ${alias}.login)`,
      );
    const [conteo, filas] = await Promise.all([
      this.filas(
        this.db,
        sql`SELECT COUNT(*) AS total FROM ${t('actioncomm')} a WHERE a.fk_soc = ${id} ${propio}`,
      ),
      this.filas(
        this.db,
        sql`SELECT a.id, DATE_FORMAT(a.datep, '%Y-%m-%d %H:%i:%s') AS fecha,
                   DATE_FORMAT(a.datep2, '%Y-%m-%d %H:%i:%s') AS fin, a.code AS codigo,
                   c.libelle AS tipo, a.label AS titulo, a.note AS nota, a.percent AS porcentaje,
                   ${nombre('ua')} AS autor, ${nombre('ub')} AS asignado,
                   TRIM(CONCAT_WS(' ', sp.firstname, sp.lastname)) AS contacto
            FROM ${t('actioncomm')} a
            LEFT JOIN ${t('c_actioncomm')} c ON c.id = a.fk_action
            LEFT JOIN ${t('user')} ua ON ua.rowid = a.fk_user_author
            LEFT JOIN ${t('user')} ub ON ub.rowid = a.fk_user_action
            LEFT JOIN ${t('socpeople')} sp ON sp.rowid = a.fk_contact
            WHERE a.fk_soc = ${id} ${propio}
            ORDER BY a.datep DESC, a.id DESC
            LIMIT ${cantidad} OFFSET ${desde}`,
      ),
    ]);
    return {
      total: n(conteo[0]?.total),
      eventos: filas.map((f) => ({
        id: n(f.id),
        fecha: texto(f.fecha) ?? '',
        fin: texto(f.fin),
        codigo: texto(f.codigo),
        tipo: texto(f.tipo),
        titulo: texto(f.titulo) ?? '',
        nota: texto(f.nota),
        porcentaje: n(f.porcentaje),
        autor: texto(f.autor),
        asignado: texto(f.asignado),
        // La pestaña de usuarios muestra aquí el tercero; en la del tercero, el contacto.
        tercero: texto(f.contacto),
      })),
    };
  }

  // ── Referencias (para eliminar) ──────────────────────────────────────────────────────────

  /** tabla (sin prefijo) → columnas que apuntan a un tercero, sin las tablas propias. */
  private async columnasReferencia(): Promise<Map<string, string[]>> {
    if (this.cacheColumnas && this.cacheColumnas.hasta > Date.now()) {
      return this.cacheColumnas.columnas;
    }
    const filas = await this.filas(
      this.db,
      sql`SELECT table_name AS tabla, column_name AS columna
          FROM information_schema.columns
          WHERE table_schema = DATABASE()
            AND table_name LIKE ${`${PREFIJO_LEGADO.replace(/_/g, '\\_')}%`}
            AND data_type IN ('int', 'bigint', 'smallint', 'mediumint')
            AND column_name IN (${sql.join(
              COLUMNAS_TERCERO.map((c) => sql`${c}`),
              sql`, `,
            )})
          ORDER BY table_name, column_name`,
    );
    const propias = new Set<string>(TABLAS_PROPIAS_TERCERO);
    const columnas = new Map<string, string[]>();
    for (const f of filas) {
      const tabla = String(f.tabla).slice(PREFIJO_LEGADO.length);
      if (propias.has(tabla) || NO_SON_TERCERO[tabla]?.includes(String(f.columna))) continue;
      columnas.set(tabla, [...(columnas.get(tabla) ?? []), String(f.columna)]);
    }
    // Filiales: llx_societe.parent.
    columnas.set('societe', ['parent']);
    this.cacheColumnas = { hasta: Date.now() + VIGENCIA_MS, columnas };
    return columnas;
  }

  /** Tablas con algún registro que apunte al tercero, y las que no se alcanzaron a revisar. */
  async registrosDe(id: number): Promise<{ tablas: string[]; sinRevisar: string[] }> {
    const pendientes = [...(await this.columnasReferencia()).entries()];
    const tablas: string[] = [];
    const sinRevisar: string[] = [];
    const revisar = async ([tabla, cols]: [string, string[]]) => {
      const condicion = sql.join(
        cols.map((c) => sql`${sql.raw(`\`${c}\``)} = ${id}`),
        sql` OR `,
      );
      try {
        const [f] = await this.filas(
          this.db,
          sql`SELECT /*+ MAX_EXECUTION_TIME(${sql.raw(String(MS_POR_CONSULTA))}) */
                EXISTS(SELECT 1 FROM ${sql.raw(`\`${PREFIJO_LEGADO}${tabla}\``)}
                       WHERE (${condicion})) AS hay`,
        );
        if (n(f?.hay) === 1) tablas.push(tabla);
      } catch {
        sinRevisar.push(tabla);
      }
    };
    await Promise.all(
      Array.from({ length: EN_PARALELO }, async () => {
        for (let p = pendientes.shift(); p; p = pendientes.shift()) await revisar(p);
      }),
    );
    return { tablas: tablas.sort(), sinRevisar: sinRevisar.sort() };
  }

  // ── Catálogos ────────────────────────────────────────────────────────────────────────────

  async catalogos(entity: number) {
    const [
      tiposDocumento,
      paises,
      tiposTercero,
      empleados,
      clasificaciones,
      retencionesIva,
      ciiu,
      ciudades,
    ] = await Promise.all([
      this.filas(
        this.db,
        sql`SELECT tipo, label FROM ${t('c_tipos_identificacion')}
            WHERE active = 1 OR active IS NULL ORDER BY rowid`,
      ),
      this.filas(
        this.db,
        sql`SELECT rowid AS id, code, label FROM ${t('c_country')} WHERE active = 1 ORDER BY label`,
      ),
      this.filas(
        this.db,
        sql`SELECT id, code, libelle FROM ${t('c_typent')}
            WHERE active = 1 AND (fk_country IS NULL OR fk_country = 70) ORDER BY id`,
      ),
      this.filas(
        this.db,
        sql`SELECT id, libelle FROM ${t('c_effectif')} WHERE active = 1 AND id > 0 ORDER BY id`,
      ),
      this.filas(
        this.db,
        sql`SELECT rowid AS id, label FROM ${t('c_clasificacion_tributaria')}
            WHERE active = 1 OR active IS NULL ORDER BY label`,
      ),
      this.filas(
        this.db,
        sql`SELECT rowid AS id, concepto FROM ${t('retenciones_conf')} WHERE tipo = 2 ORDER BY rowid`,
      ),
      this.filas(
        this.db,
        sql`SELECT codigo, descripcion FROM ${t('c_codigos_ciiu')}
            WHERE active = 1 OR active IS NULL ORDER BY codigo`,
      ),
      this.filas(
        this.db,
        sql`SELECT rowid AS id, code, ciudad, depto FROM ${t('c_ciudades_fe')}
            WHERE active = 1 ORDER BY ciudad`,
      ),
    ]);
    void entity;
    return {
      tiposDocumento: tiposDocumento.map((f) => ({
        codigo: String(f.tipo),
        texto: texto(f.label) ?? String(f.tipo),
      })),
      paises: paises.map((f) => ({
        id: n(f.id),
        codigo: texto(f.code),
        texto: texto(f.label) ?? '',
      })),
      tiposTercero: tiposTercero.map((f) => ({
        id: n(f.id),
        codigo: texto(f.code),
        texto: texto(f.libelle) ?? '',
      })),
      empleados: empleados.map((f) => ({ id: n(f.id), texto: texto(f.libelle) ?? '' })),
      clasificacionesTributarias: clasificaciones.map((f) => ({
        id: n(f.id),
        texto: texto(f.label) ?? '',
      })),
      retencionesIva: retencionesIva.map((f) => ({ id: n(f.id), texto: texto(f.concepto) ?? '' })),
      ciiu: ciiu.map((f) => ({ codigo: String(f.codigo), texto: texto(f.descripcion) ?? '' })),
      ciudades: ciudades.map((f) => ({
        id: n(f.id),
        codigo: texto(f.code),
        texto: texto(f.ciudad) ?? '',
        departamento: texto(f.depto) ?? '',
      })),
    };
  }

  /** Departamentos activos de un país (llx_c_departements por llx_c_regions). */
  async departamentos(idPais: number): Promise<OpcionTercero[]> {
    const filas = await this.filas(
      this.db,
      sql`SELECT d.rowid AS id, d.nom FROM ${t('c_departements')} d
          JOIN ${t('c_regions')} r ON r.code_region = d.fk_region
          WHERE r.fk_pays = ${idPais} AND d.active = 1 ORDER BY d.nom`,
    );
    return filas.map((f) => ({ id: n(f.id), texto: texto(f.nom) ?? '' }));
  }

  async existeCiudad(ej: LegacyEjecutor, id: number) {
    const [f] = await this.filas(
      ej,
      sql`SELECT code, depto FROM ${t('c_ciudades_fe')} WHERE rowid = ${id} AND active = 1`,
    );
    return f ? { codigo: texto(f.code), departamento: texto(f.depto) ?? '' } : null;
  }

  async existePais(ej: LegacyEjecutor, id: number): Promise<boolean> {
    const [f] = await this.filas(
      ej,
      sql`SELECT 1 AS hay FROM ${t('c_country')} WHERE rowid = ${id} AND active = 1`,
    );
    return Boolean(f);
  }

  /** Ids de la lista que existen en el catálogo (para validar los select). */
  async existentes(
    ej: LegacyEjecutor,
    catalogo:
      | 'c_typent'
      | 'c_effectif'
      | 'c_clasificacion_tributaria'
      | 'retenciones_conf'
      | 'c_departements',
    ids: number[],
  ): Promise<Set<number>> {
    if (ids.length === 0) return new Set();
    const col = catalogo === 'c_typent' || catalogo === 'c_effectif' ? 'id' : 'rowid';
    const filas = await this.filas(
      ej,
      sql`SELECT ${sql.raw(col)} AS id FROM ${t(catalogo)} WHERE ${sql.raw(col)} IN (${sql.join(
        ids.map((i) => sql`${i}`),
        sql`, `,
      )})`,
    );
    return new Set(filas.map((f) => n(f.id)));
  }

  async tiposDocumentoValidos(ej: LegacyEjecutor): Promise<Set<string>> {
    const filas = await this.filas(ej, sql`SELECT tipo FROM ${t('c_tipos_identificacion')}`);
    return new Set(filas.map((f) => String(f.tipo)));
  }

  async ciiuValidos(ej: LegacyEjecutor, codigos: string[]): Promise<Set<string>> {
    if (codigos.length === 0) return new Set();
    const filas = await this.filas(
      ej,
      sql`SELECT codigo FROM ${t('c_codigos_ciiu')} WHERE codigo IN (${sql.join(
        codigos.map((c) => sql`${c}`),
        sql`, `,
      )})`,
    );
    return new Set(filas.map((f) => String(f.codigo)));
  }
}
