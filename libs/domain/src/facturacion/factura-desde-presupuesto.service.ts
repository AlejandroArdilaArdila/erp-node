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
import {
  calcularTotalesLinea,
  diferenciasAuditoria,
  fotoFacturaAuditoria,
  recortarAuditoria,
  tituloEventoFactura,
  vencimientoPago,
  type CambioAuditoria,
  type FotoAuditoria,
} from '@erp/dolibarr';
import { Decimal, formatearFecha, formatearFechaHora, Reloj } from '@erp/shared';
import { z } from 'zod';
import { FacturaDesdePresupuestoRepositorio } from './factura-desde-presupuesto.repositorio.js';
import type { TienePermisoFactura } from './facturas-web.service.js';
import { PresupuestosEdicionRepositorio } from './presupuestos-edicion.repositorio.js';
import { PresupuestosRepositorio } from './presupuestos.repositorio.js';

const activa = (v: string | undefined) => !!v && v.trim() !== '' && v.trim() !== '0';
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const id = z.coerce.number().int().positive();
const idOpcional = z.union([id, z.null()]).optional().default(null);

const ENTRADA = z.object({
  fecha: z.string().regex(FECHA, 'La fecha de la factura no es válida.'),
  condicionPago: id,
  cuenta: idOpcional,
  contacto: idOpcional,
  /** rowid de las líneas del presupuesto a facturar; sin el campo, todas. */
  lineas: z.array(id).optional(),
  notaPublica: z.string().max(65_000).optional().default(''),
  notaPrivada: z.string().max(65_000).optional().default(''),
  ciiu: z.string().max(10).nullable().optional().default(null),
  tipoFactura: z.string().max(4).nullable().optional().default(null),
});
export type EntradaFacturaPresupuesto = z.input<typeof ENTRADA>;

/** Tipos de factura (tipo_fac) y la constante que habilita cada uno (integrosFiltrarOpcionesTipoFac). */
const TIPOS_FACTURA: Array<{ clave: string; constante: string; slug: string }> = [
  { clave: '1', constante: 'FACTURA_ELECTRONICA', slug: 'electronica' },
  { clave: '2', constante: 'FACTURA_POS', slug: 'pos' },
  { clave: '3', constante: 'FACTURA_BORRADOR', slug: 'borrador' },
];

/** Lo que la ficha de integros ofrece al crear la factura desde el presupuesto. */
export interface FormularioFacturaPresupuesto {
  ref: string;
  cliente: string;
  fecha: string;
  condiciones: Array<{ id: number; etiqueta: string }>;
  condicionPago: number | null;
  cuentas: Array<{ id: number; etiqueta: string }>;
  cuenta: number | null;
  /** La cuenta viene del presupuesto o del cliente: integros no deja cambiarla. */
  cuentaFija: boolean;
  contactos: Array<{ id: number; etiqueta: string }>;
  ciius: Array<{ codigo: string; etiqueta: string }>;
  ciiu: string | null;
  tipos: Array<{ clave: string; etiqueta: string }>;
  tipo: string | null;
  lineas: Array<{
    id: number;
    descripcion: string;
    cantidad: string;
    totalSinIva: string;
  }>;
}

/**
 * Factura de cliente desde un presupuesto firmado («Crear factura» de la ficha de cotizaciones de
 * integros, que abre custom/integros/facture/card.php con origin=propal): una factura estándar en
 * borrador al 100 %, con las líneas elegidas, los valores por defecto de la ficha (condición, cuenta
 * y campos adicionales del presupuesto; modo de pago PREDEFINED_PAYMENT_MODE; modelo
 * FACTURE_ADDON_PDF), los campos de integros (tipo de factura, CIIU, método de pago, contacto), el
 * vínculo y la auditoría de la factura nueva (trigger BILL_CREATE de integros). La validación de la
 * factura (DIAN) sigue en Dolibarr.
 */
@Injectable()
export class FacturaDesdePresupuestoService {
  constructor(
    private readonly repositorio: FacturaDesdePresupuestoRepositorio,
    private readonly edicion: PresupuestosEdicionRepositorio,
    private readonly consulta: PresupuestosRepositorio,
    private readonly transacciones: TransaccionesLegado,
    private readonly constantes: ConstantesService,
    private readonly reloj: Reloj,
  ) {}

  async formulario(
    actor: UsuarioAutenticado,
    idPresupuesto: number,
    tiene: TienePermisoFactura,
  ): Promise<FormularioFacturaPresupuesto> {
    this.exigir(actor, tiene);
    await this.visible(actor, idPresupuesto, tiene);
    const cfg = await this.configuracion();
    return this.transacciones.ejecutar(async (tx) => {
      const p = await this.edicion.bloquear(tx, idPresupuesto, actor.entity);
      if (!p) throw new NotFoundException({ error: 'El presupuesto no existe.' });
      this.exigirFirmado(p.estado, cfg);
      const o = await this.edicion.origenPedido(tx, idPresupuesto, actor.entity);
      if (!o) throw new NotFoundException({ error: 'El presupuesto no existe.' });
      const op = await this.repositorio.opciones(tx, o.idTercero, actor.entity);
      const defs = await this.repositorio.definicionesExtras(tx, actor.entity);
      const tipoFac = defs.cabecera.find((d) => d.nombre === 'tipo_fac');
      const tipos = this.tiposFactura(cfg, tipoFac?.opciones);
      const ciius = ciiusEmpresa(cfg);
      // La ficha toma la condición y la cuenta del presupuesto o, si no tiene, las del cliente.
      const cuenta = o.cuenta ?? op.cuentaCliente;
      return {
        ref: p.ref,
        cliente: await this.edicion.nombreTercero(tx, o.idTercero),
        fecha: formatearFecha(this.reloj.ahora()),
        condiciones: op.condiciones,
        condicionPago: o.condicionPago ?? op.condicionCliente,
        cuentas: op.cuentas,
        cuenta,
        cuentaFija: cuenta !== null,
        contactos: op.contactos,
        ciius,
        ciiu: ciius[0]?.codigo ?? null,
        tipos: tipos.opciones,
        tipo: tipos.porDefecto,
        lineas: o.lineas.map((l) => ({
          id: l.id ?? 0,
          descripcion: [l.etiqueta, l.descripcion].filter(Boolean).join(' · '),
          cantidad: l.cantidad,
          totalSinIva: calcularTotalesLinea({
            cantidad: Decimal.desdeTexto(l.cantidad),
            precio: Decimal.desdeTexto(l.precio),
            descuento: Decimal.desdeTexto(l.descuento),
            iva: Decimal.desdeTexto(l.iva),
            base: 'HT',
          }).totalSinIva.toString(),
        })),
      };
    });
  }

  /** Crea la factura en borrador; devuelve su id y su ref provisional. */
  async crear(
    actor: UsuarioAutenticado,
    idPresupuesto: number,
    entrada: unknown,
    tiene: TienePermisoFactura,
  ): Promise<{ id: number; ref: string }> {
    this.exigir(actor, tiene);
    const r = ENTRADA.safeParse(entrada);
    if (!r.success) {
      throw new BadRequestException({ error: r.error.issues[0]?.message ?? 'Datos no válidos.' });
    }
    const e = r.data;
    await this.visible(actor, idPresupuesto, tiene);
    // La ficha: la fecha (a las 00:00) no puede pasar del final de hoy (+INVOICE_MAX_FUTURE_DELAY).
    const cfg = await this.configuracion();
    const tope = new Date(`${formatearFecha(this.reloj.ahora())}T23:59:59Z`).getTime() / 1000;
    const enSegundos = new Date(`${e.fecha}T00:00:00Z`).getTime() / 1000;
    if (enSegundos > tope + Number(cfg.get('INVOICE_MAX_FUTURE_DELAY') || 0)) {
      throw new BadRequestException({ error: 'Error, la fecha no puede ser futura' });
    }
    const ahora = formatearFechaHora(this.reloj.ahora());
    return this.transacciones.ejecutar(async (tx) => {
      const p = await this.edicion.bloquear(tx, idPresupuesto, actor.entity);
      if (!p) throw new NotFoundException({ error: 'El presupuesto no existe.' });
      this.exigirFirmado(p.estado, cfg);
      const o = await this.edicion.origenPedido(tx, idPresupuesto, actor.entity);
      if (!o) throw new NotFoundException({ error: 'El presupuesto no existe.' });
      const op = await this.repositorio.opciones(tx, o.idTercero, actor.entity);
      const elige = <T extends { id: number }>(lista: T[], v: number | null, que: string) => {
        if (v !== null && !lista.some((x) => x.id === v)) {
          throw new BadRequestException({ error: `${que} no existe o no está activo.` });
        }
        return v;
      };
      elige(op.condiciones, e.condicionPago, 'La condición de pago');
      // Con cuenta en el presupuesto o en el cliente, la ficha la muestra fija.
      const cuentaFija = o.cuenta ?? op.cuentaCliente;
      const cuenta = cuentaFija ?? elige(op.cuentas, e.cuenta, 'La cuenta bancaria');
      // Corrige integros: el contacto tiene que ser del cliente (la ficha aceptaba cualquier id).
      const contacto = elige(op.contactos, e.contacto, 'El contacto');
      const defs = await this.repositorio.definicionesExtras(tx, actor.entity);
      const tipoFac = defs.cabecera.find((d) => d.nombre === 'tipo_fac');
      const tipos = this.tiposFactura(cfg, tipoFac?.opciones);
      const tipo = e.tipoFactura ?? tipos.porDefecto;
      if (tipo !== null && !tipos.opciones.some((x) => x.clave === tipo)) {
        throw new BadRequestException({ error: 'El tipo de factura no está habilitado.' });
      }
      const ciius = ciiusEmpresa(cfg);
      // resolverCiiuAplicadoEmpresa('', posteado): el elegido si es de la empresa; si no, el primero.
      const ciiu =
        (e.ciiu && ciius.some((c) => c.codigo === e.ciiu) ? e.ciiu : ciius[0]?.codigo) ?? '';
      const elegidas = e.lineas ? new Set(e.lineas) : null;
      const lineas = o.lineas.filter((l) => !elegidas || elegidas.has(l.id ?? 0));
      if (lineas.length === 0) {
        // Corrige integros: sin líneas elegidas creaba una factura vacía.
        throw new BadRequestException({ error: 'Elija al menos una línea para facturar.' });
      }
      if (elegidas && lineas.length !== elegidas.size) {
        throw new BadRequestException({ error: 'Alguna línea elegida no es del presupuesto.' });
      }
      if (
        lineas.some((l) =>
          Decimal.desdeTexto(l.precio).absoluto().mayorQue(Decimal.desdeTexto(l.precio)),
        )
      ) {
        throw new ConflictException({
          error: 'El presupuesto tiene líneas con precio negativo: facturelo desde el ERP clásico.',
        });
      }

      const moneda = (cfg.get('MAIN_MONNAIE') ?? '').trim() || 'COP';
      const plazo = await this.repositorio.plazo(tx, e.condicionPago);
      const vencimiento = vencimientoPago(e.fecha, plazo) ?? e.fecha;
      const idFactura = await this.repositorio.crearCabecera(tx, {
        entidad: actor.entity,
        idTercero: o.idTercero,
        idUsuario: actor.id,
        ahora,
        fecha: e.fecha,
        vencimiento,
        // retained_warranty_date_limit: calculate_date_lim_reglement(0) cae en la condición de la factura.
        vencimientoGarantia: vencimiento,
        notaPrivada: e.notaPrivada.trim(),
        notaPublica: e.notaPublica.trim(),
        refCliente: (o.refCliente ?? '').trim() || null,
        cuenta,
        idProyecto: o.idProyecto,
        condicionPago: e.condicionPago,
        modoPago: Number(cfg.get('PREDEFINED_PAYMENT_MODE') || 0),
        modeloPdf: cfg.get('FACTURE_ADDON_PDF') ?? '',
        moneda,
      });
      await this.repositorio.vincular(tx, idPresupuesto, idFactura);
      // Campos adicionales: los que setOptionalsFromPost toma del formulario (visibles y habilitados;
      // vacíos salvo los que trae el presupuesto) y los de integros. Los demás quedan con el valor
      // por defecto de la columna.
      const extras: Record<string, string | null> = {};
      const cfgExtras = await this.constantes.valores(
        constantesDe(defs.cabecera.map((d) => d.habilitado)),
      );
      for (const d of defs.cabecera) {
        if (d.tipo === 'separate' || ['', '0', '2', '5', '-2', '-5'].includes(d.lista)) continue;
        if (!condicionExtra(d.habilitado, cfgExtras, (permiso) => actor.admin || tiene(permiso)))
          continue;
        const v = o.extras[d.nombre];
        extras[d.nombre] = v === undefined || v === '' ? null : v;
      }
      if ('tipo_fac' in extras) extras.tipo_fac = tipo;
      extras.ciiu_aplicado = ciiu;
      extras.metodoPago = JSON.stringify(cuenta ? [{ idMetodo: cuenta, valor: 0 }] : []);
      if (contacto) extras.contacto = String(contacto);
      await this.repositorio.crearExtras(tx, idFactura, extras);

      // BILL_CREATE: la foto de antes es vacía (factura nueva); la de después, al terminar.
      for (const l of lineas) {
        const cantidad = Decimal.desdeTexto(l.cantidad);
        const t = calcularTotalesLinea({
          cantidad,
          precio: Decimal.desdeTexto(l.precio),
          descuento: Decimal.desdeTexto(l.descuento),
          iva: Decimal.desdeTexto(l.iva),
          base: 'HT',
        });
        await this.repositorio.crearLinea(
          tx,
          idFactura,
          {
            idProducto: l.idProducto,
            etiqueta: l.etiqueta,
            descripcion: (l.descripcion ?? '').trim(),
            codigoIva: l.codigoIva ?? '',
            iva: l.iva,
            localtax1: l.localtax1,
            localtax2: l.localtax2,
            cantidad: cantidad.toString(),
            descuento: l.descuento,
            idDescuentoCliente: l.idDescuentoCliente,
            precio: t.precioSinIva.toString(),
            totalSinIva: t.totalSinIva.toString(),
            totalIva: t.totalIva.toString(),
            totalConIva: t.totalConIva.toString(),
            tipo: l.tipo,
            inicio: l.inicio,
            fin: l.fin,
            infoBits: l.infoBits,
            precioCompra: l.precioCompra ?? '0',
            idPrecioProveedor: l.idPrecioProveedor,
            codigoEspecial: l.codigoEspecial,
            rang: l.rang,
            unidad: l.unidad,
            idUsuario: actor.id,
          },
          moneda,
        );
      }
      const ref = await this.repositorio.cerrarCabecera(tx, idFactura, actor.id);

      const despues = fotoFacturaAuditoria(
        await this.repositorio.datosFoto(tx, idFactura, defs.listas),
        defs,
        'cliente',
      );
      const cambios = diferenciasAuditoria(new Map() as FotoAuditoria, despues);
      if (cambios.length > 0) {
        let idEvento = 0;
        if (
          activa(cfg.get('MAIN_MODULE_AGENDA')) &&
          activa(cfg.get('MAIN_AGENDA_ACTIONAUTO_BILL_MODIFY'))
        ) {
          const { etiqueta, nota } = textoEventoFactura(
            { ref, refCliente: (o.refCliente ?? '').trim() || null },
            cambios,
          );
          idEvento = await this.repositorio.registrarEvento(tx, {
            idFactura,
            etiqueta,
            nota,
            idUsuario: actor.id,
            entidad: actor.entity,
            ahora,
          });
        }
        await this.repositorio.registrarAuditoria(tx, {
          idFactura,
          idEvento,
          idUsuario: actor.id,
          ahora,
          cambios: JSON.stringify(cambios),
        });
      }
      return { id: idFactura, ref };
    });
  }

  private configuracion() {
    return this.constantes.valores([
      'MAIN_MONNAIE',
      'PROPOSAL_ARE_NOT_BILLABLE',
      'PREDEFINED_PAYMENT_MODE',
      'FACTURE_ADDON_PDF',
      'INVOICE_MAX_FUTURE_DELAY',
      'MAIN_INFO_APE',
      'INTEGROS_CIIU_EMPRESA',
      'POS_FACTURA_PREDETERMINADA',
      'MAIN_MODULE_AGENDA',
      'MAIN_AGENDA_ACTIONAUTO_BILL_MODIFY',
      'MAIN_MODULE_PRECIOS',
      'PRECIOS_VENTA_POR_ALMACEN',
      'MAIN_INFO_COSTCENTER',
      ...TIPOS_FACTURA.map((x) => x.constante),
    ]);
  }

  /** integrosFiltrarOpcionesTipoFac: los tipos habilitados y el predeterminado. */
  private tiposFactura(cfg: Map<string, string>, opciones: Record<string, string> | undefined) {
    const todas = opciones ?? {};
    let lista = TIPOS_FACTURA.filter(
      (x) => activa(cfg.get(x.constante)) && todas[x.clave] !== undefined,
    );
    // Si ninguno está habilitado, la única opción (y la predeterminada) es Electrónica.
    if (lista.length === 0 && todas['1'] !== undefined) lista = [TIPOS_FACTURA[0]];
    const preferido = TIPOS_FACTURA.find(
      (x) => x.slug === (cfg.get('POS_FACTURA_PREDETERMINADA') ?? '').toLowerCase(),
    );
    const porDefecto =
      lista.length === 0
        ? null
        : preferido && lista.some((x) => x.clave === preferido.clave)
          ? preferido.clave
          : (lista.find((x) => x.clave === '1') ?? lista[0]).clave;
    return {
      opciones: lista.map((x) => ({ clave: x.clave, etiqueta: todas[x.clave] ?? x.clave })),
      porDefecto,
    };
  }

  private exigirFirmado(estado: number, cfg: Map<string, string>) {
    // Precio por almacén y centros de costo: la ficha resuelve el almacén y el centro del usuario.
    if (
      (activa(cfg.get('MAIN_MODULE_PRECIOS')) && activa(cfg.get('PRECIOS_VENTA_POR_ALMACEN'))) ||
      cfg.get('MAIN_INFO_COSTCENTER') === '1'
    ) {
      throw new ConflictException({
        error:
          'Con precio de venta por almacén o centros de costo, la factura se crea desde el ERP clásico.',
      });
    }
    // El botón «Crear factura» solo aparece firmado y si los presupuestos son facturables.
    if (estado !== 2 || activa(cfg.get('PROPOSAL_ARE_NOT_BILLABLE'))) {
      throw new ConflictException({ error: 'Solo se factura un presupuesto firmado.' });
    }
  }

  private exigir(actor: UsuarioAutenticado, tiene: TienePermisoFactura) {
    if (!actor.admin && !tiene('facture.creer')) {
      throw new ForbiddenException({ error: 'No tiene permiso para crear facturas.' });
    }
  }

  private async visible(
    actor: UsuarioAutenticado,
    idPresupuesto: number,
    tiene: TienePermisoFactura,
  ) {
    const comercial = actor.admin || tiene('societe.client.voir') ? null : actor.id;
    if (!(await this.consulta.ficha(idPresupuesto, actor.entity, comercial))) {
      throw new NotFoundException({ error: 'El presupuesto no existe.' });
    }
  }
}

/** getCiiuOpcionesEmpresa: el CIIU principal (MAIN_INFO_APE) y los de INTEGROS_CIIU_EMPRESA, sin repetir. */
export function ciiusEmpresa(
  cfg: Map<string, string>,
): Array<{ codigo: string; etiqueta: string }> {
  const principal = (cfg.get('MAIN_INFO_APE') ?? '').trim();
  const codigos = (cfg.get('INTEGROS_CIIU_EMPRESA') ?? '')
    .split(',')
    .map((c) => c.trim())
    .filter((c) => c !== '' && c !== '-1');
  if (principal !== '' && principal !== '-1') codigos.unshift(principal);
  return [...new Set(codigos)].map((codigo) => ({ codigo, etiqueta: codigo }));
}

/** integrosAuditoriaTabsEvento de una factura de cliente nueva (pestaña «Factura»). */
export function textoEventoFactura(
  factura: { ref: string; refCliente: string | null },
  cambios: CambioAuditoria[],
): { etiqueta: string; nota: string } {
  const titulo = tituloEventoFactura(cambios);
  const etiqueta = recortarAuditoria(
    `Factura ${factura.ref}${titulo !== '' ? `: ${titulo}` : ' creada (Factura)'}`,
    250,
  );
  const detalle = [
    `Factura ${factura.ref}${factura.refCliente ? ` - ${factura.refCliente}` : ''}`,
    'Pestaña: Factura',
    ...cambios.map(
      (c) =>
        `${c.etiqueta}: ${recortarAuditoria(c.antes === '' ? '(vacío)' : c.antes, 80)} -> ${recortarAuditoria(c.despues === '' ? '(vacío)' : c.despues, 80)}`,
    ),
  ];
  return { etiqueta, nota: detalle.join('\n') };
}

/** Constantes que nombran las condiciones `enabled` de los campos adicionales. */
export function constantesDe(condiciones: string[]): string[] {
  const r = new Set<string>();
  for (const c of condiciones) {
    for (const m of c.matchAll(/getDolGlobal(?:Int|String)\(\s*["']([A-Z0-9_]+)["']/g)) r.add(m[1]);
    for (const m of c.matchAll(/isModEnabled\(\s*["']([a-z0-9_]+)["']/gi))
      r.add(`MAIN_MODULE_${m[1].toUpperCase()}`);
  }
  return [...r];
}

/**
 * dol_eval de la condición `enabled` de un campo adicional, para las formas que usa integros:
 * 1 / vacío, isModEnabled("x"), getDolGlobalInt("X") (== n), getDolGlobalString("X"),
 * $user->hasRight("a", "b", "c"), unidas con && y ||, con ! y paréntesis. Lo que no entiende,
 * deshabilitado.
 */
export function condicionExtra(
  expr: string,
  cfg: Map<string, string>,
  tiene: (permiso: string) => boolean,
): boolean {
  const e = expr.trim();
  if (e === '' || e === '1') return true;
  if (e === '0') return false;
  const fichas = e.match(
    /&&|\|\||==|!=|!|\(|\)|"[^"]*"|'[^']*'|-?\d+|\$user->hasRight|[A-Za-z_]+|,|\s+/g,
  );
  if (!fichas || fichas.join('') !== e) return false;
  const t = fichas.filter((x) => !/^\s+$/.test(x));
  let i = 0;
  const cadena = () => {
    const x = t[i++] ?? '';
    if (!/^["'].*["']$/.test(x)) throw new Error('cadena');
    return x.slice(1, -1);
  };
  const argumentos = () => {
    if (t[i++] !== '(') throw new Error('(');
    const a: string[] = [];
    while (t[i] !== ')') {
      a.push(cadena());
      if (t[i] === ',') i++;
    }
    i++;
    return a;
  };
  const valor = (): number | boolean => {
    const x = t[i++];
    if (x === '!') return !valor();
    if (x === '(') {
      const v = o();
      if (t[i++] !== ')') throw new Error(')');
      return v;
    }
    if (x && /^-?\d+$/.test(x)) return Number(x);
    if (x === 'isModEnabled')
      return activa(cfg.get(`MAIN_MODULE_${argumentos()[0].toUpperCase()}`));
    if (x === 'getDolGlobalInt') return Number(cfg.get(argumentos()[0]) || 0);
    if (x === 'getDolGlobalString') return activa(cfg.get(argumentos()[0]));
    if (x === '$user->hasRight') return tiene(argumentos().join('.'));
    throw new Error('ficha');
  };
  const comparacion = (): boolean => {
    const a = valor();
    if (t[i] === '==' || t[i] === '!=') {
      const op = t[i++];
      const b = valor();
      return op === '==' ? Number(a) === Number(b) : Number(a) !== Number(b);
    }
    return !!a;
  };
  const y = (): boolean => {
    let v = comparacion();
    while (t[i] === '&&') {
      i++;
      v = comparacion() && v;
    }
    return v;
  };
  const o = (): boolean => {
    let v = y();
    while (t[i] === '||') {
      i++;
      v = y() || v;
    }
    return v;
  };
  try {
    const v = o();
    return i === t.length ? v : false;
  } catch {
    return false;
  }
}
