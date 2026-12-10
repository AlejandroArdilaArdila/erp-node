import { Injectable, NotFoundException } from '@nestjs/common';
import { validarConsulta } from '@erp/database';
import { ConstantesService } from '@erp/domain/configuracion';
import { Decimal } from '@erp/shared';
import {
  type AvisoCosto,
  type CalculoLinea,
  calcularCostoLista,
  type LineaParaCosto,
  type ListaParaCosto,
  type OrigenCosto,
  precioMinimoProveedor,
} from './costo-lista.js';
import {
  CAMPOS_LISTA_MATERIALES,
  type CabeceraLeida,
  type LineaLeida,
  type ListaMaterialesFila,
  ListasMaterialesRepositorio,
} from './listas-materiales.repositorio.js';

/** Línea de la ficha: componente (producto) o servicio, con su costo. Cantidades y montos: texto. */
export interface LineaListaMateriales {
  id: number;
  posicion: number;
  idProducto: number;
  /** null: el producto ya no existe (se muestra "producto no encontrado"). */
  refProducto: string | null;
  nombreProducto: string | null;
  existeProducto: boolean;
  cantidad: string;
  /** qty_frozen: la cantidad no cambia con la cantidad a fabricar. */
  cantidadCongelada: boolean;
  /** disable_stock_change: la línea no mueve stock al fabricar. */
  sinMovimientoStock: boolean;
  /** Eficiencia (1 = sin merma; 0,8 = se pierde el 20 %). Solo cuenta en productos. */
  eficiencia: string;
  idUnidad: number | null;
  /** Nombre corto de la unidad ('h', 'mn', 'kg'). */
  unidad: string | null;
  idSublista: number | null;
  refSublista: string | null;
  idPuesto: number | null;
  /** 'ref - etiqueta' del puesto de trabajo por defecto. */
  puesto: string | null;
  costoUnitario: string;
  origenCosto: OrigenCosto;
  /** Sin redondear (hasta 8 decimales). */
  costoTotal: string;
  calculo: CalculoLinea;
  horas: string | null;
  costoSublista: string | null;
  avisos: AvisoCosto[];
}

export interface FichaListaMateriales extends Omit<
  CabeceraLeida,
  'cantidad' | 'eficiencia' | 'duracion'
> {
  existeProducto: boolean;
  cantidad: string;
  eficiencia: string | null;
  /** Duración estimada en segundos enteros (Bom::$duration), null si no tiene. */
  duracion: number | null;
  productos: LineaListaMateriales[];
  servicios: LineaListaMateriales[];
  costo: {
    /** Redondeado a los decimales de totales de la configuración. */
    total: string;
    /** Costo por unidad fabricada, redondeado a los decimales de precios unitarios. */
    unitario: string;
    decimalesTotal: number;
    decimalesUnitario: number;
    /** Módulo de puestos de trabajo activo (el costo de los servicios usa la tarifa del puesto). */
    puestosActivos: boolean;
  };
}

/** Las sublistas se cargan por niveles; más profundo que esto, la línea queda sin sublista. */
const MAX_NIVELES = 20;
const d = (v: string | null) => (v === null ? null : Decimal.desdeTexto(v));
/** Cantidad sin ceros de sobra ('1.00000000' → '1'). */
const limpio = (v: string) => Decimal.desdeTexto(v).toString();

/** getDolGlobalInt con el valor por defecto de Conf::setValues si la constante no existe. */
function decimales(valor: string | undefined, porDefecto: number): number {
  if (valor === undefined) return porDefecto;
  const n = Number.parseInt(valor.trim(), 10);
  return Number.isFinite(n) ? Math.min(Math.max(n, 0), 8) : 0;
}

/** Listas de materiales de la aplicación web (reemplaza bom/bom_list.php y bom_card.php). */
@Injectable()
export class ListasMaterialesService {
  constructor(
    private readonly repositorio: ListasMaterialesRepositorio,
    private readonly constantes: ConstantesService,
  ) {}

  consultar(
    entity: number,
    entrada: unknown,
  ): Promise<{ filas: ListaMaterialesFila[]; total: number }> {
    return this.repositorio.consultar(validarConsulta(CAMPOS_LISTA_MATERIALES, entrada), entity);
  }

  /** Ficha: cabecera, líneas separadas en productos y servicios, y costo (Bom::calculateCosts). */
  async ficha(entity: number, id: number): Promise<FichaListaMateriales> {
    const cabecera = await this.repositorio.cabecera(id, entity);
    if (!cabecera) throw new NotFoundException({ error: 'La lista de materiales no existe.' });

    // Líneas propias y de las sublistas, por niveles (cada lista se lee una sola vez).
    const lineas = await this.repositorio.lineas([id]);
    const porLista = new Map<number, LineaLeida[]>([[id, lineas]]);
    const cantidades = new Map<number, string | null>();
    const vistas = new Set([id]);
    let pendientes = sublistasDe(lineas, vistas);
    for (let nivel = 0; pendientes.length > 0 && nivel < MAX_NIVELES; nivel++) {
      const [cant, hijas] = await Promise.all([
        this.repositorio.cantidades(pendientes, entity),
        this.repositorio.lineas(pendientes),
      ]);
      // Una sublista que no existe (o es de otra entidad) no entra: su línea queda con aviso.
      const existentes = pendientes.filter((i) => cant.has(i));
      for (const idHija of existentes) {
        cantidades.set(idHija, cant.get(idHija) ?? null);
        porLista.set(
          idHija,
          hijas.filter((l) => l.idLista === idHija),
        );
      }
      pendientes = sublistasDe(
        hijas.filter((l) => existentes.includes(l.idLista)),
        vistas,
      );
    }

    const todas = [...porLista.values()].flat();
    const [precios, config] = await Promise.all([
      this.repositorio.preciosProveedor([...new Set(todas.map((l) => l.idProducto))], entity),
      this.constantes.valores([
        'MAIN_MAX_DECIMALS_UNIT',
        'MAIN_MAX_DECIMALS_TOT',
        'MAIN_MODULE_WORKSTATION',
      ]),
    ]);
    const precioProveedor = new Map<number, Decimal | null>();
    for (const idProducto of new Set(todas.map((l) => l.idProducto))) {
      precioProveedor.set(
        idProducto,
        precioMinimoProveedor(
          precios
            .filter((p) => p.idProducto === idProducto)
            .map((p) => ({ unitario: Decimal.desdeTexto(p.unitario), descuento: d(p.descuento) })),
        ),
      );
    }
    const paraCosto = (idLista: number, cantidad: string | null): ListaParaCosto => ({
      id: idLista,
      cantidad: Decimal.desdeTexto(cantidad ?? '0'),
      lineas: (porLista.get(idLista) ?? []).map((l) => lineaParaCosto(l, precioProveedor)),
    });
    const modulo = (config.get('MAIN_MODULE_WORKSTATION') ?? '').trim();
    const opciones = {
      decimalesUnitario: decimales(config.get('MAIN_MAX_DECIMALS_UNIT'), 5),
      decimalesTotal: decimales(config.get('MAIN_MAX_DECIMALS_TOT'), 2),
      puestosActivos: modulo !== '' && modulo !== '0',
      sublistas: new Map([...cantidades].map(([i, c]) => [i, paraCosto(i, c)])),
    };
    const costo = calcularCostoLista(paraCosto(id, cabecera.cantidad), opciones);
    const costoPorLinea = new Map(costo.lineas.map((c) => [c.id, c]));

    const salida = lineas.map((l): LineaListaMateriales => {
      const c = costoPorLinea.get(l.id)!;
      return {
        id: l.id,
        posicion: l.posicion,
        idProducto: l.idProducto,
        refProducto: l.refProducto,
        nombreProducto: l.nombreProducto,
        existeProducto: l.refProducto !== null,
        cantidad: limpio(l.cantidad),
        cantidadCongelada: l.cantidadCongelada,
        sinMovimientoStock: l.sinMovimientoStock,
        eficiencia: limpio(l.eficiencia),
        idUnidad: l.idUnidad,
        unidad: l.unidad ? (l.unidad.corta ?? l.unidad.etiqueta) : null,
        idSublista: l.idSublista,
        refSublista: l.refSublista,
        idPuesto: l.idPuesto,
        puesto: l.puesto
          ? l.puesto.etiqueta
            ? `${l.puesto.ref} - ${l.puesto.etiqueta}`
            : l.puesto.ref
          : null,
        costoUnitario: c.costoUnitario.toString(),
        origenCosto: c.origen,
        costoTotal: c.costoTotal.toString(),
        calculo: c.calculo,
        horas: c.horas?.toString() ?? null,
        costoSublista: c.costoSublista?.toString() ?? null,
        avisos: c.avisos,
      };
    });

    return {
      ...cabecera,
      existeProducto: cabecera.idProducto !== null && cabecera.refProducto !== null,
      cantidad: limpio(cabecera.cantidad ?? '0'),
      eficiencia: cabecera.eficiencia === null ? null : limpio(cabecera.eficiencia),
      duracion: cabecera.duracion === null ? null : Math.trunc(Number(cabecera.duracion)),
      // Como la ficha del ERP clásico: servicios los de tipo servicio; el resto (y los productos
      // que ya no existen) en productos.
      productos: salida.filter((_, i) => !esServicio(lineas[i])),
      servicios: salida.filter((_, i) => esServicio(lineas[i])),
      costo: {
        total: costo.costoTotal.toString(),
        unitario: costo.costoUnitario.toString(),
        decimalesTotal: opciones.decimalesTotal,
        decimalesUnitario: opciones.decimalesUnitario,
        puestosActivos: opciones.puestosActivos,
      },
    };
  }
}

const esServicio = (l: LineaLeida) => l.tipoProducto !== null && l.tipoProducto !== 0;

/** Sublistas que usan esas líneas y todavía no se pidieron (quedan marcadas como pedidas). */
function sublistasDe(lineas: LineaLeida[], vistas: Set<number>): number[] {
  const nuevas = [
    ...new Set(
      lineas.map((l) => l.idSublista).filter((i): i is number => i !== null && !vistas.has(i)),
    ),
  ];
  for (const i of nuevas) vistas.add(i);
  return nuevas;
}

function lineaParaCosto(l: LineaLeida, precios: Map<number, Decimal | null>): LineaParaCosto {
  return {
    id: l.id,
    producto:
      l.refProducto === null
        ? null
        : {
            tipo: l.tipoProducto ?? 0,
            precioCosto: d(l.precioCosto),
            pmp: d(l.pmp),
            duracion: l.duracion,
          },
    precioProveedor: precios.get(l.idProducto) ?? null,
    cantidad: Decimal.desdeTexto(l.cantidad),
    eficiencia: Decimal.desdeTexto(l.eficiencia),
    idUnidad: l.idUnidad,
    unidad: l.unidad ? { escala: l.unidad.escala, tipo: l.unidad.tipo } : null,
    idSublista: l.idSublista,
    idPuesto: l.idPuesto,
    puesto: l.puesto
      ? { tarifaOperario: d(l.puesto.tarifaOperario), tarifaMaquina: d(l.puesto.tarifaMaquina) }
      : null,
  };
}
