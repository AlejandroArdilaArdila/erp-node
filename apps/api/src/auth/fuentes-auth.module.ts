import { Global, Module } from '@nestjs/common';
import { CajaParaAuth, ProveedoresParaAuth } from '@erp/domain/auth';
import { CajaService, PosDominioModule } from '@erp/domain/pos';
import { AccesosProveedorService, TercerosModule, TercerosService } from '@erp/domain/terceros';

/**
 * Conecta lo que auth necesita de otros dominios (fuentes-auth.ts) con sus servicios. Vive en la
 * aplicación, que conoce todos los dominios: así auth no importa `pos` ni `terceros`, y esos
 * dominios pueden importar auth sin dependencias circulares. Global para que `AuthModule` lo vea
 * desde cualquier módulo que lo importe.
 */
@Global()
@Module({
  imports: [PosDominioModule, TercerosModule],
  providers: [
    { provide: CajaParaAuth, useExisting: CajaService },
    {
      provide: ProveedoresParaAuth,
      inject: [TercerosService, AccesosProveedorService],
      useFactory: (terceros: TercerosService, accesos: AccesosProveedorService) =>
        ({
          proveedoresAsignados: (idUsuario: number) => terceros.proveedoresAsignados(idUsuario),
          apiKeyValida: (apiKey: string) => accesos.apiKeyValida(apiKey),
        }) satisfies ProveedoresParaAuth,
    },
  ],
  exports: [CajaParaAuth, ProveedoresParaAuth],
})
export class FuentesAuthModule {}
