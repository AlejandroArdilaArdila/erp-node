import { AccesoTercerosRepositorio } from './acceso-terceros.repositorio.js';
import { AccesoTercerosService } from './acceso-terceros.service.js';
import { Injectable, Module } from '@nestjs/common';
import type { LegacyEjecutor } from '@erp/database';
import { AuthModule } from '@erp/domain/auth';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { CorreoModule } from '@erp/domain/correo';
import { DocumentosModule } from '@erp/domain/documentos';
import { FacturacionModule } from '@erp/domain/facturacion';
import { TiempoRealModule } from '@erp/domain/tiempo-real';
import { phpEntero, phpString, phpTrim } from '@erp/shared';
import { AccesosProveedorRepositorio } from './accesos-proveedor.repositorio.js';
import { AccesosProveedorService } from './accesos-proveedor.service.js';
import { CarteraClientesService } from './cartera-clientes.service.js';
import { ClientesCompletosRepositorio } from './clientes-completos.repositorio.js';
import { ClientesCompletosService } from './clientes-completos.service.js';
import { ClienteTerceroRepositorio } from './cliente-tercero.repositorio.js';
import { ClienteTerceroService } from './cliente-tercero.service.js';
import { ContactosTerceroRepositorio } from './contactos-tercero.repositorio.js';
import { ContactosTerceroService } from './contactos-tercero.service.js';
import { FichaTerceroRepositorio } from './ficha-tercero.repositorio.js';
import { FichaTerceroService } from './ficha-tercero.service.js';
import { PestanasTerceroService } from './pestanas-tercero.service.js';
import { ProveedorTerceroRepositorio } from './proveedor-tercero.repositorio.js';
import { ProveedorTerceroService } from './proveedor-tercero.service.js';
import { CuentasTerceroRepositorio } from './cuentas-tercero.repositorio.js';
import { CuentasTerceroService } from './cuentas-tercero.service.js';
import { ListadoTercerosRepositorio } from './listado-terceros.repositorio.js';
import { ListadoTercerosService } from './listado-terceros.service.js';
import { MensajePedidoService } from './mensaje-pedido.service.js';
import { ClientesRepositorio } from './clientes.repositorio.js';
import { ClientesService } from './clientes.service.js';
import { PuntosRepositorio } from './puntos.repositorio.js';
import { PuntosService } from './puntos.service.js';
import { RegistroClientesService } from './registro-clientes.service.js';
import { type ProveedorAsignado, TercerosRepositorio } from './terceros.repositorio.js';

@Injectable()
export class TercerosService {
  constructor(private readonly repositorio: TercerosRepositorio) {}

  /**
   * Marca al tercero como cliente dentro de la transacción de quien llama (al validar un
   * documento de venta). Con `conservarProspecto`, el prospecto queda «cliente y prospecto».
   */
  marcarComoCliente(tx: LegacyEjecutor, idTercero: number, conservarProspecto: boolean) {
    return this.repositorio.marcarCliente(tx, idTercero, conservarProspecto);
  }

  /** Clientes o proveedores activos para un documento (búsqueda de al menos 2 caracteres). */
  buscarParaDocumento(buscar: string, tipo: 'cliente' | 'proveedor', entity: number) {
    const q = buscar.trim().slice(0, 100);
    return q.length < 2
      ? Promise.resolve([])
      : this.repositorio.paraDocumento({ buscar: q }, tipo, entity);
  }

  /** El cliente o proveedor activo de la entidad, o null (dentro de la transacción si se da). */
  async paraDocumento(
    id: number,
    tipo: 'cliente' | 'proveedor',
    entity: number,
    tx?: LegacyEjecutor,
  ) {
    return (await this.repositorio.paraDocumento({ id }, tipo, entity, tx))[0] ?? null;
  }

  /** Clientes o proveedores activos con ese documento (siren) exacto. */
  porDocumentoParaDocumento(documento: string, tipo: 'cliente' | 'proveedor', entity: number) {
    const d = documento.trim();
    return d === ''
      ? Promise.resolve([])
      : this.repositorio.paraDocumento({ documento: d }, tipo, entity);
  }

  /** Terceros activos (cualquier rol) que coinciden con el texto; con `comercial`, solo los suyos. */
  buscarParaAgenda(buscar: string, entity: number, comercial: number | null) {
    const q = buscar.trim().slice(0, 100);
    return q.length < 2
      ? Promise.resolve([])
      : this.repositorio.paraAgenda({ buscar: q }, entity, comercial);
  }

  /** El tercero activo, si quien pregunta lo puede usar; si no, null. */
  async paraAgenda(id: number, entity: number, comercial: number | null) {
    return (await this.repositorio.paraAgenda({ id }, entity, comercial))[0] ?? null;
  }

  /** Contactos activos del tercero. */
  contactosActivos(idTercero: number) {
    return this.repositorio.contactosActivos(idTercero);
  }

  /** Nombre de cada contacto pedido; los que no existen no aparecen. */
  async nombresContactosPorIds(ids: number[]): Promise<Map<number, string>> {
    const filas = await this.repositorio.nombresContactos([...new Set(ids)]);
    return new Map(filas.map((f) => [f.id, f.nombre]));
  }

  /** Tercero para un pedido (por id o documento), o null. */
  paraPedido(filtro: { id: number } | { siren: string }) {
    return this.repositorio.paraPedido(filtro);
  }

  /** Nombre, dirección, código postal, teléfono y correo del tercero (para documentos), o null. */
  datosDeDocumento(id: number) {
    return this.repositorio.datosDeDocumento(id);
  }

  /** rowid del contacto activo con ese correo, o null. */
  contactoActivoPorEmail(email: string): Promise<number | null> {
    return this.repositorio.contactoActivoPorEmail(email);
  }

  /** Réplica de AuthService::proveedoresAsignados (apipos). */
  proveedoresAsignados(idUsuario: number): Promise<ProveedorAsignado[]> {
    return this.repositorio.proveedoresAsignados(idUsuario);
  }

  /**
   * Réplica de ClientesService::proveedores (apipos), para
   * GET /api.php/integrosone/negociacion/proveedores. `entrada` es
   * `$request->input()`: `search` (opcional) y `limit` (`(int)`; 0 o negativo → 100).
   */
  proveedores(entrada: Record<string, unknown>): Promise<ProveedorAsignado[]> {
    const busqueda = phpTrim(phpString(entrada.search ?? ''));
    const limite = phpEntero(entrada.limit ?? 100);
    return this.repositorio.proveedoresActivos(
      busqueda === '' ? null : busqueda,
      limite > 0 ? limite : 100,
    );
  }

  /** Nombre y documento de cada tercero pedido; los que no existen no aparecen. */
  async basicosPorIds(
    ids: number[],
  ): Promise<Map<number, { nombre: string | null; documento: string | null }>> {
    const filas = await this.repositorio.basicosPorIds([...new Set(ids)]);
    return new Map(filas.map((t) => [t.id, { nombre: t.nombre, documento: t.documento }]));
  }

  /**
   * Nombre (`nom`) de cada tercero pedido. Los que no existen no aparecen en el
   * mapa; los que tienen `nom` NULL aparecen con null. Ids repetidos: una consulta.
   */
  async nombresPorIds(ids: number[]): Promise<Map<number, string | null>> {
    const filas = await this.repositorio.nombresPorIds([...new Set(ids)]);
    return new Map(filas.map((f) => [f.id, f.nombre]));
  }
}

/** Dominio terceros: clientes, proveedores y sus asignaciones. */
@Module({
  imports: [
    AuthModule,
    ConfiguracionModule,
    CorreoModule,
    DocumentosModule,
    FacturacionModule,
    TiempoRealModule,
  ],
  providers: [
    AccesoTercerosRepositorio,
    AccesoTercerosService,
    ClienteTerceroRepositorio,
    ClienteTerceroService,
    ContactosTerceroRepositorio,
    ContactosTerceroService,
    FichaTerceroRepositorio,
    FichaTerceroService,
    PestanasTerceroService,
    ProveedorTerceroRepositorio,
    ProveedorTerceroService,
    CuentasTerceroRepositorio,
    CuentasTerceroService,
    ListadoTercerosRepositorio,
    ListadoTercerosService,
    TercerosRepositorio,
    TercerosService,
    ClientesRepositorio,
    ClientesService,
    RegistroClientesService,
    CarteraClientesService,
    PuntosRepositorio,
    PuntosService,
    AccesosProveedorRepositorio,
    AccesosProveedorService,
    ClientesCompletosRepositorio,
    ClientesCompletosService,
    MensajePedidoService,
  ],
  exports: [
    AccesoTercerosService,
    PestanasTerceroService,
    ProveedorTerceroService,
    CuentasTerceroService,
    ClienteTerceroService,
    ContactosTerceroService,
    FichaTerceroService,
    ListadoTercerosService,
    MensajePedidoService,
    AccesosProveedorService,
    ClientesCompletosService,
    TercerosService,
    ClientesService,
    RegistroClientesService,
    CarteraClientesService,
    PuntosService,
  ],
})
export class TercerosModule {}
