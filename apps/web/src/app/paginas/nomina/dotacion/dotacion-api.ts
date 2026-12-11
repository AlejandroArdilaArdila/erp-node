import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { descargarArchivo } from '../../../nucleo/descargar-archivo';
import { BASE, type Opcion } from '../comun/api-comun';

// ---- Dotación (API de Yeison, web/nomina/dotacion) ----

export interface OpcionTexto {
  id: string;
  label: string;
}

export type FormaDotacion = 'FISICA' | 'VALE' | 'TARJETA';

export type CanalAvisoDotacion = 'no' | 'app' | 'email' | 'app,email';

export interface ContratoDotacion {
  id: number;
  label: string;
  por_defecto: boolean;
  aplica: boolean;
}

export interface ConfigDotacionWeb {
  activa: 0 | 1;
  forma: FormaDotacion;
  /** Texto decimal. */
  tope_smmlv: string;
  meses_minimos: number;
  /** MM-DD. */
  fechas: string[];
  emisor_predeterminado: number | null;
  acta_tipo: number | null;
  avisos: {
    aviso_empleado: CanalAvisoDotacion;
    aviso_entregadores: CanalAvisoDotacion;
    entregadores: number[];
    dias_recordatorio: number;
  };
  canales_aviso: OpcionTexto[];
  usuarios: Opcion[];
  actas: Opcion[];
  inventario: {
    activo: 0 | 1;
    fk_entrepot: number | null;
    causa: string;
    /** Módulo de inventario de Dolibarr activo. */
    modulo: 0 | 1;
    bodegas: Opcion[];
    causas: OpcionTexto[];
  };
  contratos: ContratoDotacion[];
  formas: OpcionTexto[];
}

export interface CatalogosDotacion {
  formas: OpcionTexto[];
  tipos_elemento: OpcionTexto[];
  tipos_medida: OpcionTexto[];
  tipos_emisor: OpcionTexto[];
  formatos_carga: OpcionTexto[];
}

export interface RespuestaConfigDotacion {
  config: ConfigDotacionWeb;
  catalogos: CatalogosDotacion;
  /** AAAA-MM-DD. */
  proxima_fecha: string;
}

export interface EmisorDotacion {
  rowid: number;
  label: string;
  fk_soc: number | null;
  tercero: string | null;
  nit: string | null;
  tipo: string;
  tipo_label: string;
  formato_carga: string;
  formato_label: string;
  meses_inactividad: number | null;
  saldo_minimo: string;
  costo_reposicion: string;
  sin_efectivo: number;
}

export interface ProductoElementoDotacion {
  medida: string;
  fk_product: number;
  ref: string;
  label: string;
}

export interface ElementoDotacion {
  rowid: number;
  label: string;
  productos: ProductoElementoDotacion[];
  productos_txt: string;
  tipo: string;
  tipo_label: string;
  tipo_medida: string;
  tipo_medida_label: string;
  /** En cuántos grupos activos está. */
  grupos: number;
}

export interface ElementoGrupoDotacion {
  fk_elemento: number;
  label: string;
  cantidad: number;
  tipo: string;
  tipo_medida: string;
}

export interface GrupoDotacion {
  rowid: number;
  label: string;
  forma_entrega: string | null;
  forma_label: string;
  note: string | null;
  elementos: ElementoGrupoDotacion[];
  cargos: string[];
  empleados: number;
}

export interface CargoDotacion {
  cargo: string;
  empleados: number;
  con_derecho: number;
  fk_grupo: number | null;
  grupo: string | null;
}

export interface GruposDotacion {
  grupos: GrupoDotacion[];
  cargos: CargoDotacion[];
}

export interface CriterioDotacion {
  clave: 'contrato' | 'salario' | 'antiguedad';
  ok: boolean;
  texto: string;
  detalle: string;
}

export type AplicaDotacion = 'AUTO' | 'SI' | 'NO';

export interface MedidaFichaDotacion {
  tipo: string;
  label: string;
  valor: string;
  requerida: boolean;
  elementos: string[];
}

/** Ficha de dotación del empleado (pestaña Dotación del Perfil de Nómina). */
export interface FichaDotacion {
  activa: 0 | 1;
  fecha_limite: string;
  empleado: {
    fk_user: number;
    nombre: string;
    cedula: string | null;
    cargo: string;
    activo: boolean;
    salario: string;
    fechaingreso: string | null;
    criterios: CriterioDotacion[];
    aplica_automatico: boolean;
    aplica_manual: AplicaDotacion;
    motivo: string | null;
    aplica: boolean;
    fk_grupo_manual: number | null;
    fk_grupo_cargo: number | null;
    fk_grupo: number | null;
    forma_manual: FormaDotacion | null;
  };
  grupo: GrupoDotacion | null;
  origen_grupo: 'empleado' | 'cargo' | null;
  forma: FormaDotacion;
  forma_label: string;
  origen_forma: 'empleado' | 'grupo' | 'general';
  medidas: MedidaFichaDotacion[];
  grupos: Opcion[];
  formas: OpcionTexto[];
  sugerencias_medida: Record<string, string[]>;
}

export interface PeriodoDotacion {
  rowid: number;
  fecha_limite: string;
  label: string;
  estado: 'ABIERTO' | 'CERRADO' | string;
  valor_defecto: string;
  note: string | null;
  total: number;
  entregadas: number;
  pendientes: number;
  no_entregadas: number;
}

export interface InfoPeriodosDotacion {
  periodos: PeriodoDotacion[];
  sugeridas: Array<{ fecha: string; label: string }>;
  emisores: Array<{ id: number; label: string; tipo: string }>;
  formas: OpcionTexto[];
  activa: 0 | 1;
  puede_registrar: boolean;
  acta: { label: string; disenado: number } | null;
  /** null: la entrega física no descuenta del inventario. */
  inventario: { fk_entrepot: number | null; bodegas: Opcion[] } | null;
  motivos_devolucion: OpcionTexto[];
}

export type EstadoEntregaDotacion = 'PENDIENTE' | 'ENTREGADO' | 'NO_ENTREGADO';

export interface EntregaDotacion {
  rowid: number;
  fk_periodo: number;
  fk_user: number;
  nombre: string;
  cedula: string;
  cargo: string | null;
  fk_grupo: number | null;
  grupo: string | null;
  forma_entrega: string;
  forma_label: string;
  estado: EstadoEntregaDotacion;
  estado_label: string;
  fecha_entrega: string | null;
  entregado_por: string;
  fk_emisor: number | null;
  emisor: string | null;
  referencia: string | null;
  /** Texto decimal. */
  valor: string;
  motivo: string | null;
  observaciones: string | null;
  elementos: string;
  sin_medida: number;
  tiene_acta: number;
  acta_firmada: number;
  devoluciones: string;
  fk_entrepot: number | null;
  bodega: string;
}

export interface DetalleEntregaDotacion {
  rowid: number;
  label: string;
  tipo: string | null;
  tipo_medida: string | null;
  tipo_medida_label: string;
  medida: string;
  cantidad: number;
  entregado: number;
  fk_elemento: number | null;
  fk_product: number | null;
  producto_ref: string;
  devuelto: number;
}

export interface EntregaCompletaDotacion extends EntregaDotacion {
  detalle: DetalleEntregaDotacion[];
}

/** Producto y existencia por fila del detalle (0: no descuenta; -1: sin producto para la talla). */
export type InventarioEntregaDotacion = Record<
  string,
  { fk_product: number; ref: string; existencia: string | null }
>;

export interface DevolucionDotacion {
  rowid: number;
  fecha: string | null;
  label: string;
  medida: string;
  cantidad: number;
  motivo: string;
  motivo_label: string;
  reingresa: number;
  medida_nueva: string;
  producto: string;
  producto_nuevo: string;
  bodega: string;
  observaciones: string;
  estado: string;
  registro: string;
}

export interface PazYSalvoDotacion {
  vars: Record<string, string>;
  listas: Array<{ claves: string[]; filas: Array<Record<string, string>> }>;
}

const DOTACION = `${BASE}/dotacion`;

/** Llamadas a la API de nómina: dotación (apagada con 404 mientras NOMINA_WEB no esté encendida). */
@Injectable({ providedIn: 'root' })
export class NominaDotacionApi {
  private readonly http = inject(HttpClient);

  // Dotación: configuración (solo administradores) y ficha del empleado
  configDotacion(): Promise<RespuestaConfigDotacion> {
    return firstValueFrom(this.http.get<RespuestaConfigDotacion>(`${DOTACION}/config`));
  }
  guardarConfigDotacion(
    datos: Record<string, unknown>,
  ): Promise<{ status: number; config: ConfigDotacionWeb; proxima_fecha: string }> {
    return firstValueFrom(
      this.http.post<{ status: number; config: ConfigDotacionWeb; proxima_fecha: string }>(
        `${DOTACION}/config/guardar`,
        datos,
      ),
    );
  }
  emisoresDotacion(): Promise<EmisorDotacion[]> {
    return firstValueFrom(this.http.get<EmisorDotacion[]>(`${DOTACION}/emisores`));
  }
  guardarEmisorDotacion(
    datos: Record<string, unknown>,
  ): Promise<{ status: number; rowid: number; emisores: EmisorDotacion[] }> {
    return firstValueFrom(
      this.http.post<{ status: number; rowid: number; emisores: EmisorDotacion[] }>(
        `${DOTACION}/emisores/guardar`,
        datos,
      ),
    );
  }
  eliminarEmisorDotacion(rowid: number): Promise<{ status: number; emisores: EmisorDotacion[] }> {
    return firstValueFrom(
      this.http.post<{ status: number; emisores: EmisorDotacion[] }>(
        `${DOTACION}/emisores/eliminar`,
        { rowid },
      ),
    );
  }
  tercerosDotacion(q: string, id?: number): Promise<Opcion[]> {
    return firstValueFrom(
      this.http.get<Opcion[]>(`${DOTACION}/terceros`, {
        params: id ? { q, id: String(id) } : { q },
      }),
    );
  }
  productosDotacion(q: string): Promise<Opcion[]> {
    return firstValueFrom(this.http.get<Opcion[]>(`${DOTACION}/productos`, { params: { q } }));
  }
  elementosDotacion(): Promise<ElementoDotacion[]> {
    return firstValueFrom(this.http.get<ElementoDotacion[]>(`${DOTACION}/elementos`));
  }
  guardarElementoDotacion(
    datos: Record<string, unknown>,
  ): Promise<{ status: number; rowid: number; elementos: ElementoDotacion[] }> {
    return firstValueFrom(
      this.http.post<{ status: number; rowid: number; elementos: ElementoDotacion[] }>(
        `${DOTACION}/elementos/guardar`,
        datos,
      ),
    );
  }
  eliminarElementoDotacion(
    rowid: number,
  ): Promise<{ status: number; elementos: ElementoDotacion[] }> {
    return firstValueFrom(
      this.http.post<{ status: number; elementos: ElementoDotacion[] }>(
        `${DOTACION}/elementos/eliminar`,
        { rowid },
      ),
    );
  }
  gruposDotacion(): Promise<GruposDotacion> {
    return firstValueFrom(this.http.get<GruposDotacion>(`${DOTACION}/grupos`));
  }
  guardarGrupoDotacion(
    datos: Record<string, unknown>,
  ): Promise<GruposDotacion & { status: number; rowid: number }> {
    return firstValueFrom(
      this.http.post<GruposDotacion & { status: number; rowid: number }>(
        `${DOTACION}/grupos/guardar`,
        datos,
      ),
    );
  }
  copiarGrupoDotacion(
    rowid: number,
    label: string,
  ): Promise<GruposDotacion & { status: number; rowid: number }> {
    return firstValueFrom(
      this.http.post<GruposDotacion & { status: number; rowid: number }>(
        `${DOTACION}/grupos/copiar`,
        { rowid, label },
      ),
    );
  }
  eliminarGrupoDotacion(rowid: number): Promise<GruposDotacion & { status: number }> {
    return firstValueFrom(
      this.http.post<GruposDotacion & { status: number }>(`${DOTACION}/grupos/eliminar`, {
        rowid,
      }),
    );
  }
  fichaDotacion(idUsuario: number): Promise<FichaDotacion> {
    return firstValueFrom(this.http.get<FichaDotacion>(`${DOTACION}/empleado/${idUsuario}`));
  }
  guardarFichaDotacion(datos: Record<string, unknown>): Promise<FichaDotacion> {
    return firstValueFrom(this.http.post<FichaDotacion>(`${DOTACION}/empleado/guardar`, datos));
  }

  // Dotación: entregas por periodo (nomina.dotacion.read / write)
  periodosDotacion(): Promise<InfoPeriodosDotacion> {
    return firstValueFrom(this.http.get<InfoPeriodosDotacion>(`${DOTACION}/periodos`));
  }
  abrirPeriodoDotacion(datos: {
    fecha_limite: string;
    label: string;
    valor_defecto: string;
  }): Promise<{ rowid: number; agregados: number; actualizados: number; quitados: number }> {
    return firstValueFrom(
      this.http.post<{ rowid: number; agregados: number; actualizados: number; quitados: number }>(
        `${DOTACION}/periodos/abrir`,
        datos,
      ),
    );
  }
  guardarPeriodoDotacion(datos: {
    rowid: number;
    label: string;
    valor_defecto: string;
    note: string;
  }): Promise<{ status: number }> {
    return firstValueFrom(
      this.http.post<{ status: number }>(`${DOTACION}/periodos/guardar`, datos),
    );
  }
  actualizarPeriodoDotacion(
    rowid: number,
  ): Promise<{ agregados: number; actualizados: number; quitados: number }> {
    return firstValueFrom(
      this.http.post<{ agregados: number; actualizados: number; quitados: number }>(
        `${DOTACION}/periodos/actualizar`,
        { rowid },
      ),
    );
  }
  estadoPeriodoDotacion(rowid: number, estado: 'ABIERTO' | 'CERRADO'): Promise<{ status: number }> {
    return firstValueFrom(
      this.http.post<{ status: number }>(`${DOTACION}/periodos/estado`, { rowid, estado }),
    );
  }
  eliminarPeriodoDotacion(rowid: number): Promise<{ status: number }> {
    return firstValueFrom(
      this.http.post<{ status: number }>(`${DOTACION}/periodos/eliminar`, { rowid }),
    );
  }
  entregasDotacion(
    periodo: number,
  ): Promise<{ periodo: PeriodoDotacion; entregas: EntregaDotacion[] }> {
    return firstValueFrom(
      this.http.get<{ periodo: PeriodoDotacion; entregas: EntregaDotacion[] }>(
        `${DOTACION}/periodos/${periodo}/entregas`,
      ),
    );
  }
  entregaDotacion(id: number): Promise<EntregaCompletaDotacion> {
    return firstValueFrom(this.http.get<EntregaCompletaDotacion>(`${DOTACION}/entregas/${id}`));
  }
  registrarEntregaDotacion(datos: Record<string, unknown>): Promise<EntregaCompletaDotacion> {
    return firstValueFrom(
      this.http.post<EntregaCompletaDotacion>(`${DOTACION}/entregas/registrar`, datos),
    );
  }
  registrarVariasDotacion(
    ids: number[],
    fecha_entrega: string,
  ): Promise<{ hechas: number; omitidas: Array<{ nombre: string; motivo: string }> }> {
    return firstValueFrom(
      this.http.post<{ hechas: number; omitidas: Array<{ nombre: string; motivo: string }> }>(
        `${DOTACION}/entregas/registrar-varias`,
        { ids, fecha_entrega },
      ),
    );
  }
  inventarioEntregaDotacion(
    rowid: number,
    fk_entrepot: number,
    tallas: Record<string, string>,
  ): Promise<InventarioEntregaDotacion> {
    return firstValueFrom(
      this.http.post<InventarioEntregaDotacion>(`${DOTACION}/entregas/inventario`, {
        rowid,
        fk_entrepot,
        tallas,
      }),
    );
  }
  devolucionesDotacion(idEntrega: number): Promise<DevolucionDotacion[]> {
    return firstValueFrom(
      this.http.get<DevolucionDotacion[]>(`${DOTACION}/entregas/${idEntrega}/devoluciones`),
    );
  }
  registrarDevolucionDotacion(
    datos: Record<string, unknown>,
  ): Promise<{ entrega: EntregaCompletaDotacion; devoluciones: DevolucionDotacion[] }> {
    return firstValueFrom(
      this.http.post<{ entrega: EntregaCompletaDotacion; devoluciones: DevolucionDotacion[] }>(
        `${DOTACION}/entregas/devolucion`,
        datos,
      ),
    );
  }
  anularDevolucionDotacion(
    rowid: number,
  ): Promise<{ entrega: EntregaCompletaDotacion; devoluciones: DevolucionDotacion[] }> {
    return firstValueFrom(
      this.http.post<{ entrega: EntregaCompletaDotacion; devoluciones: DevolucionDotacion[] }>(
        `${DOTACION}/devoluciones/anular`,
        { rowid },
      ),
    );
  }
  subirActaFirmadaDotacion(
    rowid: number,
    nombre: string,
    base64: string,
  ): Promise<EntregaCompletaDotacion> {
    return firstValueFrom(
      this.http.post<EntregaCompletaDotacion>(`${DOTACION}/entregas/acta-firmada`, {
        rowid,
        nombre,
        base64,
      }),
    );
  }
  /** Acta generada en Dolibarr (`acta`) o la firmada que se subió (`firmada`). */
  descargarActaDotacion(idEntrega: number, cual: 'acta' | 'firmada'): Promise<void> {
    return descargarArchivo(this.http, `${DOTACION}/entregas/${idEntrega}/archivo?cual=${cual}`);
  }
  pazYSalvoDotacion(idUsuario: number, hasta?: string): Promise<PazYSalvoDotacion> {
    return firstValueFrom(
      this.http.get<PazYSalvoDotacion>(`${DOTACION}/empleado/${idUsuario}/paz-y-salvo`, {
        params: hasta ? { hasta } : {},
      }),
    );
  }
}
