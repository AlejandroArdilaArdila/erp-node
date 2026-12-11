import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  type OnInit,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
  FilterService,
  type GridComponent,
  GridModule,
  PageService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { aFecha, CargadorGrilla } from '../../nucleo/grilla/cargador-grilla';
import { ClicFila } from '../../nucleo/grilla/clic-fila';
import { FiltroColumnaComponente } from '../../nucleo/grilla/filtro-columna';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import {
  ESTADOS_PROMOCION_TIENDA,
  ORDENABLES_PROMOCION_TIENDA,
  type PromocionTiendaFila,
  PromocionesTiendaApi,
  type ResumenPromocionesEnviadas,
  type ResumenPromocionesTienda,
} from './tienda-api';

type Fila = Omit<PromocionTiendaFila, 'inicio' | 'fin' | 'fechaEnvio' | 'fechaError'> & {
  inicio: Date | null;
  fin: Date | null;
  fechaEnvio: Date | null;
  fechaError: Date | null;
  descuentoNumero: number | null;
};
const aFila = (f: PromocionTiendaFila): Fila => ({
  ...f,
  inicio: aFecha(f.inicio),
  fin: aFecha(f.fin),
  fechaEnvio: aFecha(f.fechaEnvio),
  fechaError: aFecha(f.fechaError),
  descuentoNumero: f.descuento === null ? null : Number(f.descuento),
});
const siNo = [
  { valor: 'Sí', texto: 'Sí' },
  { valor: 'No', texto: 'No' },
];

/**
 * Tienda en línea · Promociones (reemplaza la consulta de custom/integrosecommerce/promociones.php):
 * las promociones de integros, si se envían (solo descuento porcentual), si están pendientes de
 * envío (mismo criterio de la tarea de envío) y su estado en la tienda; enviarlas ya o borrarlas
 * de la tienda.
 */
@Component({
  selector: 'erp-promociones-tienda',
  imports: [
    Atajo,
    BarraGrilla,
    ClicFila,
    DatePipe,
    DecimalPipe,
    FiltroColumnaComponente,
    GridModule,
    MatButtonModule,
    MatIconModule,
    MatTooltipModule,
    VistaGrilla,
  ],
  providers: [PageService, SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>local_offer</mat-icon> Promociones de la tienda</h1>
      @if (resumen(); as r) {
        @if (r.envioManual) {
          <span class="manual">Envío manual</span>
        }
        <div class="tarjetas" aria-label="Promociones en la tienda">
          <div class="tarjeta"><span>Activas que se envían</span><strong>{{ r.activasPorcentaje | number }}</strong></div>
          <div class="tarjeta"><span>En la tienda</span><strong>{{ r.enviadas | number }}</strong></div>
          <div class="tarjeta"><span>Pendientes de envío</span><strong>{{ r.pendientes | number }}</strong></div>
          <div class="tarjeta" [class.alerta]="r.errores > 0">
            <span>Con error</span><strong>{{ r.errores | number }}</strong>
          </div>
        </div>
      }
      @if (puedeSincronizar()) {
        <button
          mat-flat-button
          erpAtajo="A"
          [disabled]="ocupado()"
          (click)="enviarActivas()"
          matTooltip="Envía ya las activas de descuento porcentual vigentes"
        >
          <mat-icon>cloud_upload</mat-icon> Enviar las activas ahora
        </button>
      }
    </header>
    <p class="nota">
      <mat-icon>info</mat-icon>
      Se envían las promociones de descuento porcentual con sus productos y vigencia; en la tienda
      quedan como descuentos para todos los clientes.
      @if (resumen()?.envioManual) {
        El envío automático no las envía (envío manual configurado): use «Enviar ahora».
      } @else {
        El envío automático manda las activas nuevas y las que cambian.
      }
    </p>
    @if (resultado(); as r) {
      <div class="resumen" role="status" [class.con-error]="r.errores > 0">
        <mat-icon>{{ r.errores > 0 ? 'warning' : 'cloud_done' }}</mat-icon>
        <div>
          <strong>{{ r.titulo }}</strong>
          @if (r.detalle.length) {
            <ul>
              @for (d of r.detalle; track $index) {
                <li>{{ d }}</li>
              }
            </ul>
          }
        </div>
        <button mat-icon-button erpAtajo="X" matTooltip="Cerrar el resultado" (click)="resultado.set(null)">
          <mat-icon>close</mat-icon>
        </button>
      </div>
    }
    @if (c.error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    <div class="contenedor-grilla" [class.cargando]="c.cargando()">
      <ejs-grid
        #grilla
        erpVistaGrilla="tienda-promociones"
        #vista="vistaGrilla"
        [dataSource]="c.datos()"
        locale="es"
        height="100%"
        [allowPaging]="true"
        [pageSettings]="{ pageSize: 50, pageSizes: [50, 100, 200, 500] }"
        [allowSorting]="true"
        [allowMultiSorting]="false"
        [allowFiltering]="true"
        [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
        [allowResizing]="true"
        [allowReordering]="true"
        [showColumnChooser]="true"
        [selectionSettings]="{ type: 'Multiple', checkboxOnly: true, persistSelection: true }"
        gridLines="Both"
        [enableHover]="true"
        (dataStateChange)="c.cargar($event)"
        [urlFila]="urlFila"
        (rowSelected)="contarSeleccion()"
        (rowDeselected)="contarSeleccion()"
        (dataBound)="contarSeleccion()"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="c.filtros.filtros().size"
            [exportable]="false"
            (recargar)="recargar()"
            (quitarFiltros)="c.filtros.limpiar()"
          >
            @if (puedeSincronizar()) {
              <span class="seleccion">{{ seleccionados() }} seleccionadas</span>
              <button
                mat-button
                erpAtajo="N"
                [disabled]="seleccionados() === 0 || ocupado()"
                (click)="enviar()"
                matTooltip="Envía ya a la tienda las elegidas (máximo 50); las inactivas se pausan"
              >
                <mat-icon>send</mat-icon> Enviar ahora
              </button>
              <button
                mat-button
                erpAtajo="B"
                [disabled]="seleccionados() === 0 || ocupado()"
                (click)="borrar()"
                matTooltip="Las borra de la tienda (los precios se recalculan solos)"
              >
                <mat-icon>delete_sweep</mat-icon> Borrar de la tienda
              </button>
            }
          </erp-barra-grilla>
        </ng-template>
        <e-columns>
          <e-column type="checkbox" width="50" [visible]="puedeSincronizar()" />
          <e-column field="id" [isPrimaryKey]="true" headerText="Id" width="90" textAlign="Right" [visible]="false" />
          <e-column field="codigo" headerText="Código" width="160">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="codigo" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="descripcion" headerText="Descripción" width="260">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="descripcion" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="estado" headerText="Tienda" width="190" textAlign="Center" [allowSorting]="false">
            <ng-template #template let-fila>
              <span class="estado" [attr.data-estado]="fila.estado">{{ nombreEstado(fila.estado) }}</span>
              @if (fila.ultimaAccion) {
                <small>{{ fila.ultimaAccion }} · {{ fila.fechaEnvio | date: 'dd/MM/yy hh:mm a' }}</small>
              }
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="estado" tipo="lista" [filtros]="c.filtros" [opciones]="opcionesEstado" />
            </ng-template>
          </e-column>
          <e-column field="estadoErp" headerText="Activa en el ERP" width="140" textAlign="Center">
            <ng-template #template let-fila>{{ fila.estadoErp === 2 ? 'Sí' : 'No' }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="activa" tipo="lista" [filtros]="c.filtros" [opciones]="siNo" />
            </ng-template>
          </e-column>
          <e-column field="tipo" headerText="Porcentaje" width="120" textAlign="Center">
            <ng-template #template let-fila>{{ fila.tipo === 1 ? 'Sí' : 'No' }}</ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="porcentaje" tipo="lista" [filtros]="c.filtros" [opciones]="siNo" />
            </ng-template>
          </e-column>
          <e-column field="descuentoNumero" headerText="Descuento %" width="130" textAlign="Right" format="N2">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="descuento" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="inicio"
            headerText="Inicio"
            type="date"
            [format]="{ type: 'date', format: 'dd/MM/yyyy hh:mm a' }"
            width="170"
            textAlign="Right"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="inicio" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column
            field="fin"
            headerText="Fin"
            type="date"
            [format]="{ type: 'date', format: 'dd/MM/yyyy hh:mm a' }"
            width="170"
            textAlign="Right"
          >
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="fin" tipo="fecha" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="productos" headerText="Productos" width="110" textAlign="Right">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="productos" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="idTienda" headerText="Id en la tienda" width="130" textAlign="Right" [visible]="false">
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="idTienda" tipo="numero" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
          <e-column field="error" headerText="Último error" width="300" [allowSorting]="false">
            <ng-template #template let-fila>
              @if (fila.error) {
                <span class="error-fila">{{ fila.error }}</span>
                <small>{{ fila.fechaError | date: 'dd/MM/yy hh:mm a' }}</small>
              }
            </ng-template>
            <ng-template #filterTemplate>
              <erp-filtro-columna campo="error" tipo="texto" [filtros]="c.filtros" />
            </ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
    </div>
  `,
  styles: `
    .seleccion {
      margin: 0 8px;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .resumen {
      display: flex;
      gap: 8px;
      align-items: flex-start;
      padding: 8px 12px;
      margin: 0 0 8px;
      border-left: 4px solid var(--mat-sys-primary);
      background: var(--mat-sys-surface-container);
    }
    .resumen.con-error {
      border-left-color: var(--mat-sys-error);
    }
    .resumen > div {
      flex: 1;
    }
    .resumen ul {
      margin: 4px 0 0;
      padding-left: 18px;
      max-height: 140px;
      overflow: auto;
      font-size: 0.85rem;
    }
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: calc(100dvh - var(--alto-barra, 56px) - 1.5rem);
      min-height: 26rem;
    }
    .cabecera {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.75rem;
    }
    h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      font-size: 1.5rem;
    }
    h1 mat-icon {
      color: var(--mat-sys-primary);
    }
    .manual {
      padding: 0.15rem 0.6rem;
      font-size: 0.8rem;
      color: #7a4a00;
      background: color-mix(in srgb, #9a5b00 14%, transparent);
    }
    .tarjetas {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin-left: auto;
    }
    .tarjeta {
      display: flex;
      flex-direction: column;
      padding: 0.35rem 0.75rem;
      min-width: 6rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
    }
    .tarjeta.alerta {
      border-color: var(--mat-sys-error);
    }
    .tarjeta span {
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .tarjeta strong {
      font-size: 1.05rem;
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .nota {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin: 0;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .nota mat-icon {
      font-size: 1.1rem;
      width: 1.1rem;
      height: 1.1rem;
      flex: none;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .contenedor-grilla {
      flex: 1;
      min-height: 0;
      transition: opacity 0.15s;
    }
    .contenedor-grilla.cargando {
      opacity: 0.6;
    }
    .estado {
      padding: 0.1rem 0.5rem;
      font-size: 0.8rem;
      white-space: nowrap;
      background: var(--mat-sys-surface-variant);
      color: var(--mat-sys-on-surface-variant);
    }
    .estado[data-estado='enviada'] {
      background: var(--erp-exito-fondo);
      color: var(--erp-exito);
    }
    .estado[data-estado='pendiente'] {
      color: #7a4a00;
      background: color-mix(in srgb, #9a5b00 14%, transparent);
    }
    .estado[data-estado='error'] {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    small {
      display: block;
      font-size: 0.72rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .error-fila {
      display: block;
      white-space: normal;
      color: var(--mat-sys-error);
      font-size: 0.8rem;
    }
  `,
})
export class PromocionesTienda implements OnInit {
  private readonly api = inject(PromocionesTiendaApi);
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  private readonly grilla = viewChild<GridComponent>('grilla');

  protected readonly siNo = siNo;
  protected readonly opcionesEstado = Object.entries(ESTADOS_PROMOCION_TIENDA).map(
    ([valor, texto]) => ({ valor, texto }),
  );
  protected readonly c = new CargadorGrilla<PromocionTiendaFila, Fila>(
    (q) => this.api.consultar(q),
    aFila,
    ORDENABLES_PROMOCION_TIENDA,
  );
  protected readonly resumen = signal<ResumenPromocionesTienda | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly seleccionados = signal(0);
  protected readonly resultado = signal<{
    titulo: string;
    errores: number;
    detalle: string[];
  } | null>(null);
  protected readonly puedeSincronizar = computed(() =>
    this.sesion.tiene('integrosecommerce.sync'),
  );

  constructor() {
    inject(Syncfusion).preparar();
    let primera = true;
    effect(() => {
      this.c.filtros.filtros();
      if (primera) {
        primera = false;
        return;
      }
      untracked(() => this.c.volverAPrimeraPagina(this.grilla()));
    });
  }

  ngOnInit(): void {
    void this.recargar();
  }

  protected async recargar(): Promise<void> {
    await Promise.all([this.c.cargar(), this.cargarResumen()]);
  }

  private async cargarResumen(): Promise<void> {
    try {
      this.resumen.set(await this.api.resumen());
    } catch (e) {
      this.c.error.set(mensajeDeError(e));
    }
  }

  protected nombreEstado(e: string): string {
    return ESTADOS_PROMOCION_TIENDA[e] ?? e;
  }

  /** Doble clic: la promoción en una pestaña independiente. */
  protected readonly urlFila = (f: Fila): string | null => '/v/promociones/' + f.id;

  protected contarSeleccion(): void {
    this.seleccionados.set(this.grilla()?.getSelectedRecords().length ?? 0);
  }

  private elegidas(): Fila[] {
    return (this.grilla()?.getSelectedRecords() ?? []) as Fila[];
  }

  private async conResultado(
    trabajo: () => Promise<{ titulo: string; errores: number; detalle: string[] }>,
  ): Promise<void> {
    this.ocupado.set(true);
    this.resultado.set(null);
    try {
      this.resultado.set(await trabajo());
      this.grilla()?.clearSelection();
      await this.recargar();
    } catch (e) {
      // 409: ya hay un envío a la tienda en curso.
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 6000 });
    } finally {
      this.ocupado.set(false);
    }
  }

  private static enviadas(r: ResumenPromocionesEnviadas) {
    return {
      titulo: `Enviadas ${r.enviadas}, con error ${r.errores}.`,
      errores: r.errores,
      detalle: r.detalle,
    };
  }

  protected enviar(): Promise<void> {
    const ids = this.elegidas().map((f) => f.id);
    if (ids.length > 50) {
      this.aviso.open('Elija máximo 50 promociones.', 'Cerrar', { duration: 5000 });
      return Promise.resolve();
    }
    return this.conResultado(async () => PromocionesTienda.enviadas(await this.api.enviar(ids)));
  }

  protected enviarActivas(): Promise<void> {
    return this.conResultado(async () =>
      PromocionesTienda.enviadas(await this.api.enviarActivas()),
    );
  }

  protected async borrar(): Promise<void> {
    const filas = this.elegidas();
    const ok = await confirmar(this.dialogo, {
      titulo: 'Borrar de la tienda',
      mensaje: `Se borrarán de la tienda ${filas.length} promociones (siguen en el ERP). Los precios de la tienda se recalculan solos.`,
      aceptar: 'Borrar de la tienda',
      icono: 'delete_sweep',
    });
    if (!ok) return;
    await this.conResultado(async () => {
      let borradas = 0;
      const detalle: string[] = [];
      for (const f of filas) {
        const r = await this.api.borrar(f.id);
        if (r.ok) borradas++;
        else detalle.push(`${f.codigo ?? f.id}: ${r.error}`);
      }
      return {
        titulo: `Borradas de la tienda ${borradas}, con error ${detalle.length}.`,
        errores: detalle.length,
        detalle,
      };
    });
  }
}
