import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  type OnInit,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { confirmar } from '../../nucleo/confirmacion';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { formatoPesos } from '../terceros/formato-tercero';
import { type CatalogosCostos, type CostosUtilidadFactura, FacturasApi } from './facturas-api';
import { FormularioCosto } from './formulario-costo';
import { TiposCosto } from './tipos-costo';

/**
 * Pestaña Costos y utilidad de la factura (custom/integros/facture/costos.php), en consulta:
 * utilidad real (venta − costo de productos − costos vinculados) y los costos vinculados (envíos,
 * horas, administrativos…). Con integros.costosfactura.write se agregan, editan y eliminan; los
 * tipos de costo se administran con sus permisos (tipos_*).
 */
@Component({
  selector: 'erp-costos-factura',
  imports: [
    MatButtonModule,
    MatIconModule,
    MatProgressBarModule,
    MatTooltipModule,
    FormularioCosto,
    TiposCosto,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (c(); as c) {
      <div class="resumen">
        <div>
          <span>Venta (sin IVA)</span><strong class="moneda">{{ pesos(c.resumen.venta) }}</strong>
        </div>
        <div>
          <span>Costo de productos</span
          ><strong class="moneda">{{ pesos(c.resumen.costoProductos) }}</strong>
        </div>
        <div>
          <span>Costos vinculados</span
          ><strong class="moneda">{{ pesos(c.resumen.costosVinculados) }}</strong>
        </div>
        <div>
          <span>Costo total</span><strong class="moneda">{{ pesos(c.resumen.costoTotal) }}</strong>
        </div>
        <div class="destacado" [class.negativo]="+c.resumen.utilidad < 0">
          <span>Utilidad</span><strong class="moneda">{{ pesos(c.resumen.utilidad) }}</strong>
        </div>
        <div class="destacado" [class.negativo]="+c.resumen.utilidad < 0">
          <span>Margen</span><strong>{{ porcentaje(c.resumen.margen) }}</strong>
        </div>
      </div>

      <div class="titulo">
        <h3>Costos vinculados</h3>
        <span class="espacio"></span>
        @if (cat(); as k) {
          @if (k.permisos.escribir && editando() === null) {
            <button mat-stroked-button (click)="editando.set(0)">
              <mat-icon>add</mat-icon> Agregar costo
            </button>
          }
          <button mat-button (click)="verTipos.set(!verTipos())">
            <mat-icon>category</mat-icon> Tipos de costo
          </button>
        }
      </div>
      @if (verTipos()) {
        <erp-tipos-costo (cerrar)="verTipos.set(false)" (cambiaron)="cargarCatalogos()" />
      }
      @if (editando() === 0 && cat(); as k) {
        <erp-formulario-costo
          [idFactura]="idFactura()"
          [catalogos]="k"
          (guardado)="guardado()"
          (cancelar)="editando.set(null)"
        />
      }
      @if (c.costos.length === 0) {
        <p class="vacio">
          Esta factura no tiene costos vinculados (envíos, horas de trabajo, administrativos…).
        </p>
      } @else {
        <table class="tabla">
          <thead>
            <tr>
              <th>Fecha</th>
              <th>Tipo</th>
              <th>Descripción</th>
              <th>Línea de la factura</th>
              <th>Centro de costos</th>
              <th class="num">Cantidad</th>
              <th class="num">Valor unitario</th>
              <th class="num">Total</th>
              @if (cat()?.permisos?.escribir) {
                <th></th>
              }
            </tr>
          </thead>
          <tbody>
            @for (x of c.costos; track x.id) {
              <tr>
                <td>{{ fecha(x.fecha) }}</td>
                <td>
                  {{ x.tipo }}
                  @if (x.tipoHoraTexto) {
                    <small>{{ x.tipoHoraTexto }}</small>
                  }
                </td>
                <td>
                  {{ x.descripcion }}
                  @if (x.empleado) {
                    <small>{{ x.empleado }}</small>
                  }
                </td>
                <td>{{ x.linea ?? '' }}</td>
                <td>{{ x.centroCostos ?? '' }}</td>
                <td class="num">{{ numero(x.cantidad) }}</td>
                <td class="num">{{ x.valorUnitario === null ? '—' : pesos(x.valorUnitario) }}</td>
                <td class="num">{{ pesos(x.total) }}</td>
                @if (cat()?.permisos?.escribir) {
                  <td class="acciones">
                    <button mat-icon-button matTooltip="Editar" (click)="editando.set(x.id)">
                      <mat-icon>edit</mat-icon>
                    </button>
                    <button mat-icon-button matTooltip="Eliminar" (click)="eliminar(x.id)">
                      <mat-icon>delete</mat-icon>
                    </button>
                  </td>
                }
              </tr>
              @if (editando() === x.id && cat(); as k) {
                <tr>
                  <td colspan="9" class="en-edicion">
                    <erp-formulario-costo
                      [idFactura]="idFactura()"
                      [catalogos]="k"
                      [costo]="x"
                      (guardado)="guardado()"
                      (cancelar)="editando.set(null)"
                    />
                  </td>
                </tr>
              }
            }
          </tbody>
          <tfoot>
            <tr>
              <th colspan="7">Total costos vinculados</th>
              <th class="num">{{ pesos(c.resumen.costosVinculados) }}</th>
              @if (cat()?.permisos?.escribir) {
                <th></th>
              }
            </tr>
          </tfoot>
        </table>
      }
    }
  `,
  styles: `
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .resumen {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr));
      gap: 1px;
      background: color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    .resumen > div {
      display: flex;
      flex-direction: column;
      gap: 0.15rem;
      padding: 0.6rem 0.9rem;
      background: var(--mat-sys-surface);
    }
    .resumen span {
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .resumen strong {
      font: var(--mat-sys-title-medium);
      font-variant-numeric: tabular-nums;
    }
    .resumen .destacado {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .resumen .destacado span {
      color: inherit;
    }
    .resumen .destacado.negativo {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .titulo {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 1.25rem 0 0.5rem;
    }
    .espacio {
      flex: 1;
    }
    .acciones {
      width: 1%;
      white-space: nowrap;
    }
    .en-edicion {
      padding: 0 !important;
    }
    h3 {
      margin: 0;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .tabla {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.875rem;
    }
    .tabla th,
    .tabla td {
      padding: 0.4rem 0.6rem;
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
      text-align: left;
      vertical-align: top;
    }
    .tabla thead th,
    .tabla tfoot th {
      background: var(--mat-sys-surface-container-high);
    }
    .tabla small {
      display: block;
      color: var(--mat-sys-on-surface-variant);
    }
    .num {
      text-align: right !important;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }
    .vacio {
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class PestanaCostosFactura implements OnInit {
  private readonly api = inject(FacturasApi);
  readonly idFactura = input.required<number>();
  protected readonly c = signal<CostosUtilidadFactura | null>(null);
  protected readonly cargando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly pesos = formatoPesos;

  private readonly dialogo = inject(MatDialog);
  protected readonly cat = signal<CatalogosCostos | null>(null);
  /** Costo en edición: 0 = nuevo, null = ninguno. */
  protected readonly editando = signal<number | null>(null);
  protected readonly verTipos = signal(false);

  async ngOnInit(): Promise<void> {
    await Promise.all([this.cargar(), this.cargarCatalogos()]);
  }

  private async cargar(): Promise<void> {
    this.cargando.set(true);
    try {
      this.c.set(await this.api.costos(this.idFactura()));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  protected async cargarCatalogos(): Promise<void> {
    try {
      this.cat.set(await this.api.catalogosCostos(this.idFactura()));
    } catch {
      this.cat.set(null);
    }
  }

  protected async guardado(): Promise<void> {
    this.editando.set(null);
    await this.cargar();
  }

  protected async eliminar(idCosto: number): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar costo',
      mensaje: '¿Eliminar este costo de la factura?',
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!si) return;
    try {
      await this.api.eliminarCosto(this.idFactura(), idCosto);
      await this.cargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected numero(t: string): string {
    const n = Number(t);
    return Number.isFinite(n) ? n.toLocaleString('es-CO', { maximumFractionDigits: 2 }) : t;
  }

  protected porcentaje(t: string): string {
    return `${Number(t).toLocaleString('es-CO', { maximumFractionDigits: 2 })} %`;
  }

  protected fecha(t: string | null): string {
    if (!t) return '—';
    const [a, m, d] = t.slice(0, 10).split('-');
    return `${d}/${m}/${a}`;
  }
}
