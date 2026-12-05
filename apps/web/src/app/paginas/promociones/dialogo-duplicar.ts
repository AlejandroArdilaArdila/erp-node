import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';

export interface DatosDuplicar {
  codigo: string;
  /** 'Y-m-d H:i' de la original (para proponer la misma duración). */
  inicio: string | null;
  fin: string | null;
}

/** 'Y-m-dTH:i' local de una fecha. */
function local(d: Date): string {
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * Fechas de la copia de una promoción: por defecto desde mañana a las 00:00 y con la misma duración
 * que la original. Devuelve { inicio, fin } en 'Y-m-d H:i' o nada si se cancela.
 */
@Component({
  selector: 'erp-dialogo-duplicar',
  imports: [MatButtonModule, MatDialogModule, MatFormFieldModule, MatInputModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>Duplicar {{ datos.codigo }}</h2>
    <mat-dialog-content>
      <p class="ayuda">
        La copia queda en edición, con otro código y las mismas condiciones, clientes, proveedores,
        almacenes y productos. Elija sus fechas:
      </p>
      <div class="fechas">
        <mat-form-field>
          <mat-label>Inicio</mat-label>
          <input
            matInput
            type="datetime-local"
            [value]="inicio()"
            (input)="inicio.set($any($event.target).value)"
          />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Fin</mat-label>
          <input
            matInput
            type="datetime-local"
            [value]="fin()"
            (input)="fin.set($any($event.target).value)"
          />
        </mat-form-field>
      </div>
      @if (error(); as e) {
        <p class="error" role="alert">{{ e }}</p>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button mat-flat-button [disabled]="!!error()" (click)="aceptar()">Duplicar</button>
    </mat-dialog-actions>
  `,
  styles: `
    .ayuda {
      margin-top: 0;
      color: var(--mat-sys-on-surface-variant);
    }
    .fechas {
      display: flex;
      flex-wrap: wrap;
      gap: 0 1rem;
    }
    .error {
      color: var(--mat-sys-error);
    }
  `,
})
export class DialogoDuplicar {
  protected readonly datos = inject<DatosDuplicar>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<DialogoDuplicar, { inicio: string; fin: string }>);
  protected readonly inicio = signal('');
  protected readonly fin = signal('');
  protected readonly error = computed(() => {
    const i = this.inicio();
    const f = this.fin();
    if (!i || !f) return 'Indique las dos fechas.';
    if (i.slice(0, 10) < local(new Date()).slice(0, 10)) {
      return 'La fecha de inicio no puede ser anterior a hoy.';
    }
    return f <= i ? 'La fecha final debe ser posterior a la de inicio.' : null;
  });

  constructor() {
    const manana = new Date();
    manana.setDate(manana.getDate() + 1);
    manana.setHours(0, 0, 0, 0);
    const a = this.datos.inicio ? new Date(this.datos.inicio.replace(' ', 'T')) : null;
    const b = this.datos.fin ? new Date(this.datos.fin.replace(' ', 'T')) : null;
    const duracion =
      a && b && b.getTime() > a.getTime() ? b.getTime() - a.getTime() : 30 * 24 * 3600 * 1000;
    this.inicio.set(local(manana));
    this.fin.set(local(new Date(manana.getTime() + duracion)));
  }

  protected aceptar(): void {
    if (this.error()) return;
    this.ref.close({ inicio: this.inicio().replace('T', ' '), fin: this.fin().replace('T', ' ') });
  }
}
