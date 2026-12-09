import { Module } from '@nestjs/common';
import { ConfiguracionModule } from '@erp/domain/configuracion';
import { ContabilidadModule } from '@erp/domain/contabilidad';
import { EgresosLibresRepositorio } from './egresos-libres.repositorio.js';
import { EgresosProveedorRepositorio } from './egresos-proveedor.repositorio.js';
import { MotorEgresosService } from './motor-egresos.service.js';

/**
 * Motor de comprobantes de egreso (registrar un egreso libre y anular, dentro de una transacción
 * ajena), en un módulo pequeño: solo necesita configuración y contabilidad. Así Nómina lo usa sin
 * importar ComprasModule (que arrastra facturación e inventario). ComprasModule también lo importa.
 */
@Module({
  imports: [ConfiguracionModule, ContabilidadModule],
  providers: [EgresosLibresRepositorio, EgresosProveedorRepositorio, MotorEgresosService],
  exports: [MotorEgresosService],
})
export class MotorEgresosModule {}
