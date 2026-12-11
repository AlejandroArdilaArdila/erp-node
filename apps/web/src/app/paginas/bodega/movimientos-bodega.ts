import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import {
  FilterService,
  GridModule,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import { InformesBodegaApi, type MovimientoBodega } from './bodega-api';

/**
 * Bodega (EWM) · Movimientos de bodega (reemplaza custom/integrosewm/src/movimientos/listado_movimientos.php):
 * recepciones, movimientos entre posiciones, salidas y ajustes por conteo entre dos fechas (por defecto, el mes actual).
 * Exportar exige «Exportar informe movimientos».
 *
 * Atajos: D desde, H hasta, B consultar (también Enter en las fechas).
 */
@Component({
  selector: 'erp-movimientos-bodega',
  imports: [
    Atajo,
    BarraGrilla,
    DecimalPipe,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    VistaGrilla,
  ],
  providers: [SortService, FilterService, ToolbarService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>swap_horiz</mat-icon> Movimientos de bodega</h1>
      <mat-form-field class="fecha" subscriptSizing="dynamic">
        <mat-label>Desde</mat-label>
        <input
          matInput
          erpAtajo="D"
          type="date"
          [ngModel]="desde()"
          (ngModelChange)="desde.set($event)"
          (keydown.enter)="cargar()"
        />
      </mat-form-field>
      <mat-form-field class="fecha" subscriptSizing="dynamic">
        <mat-label>Hasta</mat-label>
        <input
          matInput
          erpAtajo="H"
          type="date"
          [ngModel]="hasta()"
          (ngModelChange)="hasta.set($event)"
          (keydown.enter)="cargar()"
        />
      </mat-form-field>
      <button mat-flat-button type="button" erpAtajo="B" [disabled]="ocupado()" (click)="cargar()">
        <mat-icon>search</mat-icon> Consultar
      </button>
      <div class="tarjetas" aria-label="Resumen de movimientos">
        <div class="tarjeta">
          <span>Recepciones</span><strong>{{ totales().recepciones | number }}</strong>
        </div>
        <div class="tarjeta">
          <span>Movimientos</span><strong>{{ totales().movimientos | number }}</strong>
        </div>
        <div class="tarjeta">
          <span>Salidas</span><strong>{{ totales().salidas | number }}</strong>
        </div>
        <div class="tarjeta">
          <span>Ajustes por conteo</span><strong>{{ totales().ajustes | number }}</strong>
        </div>
      </div>
    </header>
    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }
    @if (truncado()) {
      <div class="aviso" role="status">
        <mat-icon>info</mat-icon> Se muestran los {{ filas().length | number }} más recientes del
        rango: acorte las fechas para ver el resto.
      </div>
    }
    <div class="contenedor-grilla" [class.cargando]="ocupado()">
      <ejs-grid
        #grilla
        erpVistaGrilla="bodega-movimientos"
        #vista="vistaGrilla"
        [dataSource]="filas()"
        locale="es"
        height="100%"
        [allowSorting]="true"
        [allowFiltering]="true"
        [filterSettings]="{
          type: 'FilterBar',
          showFilterBarOperator: false,
          showFilterBarStatus: false,
        }"
        [allowResizing]="true"
        [showColumnChooser]="true"
        gridLines="Both"
        [enableHover]="true"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="0"
            [exportable]="puedeExportar()"
            [ocupado]="ocupado()"
            (recargar)="cargar()"
            (quitarFiltros)="grilla.clearFiltering()"
          >
          </erp-barra-grilla>
        </ng-template>
        <e-columns>
          <e-column field="fecha" headerText="Fecha" width="160" />
          <e-column field="tipo" headerText="Tipo" width="120" />
          <e-column field="ref" headerText="Ref." width="110" />
          <e-column field="etiqueta" headerText="Producto" width="220" />
          <e-column field="lote" headerText="Lote" width="100" />
          <e-column
            field="cantidad"
            headerText="Cantidad"
            width="100"
            textAlign="Right"
            format="N0"
          />
          <e-column field="origen" headerText="Origen" width="250" />
          <e-column field="destino" headerText="Destino" width="250" />
          <e-column field="usuario" headerText="Usuario" width="160" />
        </e-columns>
      </ejs-grid>
    </div>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
      height: calc(100dvh - var(--alto-barra, 56px) - 1.5rem);
      min-height: 24rem;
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
    .fecha {
      width: 10rem;
    }
    .tarjetas {
      display: flex;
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
    .tarjeta span {
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .tarjeta strong {
      font-size: 1.1rem;
    }
    .error,
    .aviso {
      display: flex;
      align-items: center;
      gap: 0.4rem;
    }
    .error {
      color: var(--mat-sys-error);
    }
    .aviso {
      color: var(--mat-sys-on-surface-variant);
    }
    .contenedor-grilla {
      flex: 1;
      min-height: 0;
    }
    .contenedor-grilla.cargando {
      opacity: 0.6;
    }
  `,
})
export class MovimientosBodega implements OnInit {
  private readonly api = inject(InformesBodegaApi);

  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly desde = signal('');
  protected readonly hasta = signal('');
  protected readonly filas = signal<MovimientoBodega[]>([]);
  protected readonly truncado = signal(false);
  protected readonly puedeExportar = signal(false);

  protected readonly totales = computed(() => {
    const cuenta = (t: MovimientoBodega['tipo']) => this.filas().filter((f) => f.tipo === t).length;
    return {
      recepciones: cuenta('Recepción'),
      movimientos: cuenta('Movimiento'),
      salidas: cuenta('Salida'),
      ajustes: cuenta('Ajuste por conteo'),
    };
  });

  constructor() {
    inject(Syncfusion).preparar();
  }

  ngOnInit(): void {
    void this.cargar();
  }

  protected async cargar(): Promise<void> {
    if (this.ocupado()) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.movimientos(this.desde(), this.hasta());
      this.desde.set(r.desde);
      this.hasta.set(r.hasta);
      this.filas.set(r.filas);
      this.truncado.set(r.truncado);
      this.puedeExportar.set(r.puedeExportar);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
