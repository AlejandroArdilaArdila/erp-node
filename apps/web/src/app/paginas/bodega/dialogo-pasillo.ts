import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { Atajo } from '../../nucleo/atajos/atajo';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { type AlmacenBodega, BodegaApi, type PasilloBodega } from './bodega-api';

export interface DatosDialogoPasillo {
  pasillo: PasilloBodega | null;
  idAlmacen: number | null;
  almacenes: AlmacenBodega[];
  /** Códigos ya usados por pasillo, por almacén (para avisar antes de guardar). */
  usados: Array<{ idAlmacen: number | null; codigo: string; id: number }>;
}

const LETRAS = Array.from({ length: 26 }, (_, i) => String.fromCharCode(65 + i));

/**
 * Crear o cambiar un pasillo: almacén, código (una letra), tipo, capacidad, color y qué racks
 * tiene. Atajos: A almacén, O código, T tipo, P capacidad, I/D racks, G (o Ctrl+S) guardar.
 */
@Component({
  selector: 'erp-dialogo-pasillo',
  imports: [
    Atajo,
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'atajoGuardar($event)' },
  template: `
    <h2 mat-dialog-title>
      {{ d.pasillo ? 'Pasillo ' + d.pasillo.codigo : 'Nuevo pasillo' }}
    </h2>
    <mat-dialog-content>
      <div class="campos">
        <mat-form-field class="ancho">
          <mat-label>Almacén</mat-label>
          <mat-select erpAtajo="A" name="almacen" [(ngModel)]="idAlmacen">
            @for (a of d.almacenes; track a.id) {
              <mat-option [value]="a.id" [disabled]="!a.abierto && a.id !== d.pasillo?.idAlmacen">
                {{ a.nombre }}{{ a.abierto ? '' : ' (cerrado)' }}
              </mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field class="corto">
          <mat-label>Código</mat-label>
          <mat-select erpAtajo="O" name="codigo" [(ngModel)]="codigo">
            @for (l of letras; track l) {
              <mat-option [value]="l" [disabled]="usado(l)"
                >{{ l }}{{ usado(l) ? ' (usado)' : '' }}</mat-option
              >
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field class="ancho">
          <mat-label>Tipo</mat-label>
          <input
            matInput
            erpAtajo="T"
            name="tipo"
            maxlength="100"
            [(ngModel)]="tipo"
            placeholder="Secos, refrigerados…"
          />
        </mat-form-field>
        <mat-form-field class="corto">
          <mat-label>Capacidad</mat-label>
          <input
            matInput
            type="number"
            min="0"
            step="1"
            erpAtajo="P"
            name="capacidad"
            [(ngModel)]="capacidad"
          />
        </mat-form-field>
        <label class="color">
          <span>Color</span>
          <input type="color" name="color" [(ngModel)]="color" aria-label="Color del pasillo" />
        </label>
      </div>
      <div class="racks">
        <mat-checkbox erpAtajo="I" name="izq" [(ngModel)]="rackIzquierdo"
          >Rack izquierdo</mat-checkbox
        >
        <mat-checkbox erpAtajo="D" name="der" [(ngModel)]="rackDerecho">Rack derecho</mat-checkbox>
      </div>
      @if (d.pasillo && quitaLado()) {
        <p class="aviso">
          <mat-icon>warning</mat-icon> Al quitar un lado se borra su rack (solo si está vacío).
        </p>
      }
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      @if (enviando()) {
        <mat-progress-bar mode="indeterminate" />
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close [disabled]="enviando()">Cancelar</button>
      <button
        mat-flat-button
        erpAtajo="G"
        [disabled]="enviando() || !idAlmacen || !codigo"
        (click)="guardar()"
      >
        <mat-icon>save</mat-icon> Guardar
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    .campos {
      display: flex;
      flex-wrap: wrap;
      gap: 0 1rem;
      align-items: center;
    }
    .ancho {
      width: 16rem;
    }
    .corto {
      width: 8rem;
    }
    .color {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
      margin-bottom: 1.2rem;
    }
    .color input {
      width: 3.5rem;
      height: 2.2rem;
      border: 1px solid var(--mat-sys-outline-variant);
      padding: 0;
      background: none;
    }
    .racks {
      display: flex;
      gap: 1.5rem;
    }
    .aviso,
    .error {
      display: flex;
      align-items: center;
      gap: 0.4rem;
    }
    .aviso {
      color: var(--mat-sys-on-surface-variant);
    }
    .error {
      color: var(--mat-sys-error);
    }
  `,
})
export class DialogoPasillo {
  protected readonly d = inject<DatosDialogoPasillo>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<DialogoPasillo, string>);
  private readonly api = inject(BodegaApi);

  protected readonly letras = LETRAS;
  protected idAlmacen: number | null = this.d.pasillo?.idAlmacen ?? this.d.idAlmacen;
  protected codigo = this.d.pasillo?.codigo ?? '';
  protected tipo = this.d.pasillo?.tipo ?? '';
  protected capacidad: number | null = this.d.pasillo?.capacidad ?? null;
  protected color = /^#[0-9a-fA-F]{6}$/.test(this.d.pasillo?.color ?? '')
    ? this.d.pasillo!.color
    : '#0d6efd';
  protected rackIzquierdo = this.d.pasillo?.rackIzquierdo ?? true;
  protected rackDerecho = this.d.pasillo?.rackDerecho ?? true;
  protected readonly enviando = signal(false);
  protected readonly error = signal<string | null>(null);

  protected usado(letra: string): boolean {
    return this.d.usados.some(
      (u) => u.idAlmacen === this.idAlmacen && u.codigo === letra && u.id !== this.d.pasillo?.id,
    );
  }

  protected quitaLado(): boolean {
    const p = this.d.pasillo;
    return (
      !!p && ((p.rackIzquierdo && !this.rackIzquierdo) || (p.rackDerecho && !this.rackDerecho))
    );
  }

  protected atajoGuardar(e: Event): void {
    e.preventDefault();
    void this.guardar();
  }

  protected async guardar(): Promise<void> {
    if (this.enviando() || !this.idAlmacen || !this.codigo) return;
    this.enviando.set(true);
    this.error.set(null);
    try {
      const capacidad =
        this.capacidad === null || `${this.capacidad}` === '' ? null : Number(this.capacidad);
      const r = await this.api.guardarPasillo(this.d.pasillo?.id ?? null, {
        idAlmacen: this.idAlmacen,
        codigo: this.codigo,
        tipo: this.tipo,
        capacidad,
        color: this.color,
        rackIzquierdo: this.rackIzquierdo,
        rackDerecho: this.rackDerecho,
      });
      this.ref.close(r.mensaje);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.enviando.set(false);
    }
  }
}
