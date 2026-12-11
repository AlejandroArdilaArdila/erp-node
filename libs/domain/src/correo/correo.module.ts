import { Module } from '@nestjs/common';
import { AuthModule } from '@erp/domain/auth';
import { AdjuntosCorreoArchivos } from './adjuntos-correo.archivos.js';
import { ColaCorreoService } from './cola-correo.service.js';
import { CorreoService } from './correo.service.js';
import { CuentasCorreoRepositorio } from './cuentas-correo.repositorio.js';
import { CuentasCorreoService } from './cuentas-correo.service.js';
import { EnvioDocumentoService } from './envio-documento.service.js';
import { EnviosCorreoRepositorio } from './envios-correo.repositorio.js';
import { PlantillasCorreoRepositorio } from './plantillas-correo.repositorio.js';
import { PlantillasCorreoService } from './plantillas-correo.service.js';
import { HttpCorreo } from './proveedores/http-correo.js';
import { ProveedoresCorreo } from './proveedores/proveedores.js';

/** Dominio correo: cuentas SMTP, Microsoft 365 y Google Workspace, cola e historial de envíos. */
@Module({
  imports: [AuthModule],
  providers: [
    AdjuntosCorreoArchivos,
    ColaCorreoService,
    CorreoService,
    CuentasCorreoRepositorio,
    CuentasCorreoService,
    EnviosCorreoRepositorio,
    EnvioDocumentoService,
    HttpCorreo,
    PlantillasCorreoRepositorio,
    PlantillasCorreoService,
    ProveedoresCorreo,
  ],
  exports: [CorreoService, CuentasCorreoService, EnvioDocumentoService, PlantillasCorreoService],
})
export class CorreoModule {}
