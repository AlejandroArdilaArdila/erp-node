import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, type OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { type MatSlideToggleChange, MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { firstValueFrom } from 'rxjs';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError } from '../../nucleo/sesion.service';

interface Turno {
  id: number;
  nombre: string;
  horaInicio: string;
  horaFin: string;
  activo: boolean;
  usos: number;
}
interface Respuesta {
  turnos: Turno[];
  mensaje: string;
}

const BASE = '/api/web/configuracion-pos/turnos';

/** 'HH:MM' → '6:00 AM' (como la tabla de integros). */
function hora12(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/**
 * Turnos del POS (reemplaza integrospos/admin/turnosPos.php): nombre y horario que el cajero elige al
 * abrir caja. Un turno puede cruzar la medianoche. Los usados en aperturas no se eliminan: se
 * desactivan.
 */
@Component({
  selector: 'erp-turnos-pos',
  imports: [
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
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
      <h3>{{ editando() ? 'Editar turno' : 'Nuevo turno' }}</h3>
      <div class="fila">
        <mat-form-field class="largo">
          <mat-label>Nombre</mat-label>
          <input matInput name="nombre" maxlength="60" required [(ngModel)]="nombre" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Hora de inicio</mat-label>
          <input matInput type="time" name="inicio" required [(ngModel)]="horaInicio" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Hora de fin</mat-label>
          <input matInput type="time" name="fin" required [(ngModel)]="horaFin" />
        </mat-form-field>
        <mat-slide-toggle name="activo" [(ngModel)]="activo">Activo</mat-slide-toggle>
        <div class="botones">
          @if (editando()) {
            <button mat-button type="button" (click)="limpiar()">Cancelar</button>
          }
          <button mat-flat-button type="submit" [disabled]="ocupado()">
            <mat-icon>save</mat-icon> {{ editando() ? 'Guardar cambios' : 'Crear turno' }}
          </button>
        </div>
      </div>
    </form>

    <table class="tabla">
      <thead>
        <tr>
          <th>Turno</th>
          <th>Horario</th>
          <th class="num">Aperturas</th>
          <th>Activo</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        @for (t of turnos(); track t.id) {
          <tr [class.inactivo]="!t.activo" [class.seleccionada]="editando() === t.id">
            <td>{{ t.nombre }}</td>
            <td>{{ hora12(t.horaInicio) }} — {{ hora12(t.horaFin) }}</td>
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
            <td colspan="5" class="vacio">Aún no hay turnos creados.</td>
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
export class TurnosPos implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly aviso = inject(MatSnackBar);
  private readonly dialogo = inject(MatDialog);
  protected readonly hora12 = hora12;

  protected readonly turnos = signal<Turno[]>([]);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly editando = signal<number | null>(null);
  protected nombre = '';
  protected horaInicio = '';
  protected horaFin = '';
  protected activo = true;

  async ngOnInit(): Promise<void> {
    try {
      this.turnos.set(await firstValueFrom(this.http.get<Turno[]>(BASE)));
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected limpiar(): void {
    this.editando.set(null);
    this.nombre = '';
    this.horaInicio = '';
    this.horaFin = '';
    this.activo = true;
    this.error.set(null);
  }

  protected editar(t: Turno): void {
    this.editando.set(t.id);
    this.nombre = t.nombre;
    this.horaInicio = t.horaInicio;
    this.horaFin = t.horaFin;
    this.activo = t.activo;
    this.error.set(null);
  }

  private async hacer(peticion: () => Promise<Respuesta>): Promise<boolean> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await peticion();
      this.turnos.set(r.turnos);
      this.aviso.open(r.mensaje, 'Cerrar', { duration: 4000 });
      return true;
    } catch (e) {
      this.error.set(mensajeDeError(e));
      return false;
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async guardar(): Promise<void> {
    const cuerpo = {
      nombre: this.nombre,
      horaInicio: this.horaInicio,
      horaFin: this.horaFin,
      activo: this.activo,
    };
    const id = this.editando();
    const ok = await this.hacer(() =>
      firstValueFrom(
        id === null
          ? this.http.post<Respuesta>(BASE, cuerpo)
          : this.http.put<Respuesta>(`${BASE}/${id}`, cuerpo),
      ),
    );
    if (ok) this.limpiar();
  }

  protected async activar(t: Turno, e: MatSlideToggleChange): Promise<void> {
    const ok = await this.hacer(() =>
      firstValueFrom(this.http.put<Respuesta>(`${BASE}/${t.id}/activo`, { activo: e.checked })),
    );
    if (!ok) e.source.checked = !e.checked;
  }

  protected async eliminar(t: Turno): Promise<void> {
    const si = await confirmar(this.dialogo, {
      titulo: 'Eliminar turno',
      mensaje: `¿Eliminar el turno "${t.nombre}"? Las cajas dejarán de ofrecerlo.`,
      aceptar: 'Eliminar',
      peligro: true,
    });
    if (!si) return;
    const ok = await this.hacer(() => firstValueFrom(this.http.delete<Respuesta>(`${BASE}/${t.id}`)));
    if (ok && this.editando() === t.id) this.limpiar();
  }
}
