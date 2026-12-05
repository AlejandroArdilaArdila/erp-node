import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, type OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { type MatSlideToggleChange, MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom } from 'rxjs';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError } from '../../nucleo/sesion.service';

interface TipoDomicilio {
  id: number;
  tipo: string;
  descripcion: string;
  idServicio: number | null;
  servicio: string;
  activo: boolean;
  usos: number;
}
interface Pantalla {
  tipos: TipoDomicilio[];
  servicios: Array<{ id: number; label: string }>;
  mensaje?: string;
}

const BASE = '/api/web/configuracion-pos/domicilios';

/**
 * Tipos de domicilio (reemplaza integrospos/admin/domicilios.php): nombre, descripción y el servicio
 * que el POS cobra. Los tipos usados en domicilios no se eliminan: se desactivan.
 */
@Component({
  selector: 'erp-domicilios-pos',
  imports: [
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    <form class="tarjeta formulario" (ngSubmit)="guardar()">
      <h3>{{ editando() ? 'Editar tipo de domicilio' : 'Agregar tipo de domicilio' }}</h3>
      <div class="fila">
        <mat-form-field>
          <mat-label>Tipo</mat-label>
          <input matInput name="tipo" maxlength="100" required [(ngModel)]="tipo" />
        </mat-form-field>
        <mat-form-field class="largo">
          <mat-label>Descripción</mat-label>
          <input matInput name="descripcion" maxlength="255" [(ngModel)]="descripcion" />
        </mat-form-field>
        <mat-form-field class="largo">
          <mat-label>Servicio</mat-label>
          <mat-select name="servicio" [(ngModel)]="idServicio">
            <mat-option [value]="null">(ninguno)</mat-option>
            @for (s of servicios(); track s.id) {
              <mat-option [value]="s.id">{{ s.label }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <div class="botones">
          @if (editando()) {
            <button mat-button type="button" (click)="limpiar()">Cancelar</button>
          }
          <button mat-flat-button type="submit" [disabled]="ocupado()">
            <mat-icon>save</mat-icon> {{ editando() ? 'Guardar cambios' : 'Agregar' }}
          </button>
        </div>
      </div>
    </form>

    <table class="tabla">
      <thead>
        <tr>
          <th class="num">#</th>
          <th>Tipo</th>
          <th>Descripción</th>
          <th>Servicio</th>
          <th class="num">Domicilios</th>
          <th>Activo</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        @for (t of tipos(); track t.id) {
          <tr [class.inactivo]="!t.activo" [class.seleccionada]="editando() === t.id">
            <td class="num">{{ t.id }}</td>
            <td>{{ t.tipo }}</td>
            <td>{{ t.descripcion }}</td>
            <td>{{ t.servicio || '—' }}</td>
            <td class="num">{{ t.usos }}</td>
            <td>
              <mat-slide-toggle
                [checked]="t.activo"
                (change)="activar(t, $event)"
                aria-label="Activo"
              />
            </td>
            <td class="acciones">
              <button mat-icon-button matTooltip="Editar" (click)="editar(t)">
                <mat-icon>edit</mat-icon>
              </button>
              @if (t.usos === 0) {
                <button mat-icon-button matTooltip="Eliminar" (click)="eliminar(t)">
                  <mat-icon>delete</mat-icon>
                </button>
              }
            </td>
          </tr>
        } @empty {
          <tr>
            <td colspan="7" class="vacio">No hay tipos de domicilio configurados.</td>
          </tr>
        }
      </tbody>
    </table>
  `,
  styles: `
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .tarjeta {
      padding: 0.75rem 1rem;
      margin-bottom: 1rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    h3 {
      margin: 0 0 0.75rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      gap: 0 1rem;
      align-items: center;
    }
    .fila mat-form-field {
      flex: 1;
      min-width: 12rem;
    }
    .fila .largo {
      flex: 2;
    }
    .botones {
      display: flex;
      gap: 0.5rem;
      margin-bottom: 1.25rem;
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
    .seleccionada td {
      background: color-mix(in srgb, var(--mat-sys-primary) 8%, transparent);
    }
    .vacio {
      text-align: center !important;
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class DomiciliosPos implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);

  protected readonly tipos = signal<TipoDomicilio[]>([]);
  protected readonly servicios = signal<Pantalla['servicios']>([]);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly editando = signal<number | null>(null);
  protected tipo = '';
  protected descripcion = '';
  protected idServicio: number | null = null;

  async ngOnInit(): Promise<void> {
    try {
      this.poner(await firstValueFrom(this.http.get<Pantalla>(BASE)));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  private poner(p: Pantalla): void {
    this.tipos.set(p.tipos);
    this.servicios.set(p.servicios);
    if (p.mensaje) this.aviso.open(p.mensaje, 'Cerrar', { duration: 4000 });
  }

  protected limpiar(): void {
    this.editando.set(null);
    this.tipo = '';
    this.descripcion = '';
    this.idServicio = null;
    this.error.set(null);
  }

  protected editar(t: TipoDomicilio): void {
    this.editando.set(t.id);
    this.tipo = t.tipo;
    this.descripcion = t.descripcion;
    this.idServicio = t.idServicio;
    this.error.set(null);
  }

  private async hacer(peticion: () => Promise<Pantalla>): Promise<boolean> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.poner(await peticion());
      return true;
    } catch (e) {
      this.error.set(mensajeDeError(e));
      return false;
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async guardar(): Promise<void> {
    const cuerpo = { tipo: this.tipo, descripcion: this.descripcion, fkProduct: this.idServicio };
    const id = this.editando();
    const ok = await this.hacer(() =>
      firstValueFrom(
        id === null
          ? this.http.post<Pantalla>(BASE, cuerpo)
          : this.http.put<Pantalla>(`${BASE}/${id}`, cuerpo),
      ),
    );
    if (ok) this.limpiar();
  }

  protected async activar(t: TipoDomicilio, e: MatSlideToggleChange): Promise<void> {
    const ok = await this.hacer(() =>
      firstValueFrom(this.http.put<Pantalla>(`${BASE}/${t.id}/activo`, { activo: e.checked })),
    );
    if (!ok) e.source.checked = !e.checked;
  }

  protected async eliminar(t: TipoDomicilio): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar tipo de domicilio',
      mensaje: `¿Eliminar el tipo "${t.tipo}"? Las cajas dejarán de ofrecerlo.`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!si) return;
    const ok = await this.hacer(() => firstValueFrom(this.http.delete<Pantalla>(`${BASE}/${t.id}`)));
    if (ok && this.editando() === t.id) this.limpiar();
  }
}
