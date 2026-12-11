import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { ConsultaServidor } from '../../nucleo/grilla/consulta-servidor';

/** Estados del filtro "Mostrar" (como productos.php del ERP actual). */
export const ESTADOS_PRODUCTO_TIENDA: Record<string, string> = {
  pendientes: 'Pendiente',
  errores: 'Con error',
  sinvincular: 'Sin vincular',
  omitidos: 'Omitido',
  excluidos: 'Excluido',
  aldia: 'Al día',
};

/** Columnas que el servidor sabe ordenar. */
export const ORDENABLES_PRODUCTO_TIENDA = [
  'id',
  'ref',
  'nombre',
  'ecommerce',
  'datos',
  'fechaDatos',
  'precio',
  'fechaPrecio',
  'imagen',
  'fechaImagen',
  'stock',
  'fechaStock',
  'idTienda',
  'fechaEnvio',
  'ultimaAccion',
  'fechaError',
  'intentos',
  'excluido',
  'modificado',
] as const;

export interface ProductoTiendaFila {
  id: number;
  ref: string | null;
  nombre: string | null;
  ecommerce: boolean;
  enCola: boolean;
  datos: boolean;
  fechaDatos: string | null;
  precio: boolean;
  fechaPrecio: string | null;
  imagen: boolean;
  fechaImagen: string | null;
  stock: boolean;
  fechaStock: string | null;
  idTienda: number | null;
  fechaEnvio: string | null;
  ultimaAccion: string | null;
  error: string | null;
  tipoError: 'datos' | 'red' | null;
  fechaError: string | null;
  intentos: number;
  excluido: boolean;
}

export interface EstadoTienda {
  pendientes: number;
  datos: number;
  precio: number;
  imagen: number;
  stock: number;
  errores: number;
  red: number;
  excluidos: number;
  enTienda: number;
  publicados: number;
  sincronizacion: 'activa' | 'pausa' | 'deshabilitada';
  campos: string[];
  sitio: string | null;
  ultimaEjecucion: {
    fecha: string;
    total: number;
    creados: number;
    actualizados: number;
    retirados: number;
    errores: number;
  } | null;
}

const BASE = '/api/web/tienda-en-linea/productos';

/** Resultado de un envío a la tienda. */
export interface ResumenEnvioTienda {
  total: number;
  creados: number;
  actualizados: number;
  retirados: number;
  omitidos: number;
  errores: number;
  detalle: string[];
  error: string | null;
}

@Injectable({ providedIn: 'root' })
export class TiendaApi {
  private readonly http = inject(HttpClient);

  estado(): Promise<EstadoTienda> {
    return firstValueFrom(this.http.get<EstadoTienda>(`${BASE}/estado`));
  }

  consultar(c: ConsultaServidor): Promise<{ filas: ProductoTiendaFila[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: ProductoTiendaFila[]; total: number }>(`${BASE}/consulta`, c),
    );
  }

  marcarPendientes(ids: number[]): Promise<{ productos: number }> {
    return firstValueFrom(this.http.post<{ productos: number }>(`${BASE}/pendientes`, { ids }));
  }

  encolarTodos(): Promise<{ productos: number }> {
    return firstValueFrom(this.http.post<{ productos: number }>(`${BASE}/encolar-todos`, {}));
  }

  /** Envía ya los pendientes a la tienda (como la tarea programada). */
  enviarPendientes(): Promise<ResumenEnvioTienda> {
    return firstValueFrom(this.http.post<ResumenEnvioTienda>(`${BASE}/enviar-pendientes`, {}));
  }

  /** Envía ya los productos elegidos; `forzar` reenvía también las imágenes. */
  enviar(ids: number[], forzar: boolean): Promise<ResumenEnvioTienda> {
    return firstValueFrom(this.http.post<ResumenEnvioTienda>(`${BASE}/enviar`, { ids, forzar }));
  }

  excluir(ids: number[], excluir: boolean): Promise<{ productos: number }> {
    return firstValueFrom(
      this.http.post<{ productos: number }>(`${BASE}/excluir`, { ids, excluir }),
    );
  }
}

export type TipoClienteTienda = 'societe' | 'contact';

/** Estados de un cliente en la cola. */
export const ESTADOS_CLIENTE_TIENDA: Record<string, string> = {
  pendiente: 'Pendiente',
  error: 'Con error',
  omitido: 'Omitido',
  enviado: 'Enviado',
};

export const ORDENABLES_CLIENTE_TIENDA = [
  'id',
  'nombre',
  'correo',
  'documento',
  'marcado',
  'idTienda',
  'fechaCambio',
  'fechaEnvio',
  'ultimaAccion',
] as const;

export interface ClienteTiendaFila {
  id: number;
  nombre: string | null;
  correo: string | null;
  documento: string | null;
  marcado: boolean;
  enCola: boolean;
  pendiente: boolean;
  idTienda: number | null;
  fechaCambio: string | null;
  fechaEnvio: string | null;
  ultimaAccion: string | null;
  error: string | null;
  tipoError: string | null;
  fechaError: string | null;
}

export interface ResumenClientesTienda {
  marcados: number;
  enTienda: number;
  pendientes: number;
  errores: number;
}

const CLIENTES = '/api/web/tienda-en-linea/clientes';

/** Resultado de enviar clientes a la tienda (`detalle` solo al enviar los elegidos). */
export interface ResumenClientesEnviados {
  enviados: number;
  omitidos: number;
  errores: number;
  detalle?: string[];
}

/** Resultado de enviar promociones a la tienda. */
export interface ResumenPromocionesEnviadas {
  enviadas: number;
  errores: number;
  detalle: string[];
}

@Injectable({ providedIn: 'root' })
export class ClientesTiendaApi {
  private readonly http = inject(HttpClient);

  resumen(tipo: TipoClienteTienda): Promise<ResumenClientesTienda> {
    return firstValueFrom(this.http.get<ResumenClientesTienda>(`${CLIENTES}/${tipo}/resumen`));
  }

  consultar(
    tipo: TipoClienteTienda,
    c: ConsultaServidor,
  ): Promise<{ filas: ClienteTiendaFila[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: ClienteTiendaFila[]; total: number }>(
        `${CLIENTES}/${tipo}/consulta`,
        c,
      ),
    );
  }

  marcarPendientes(tipo: TipoClienteTienda, ids: number[]): Promise<{ clientes: number }> {
    return firstValueFrom(
      this.http.post<{ clientes: number }>(`${CLIENTES}/${tipo}/pendientes`, { ids }),
    );
  }

  /** Envía ya los elegidos (máximo 50). */
  enviar(tipo: TipoClienteTienda, ids: number[]): Promise<ResumenClientesEnviados> {
    return firstValueFrom(
      this.http.post<ResumenClientesEnviados>(`${CLIENTES}/${tipo}/enviar`, { ids }),
    );
  }

  /** Envía ya los clientes pendientes (terceros y contactos). */
  enviarPendientes(tipo: TipoClienteTienda): Promise<ResumenClientesEnviados> {
    return firstValueFrom(
      this.http.post<ResumenClientesEnviados>(`${CLIENTES}/${tipo}/enviar-pendientes`, {}),
    );
  }

  encolarTodos(tipo: TipoClienteTienda): Promise<{ clientes: number }> {
    return firstValueFrom(
      this.http.post<{ clientes: number }>(`${CLIENTES}/${tipo}/encolar-todos`, {}),
    );
  }
}

/** Situación de una promoción frente a la tienda. */
export const ESTADOS_PROMOCION_TIENDA: Record<string, string> = {
  pendiente: 'Pendiente de envío',
  enviada: 'En la tienda',
  error: 'Con error',
  noSeEnvia: 'No se envía',
  sinEnviar: 'Sin enviar',
  borrada: 'Borrada de la tienda',
};

export const ORDENABLES_PROMOCION_TIENDA = [
  'id',
  'codigo',
  'descripcion',
  'activa',
  'porcentaje',
  'descuento',
  'inicio',
  'fin',
  'productos',
  'idTienda',
  'ultimaAccion',
  'fechaEnvio',
] as const;

export interface PromocionTiendaFila {
  id: number;
  codigo: string | null;
  descripcion: string | null;
  estadoErp: number;
  tipo: number;
  descuento: string | null;
  inicio: string | null;
  fin: string | null;
  productos: number;
  estado: string;
  idTienda: number | null;
  ultimaAccion: string | null;
  fechaEnvio: string | null;
  error: string | null;
  fechaError: string | null;
}

export interface ResumenPromocionesTienda {
  pendientes: number;
  enviadas: number;
  errores: number;
  activasPorcentaje: number;
  envioManual: boolean;
}

const PROMOCIONES = '/api/web/tienda-en-linea/promociones';

@Injectable({ providedIn: 'root' })
export class PromocionesTiendaApi {
  private readonly http = inject(HttpClient);

  resumen(): Promise<ResumenPromocionesTienda> {
    return firstValueFrom(this.http.get<ResumenPromocionesTienda>(`${PROMOCIONES}/resumen`));
  }

  /** Envía ya las elegidas (máximo 50). */
  enviar(ids: number[]): Promise<ResumenPromocionesEnviadas> {
    return firstValueFrom(
      this.http.post<ResumenPromocionesEnviadas>(`${PROMOCIONES}/enviar`, { ids }),
    );
  }

  /** Envía ya las activas de descuento porcentual vigentes. */
  enviarActivas(): Promise<ResumenPromocionesEnviadas> {
    return firstValueFrom(
      this.http.post<ResumenPromocionesEnviadas>(`${PROMOCIONES}/enviar-activas`, {}),
    );
  }

  /** Borra la promoción de la tienda. */
  borrar(id: number): Promise<{ ok: boolean; accion: string; error: string }> {
    return firstValueFrom(
      this.http.delete<{ ok: boolean; accion: string; error: string }>(
        `${PROMOCIONES}/${id}/tienda`,
      ),
    );
  }

  consultar(c: ConsultaServidor): Promise<{ filas: PromocionTiendaFila[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: PromocionTiendaFila[]; total: number }>(
        `${PROMOCIONES}/consulta`,
        c,
      ),
    );
  }
}

export interface ConfiguracionTienda {
  url: string;
  tieneClave: boolean;
  habilitado: boolean;
  pausado: boolean;
  categoriaRaiz: number | null;
  categoriaExcluir: number | null;
  categoriaDefecto: string;
  campos: string[];
  camposDisponibles: Array<{ valor: string; etiqueta: string }>;
  ivaCero: 'exento' | '0';
  bodegas: number[];
  controlarStock: boolean;
  exigirImagen: boolean;
  maxImagenes: number;
  prefijo: string;
  prefijoEnUso: boolean;
  contactoDocTercero: boolean;
}

export type DatosConfiguracionTienda = Omit<
  ConfiguracionTienda,
  'tieneClave' | 'camposDisponibles' | 'prefijoEnUso'
> & { clave: string };

/** /api/web/tienda-en-linea/configuracion (admin/setup.php). Solo administradores. */
@Injectable({ providedIn: 'root' })
export class ConfigTiendaApi {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/web/tienda-en-linea/configuracion';

  configuracion(): Promise<ConfiguracionTienda> {
    return firstValueFrom(this.http.get<ConfiguracionTienda>(this.base));
  }

  guardar(datos: DatosConfiguracionTienda): Promise<{ mensaje: string; avisos: string[] }> {
    return firstValueFrom(this.http.put<{ mensaje: string; avisos: string[] }>(this.base, datos));
  }

  probar(): Promise<{ ok: boolean; mensaje: string; avisos: string[] }> {
    return firstValueFrom(
      this.http.post<{ ok: boolean; mensaje: string; avisos: string[] }>(`${this.base}/probar`, {}),
    );
  }

  categoriasTienda(): Promise<{
    categorias: Array<{ slug: string; nombre: string }> | null;
    error: string | null;
  }> {
    return firstValueFrom(
      this.http.get<{
        categorias: Array<{ slug: string; nombre: string }> | null;
        error: string | null;
      }>(`${this.base}/categorias-tienda`),
    );
  }
}

export interface CategoriaDeLaTienda {
  slug: string;
  nombre: string;
  subcategorias: Array<{ slug: string; nombre: string }>;
}

export interface CategoriaTiendaFila {
  id: number;
  nombre: string;
  ruta: string;
  productos: number;
  /** "pasillo/sub", "pasillo/" (toda la categoría) o "" (sin asociar). */
  valor: string;
  auto: boolean;
}

export interface PantallaCategoriasTienda {
  categoriasTienda: CategoriaDeLaTienda[] | null;
  error: string | null;
  filas: CategoriaTiendaFila[];
  conRaiz: boolean;
  sinAsociar: number;
}

@Injectable({ providedIn: 'root' })
export class CategoriasTiendaApi {
  private readonly http = inject(HttpClient);
  private readonly base = '/api/web/tienda-en-linea/categorias';

  pantalla(): Promise<PantallaCategoriasTienda> {
    return firstValueFrom(this.http.get<PantallaCategoriasTienda>(this.base));
  }

  guardar(
    cambios: Array<{ id: number; valor: string }>,
    reenviar: boolean,
  ): Promise<{ actualizadas: number; productos: number; mensaje: string }> {
    return firstValueFrom(
      this.http.put<{ actualizadas: number; productos: number; mensaje: string }>(this.base, {
        cambios,
        reenviar,
      }),
    );
  }

  asociarPorNombre(): Promise<{ asociadas: number; mensaje: string }> {
    return firstValueFrom(
      this.http.post<{ asociadas: number; mensaje: string }>(`${this.base}/asociar-por-nombre`, {}),
    );
  }
}
