import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { GridModule } from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { BodegaApi, type CategoriaRack } from './bodega-api';

export interface DatosDialogoCategorias {
  categorias: CategoriaRack[];
  puedeEditar: boolean;
}

/**
 * Categorías de rack (el diccionario llx_c_categorias_rack del ERP clásico): crear, renombrar,
 * activar e inactivar. Atajos: N nueva, O nombre, G (o Ctrl+S) guardar.
 */
@Component({
  selector: 'erp-dialogo-categorias-rack',
  imports: [
    Atajo,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatCheckboxModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'atajoGuardar($event)' },
  template: `
    <h2 mat-dialog-title>Categorías de rack</h2>
    <mat-dialog-content>
      <ejs-grid
        [dataSource]="categorias()"
        locale="es"
        height="16rem"
        gridLines="Both"
        [enableHover]="true"
        (rowSelected)="elegir($any($event).data)"
      >
        <e-columns>
          <e-column field="nombre" headerText="Categoría" width="220" />
          <e-column field="activa" headerText="Activa" width="90" textAlign="Center">
            <ng-template #template let-fila>{{ fila.activa ? 'Sí' : 'No' }}</ng-template>
          </e-column>
        </e-columns>
      </ejs-grid>
      @if (d.puedeEditar) {
        <div class="form">
          <mat-form-field class="ancho">
            <mat-label>{{ id() === null ? 'Nueva categoría' : 'Nombre' }}</mat-label>
            <input matInput erpAtajo="O" name="nombre" maxlength="50" [(ngModel)]="nombre" />
          </mat-form-field>
          @if (id() !== null) {
            <mat-checkbox name="activa" [(ngModel)]="activa">Activa</mat-checkbox>
          }
          <button
            mat-flat-button
            erpAtajo="G"
            [disabled]="enviando() || !nombre.trim()"
            (click)="guardar()"
          >
            <mat-icon>save</mat-icon> {{ id() === null ? 'Crear' : 'Guardar' }}
          </button>
          <button mat-button erpAtajo="N" [disabled]="enviando()" (click)="nueva()">
            <mat-icon>add</mat-icon> Nueva
          </button>
        </div>
      }
      @if (mensaje(); as m) {
        <p class="ok"><mat-icon>check_circle</mat-icon> {{ m }}</p>
      }
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      @if (enviando()) {
        <mat-progress-bar mode="indeterminate" />
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button (click)="cerrar()">Cerrar</button>
    </mat-dialog-actions>
  `,
  styles: `
    .form {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0 1rem;
      margin-top: 0.75rem;
    }
    .ancho {
      width: 16rem;
    }
    .ok,
    .error {
      display: flex;
      align-items: center;
      gap: 0.4rem;
    }
    .ok {
      color: var(--mat-sys-primary);
    }
    .error {
      color: var(--mat-sys-error);
    }
  `,
})
export class DialogoCategoriasRack {
  protected readonly d = inject<DatosDialogoCategorias>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<DialogoCategoriasRack, boolean>);
  private readonly api = inject(BodegaApi);

  protected readonly categorias = signal<CategoriaRack[]>([...this.d.categorias]);
  protected readonly id = signal<number | null>(null);
  protected nombre = '';
  protected activa = true;
  protected readonly enviando = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly mensaje = signal<string | null>(null);
  private cambio = false;

  protected elegir(c: CategoriaRack | undefined): void {
    if (!c) return;
    this.id.set(c.id);
    this.nombre = c.nombre;
    this.activa = c.activa;
  }

  protected nueva(): void {
    this.id.set(null);
    this.nombre = '';
    this.activa = true;
  }

  protected atajoGuardar(e: Event): void {
    e.preventDefault();
    void this.guardar();
  }

  protected async guardar(): Promise<void> {
    if (this.enviando() || !this.d.puedeEditar || !this.nombre.trim()) return;
    this.enviando.set(true);
    this.error.set(null);
    this.mensaje.set(null);
    try {
      const id = this.id();
      const r = await this.api.guardarCategoria(id, { nombre: this.nombre, activa: this.activa });
      const fila = {
        id: r.id,
        nombre: this.nombre.trim(),
        activa: id === null ? true : this.activa,
      };
      this.categorias.update((cs) =>
        (id === null ? [...cs, fila] : cs.map((c) => (c.id === id ? fila : c))).sort((a, b) =>
          a.nombre.localeCompare(b.nombre, 'es'),
        ),
      );
      this.cambio = true;
      this.mensaje.set(r.mensaje);
      this.nueva();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.enviando.set(false);
    }
  }

  protected cerrar(): void {
    this.ref.close(this.cambio);
  }
}
