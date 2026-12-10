import { Inject, Injectable } from '@nestjs/common';
import { LEGACY_DB, type LegacyDb, type LegacyTx, PREFIJO_LEGADO } from '@erp/database';
import { opcionesSelectExtra } from '@erp/dolibarr';
import { traduccionDolibarr } from '@erp/domain/facturacion';
import { type SQL, sql } from 'drizzle-orm';

const t = (nombre: string) => sql.raw(`${PREFIJO_LEGADO}${nombre}`);
type Fila = Record<string, unknown>;
const texto = (v: unknown): string | null =>
  v === null || v === undefined || v === '' ? null : typeof v === 'string' ? v : `${v as number}`;
const n = (v: unknown) => Number(v ?? 0);

/** Un campo de la cabecera que la ficha cambia con su lápiz (con el método de Commande). */
export type CampoCabeceraPedido =
  | 'date_commande'
  | 'date_livraison'
  | 'fk_availability'
  | 'fk_input_reason'
  | 'fk_cond_reglement'
  | 'fk_mode_reglement'
  | 'ref_client';

export interface OpcionPedido {
  id: number;
  nombre: string;
}

export interface ExtraDeCreacion {
  nombre: string;
  etiqueta: string;
  porDefecto: string | null;
  opciones: Array<{ valor: string; nombre: string }>;
}

export interface ClientePedido {
  id: number;
  nombre: string;
  condicionPago: number | null;
  modoPago: number | null;
}

/** Diccionarios de la cabecera, con la tabla y su llave. */
const DICCIONARIOS = {
  condicion: ['c_payment_term', 'rowid'],
  modo: ['c_paiement', 'id'],
  disponibilidad: ['c_availability', 'rowid'],
  origen: ['c_input_reason', 'rowid'],
} as const;
export type DiccionarioPedido = keyof typeof DICCIONARIOS;

/**
 * Lo que la ficha de integros necesita para crear un pedido y cambiar su cabecera: opciones de
 * los diccionarios, clientes y contactos, y los UPDATE de cada lápiz.
 */
@Injectable()
export class PedidosCabeceraRepositorio {
  constructor(@Inject(LEGACY_DB) private readonly db: LegacyDb) {}

  private async filas(consulta: SQL): Promise<Fila[]> {
    const [r] = await this.db.execute(consulta);
    return r as unknown as Fila[];
  }

  /**
   * Las listas del formulario: condiciones (getSelectConditionsPaiements), modos de pago de
   * crédito (select_types_paiements con 'CRDT': tipo 1 o 2), tiempos de entrega
   * (selectAvailabilityDelay) y orígenes (selectInputReason), activos, en el orden de Dolibarr.
   */
  async opciones(): Promise<Record<DiccionarioPedido, OpcionPedido[]>> {
    const [condiciones, modos, tiempos, origenes] = await Promise.all([
      this.filas(
        sql`SELECT rowid AS id, code, libelle FROM ${t('c_payment_term')}
            WHERE active = 1 ORDER BY sortorder, rowid`,
      ),
      this.filas(
        sql`SELECT id, code, libelle FROM ${t('c_paiement')}
            WHERE active = 1 AND type IN (1, 2) ORDER BY libelle`,
      ),
      this.filas(
        sql`SELECT rowid AS id, code, label FROM ${t('c_availability')}
            WHERE active = 1 ORDER BY position, rowid`,
      ),
      this.filas(
        sql`SELECT rowid AS id, code, label FROM ${t('c_input_reason')}
            WHERE active = 1 ORDER BY rowid`,
      ),
    ]);
    const lista = (filas: Fila[], prefijo: string, columna: string) =>
      filas.map((f) => ({
        id: n(f.id),
        nombre:
          traduccionDolibarr(`${prefijo}${texto(f.code) ?? ''}`) ??
          texto(f[columna]) ??
          texto(f.code) ??
          '',
      }));
    return {
      condicion: lista(condiciones, 'PaymentCondition', 'libelle'),
      modo: lista(modos, 'PaymentType', 'libelle'),
      disponibilidad: lista(tiempos, 'AvailabilityType', 'label'),
      origen: lista(origenes, 'DemandReasonType', 'label'),
    };
  }

  /** El formulario de creación filtra s.client IN (1, 2, 3) y s.status = 1. */
  async buscarClientes(q: string, entidad: number, comercial: number | null) {
    const patron = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const soloComercial =
      comercial === null
        ? sql``
        : sql`AND EXISTS (SELECT 1 FROM ${t('societe_commerciaux')} sc
                          WHERE sc.fk_soc = s.rowid AND sc.fk_user = ${comercial})`;
    const r = await this.filas(
      sql`SELECT s.rowid, s.nom, s.name_alias, s.siren, s.cond_reglement, s.mode_reglement
          FROM ${t('societe')} s
          WHERE s.client IN (1, 2, 3) AND s.status = 1 AND s.entity IN (0, ${entidad}) ${soloComercial}
            AND (s.nom LIKE ${patron} OR s.name_alias LIKE ${patron} OR s.siren LIKE ${patron}
                 OR s.code_client LIKE ${patron})
          ORDER BY s.nom LIMIT 20`,
    );
    return r.map((f) => ({
      id: n(f.rowid),
      nombre: texto(f.nom) ?? '',
      alias: texto(f.name_alias),
      documento: texto(f.siren),
      condicionPago: n(f.cond_reglement) || null,
      modoPago: n(f.mode_reglement) || null,
    }));
  }

  /**
   * Campos adicionales de lista (select) que el formulario de creación muestra
   * (showOptionals 'create': visibilidad 1 o 3 y habilitados), con su valor por defecto.
   */
  async extrasDeCreacion(entidad: number): Promise<ExtraDeCreacion[]> {
    const r = await this.filas(
      sql`SELECT name, label, param, fielddefault, list, enabled, entity FROM ${t('extrafields')}
          WHERE elementtype = 'commande' AND type = 'select' ORDER BY pos, rowid`,
    );
    return r
      .filter((f) => ['0', String(entidad)].includes(String(texto(f.entity) ?? '')))
      .filter((f) => ['1', '3', '-1', '-3'].includes((texto(f.list) ?? '').trim()))
      .filter((f) => ['', '1'].includes((texto(f.enabled) ?? '').trim()))
      .map((f) => ({
        nombre: texto(f.name) ?? '',
        etiqueta: texto(f.label) ?? texto(f.name) ?? '',
        porDefecto: texto(f.fielddefault),
        opciones: Object.entries(opcionesSelectExtra(texto(f.param)) ?? {}).map(
          ([valor, nombre]) => ({
            valor,
            nombre,
          }),
        ),
      }));
  }

  /** Contactos activos del cliente (select_contact del formulario). */
  async contactos(idCliente: number, entidad: number): Promise<OpcionPedido[]> {
    const r = await this.filas(
      sql`SELECT rowid, firstname, lastname FROM ${t('socpeople')}
          WHERE fk_soc = ${idCliente} AND statut = 1 AND entity IN (0, ${entidad})
          ORDER BY lastname, firstname`,
    );
    return r.map((f) => ({
      id: n(f.rowid),
      nombre: [texto(f.firstname), texto(f.lastname)].filter(Boolean).join(' '),
    }));
  }

  /** El cliente, si está activo, es cliente o prospecto y el comercial lo atiende. */
  async cliente(
    tx: LegacyTx,
    id: number,
    entidad: number,
    comercial: number | null,
  ): Promise<ClientePedido | null> {
    const soloComercial =
      comercial === null
        ? sql``
        : sql`AND EXISTS (SELECT 1 FROM ${t('societe_commerciaux')} sc
                          WHERE sc.fk_soc = s.rowid AND sc.fk_user = ${comercial})`;
    const [x] = await tx.execute(
      sql`SELECT s.rowid, s.nom, s.cond_reglement, s.mode_reglement FROM ${t('societe')} s
          WHERE s.rowid = ${id} AND s.client IN (1, 2, 3) AND s.status = 1
            AND s.entity IN (0, ${entidad}) ${soloComercial}`,
    );
    const [r] = x as unknown as Fila[];
    if (!r) return null;
    return {
      id: n(r.rowid),
      nombre: texto(r.nom) ?? '',
      condicionPago: n(r.cond_reglement) || null,
      modoPago: n(r.mode_reglement) || null,
    };
  }

  async contactoDelCliente(tx: LegacyTx, idContacto: number, idCliente: number) {
    const [r] = await tx.execute(
      sql`SELECT 1 AS si FROM ${t('socpeople')} WHERE rowid = ${idContacto} AND fk_soc = ${idCliente}`,
    );
    return (r as unknown as Fila[]).length > 0;
  }

  /** La opción existe y está activa en su diccionario. */
  async opcionActiva(tx: LegacyTx, diccionario: DiccionarioPedido, id: number) {
    const [tabla, llave] = DICCIONARIOS[diccionario];
    const [r] = await tx.execute(
      sql`SELECT 1 AS si FROM ${t(tabla)} WHERE ${sql.raw(llave)} = ${id} AND active = 1`,
    );
    return (r as unknown as Fila[]).length > 0;
  }

  /** add_contact(…, 'CUSTOMER', 'external'): estado 4 (activo). */
  async agregarContactoCliente(tx: LegacyTx, idPedido: number, idContacto: number, ahora: string) {
    await tx.execute(
      sql`INSERT INTO ${t('element_contact')} (datecreate, statut, element_id, fk_c_type_contact, fk_socpeople)
          SELECT ${ahora}, 4, ${idPedido}, rowid, ${idContacto} FROM ${t('c_type_contact')}
          WHERE element = 'commande' AND source = 'external' AND code = 'CUSTOMER' AND active = 1
          LIMIT 1`,
    );
  }

  /**
   * El UPDATE de cada lápiz. set_date solo cambia un borrador (… AND fk_statut = 0); availability
   * y demand_reason guardan 0 cuando se vacían (como Dolibarr); el resto, NULL.
   */
  async cambiarCampo(
    tx: LegacyTx,
    id: number,
    campo: CampoCabeceraPedido,
    valor: string | number | null,
  ): Promise<boolean> {
    const soloBorrador = campo === 'date_commande' ? sql` AND fk_statut = 0` : sql``;
    const [r] = await tx.execute(
      sql`UPDATE ${t('commande')} SET ${sql.raw(campo)} = ${valor}
          WHERE rowid = ${id}${soloBorrador}`,
    );
    return (r as unknown as { affectedRows: number }).affectedRows > 0;
  }

  /** update_note: la nota y quien modifica. */
  async cambiarNota(
    tx: LegacyTx,
    id: number,
    campo: 'note_public' | 'note_private',
    valor: string | null,
    idUsuario: number,
  ) {
    await tx.execute(
      sql`UPDATE ${t('commande')} SET ${sql.raw(campo)} = ${valor}, fk_user_modif = ${idUsuario}
          WHERE rowid = ${id}`,
    );
  }
}
