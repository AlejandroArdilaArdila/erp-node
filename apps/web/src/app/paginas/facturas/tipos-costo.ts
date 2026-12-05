import {
  ChangeDetectionStrategy,
  Component,
  inject,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatTooltipModule } from '@angular/material/tooltip';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { FacturasApi, type PermisosTiposCosto, type TipoCosto } from './facturas-api';

/**
 * Tipos de costo (envío, mano de obra, administrativo…): crear, editar, activar / desactivar y
 * eliminar si no se han usado, cada acción con su permiso de integros (tipos_crear, tipos_editar,
 * tipos_estado, tipos_eliminar).
 */
@Component({
  selector: 'erp-tipos-costo',
  imports: [
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="cabeza">
      <h3>Tipos de costo</h3>
      <button mat-button (click)="cerrar.emit()"><mat-icon>close</mat-icon> Cerrar</button>
    </div>
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    <table class="tabla">
      <thead>
        <tr>
          <th>Nombre</th>
          <th>Por horas</th>
          <th class="num">Orden</th>
          <th class="num">Usos</th>
          <th>Estado</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        @for (t of tipos(); track t.id) {
          @if (editando() === t.id) {
            <tr>
              <td>
                <input class="campo" [(ngModel)]="nombre" maxlength="128" aria-label="Nombre" />
              </td>
              <td><mat-checkbox [(ngModel)]="porHoras" [disabled]="t.usos > 0" /></td>
              <td class="num">
                <input
                  class="campo corto"
                  type="number"
                  [(ngModel)]="posicion"
                  aria-label="Orden"
                />
              </td>
              <td class="num">{{ t.usos }}</td>
              <td></td>
              <td class="acciones">
                <button mat-icon-button matTooltip="Guardar" (click)="guardar(t.id)">
                  <mat-icon>check</mat-icon>
                </button>
                <button mat-icon-button matTooltip="Cancelar" (click)="editando.set(null)">
                  <mat-icon>close</mat-icon>
                </button>
              </td>
            </tr>
          } @else {
            <tr [class.inactivo]="!t.activo">
              <td>{{ t.nombre }}</td>
              <td>{{ t.porHoras ? 'Sí' : 'No' }}</td>
              <td class="num">{{ t.posicion }}</td>
              <td class="num">{{ t.usos }}</td>
              <td>{{ t.activo ? 'Activo' : 'Inactivo' }}</td>
              <td class="acciones">
                @if (permisos().editar) {
                  <button mat-icon-button matTooltip="Editar" (click)="editar(t)">
                    <mat-icon>edit</mat-icon>
                  </button>
                }
                @if (permisos().estado) {
                  <button
                    mat-icon-button
                    [matTooltip]="t.activo ? 'Desactivar' : 'Activar'"
                    (click)="estado(t)"
                  >
                    <mat-icon>{{ t.activo ? 'toggle_on' : 'toggle_off' }}</mat-icon>
                  </button>
                }
                @if (permisos().eliminar && t.usos === 0) {
                  <button mat-icon-button matTooltip="Eliminar" (click)="eliminar(t)">
                    <mat-icon>delete</mat-icon>
                  </button>
                }
              </td>
            </tr>
          }
        }
        @if (permisos().crear) {
          @if (editando() === 0) {
            <tr>
              <td>
                <input
                  class="campo"
                  [(ngModel)]="nombre"
                  maxlength="128"
                  placeholder="Nombre del tipo"
                  aria-label="Nombre"
                />
              </td>
              <td><mat-checkbox [(ngModel)]="porHoras" /></td>
              <td class="num">
                <input
                  class="campo corto"
                  type="number"
                  [(ngModel)]="posicion"
                  aria-label="Orden"
                />
              </td>
              <td></td>
              <td></td>
              <td class="acciones">
                <button mat-icon-button matTooltip="Crear" (click)="guardar(null)">
                  <mat-icon>check</mat-icon>
                </button>
                <button mat-icon-button matTooltip="Cancelar" (click)="editando.set(null)">
                  <mat-icon>close</mat-icon>
                </button>
              </td>
            </tr>
          } @else {
            <tr>
              <td colspan="6">
                <button mat-stroked-button (click)="nuevo()">
                  <mat-icon>add</mat-icon> Nuevo tipo
                </button>
              </td>
            </tr>
          }
        }
      </tbody>
    </table>
  `,
  styles: `
    :host {
      display: block;
      padding: 0.75rem;
      margin: 0.5rem 0;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    .cabeza {
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    h3 {
      margin: 0;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .tabla {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.875rem;
      background: var(--mat-sys-surface);
    }
    .tabla th,
    .tabla td {
      padding: 0.3rem 0.5rem;
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
      text-align: left;
    }
    .tabla thead th {
      background: var(--mat-sys-surface-container-high);
    }
    .num {
      text-align: right !important;
      font-variant-numeric: tabular-nums;
    }
    .acciones {
      width: 1%;
      white-space: nowrap;
    }
    .inactivo td {
      color: var(--mat-sys-on-surface-variant);
    }
    .campo {
      width: 100%;
      padding: 0.25rem 0.4rem;
      border: 1px solid var(--mat-sys-outline);
      background: var(--mat-sys-surface);
      color: inherit;
      font: inherit;
    }
    .campo.corto {
      width: 5rem;
      text-align: right;
    }
  `,
})
export class TiposCosto implements OnInit {
  private readonly api = inject(FacturasApi);
  private readonly dialogo = inject(MatDialog);
  /** Se cerró; `cambio` indica si hay que recargar los catálogos. */
  readonly cerrar = output<void>();
  readonly cambiaron = output<void>();
  protected readonly tipos = signal<TipoCosto[]>([]);
  protected readonly permisos = signal<PermisosTiposCosto>({
    crear: false,
    editar: false,
    estado: false,
    eliminar: false,
  });
  protected readonly error = signal<string | null>(null);
  /** id del tipo en edición; 0 = nuevo. */
  protected readonly editando = signal<number | null>(null);
  protected nombre = '';
  protected porHoras = false;
  protected posicion = 0;

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  private async cargar(): Promise<void> {
    try {
      const r = await this.api.tiposCosto();
      this.tipos.set(r.tipos);
      this.permisos.set(r.permisos);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected nuevo(): void {
    this.nombre = '';
    this.porHoras = false;
    this.posicion = (this.tipos().at(-1)?.posicion ?? 0) + 10;
    this.editando.set(0);
  }

  protected editar(t: TipoCosto): void {
    this.nombre = t.nombre;
    this.porHoras = t.porHoras;
    this.posicion = t.posicion;
    this.editando.set(t.id);
  }

  private async hacer(accion: () => Promise<unknown>): Promise<void> {
    this.error.set(null);
    try {
      await accion();
      this.editando.set(null);
      await this.cargar();
      this.cambiaron.emit();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected guardar(id: number | null): Promise<void> {
    return this.hacer(() =>
      this.api.guardarTipoCosto(id, {
        nombre: this.nombre,
        porHoras: this.porHoras,
        posicion: Number(this.posicion) || 0,
      }),
    );
  }

  protected estado(t: TipoCosto): Promise<void> {
    return this.hacer(() => this.api.estadoTipoCosto(t.id, !t.activo));
  }

  protected async eliminar(t: TipoCosto): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar tipo de costo',
      mensaje: `¿Eliminar el tipo "${t.nombre}"?`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (si) await this.hacer(() => this.api.eliminarTipoCosto(t.id));
  }
}
