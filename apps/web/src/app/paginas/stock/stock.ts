import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute, Router } from '@angular/router';
import { confirmar } from '../../nucleo/confirmacion';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { FichaProductoPestanas } from '../productos/ficha-producto-pestanas';
import { formatoPesos } from '../terceros/formato-tercero';
import { GrillaBodegas } from './grilla-bodegas';
import { GrillaExistencias } from './grilla-existencias';
import { GrillaMovimientos } from './grilla-movimientos';
import { type ResumenStock, StockApi } from './stock-api';

type Vista = 'bodegas' | 'existencias' | 'movimientos';

/**
 * Stock y almacenes (reemplaza product/stock/list.php, movement_list.php y las grillas de
 * almacenes y movimientos de integros): resumen, bodegas, existencias por bodega y movimientos.
 * La URL guarda la vista (?vista=), la bodega elegida (?bodega=) y el producto abierto
 * (?producto=). Solo consulta; los traslados y la toma física siguen en Dolibarr por ahora.
 */
@Component({
  selector: 'erp-stock',
  imports: [
    MatButtonToggleModule,
    MatIconModule,
    PanelLateral,
    FichaProductoPestanas,
    GrillaBodegas,
    GrillaExistencias,
    GrillaMovimientos,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>warehouse</mat-icon> Stock y almacenes</h1>
    </header>

    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    @if (resumen(); as r) {
      <div class="tarjetas">
        <button class="tarjeta" (click)="ir('bodegas')">
          <span>Bodegas</span><strong>{{ r.bodegas }}</strong>
        </button>
        <button class="tarjeta" (click)="ir('existencias')">
          <span>Productos con existencias</span><strong>{{ numero(r.productos) }}</strong>
        </button>
        <button
          class="tarjeta"
          [class.peligro]="r.negativos > 0"
          (click)="ir('existencias', null, 'negativo')"
        >
          <span>Existencias negativas</span><strong>{{ numero(r.negativos) }}</strong>
        </button>
        <div class="tarjeta">
          <span>Valor al costo</span><strong>{{ pesos(r.valorCosto) }}</strong>
        </div>
      </div>
    }

    <mat-button-toggle-group [value]="vista()" (change)="ir($event.value)" aria-label="Vista">
      <mat-button-toggle value="bodegas"><mat-icon>warehouse</mat-icon> Bodegas</mat-button-toggle>
      <mat-button-toggle value="existencias"
        ><mat-icon>inventory_2</mat-icon> Existencias</mat-button-toggle
      >
      @if (verMovimientos()) {
        <mat-button-toggle value="movimientos"
          ><mat-icon>swap_vert</mat-icon> Movimientos</mat-button-toggle
        >
      }
    </mat-button-toggle-group>

    <div class="vista">
      @switch (vista()) {
        @case ('bodegas') {
          <erp-grilla-bodegas (bodega)="ir('existencias', $event)" />
        }
        @case ('existencias') {
          <erp-grilla-existencias
            [bodega]="bodega()"
            [estado]="estado()"
            (producto)="abrirProducto($event)"
          />
        }
        @case ('movimientos') {
          <erp-grilla-movimientos
            [causas]="resumen()?.causas ?? []"
            (producto)="abrirProducto($event)"
          />
        }
      }
    </div>

    @if (producto(); as p) {
      <erp-panel-lateral
        [titulo]="tituloProducto() ?? 'Producto'"
        subtitulo="Producto"
        [urlVentana]="'/v/productos/' + p"
        (cerrar)="cerrarProducto()"
      >
        <erp-ficha-producto-pestanas [id]="p" (eliminado)="cerrarProducto()" />
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      height: calc(100dvh - var(--alto-barra, 56px) - 1.5rem);
      min-height: 32rem;
    }
    .cabecera h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      font-size: 1.5rem;
    }
    h1 mat-icon {
      color: var(--mat-sys-primary);
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.75rem 1rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .tarjetas {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
      gap: 0.75rem;
    }
    .tarjeta {
      display: flex;
      flex-direction: column;
      gap: 0.15rem;
      padding: 0.75rem 1rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
      color: inherit;
      font: inherit;
      text-align: left;
    }
    button.tarjeta {
      cursor: pointer;
    }
    button.tarjeta:hover {
      background: var(--mat-sys-surface-container);
    }
    .tarjeta span {
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .tarjeta strong {
      font: var(--mat-sys-title-large);
      font-variant-numeric: tabular-nums;
    }
    .tarjeta.peligro strong {
      color: var(--mat-sys-error);
    }
    mat-button-toggle-group {
      align-self: flex-start;
    }
    mat-button-toggle mat-icon {
      font-size: 18px;
      width: 18px;
      height: 18px;
      vertical-align: -3px;
    }
    .vista {
      flex: 1;
      min-height: 0;
    }
  `,
})
export class StockPagina implements OnInit {
  private readonly api = inject(StockApi);
  private readonly sesion = inject(SesionService);
  private readonly ruta = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly dialogo = inject(MatDialog);
  private readonly ficha = viewChild(FichaProductoPestanas);

  protected readonly resumen = signal<ResumenStock | null>(null);
  protected readonly error = signal<string | null>(null);
  protected readonly tituloProducto = signal<string | null>(null);
  protected readonly verMovimientos = computed(() => this.sesion.tiene('stock.mouvement.lire'));
  protected readonly pesos = formatoPesos;

  private readonly parametros = toSignal(this.ruta.queryParamMap, {
    initialValue: this.ruta.snapshot.queryParamMap,
  });
  protected readonly vista = computed((): Vista => {
    const v = this.parametros().get('vista');
    if (v === 'movimientos' && this.verMovimientos()) return 'movimientos';
    return v === 'existencias' ? 'existencias' : 'bodegas';
  });
  protected readonly bodega = computed(() => this.parametros().get('bodega'));
  protected readonly estado = computed(() =>
    this.parametros().get('estado') === 'negativo' ? ('negativo' as const) : null,
  );
  protected readonly producto = computed(() => {
    const n = Number(this.parametros().get('producto'));
    return Number.isInteger(n) && n > 0 ? n : null;
  });

  ngOnInit(): void {
    void this.cargarResumen();
  }

  private async cargarResumen(): Promise<void> {
    try {
      this.resumen.set(await this.api.resumen());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected numero(n: number): string {
    return n.toLocaleString('es-CO');
  }

  protected ir(vista: Vista, bodega: string | null = null, estado: string | null = null): void {
    void this.router.navigate([], {
      relativeTo: this.ruta,
      queryParams: { vista, bodega, estado, producto: null },
    });
  }

  protected abrirProducto(p: { id: number; titulo: string }): void {
    this.tituloProducto.set(p.titulo);
    void this.router.navigate([], {
      relativeTo: this.ruta,
      queryParams: { producto: p.id },
      queryParamsHandling: 'merge',
    });
  }

  protected async cerrarProducto(): Promise<void> {
    if (this.ficha()?.sucio()) {
      const ok = await confirmar(this.dialogo, {
        titulo: 'Cambios sin guardar',
        mensaje: 'Si cierra la ficha se perderán los cambios.',
        aceptar: 'Cerrar sin guardar',
        cancelar: 'Seguir editando',
      });
      if (!ok) return;
    }
    void this.router.navigate([], {
      relativeTo: this.ruta,
      queryParams: { producto: null },
      queryParamsHandling: 'merge',
    });
  }
}
