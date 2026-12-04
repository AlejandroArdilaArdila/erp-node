import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';

/**
 * Contrato de `POST /api/web/terceros/consulta` (apps/api, ListadoTercerosService). Los nombres de
 * campo y operador son los de la API; validar allá cualquier cambio.
 */
export type CampoTercero =
  | 'id'
  | 'documento'
  | 'nombre'
  | 'alias'
  | 'correo'
  | 'direccion'
  | 'telefono'
  | 'ciudad'
  | 'departamento'
  | 'region'
  | 'pais'
  | 'tipoTercero'
  | 'url'
  | 'codigoCliente'
  | 'codigoProveedor'
  | 'fechaCreacion'
  | 'estado'
  | 'naturaleza';

export type Operador =
  | 'contiene'
  | 'empiezaCon'
  | 'terminaCon'
  | 'igual'
  | 'distinto'
  | 'mayor'
  | 'mayorIgual'
  | 'menor'
  | 'menorIgual';

export interface FiltroTerceros {
  campo: CampoTercero;
  operador: Operador;
  /** Se cumple si cumple alguno (OR). Fechas como `YYYY-MM-DD`. */
  valores: Array<string | number>;
}

export interface ConsultaTerceros {
  desde: number;
  cantidad: number;
  orden: { campo: Exclude<CampoTercero, 'naturaleza'>; descendente: boolean } | null;
  /** Se cumplen todos (AND). */
  filtros: FiltroTerceros[];
}

export interface TerceroFila {
  id: number;
  documento: string | null;
  nombre: string;
  alias: string | null;
  correo: string | null;
  direccion: string | null;
  telefono: string | null;
  ciudad: string | null;
  departamento: string | null;
  region: string | null;
  pais: string | null;
  tipoTercero: string | null;
  url: string | null;
  codigoCliente: string | null;
  codigoProveedor: string | null;
  /** `YYYY-MM-DD HH:mm:ss`, hora local. */
  fechaCreacion: string | null;
  estado: number;
  /** "Cliente", "Proveedor", "Cliente / Proveedor", "Prospecto" o "N/A". */
  naturaleza: string;
}

/** Campos que se editan en la ficha (contrato de POST/PUT /api/web/terceros). */
export interface DatosTercero {
  nombre: string;
  alias: string | null;
  tipoDocumento: string | null;
  documento: string | null;
  /** 0 ninguno, 1 cliente, 2 cliente potencial, 3 los dos. */
  cliente: 0 | 1 | 2 | 3;
  proveedor: boolean;
  /** Vacío: se asigna al guardar. */
  codigoCliente: string | null;
  codigoProveedor: string | null;
  activo: boolean;
  direccion: string | null;
  idPais: number;
  idDepartamento: number | null;
  /** Colombia: ciudad del diccionario DIAN (define código DANE y departamento). */
  idCiudad: number | null;
  codigoPostal: string | null;
  ciudadExtranjera: string | null;
  telefono: string | null;
  movil: string | null;
  fax: string | null;
  correo: string | null;
  web: string | null;
  ciiu: string[];
  sujetoIva: boolean;
  idTipoTercero: number | null;
  idEmpleados: number | null;
  /** Texto decimal. */
  capital: string | null;
  idRetencionIva: number | null;
  idsComerciales: number[];
  /** Categorías de cliente y de proveedor; null al enviar: se conservan las que tiene. */
  idsCategoriasCliente: number[] | null;
  idsCategoriasProveedor: number[] | null;
  idClasificacionTributaria: number | null;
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

export interface TerceroFicha extends DatosTercero {
  id: number;
  pais: string | null;
  codigoPais: string | null;
  departamento: string | null;
  ciudad: string | null;
  cupoActual: string;
  creado: string | null;
  modificado: string | null;
  creadoPor: string | null;
  /** DV DIAN (solo NIT). */
  dv: number | null;
}

export interface Opcion {
  id: number;
  texto: string;
}

export interface CatalogosTercero {
  tiposDocumento: Array<{ codigo: string; texto: string }>;
  paises: Array<{ id: number; codigo: string | null; texto: string }>;
  departamentos: Opcion[];
  ciudades: Array<{
    id: number;
    codigo: string | null;
    texto: string;
    departamento: string;
    idDepartamento: number | null;
  }>;
  tiposTercero: Opcion[];
  empleados: Opcion[];
  clasificacionesTributarias: Opcion[];
  retencionesIva: Opcion[];
  ciiu: Array<{ codigo: string; texto: string }>;
  comerciales: Opcion[];
  categoriasCliente: CategoriaTerceroOpcion[];
  categoriasProveedor: CategoriaTerceroOpcion[];
}

/** Categoría para elegir: su ruta ("Padre › Hija") y su código rápido. */
export interface CategoriaTerceroOpcion {
  id: number;
  texto: string;
  codigo: string | null;
}

/** Contacto de un tercero (contrato de /api/web/terceros/:id/contactos). */
export interface DatosContacto {
  nombre: string | null;
  apellido: string;
  tratamiento: string | null;
  cargo: string | null;
  direccion: string | null;
  codigoPostal: string | null;
  ciudad: string | null;
  idPais: number | null;
  idDepartamento: number | null;
  telefono: string | null;
  telefonoPersonal: string | null;
  movil: string | null;
  fax: string | null;
  correo: string | null;
  /** 'YYYY-MM-DD'. */
  cumpleanos: string | null;
  privado: boolean;
  notaPublica: string | null;
  notaPrivada: string | null;
  roles: number[];
  sincronizarEcommerce: boolean;
}

export interface Contacto extends DatosContacto {
  id: number;
  idTercero: number;
  activo: boolean;
  creado: string | null;
  modificado: string | null;
  idCreadoPor: number | null;
}

export interface CatalogosContacto {
  tratamientos: Array<{ codigo: string; texto: string }>;
  roles: Array<{ id: number; grupo: string; texto: string }>;
}

/** Pestaña Cliente (contrato de /api/web/terceros/:id/cliente). */
export interface DatosCliente {
  idCondicionPago: number | null;
  idModoPago: number | null;
  idCuentaBancaria: number | null;
  codigoContable: string | null;
  /** Texto decimal; null = sin límite. */
  limiteCredito: string | null;
  nivelProspecto: string | null;
  estadoProspeccion: number;
}

export interface DocumentoCliente {
  id: number;
  ref: string;
  fecha: string | null;
  fechaLimite: string | null;
  totalSinIva: string;
  estado: number;
  pagado: string | null;
  pagada: boolean;
}

export interface VistaCliente {
  datos: DatosCliente & {
    idTercero: number;
    nombre: string;
    cliente: number;
    activo: boolean;
    codigoCliente: string | null;
    descuentoRelativo: string;
  };
  resumen: {
    saldoPendiente: string;
    saldoVencido: string;
    descuentosDisponibles: string;
    cotizaciones: { cantidad: number; totalAbiertas: string; ultimos: DocumentoCliente[] };
    pedidos: {
      cantidad: number;
      totalEnCurso: string;
      porFacturar: number;
      ultimos: DocumentoCliente[];
    };
    facturas: { cantidad: number; ultimos: DocumentoCliente[] };
  };
  historialDescuento: Array<{
    fecha: string | null;
    porcentaje: string;
    nota: string | null;
    autor: string | null;
  }>;
}

export interface CatalogosCliente {
  condicionesPago: Opcion[];
  modosPago: Opcion[];
  cuentasBancarias: Opcion[];
  nivelesProspecto: Array<{ codigo: string; texto: string }>;
  estadosProspeccion: Opcion[];
}

/** Pestaña Proveedor (contrato de /api/web/terceros/:id/proveedor). */
export interface DatosProveedor {
  idCondicionPago: number | null;
  idModoPago: number | null;
  idCuentaBancaria: number | null;
  codigoContable: string | null;
  idTributarioExterior: string | null;
}

export interface VistaProveedor {
  datos: DatosProveedor & {
    idTercero: number;
    nombre: string;
    proveedor: boolean;
    activo: boolean;
    codigoProveedor: string | null;
    descuentoRelativo: string;
  };
  resumen: {
    saldoPendiente: string;
    saldoVencido: string;
    descuentosDisponibles: string;
    pedidos: {
      cantidad: number;
      totalAbiertos: string;
      porFacturar: number;
      ultimos: DocumentoCliente[];
    };
    facturas: { cantidad: number; ultimos: DocumentoCliente[] };
  };
  historialDescuento: VistaCliente['historialDescuento'];
}

/** Cuenta bancaria del tercero (contrato de /api/web/terceros/:id/cuentas). */
export interface DatosCuenta {
  etiqueta: string;
  banco: string | null;
  numero: string;
  titular: string | null;
  idBancoAch: number | null;
  tipoCuenta: 'S' | 'D';
  iban: string | null;
  bic: string | null;
}

export interface CuentaTercero extends DatosCuenta {
  id: number;
  principal: boolean;
  creada: string | null;
}

/** Colombia (país de la empresa). */
export const ID_COLOMBIA = 70;

@Injectable({ providedIn: 'root' })
export class TercerosApi {
  private catalogosEnCache: Promise<CatalogosTercero> | null = null;
  private catalogosContactoEnCache: Promise<CatalogosContacto> | null = null;
  private catalogosClienteEnCache: Promise<CatalogosCliente> | null = null;

  private readonly http = inject(HttpClient);

  consultar(consulta: ConsultaTerceros): Promise<{ filas: TerceroFila[]; total: number }> {
    return firstValueFrom(
      this.http.post<{ filas: TerceroFila[]; total: number }>(
        '/api/web/terceros/consulta',
        consulta,
      ),
    );
  }

  /** Catálogos de la ficha (se piden una vez por sesión de la página). */
  catalogos(): Promise<CatalogosTercero> {
    this.catalogosEnCache ??= firstValueFrom(
      this.http.get<CatalogosTercero>('/api/web/terceros/catalogos'),
    ).catch((e: unknown) => {
      this.catalogosEnCache = null;
      throw e;
    });
    return this.catalogosEnCache;
  }

  async departamentos(idPais: number): Promise<Opcion[]> {
    const r = await firstValueFrom(
      this.http.get<{ departamentos: Opcion[] }>(`/api/web/terceros/departamentos/${idPais}`),
    );
    return r.departamentos;
  }

  ficha(id: number): Promise<TerceroFicha> {
    return firstValueFrom(this.http.get<TerceroFicha>(`/api/web/terceros/${id}`));
  }

  crear(datos: DatosTercero): Promise<TerceroFicha> {
    return firstValueFrom(this.http.post<TerceroFicha>('/api/web/terceros', datos));
  }

  actualizar(id: number, datos: DatosTercero): Promise<TerceroFicha> {
    return firstValueFrom(this.http.put<TerceroFicha>(`/api/web/terceros/${id}`, datos));
  }

  recalcularCupo(id: number): Promise<TerceroFicha> {
    return firstValueFrom(
      this.http.post<TerceroFicha>(`/api/web/terceros/${id}/cupo/recalcular`, {}),
    );
  }

  eliminable(id: number): Promise<{ eliminable: boolean; motivos: string[] }> {
    return firstValueFrom(
      this.http.get<{ eliminable: boolean; motivos: string[] }>(
        `/api/web/terceros/${id}/eliminable`,
      ),
    );
  }

  eliminar(id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`/api/web/terceros/${id}`));
  }

  // ── Contactos ──────────────────────────────────────────────────────────────────────────

  catalogosContacto(): Promise<CatalogosContacto> {
    this.catalogosContactoEnCache ??= firstValueFrom(
      this.http.get<CatalogosContacto>('/api/web/terceros-catalogos/contactos'),
    ).catch((e: unknown) => {
      this.catalogosContactoEnCache = null;
      throw e;
    });
    return this.catalogosContactoEnCache;
  }

  async contactos(idTercero: number): Promise<Contacto[]> {
    const r = await firstValueFrom(
      this.http.get<{ contactos: Contacto[] }>(`/api/web/terceros/${idTercero}/contactos`),
    );
    return r.contactos;
  }

  crearContacto(idTercero: number, datos: DatosContacto): Promise<Contacto> {
    return firstValueFrom(
      this.http.post<Contacto>(`/api/web/terceros/${idTercero}/contactos`, datos),
    );
  }

  actualizarContacto(idTercero: number, id: number, datos: DatosContacto): Promise<Contacto> {
    return firstValueFrom(
      this.http.put<Contacto>(`/api/web/terceros/${idTercero}/contactos/${id}`, datos),
    );
  }

  estadoContacto(idTercero: number, id: number, activo: boolean): Promise<Contacto> {
    return firstValueFrom(
      this.http.put<Contacto>(`/api/web/terceros/${idTercero}/contactos/${id}/estado`, { activo }),
    );
  }

  contactoEliminable(
    idTercero: number,
    id: number,
  ): Promise<{ eliminable: boolean; motivos: string[] }> {
    return firstValueFrom(
      this.http.get<{ eliminable: boolean; motivos: string[] }>(
        `/api/web/terceros/${idTercero}/contactos/${id}/eliminable`,
      ),
    );
  }

  eliminarContacto(idTercero: number, id: number): Promise<void> {
    return firstValueFrom(this.http.delete<void>(`/api/web/terceros/${idTercero}/contactos/${id}`));
  }

  // ── Cliente ────────────────────────────────────────────────────────────────────────────

  catalogosCliente(): Promise<CatalogosCliente> {
    this.catalogosClienteEnCache ??= firstValueFrom(
      this.http.get<CatalogosCliente>('/api/web/terceros-catalogos/cliente'),
    ).catch((e: unknown) => {
      this.catalogosClienteEnCache = null;
      throw e;
    });
    return this.catalogosClienteEnCache;
  }

  cliente(idTercero: number): Promise<VistaCliente> {
    return firstValueFrom(this.http.get<VistaCliente>(`/api/web/terceros/${idTercero}/cliente`));
  }

  actualizarCliente(idTercero: number, datos: DatosCliente): Promise<VistaCliente> {
    return firstValueFrom(
      this.http.put<VistaCliente>(`/api/web/terceros/${idTercero}/cliente`, datos),
    );
  }

  cambiarDescuento(idTercero: number, porcentaje: string, nota: string): Promise<VistaCliente> {
    return firstValueFrom(
      this.http.post<VistaCliente>(`/api/web/terceros/${idTercero}/cliente/descuento`, {
        porcentaje,
        nota,
      }),
    );
  }

  // ── Proveedor ──────────────────────────────────────────────────────────────────────────

  proveedor(idTercero: number): Promise<VistaProveedor> {
    return firstValueFrom(
      this.http.get<VistaProveedor>(`/api/web/terceros/${idTercero}/proveedor`),
    );
  }

  actualizarProveedor(idTercero: number, datos: DatosProveedor): Promise<VistaProveedor> {
    return firstValueFrom(
      this.http.put<VistaProveedor>(`/api/web/terceros/${idTercero}/proveedor`, datos),
    );
  }

  cambiarDescuentoProveedor(
    idTercero: number,
    porcentaje: string,
    nota: string,
  ): Promise<VistaProveedor> {
    return firstValueFrom(
      this.http.post<VistaProveedor>(`/api/web/terceros/${idTercero}/proveedor/descuento`, {
        porcentaje,
        nota,
      }),
    );
  }

  // ── Cuentas bancarias ──────────────────────────────────────────────────────────────────

  async bancosAch(): Promise<Array<{ id: number; codigo: string; texto: string }>> {
    const r = await firstValueFrom(
      this.http.get<{ bancos: Array<{ id: number; codigo: string; texto: string }> }>(
        '/api/web/terceros-catalogos/bancos-ach',
      ),
    );
    return r.bancos;
  }

  private async cuentasDe(peticion: Promise<{ cuentas: CuentaTercero[] }>) {
    return (await peticion).cuentas;
  }

  cuentas(idTercero: number): Promise<CuentaTercero[]> {
    return this.cuentasDe(
      firstValueFrom(
        this.http.get<{ cuentas: CuentaTercero[] }>(`/api/web/terceros/${idTercero}/cuentas`),
      ),
    );
  }

  crearCuenta(idTercero: number, datos: DatosCuenta): Promise<CuentaTercero[]> {
    return this.cuentasDe(
      firstValueFrom(
        this.http.post<{ cuentas: CuentaTercero[] }>(
          `/api/web/terceros/${idTercero}/cuentas`,
          datos,
        ),
      ),
    );
  }

  actualizarCuenta(idTercero: number, id: number, datos: DatosCuenta): Promise<CuentaTercero[]> {
    return this.cuentasDe(
      firstValueFrom(
        this.http.put<{ cuentas: CuentaTercero[] }>(
          `/api/web/terceros/${idTercero}/cuentas/${id}`,
          datos,
        ),
      ),
    );
  }

  marcarCuentaPrincipal(idTercero: number, id: number): Promise<CuentaTercero[]> {
    return this.cuentasDe(
      firstValueFrom(
        this.http.put<{ cuentas: CuentaTercero[] }>(
          `/api/web/terceros/${idTercero}/cuentas/${id}/principal`,
          {},
        ),
      ),
    );
  }

  eliminarCuenta(idTercero: number, id: number): Promise<CuentaTercero[]> {
    return this.cuentasDe(
      firstValueFrom(
        this.http.delete<{ cuentas: CuentaTercero[] }>(
          `/api/web/terceros/${idTercero}/cuentas/${id}`,
        ),
      ),
    );
  }
}
