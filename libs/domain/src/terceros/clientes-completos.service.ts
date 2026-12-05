import { Injectable } from '@nestjs/common';
import { ConstantesService } from '@erp/domain/configuracion';
import {
  Decimal,
  formatearFecha,
  inicioDelDia,
  leerFechaHora,
  phpEntero,
  phpEsFalso,
  phpTrim,
  Reloj,
  sumarDias,
} from '@erp/shared';
import { ClientesCompletosRepositorio } from './clientes-completos.repositorio.js';

type Fila = Record<string, unknown>;

const ESTADOS_ORDEN: Record<number, string> = {
  0: 'Borrador',
  1: 'Validada',
  2: 'En proceso',
  3: 'Cerrada',
  9: 'Cancelada',
};
const ESTADOS_FACTURA: Record<number, string> = {
  0: 'Borrador',
  1: 'Pendiente',
  2: 'Pagada',
  3: 'Abandonada',
};

const esNulo = (v: unknown) => v === null || v === undefined;
const flotante = (v: unknown) => (v === null || v === undefined || v === '' ? 0 : Number(v));
const texto = (v: unknown): string =>
  typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'bigint' ? String(v) : '';
const o = (v: unknown, defecto: unknown) => (v === null || v === undefined ? defecto : v);

/** Agrupa por una clave conservando el orden de llegada. */
function agrupar<T>(filas: T[], clave: (f: T) => number): Map<number, T[]> {
  const mapa = new Map<number, T[]>();
  for (const f of filas) {
    const k = clave(f);
    const lista = mapa.get(k);
    if (lista) lista.push(f);
    else mapa.set(k, [f]);
  }
  return mapa;
}

/** belongsTo de Eloquent: con claves repetidas gana la última fila. */
const ultimaPor = (filas: Fila[], clave: string) => new Map(filas.map((f) => [texto(f[clave]), f]));

/** hasOne de Eloquent: con varias filas gana la primera. */
function primeraPor(filas: Fila[], clave: string): Map<number, Fila> {
  const mapa = new Map<number, Fila>();
  for (const f of filas) {
    const k = phpEntero(f[clave]);
    if (!mapa.has(k)) mapa.set(k, f);
  }
  return mapa;
}

/**
 * GET integrosone/app/clientesCompletos (ClientesService::clientesCompletos de
 * apipos): clientes activos con todo lo que la APK sincroniza.
 */
@Injectable()
export class ClientesCompletosService {
  constructor(
    private readonly repositorio: ClientesCompletosRepositorio,
    private readonly constantes: ConstantesService,
    private readonly reloj: Reloj,
  ) {}

  /**
   * `idUsuario` es el vendedor de la DOLAPIKEY (null si es un proveedor).
   * Con APK_CLIENTES_POR_ASESOR = 1, un vendedor solo recibe sus clientes.
   *
   * Corrige apipos:
   * - "hoy" de la cartera vencida en hora local (apipos usaba UTC: de 7 p. m.
   *   a medianoche contaba un día más de mora);
   * - S18: con la DOLAPIKEY de un proveedor (`idUsuario` null) los clientes van
   *   sin contactos, notas privadas, movimientos ni cartera vencida (mismas
   *   claves, vacías): le basta el cliente para crear preórdenes.
   */
  async listar(idUsuario: number | null) {
    const esProveedor = idUsuario === null;
    let ids: number[] | null = null;
    if (idUsuario !== null) {
      const porAsesor =
        phpEntero(
          (await this.constantes.valores(['APK_CLIENTES_POR_ASESOR'])).get(
            'APK_CLIENTES_POR_ASESOR',
          ) ?? 0,
        ) === 1;
      if (porAsesor) {
        ids = await this.repositorio.clientesDeAsesor(idUsuario);
        if (ids.length === 0) return { ok: true, total: 0, clientes: [] };
      }
    }
    const clientes = await this.repositorio.clientes(ids);
    const idsClientes = clientes.map((c) => phpEntero(c.rowid));
    const zips = [...new Set(clientes.flatMap((c) => (esNulo(c.zip) ? [] : [texto(c.zip)])))];
    const apes = [...new Set(clientes.flatMap((c) => (esNulo(c.ape) ? [] : [texto(c.ape)])))];

    const [ciudades, ciius, extras, clasificaciones, cartera, contactos, movimientos] =
      await Promise.all([
        this.repositorio.ciudades(zips).then((f) => ultimaPor(f, 'code')),
        this.repositorio.ciius(apes).then((f) => ultimaPor(f, 'codigo')),
        this.repositorio.extrafields(idsClientes).then((f) => primeraPor(f, 'fk_object')),
        this.repositorio
          .clasificacionesTributarias()
          .then((f) => new Map(f.map((c) => [phpEntero(c.rowid), texto(c.label)]))),
        esProveedor ? new Map<number, never[]>() : this.carteraVencida(idsClientes),
        esProveedor ? new Map<number, never[]>() : this.contactos(idsClientes),
        esProveedor ? new Map<number, never[]>() : this.movimientos(idsClientes),
      ]);

    const lista = clientes.map((c) => {
      const id = phpEntero(c.rowid);
      const ciudad = esNulo(c.zip) ? undefined : ciudades.get(texto(c.zip));
      const ciiu = esNulo(c.ape) ? undefined : ciius.get(texto(c.ape));
      const e = extras.get(id);
      return {
        rowid: id,
        nom: c.nom,
        name_alias: o(c.name_alias, ''),
        code_client: o(c.code_client, ''),
        documento: o(c.siren, ''),
        tipo_documento: o(c.siret, ''),
        address: o(c.address, ''),
        zip: o(c.zip, ''),
        town: ciudad ? String(phpEntero(ciudad.rowid)) : '',
        phone: o(c.phone, ''),
        phone_mobile: o(c.phone_mobile, ''),
        fax: o(c.fax, ''),
        email: o(c.email, ''),
        url: o(c.url, ''),
        client: phpEntero(c.client ?? 0),
        fournisseur: phpEntero(c.fournisseur ?? 0),
        descuento: flotante(c.remise_client),
        nivel_precio: phpEntero(c.price_level ?? 0),
        cupo_limite: flotante(c.outstanding_limit),
        fk_cond_reglement: phpEntero(c.cond_reglement ?? 0),
        fk_mode_reglement: phpEntero(c.mode_reglement ?? 0),
        tva_assuj: phpEntero(c.tva_assuj ?? 0),
        note_private: esProveedor ? '' : o(c.note_private, ''),
        note_public: o(c.note_public, ''),
        status: phpEntero(c.status ?? 0),
        clasificacion_tributaria: o(e?.clasificacion_tributaria, ''),
        ciuu: o(c.ape, ''),
        ciudad: o(ciudad?.ciudad, ''),
        agrupacion:
          ciiu && ciiu.agrupacion !== null && ciiu.agrupacion !== undefined
            ? phpEntero(ciiu.agrupacion)
            : null,
        clasificacion: clasificaciones.get(phpEntero(e?.clasificacion_tributaria ?? 0)) ?? '',
        fk_reteiva: o(e?.fk_reteiva, ''),
        aplicaRetefuente: !phpEsFalso(e?.retefuente ?? null),
        aplicaReteica: !phpEsFalso(e?.reteica ?? null),
        aplicaReteiva: !phpEsFalso(e?.reteiva ?? null),
        cupo_base: flotante(e?.cupo_base),
        cupo_actual: flotante(e?.cupo_actual),
        dias_plazo_cupo: phpEntero(e?.dias_plazo_cupo ?? 0),
        fk_depto: o(e?.fk_depto, ''),
        aplica_puntos: phpEntero(e?.aplica_puntos ?? 0),
        por_actualizar: phpEntero(e?.por_actualizar ?? 0),
        contactos: contactos.get(id) ?? [],
        movimientos: movimientos.get(id) ?? [],
        cartera_vencida: cartera.get(id) ?? [],
      };
    });
    return { ok: true, total: lista.length, clientes: lista };
  }

  /** carteraVencidaPorCliente de apipos: saldo > 0,01, con días de mora. */
  private async carteraVencida(ids: number[]) {
    const hoy = inicioDelDia(this.reloj.ahora());
    const [facturas, dias] = await Promise.all([
      this.repositorio.facturasVencidas(ids, formatearFecha(hoy)),
      this.repositorio
        .diasCondicionesPago()
        .then((f) => new Map(f.map((d) => [phpEntero(d.rowid), phpEntero(d.nbjour ?? 0)]))),
    ]);
    const pagos = agrupar(
      await this.repositorio.pagos(facturas.map((f) => phpEntero(f.rowid))),
      (p) => phpEntero(p.fk_facture),
    );
    const filas = facturas.flatMap((f) => {
      const pagado = (pagos.get(phpEntero(f.rowid)) ?? []).reduce(
        (t, p) => t.sumar(Decimal.desdeValorPhp(p.amount ?? 0)),
        Decimal.CERO,
      );
      const total = Decimal.desdeValorPhp(f.total_ttc ?? 0);
      const saldo = total.restar(pagado);
      if (!saldo.mayorQue(Decimal.desdeTexto('0.01'))) return [];
      const vence = this.vencimiento(f, dias);
      return [
        {
          fk_soc: phpEntero(f.fk_soc),
          fila: {
            rowid: phpEntero(f.rowid),
            ref: f.ref,
            fecha: f.datef,
            fecha_vencimiento: vence ? formatearFecha(vence) : f.date_lim_reglement,
            total_ttc: total.aNumero(),
            total_pagado: pagado.aNumero(),
            saldo: saldo.aNumero(),
            dias_vencido: vence
              ? Math.abs(Math.round((hoy.getTime() - vence.getTime()) / 86_400_000))
              : 0,
          },
        },
      ];
    });
    const porCliente = agrupar(filas, (f) => f.fk_soc);
    return new Map([...porCliente].map(([k, v]) => [k, v.map((f) => f.fila)]));
  }

  /** fechaVencimientoFactura de apipos (sin cliente). */
  private vencimiento(f: Fila, dias: Map<number, number>): Date | null {
    if (!phpEsFalso(f.date_lim_reglement)) return leerFechaHora(texto(f.date_lim_reglement));
    if (phpEsFalso(f.datef)) return null;
    const plazo = dias.get(phpEntero(f.fk_cond_reglement ?? 0)) ?? 0;
    return sumarDias(leerFechaHora(texto(f.datef)), Math.max(0, plazo));
  }

  private async contactos(ids: number[]) {
    const contactos = await this.repositorio.contactos(ids);
    const dni = primeraPor(
      await this.repositorio.dniDeContactos(contactos.map((c) => phpEntero(c.rowid))),
      'fk_object',
    );
    const porCliente = agrupar(contactos, (c) => phpEntero(c.fk_soc));
    return new Map(
      [...porCliente].map(([k, lista]) => [
        k,
        lista.map((c) => ({
          rowid: phpEntero(c.rowid),
          nombre: phpTrim(`${texto(c.firstname)} ${texto(c.lastname)}`),
          cargo: o(c.poste, ''),
          telefono: o(c.phone, ''),
          celular: o(c.phone_mobile, ''),
          email: o(c.email, ''),
          dni: o(dni.get(phpEntero(c.rowid))?.dni, ''),
        })),
      ]),
    );
  }

  /** movimientosPorCliente de apipos: los 20 más recientes por cliente. */
  private async movimientos(ids: number[]) {
    const [propuestas, ordenes, facturas] = await Promise.all([
      this.repositorio.propuestas(ids),
      this.repositorio.ordenes(ids),
      this.repositorio.facturas(ids),
    ]);
    const mov = (f: Fila, tipo: string, etiqueta: string) => ({
      fk_soc: phpEntero(f.fk_soc),
      autor: phpEntero(f.fk_user_author ?? 0),
      m: {
        rowid: phpEntero(f.rowid),
        tipo,
        ref: f.ref,
        fecha: `${texto(f.fecha)}T12:00:00`,
        total_ht: flotante(f.total_ht),
        total_ttc: flotante(f.total_ttc),
        estado: phpEntero(f.fk_statut ?? 0),
        estado_label: etiqueta,
        vendedor: '',
      },
    });
    const estado = (f: Fila) => phpEntero(f.fk_statut ?? 0);
    const todos = [
      ...propuestas.map((f) => mov(f, 'propuesta', texto(f.estado_label ?? String(estado(f))))),
      ...ordenes.map((f) => mov(f, 'orden', ESTADOS_ORDEN[estado(f)] ?? String(estado(f)))),
      ...facturas.map((f) => mov(f, 'factura', ESTADOS_FACTURA[estado(f)] ?? String(estado(f)))),
    ];
    const vendedores = new Map(
      (
        await this.repositorio.vendedores([
          ...new Set(todos.flatMap((t) => (t.autor ? [t.autor] : []))),
        ])
      ).map((u) => [phpEntero(u.rowid), phpTrim(`${texto(u.firstname)} ${texto(u.lastname)}`)]),
    );
    for (const t of todos) t.m.vendedor = vendedores.get(t.autor) ?? '';
    const porCliente = agrupar(todos, (t) => t.fk_soc);
    return new Map(
      [...porCliente].map(([k, lista]) => [
        k,
        // sortByDesc('fecha') estable: a igual fecha queda el orden de llegada.
        [...lista]
          .sort((a, b) => (a.m.fecha < b.m.fecha ? 1 : a.m.fecha > b.m.fecha ? -1 : 0))
          .slice(0, 20)
          .map((t) => t.m),
      ]),
    );
  }
}
