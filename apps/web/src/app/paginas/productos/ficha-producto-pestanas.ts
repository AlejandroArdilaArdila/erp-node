import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTabsModule } from '@angular/material/tabs';
import { DocumentosFicha, EventosFicha, NotasFicha } from '../../nucleo/pestanas-ficha';
import { ResumenFicha } from '../../nucleo/resumen-ficha';
import { SesionService } from '../../nucleo/sesion.service';
import { MatTooltipModule } from '@angular/material/tooltip';
import { FichaProducto } from './ficha-producto';
import { PreciosProducto } from './precios-producto';
import type { ProductoFicha } from './productos-api';

/**
 * Ficha de producto con las pestañas de Dolibarr (product_prepare_head): Producto, Precios, Stock (por
 * bodega, solo lectura), Notas, Documentos (fotos que usan el POS y la tienda) y Eventos. Cada
 * pestaña carga sus datos al abrirla.
 */
@Component({
  selector: 'erp-ficha-producto-pestanas',
  imports: [
    MatIconModule,
    MatTabsModule,
    MatTooltipModule,
    ResumenFicha,
    FichaProducto,
    PreciosProducto,
    NotasFicha,
    DocumentosFicha,
    EventosFicha,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'ficha-fija' },
  template: `
    @let n = idNumero();
    @if (n === null) {
      <erp-ficha-producto [id]="'nuevo'" (creado)="creado.emit($event)" />
    } @else {
      @if (producto(); as p) {
        <erp-resumen-ficha
          [titulo]="p.nombre"
          [detalle]="'Ref. ' + p.ref + (p.plantilla ? ' · ' + p.plantilla : '')"
          [icono]="p.tipo === 1 ? 'design_services' : 'inventory_2'"
          [inactivo]="!p.enVenta"
          [documentos]="'/api/web/productos/' + n"
        >
          <span class="chip" [class.activo]="p.enVenta">
            <mat-icon>{{ p.enVenta ? 'check_circle' : 'block' }}</mat-icon>
            {{ p.enVenta ? 'En venta' : 'No se vende' }}
          </span>
          @if (p.enCompra) {
            <span class="chip">En compra</span>
          }
          @if (p.publicado) {
            <span class="chip pos" matTooltip="Visible en los POS">POS</span>
          }
          @if (p.ecommerce) {
            <span class="chip tienda">Tienda en línea</span>
          }
        </erp-resumen-ficha>
      }
      <mat-tab-group
        [selectedIndex]="pestana()"
        (selectedIndexChange)="pestana.set($event)"
        mat-stretch-tabs="false"
        animationDuration="150ms"
        class="pestanas"
      >
        <mat-tab label="Producto">
          <erp-ficha-producto
            [id]="n"
            (cargado)="producto.set($event)"
            (cambiado)="cambiado.emit($event)"
            (eliminado)="eliminado.emit($event)"
          />
        </mat-tab>
        <mat-tab label="Precios">
          <ng-template matTabContent>
            <erp-precios-producto [idProducto]="n" (cambiado)="precioCambiado($event)" />
          </ng-template>
        </mat-tab>
        @if (esProducto() && sesion.tiene('stock.lire')) {
          <mat-tab label="Stock">
            <ng-template matTabContent>
              @if (producto(); as p) {
                @if (p.stockPorBodega.length === 0) {
                  <p class="vacio"><mat-icon>inventory</mat-icon> Sin existencias en bodegas.</p>
                } @else {
                  <table class="stock">
                    <thead>
                      <tr>
                        <th>Bodega</th>
                        <th class="num">Existencias</th>
                      </tr>
                    </thead>
                    <tbody>
                      @for (b of p.stockPorBodega; track b.idBodega) {
                        <tr>
                          <td>{{ b.bodega }}</td>
                          <td class="num" [class.negativo]="+b.cantidad < 0">
                            {{ numero(b.cantidad) }}
                          </td>
                        </tr>
                      }
                    </tbody>
                    <tfoot>
                      <tr>
                        <td>Total</td>
                        <td class="num" [class.negativo]="+p.stock < 0">{{ numero(p.stock) }}</td>
                      </tr>
                    </tfoot>
                  </table>
                  @if (p.stockAlerta !== null && +p.stock <= +p.stockAlerta) {
                    <p class="alerta">
                      <mat-icon>warning</mat-icon> Por debajo del stock de alerta ({{
                        numero(p.stockAlerta)
                      }}).
                    </p>
                  }
                }
              }
            </ng-template>
          </mat-tab>
        }
        <mat-tab label="Notas">
          <ng-template matTabContent>
            <erp-notas-ficha
              [base]="'/api/web/productos/' + n"
              ayudaPrivada="Solo para el equipo interno; no sale en documentos ni en el POS."
            />
          </ng-template>
        </mat-tab>
        <mat-tab label="Documentos">
          <ng-template matTabContent>
            <p class="ayuda">
              Las imágenes (JPG, PNG, WEBP…) son las fotos del producto en el POS y en la tienda en
              línea: al subir o borrar una se actualizan.
            </p>
            <erp-documentos-ficha [base]="'/api/web/productos/' + n" />
          </ng-template>
        </mat-tab>
        @if (sesion.tiene('agenda.myactions.read')) {
          <mat-tab label="Eventos">
            <ng-template matTabContent>
              <erp-eventos-ficha [base]="'/api/web/productos/' + n" />
            </ng-template>
          </mat-tab>
        }
      </mat-tab-group>
    }
  `,
  styles: `
    .pestanas {
      margin-top: -0.5rem;
    }
    .pestanas ::ng-deep .mat-mdc-tab-body-content {
      padding-top: 1rem;
    }
    .ayuda {
      margin: 0 0 0.75rem;
      font-size: 0.875rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .vacio,
    .alerta {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .alerta {
      color: #9a5b00;
    }
    .stock {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.9rem;
    }
    .stock th,
    .stock td {
      padding: 0.45rem 0.75rem;
      border: 1px solid var(--mat-sys-outline-variant);
      text-align: left;
    }
    .stock thead th,
    .stock tfoot td {
      background: var(--mat-sys-surface-container-high);
      font-weight: 600;
    }
    .stock tbody tr:nth-child(even) {
      background: var(--mat-sys-surface-container-lowest);
    }
    .stock .num {
      text-align: right;
      font-variant-numeric: tabular-nums;
    }
    .negativo {
      color: var(--mat-sys-error);
    }
  `,
})
export class FichaProductoPestanas {
  protected readonly sesion = inject(SesionService);

  /** Número del producto o 'nuevo' (solo la pestaña Producto). */
  readonly id = input.required<number | 'nuevo'>();
  readonly cambiado = output<ProductoFicha>();
  readonly creado = output<ProductoFicha>();
  readonly eliminado = output<number>();

  protected readonly pestana = signal(0);
  protected readonly producto = signal<ProductoFicha | null>(null);
  private readonly ficha = viewChild(FichaProducto);

  protected readonly idNumero = computed(() => {
    const id = this.id();
    return id === 'nuevo' ? null : id;
  });
  protected readonly esProducto = computed(() => this.producto()?.tipo === 0);

  protected numero(t: string): string {
    const n = Number(t);
    return Number.isFinite(n) ? n.toLocaleString('es-CO', { maximumFractionDigits: 4 }) : t;
  }

  /** Precio cambiado: la ficha muestra el nuevo y el listado se refresca. */
  protected precioCambiado(p: ProductoFicha): void {
    this.producto.set(p);
    this.ficha()?.recargar();
    this.cambiado.emit(p);
  }

  /** Hay cambios sin guardar. */
  sucio(): boolean {
    return this.ficha()?.sucio() ?? false;
  }
}
