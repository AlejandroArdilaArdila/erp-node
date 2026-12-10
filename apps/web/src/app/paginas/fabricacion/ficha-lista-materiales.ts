import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTabsModule } from '@angular/material/tabs';
import { ResumenFicha } from '../../nucleo/resumen-ficha';
import { mensajeDeError } from '../../nucleo/sesion.service';
import {
  FabricacionApi,
  type FichaListaMateriales as Ficha,
  type LineaListaMateriales,
} from './fabricacion-api';
import { LineasListaMateriales } from './lineas-lista-materiales';
import {
  textoAviso,
  textoCalculo,
  textoEstado,
  textoOrigen,
  textoProducto,
  textoTipo,
} from './textos-lista-materiales';

/**
 * Ficha de una lista de materiales, solo lectura (reemplaza bom/bom_card.php y su versión de
 * integros): resumen, datos de la lista y pestañas Productos, Servicios y Costo. El costo es el del
 * ERP clásico (Bom::calculateCosts), calculado en el servidor.
 */
@Component({
  selector: 'erp-ficha-lista-materiales',
  imports: [
    LineasListaMateriales,
    MatButtonModule,
    MatIconModule,
    MatProgressBarModule,
    MatTabsModule,
    ResumenFicha,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'ficha-fija' },
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert">
        <mat-icon>error</mat-icon> {{ e }}
        <button mat-button (click)="cargar()">Reintentar</button>
      </p>
    }
    @if (lista(); as l) {
      <erp-resumen-ficha
        [titulo]="l.etiqueta || l.ref"
        [detalle]="'Ref. ' + l.ref + ' · ' + tipo(l.tipo)"
        icono="account_tree"
        [inactivo]="l.estado === 9"
      >
        <span class="chip" [class.activo]="l.estado === 1">{{ estado(l.estado) }}</span>
        @if (!l.existeProducto && l.idProducto !== null) {
          <span class="chip peligro">Producto no encontrado</span>
        }
      </erp-resumen-ficha>

      <mat-tab-group
        mat-stretch-tabs="false"
        animationDuration="150ms"
        class="pestanas"
        [selectedIndex]="pestana()"
        (selectedIndexChange)="pestana.set($event)"
      >
        <mat-tab [label]="'Productos (' + l.productos.length + ')'">
          <dl class="info">
            <dt>Producto a fabricar</dt>
            <dd [class.huerfano]="!l.existeProducto && l.idProducto !== null">
              {{ producto(l) || '—' }}
            </dd>
            <dt>Cantidad a fabricar</dt>
            <dd>{{ numero(l.cantidad) }}</dd>
            @if (l.eficiencia !== null) {
              <dt>Eficiencia</dt>
              <dd>{{ numero(l.eficiencia) }}</dd>
            }
            <dt>Bodega</dt>
            <dd>{{ l.bodega ?? '—' }}</dd>
            <dt>Creada</dt>
            <dd>{{ fecha(l.creado) }}{{ l.creadoPor ? ' · ' + l.creadoPor : '' }}</dd>
            @if (l.validado) {
              <dt>Validada</dt>
              <dd>{{ fecha(l.validado) }}{{ l.validadoPor ? ' · ' + l.validadoPor : '' }}</dd>
            }
          </dl>
          <erp-lineas-lista-materiales [lineas]="l.productos" />
        </mat-tab>
        <mat-tab [label]="'Servicios (' + l.servicios.length + ')'">
          <ng-template matTabContent>
            <erp-lineas-lista-materiales [lineas]="l.servicios" [servicios]="true" />
          </ng-template>
        </mat-tab>
        <mat-tab label="Costo">
          <ng-template matTabContent>
            <div class="costo">
              <div class="cifra">
                <span>Costo total</span>
                <strong>{{ dinero(l.costo.total, l.costo.decimalesTotal) }}</strong>
              </div>
              <div class="cifra">
                <span>Costo por unidad fabricada</span>
                <strong>{{ dinero(l.costo.unitario, l.costo.decimalesUnitario) }}</strong>
              </div>
            </div>
            <p class="ayuda">
              Como en el ERP clásico: cada producto a su precio de costo (o precio medio ponderado;
              si es 0, el menor precio de proveedor) por la cantidad y dividido por la eficiencia;
              una lista hija, a su costo por unidad. Cada servicio por sus horas
              @if (l.costo.puestosActivos) {
                por la tarifa del puesto de trabajo o,
              }
              sin puesto, proporcional a la duración del servicio. Total con
              {{ l.costo.decimalesTotal }} decimales; costo por unidad con
              {{ l.costo.decimalesUnitario }}.
            </p>
            @if (conAvisos().length > 0) {
              <ul class="avisos">
                @for (a of conAvisos(); track a.id) {
                  <li>
                    <mat-icon>warning</mat-icon>
                    <span
                      ><strong>{{ producto(a) }}:</strong>
                      @for (t of a.avisos; track t) {
                        {{ aviso(t) }}
                      }
                    </span>
                  </li>
                }
              </ul>
            }
            <table class="desglose">
              <thead>
                <tr>
                  <th>Línea</th>
                  <th>Costo unitario</th>
                  <th>Cálculo</th>
                  <th class="num">Costo</th>
                </tr>
              </thead>
              <tbody>
                @for (x of todas(); track x.id) {
                  <tr>
                    <td [class.huerfano]="!x.existeProducto">{{ producto(x) }}</td>
                    <td>
                      {{ dinero(x.costoUnitario, 2) }}
                      <small>{{ origen(x.origenCosto) }}</small>
                    </td>
                    <td>
                      {{ calculo(x) }}
                      @if (x.costoSublista !== null) {
                        <small>Lista hija: {{ dinero(x.costoSublista, 2) }} por unidad</small>
                      }
                    </td>
                    <td class="num">{{ dinero(x.costoTotal, 2) }}</td>
                  </tr>
                }
              </tbody>
              <tfoot>
                <tr>
                  <td colspan="3">Total</td>
                  <td class="num">{{ dinero(l.costo.total, l.costo.decimalesTotal) }}</td>
                </tr>
              </tfoot>
            </table>
          </ng-template>
        </mat-tab>
      </mat-tab-group>
    }
  `,
  styles: `
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .pestanas {
      margin-top: -0.5rem;
    }
    .pestanas ::ng-deep .mat-mdc-tab-body-content {
      padding-top: 1rem;
    }
    .info {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 0.25rem 1rem;
      margin: 0 0 1rem;
      font-size: 0.875rem;
    }
    .info dt {
      color: var(--mat-sys-on-surface-variant);
    }
    .info dd {
      margin: 0;
    }
    .huerfano {
      color: var(--mat-sys-error);
      font-style: italic;
    }
    .costo {
      display: flex;
      flex-wrap: wrap;
      gap: 1rem;
      margin-bottom: 0.75rem;
    }
    .cifra {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
      padding: 0.75rem 1rem;
      min-width: 14rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container);
    }
    .cifra span {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.875rem;
    }
    .cifra strong {
      font-size: 1.4rem;
      font-variant-numeric: tabular-nums;
    }
    .ayuda {
      margin: 0 0 0.75rem;
      font-size: 0.875rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .avisos {
      list-style: none;
      margin: 0 0 0.75rem;
      padding: 0.6rem 0.9rem;
      color: #7a4a00;
      background: color-mix(in srgb, #9a5b00 12%, transparent);
    }
    .avisos li {
      display: flex;
      gap: 0.5rem;
      align-items: flex-start;
      font-size: 0.875rem;
    }
    .avisos mat-icon {
      font-size: 1.1rem;
      width: 1.1rem;
      height: 1.1rem;
    }
    .desglose {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.875rem;
    }
    .desglose th,
    .desglose td {
      padding: 0.4rem 0.6rem;
      border: 1px solid var(--mat-sys-outline-variant);
      text-align: left;
      vertical-align: top;
    }
    .desglose th {
      background: var(--mat-sys-surface-container-high);
    }
    .desglose small {
      display: block;
      color: var(--mat-sys-on-surface-variant);
    }
    .desglose tfoot td {
      font-weight: 600;
      background: var(--mat-sys-surface-container-high);
    }
    .num {
      text-align: right !important;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
  `,
})
export class FichaListaMateriales {
  private readonly api = inject(FabricacionApi);

  readonly id = input.required<number>();
  /** La ficha se cargó (para el título del panel). */
  readonly cargada = output<Ficha>();

  protected readonly lista = signal<Ficha | null>(null);
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly pestana = signal(0);
  protected readonly todas = computed(() => {
    const l = this.lista();
    return l ? [...l.productos, ...l.servicios].sort((a, b) => a.posicion - b.posicion) : [];
  });
  protected readonly conAvisos = computed(() => this.todas().filter((x) => x.avisos.length > 0));

  protected readonly estado = textoEstado;
  protected readonly tipo = textoTipo;
  protected readonly aviso = textoAviso;
  protected readonly origen = textoOrigen;
  protected readonly calculo = textoCalculo;

  constructor() {
    effect(() => {
      this.id();
      untracked(() => void this.cargar());
    });
  }

  async cargar(): Promise<void> {
    const id = this.id();
    this.cargando.set(true);
    this.error.set(null);
    try {
      const l = await this.api.lista(id);
      if (id !== this.id()) return;
      this.lista.set(l);
      this.cargada.emit(l);
    } catch (e) {
      if (id === this.id()) this.error.set(mensajeDeError(e));
    } finally {
      if (id === this.id()) this.cargando.set(false);
    }
  }

  protected producto(x: Ficha | LineaListaMateriales): string {
    return textoProducto(x.refProducto, x.nombreProducto, x.idProducto);
  }

  protected numero(t: string): string {
    const n = Number(t);
    return Number.isFinite(n) ? n.toLocaleString('es-CO', { maximumFractionDigits: 8 }) : t;
  }

  protected dinero(t: string, decimales: number): string {
    const n = Number(t);
    return Number.isFinite(n)
      ? n.toLocaleString('es-CO', {
          minimumFractionDigits: Math.min(decimales, 2),
          maximumFractionDigits: decimales,
        })
      : t;
  }

  protected fecha(t: string | null): string {
    if (!t) return '—';
    const f = new Date(t.replace(' ', 'T'));
    return Number.isNaN(f.getTime())
      ? t
      : f.toLocaleString('es-CO', { dateStyle: 'short', timeStyle: 'short' });
  }
}
