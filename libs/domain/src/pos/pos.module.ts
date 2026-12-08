import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { CarruselModule } from '@erp/domain/carrusel';
import { CategoriasModule } from '@erp/domain/categorias';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { FacturacionModule } from '@erp/domain/facturacion';
import { InventarioModule } from '@erp/domain/inventario';
import { ProductosModule } from '@erp/domain/productos';
import { TercerosModule } from '@erp/domain/terceros';
import { TiempoRealModule } from '@erp/domain/tiempo-real';
import { AperturasCajaService } from './aperturas-caja.service.js';
import { TerminalUsuarioRepositorio } from './terminal-usuario.repositorio.js';
import { TerminalUsuarioService } from './terminal-usuario.service.js';
import { AperturasRepositorio } from './aperturas.repositorio.js';
import { CajaService } from './caja.service.js';
import { CierreCajaService } from './cierre-caja.service.js';
import { CajasWebRepositorio } from './cajas-web.repositorio.js';
import { CajasWebService } from './cajas-web.service.js';
import { ActualizacionPosWebRepositorio } from './actualizacion-pos-web.repositorio.js';
import { ActualizacionPosWebService } from './actualizacion-pos-web.service.js';
import { CarruselPosWebRepositorio } from './carrusel-pos-web.repositorio.js';
import { CarruselPosWebService } from './carrusel-pos-web.service.js';
import { InstaladoresPosWebService } from './instaladores-pos-web.service.js';
import { BoldWebRepositorio } from './bold-web.repositorio.js';
import { BoldWebService } from './bold-web.service.js';
import { WompiWebRepositorio } from './wompi-web.repositorio.js';
import { WompiWebService } from './wompi-web.service.js';
import { TarifasPasarelasWebService } from './tarifas-pasarelas-web.service.js';
import { TurnosPosWebRepositorio } from './turnos-pos-web.repositorio.js';
import { TurnosPosWebService } from './turnos-pos-web.service.js';
import { AperturasWebRepositorio } from './aperturas-web.repositorio.js';
import { AperturasWebService } from './aperturas-web.service.js';
import { CuadreCajaRepositorio } from './cuadre-caja.repositorio.js';
import { CuadreCajaService } from './cuadre-caja.service.js';
import { CierreCajaPdfService } from './cierre-caja-pdf.service.js';
import { DomiciliosPosWebRepositorio } from './domicilios-pos-web.repositorio.js';
import { DomiciliosPosWebService } from './domicilios-pos-web.service.js';
import { ComisionesMetodoWebRepositorio } from './comisiones-metodo-web.repositorio.js';
import { ComisionesMetodoWebService } from './comisiones-metodo-web.service.js';
import { ConfiguracionPosWebRepositorio } from './configuracion-pos-web.repositorio.js';
import { ConfiguracionPosWebService } from './configuracion-pos-web.service.js';
import { ImagenesPosWebService } from './imagenes-pos-web.service.js';
import { MovimientosCajaRepositorio } from './movimientos-caja.repositorio.js';
import { DocumentosCajaRepositorio } from './documentos-caja.repositorio.js';
import { EntradasSalidasService } from './entradas-salidas.service.js';
import { InformeCierreService } from './informe-cierre.service.js';
import { RegistroCajaService } from './registro-caja.service.js';
import { RespaldosPosService } from './respaldos-pos.service.js';
import { RegistrosPosRepositorio } from './registros-pos.repositorio.js';
import { RegistrosPosService } from './registros-pos.service.js';
import { TerminalesRepositorio } from './terminales.repositorio.js';
import { UbicacionesCaja } from './ubicaciones-caja.js';

/** Dominio POS: terminales, apertura y cierre de caja, y los registros que sube el POS. */
@Module({
  imports: [
    AuthModule,
    CarruselModule,
    CategoriasModule,
    ConfiguracionModule,
    FacturacionModule,
    InventarioModule,
    ProductosModule,
    TercerosModule,
    TiempoRealModule,
  ],
  providers: [
    TerminalUsuarioRepositorio,
    TerminalUsuarioService,
    RespaldosPosService,
    TerminalesRepositorio,
    CajaService,
    AperturasRepositorio,
    AperturasCajaService,
    UbicacionesCaja,
    CierreCajaService,
    InformeCierreService,
    RegistroCajaService,
    DocumentosCajaRepositorio,
    EntradasSalidasService,
    MovimientosCajaRepositorio,
    RegistrosPosRepositorio,
    RegistrosPosService,
    ConfiguracionPosWebRepositorio,
    ConfiguracionPosWebService,
    ImagenesPosWebService,
    ComisionesMetodoWebRepositorio,
    ComisionesMetodoWebService,
    CajasWebRepositorio,
    CajasWebService,
    DomiciliosPosWebRepositorio,
    DomiciliosPosWebService,
    TurnosPosWebRepositorio,
    TurnosPosWebService,
    TarifasPasarelasWebService,
    WompiWebRepositorio,
    WompiWebService,
    BoldWebRepositorio,
    BoldWebService,
    ActualizacionPosWebRepositorio,
    ActualizacionPosWebService,
    InstaladoresPosWebService,
    CarruselPosWebRepositorio,
    CarruselPosWebService,
    AperturasWebRepositorio,
    AperturasWebService,
    CuadreCajaRepositorio,
    CuadreCajaService,
    CierreCajaPdfService,
  ],
  exports: [
    TerminalUsuarioService,
    CajaService,
    AperturasCajaService,
    CierreCajaService,
    RegistroCajaService,
    EntradasSalidasService,
    RespaldosPosService,
    RegistrosPosService,
    ConfiguracionPosWebService,
    ImagenesPosWebService,
    ComisionesMetodoWebService,
    CajasWebService,
    DomiciliosPosWebService,
    TurnosPosWebService,
    TarifasPasarelasWebService,
    WompiWebService,
    BoldWebService,
    ActualizacionPosWebService,
    InstaladoresPosWebService,
    CarruselPosWebService,
    AperturasWebService,
    CuadreCajaService,
    CierreCajaPdfService,
  ],
})
export class PosDominioModule {}
