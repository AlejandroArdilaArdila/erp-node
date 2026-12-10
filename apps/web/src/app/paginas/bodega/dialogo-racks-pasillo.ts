import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { Atajo } from '../../nucleo/atajos/atajo';
import { mensajeDeError } from '../../nucleo/sesion.service';
import {
  BodegaApi,
  type CategoriaRack,
  type LadoRack,
  type PasilloBodega,
  type RackBodega,
  type RackEntrada,
} from './bodega-api';

export interface DatosDialogoRacks {
  pasillo: PasilloBodega;
  categorias: CategoriaRack[];
}

interface Lado {
  lado: LadoRack;
  titulo: string;
  rack: RackBodega | null;
  valores: {
    niveles: number | null;
    estibas: number | null;
    capacidad: number | null;
    idCategoria: number | null;
  };
}

/**
 * Racks del pasillo (saveconfiguracion): niveles, estibas, capacidad y categoría de cada lado que
 * tiene el pasillo. Muestra lo ubicado para que no se reduzca por debajo de una posición ocupada.
 * Atajos: G (o Ctrl+S) guardar.
 */
@Component({
  selector: 'erp-dialogo-racks-pasillo',
  imports: [
    Atajo,
    DecimalPipe,
    FormsModule,
    MatButtonModule,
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
    <h2 mat-dialog-title>Racks del pasillo {{ d.pasillo.codigo }}</h2>
    <mat-dialog-content>
      @if (lados.length === 0) {
        <p class="aviso">
          <mat-icon>info</mat-icon> Este pasillo no tiene racks: márquelos al editar el pasillo.
        </p>
      }
      @if (activas.length === 0) {
        <p class="aviso">
          <mat-icon>info</mat-icon> No hay categorías de rack activas: créelas en «Categorías de
          rack».
        </p>
      }
      @for (l of lados; track l.lado) {
        <section>
          <h3>{{ l.titulo }}</h3>
          @if (l.rack) {
            <p class="uso">
              {{ l.rack.posiciones | number }} de
              {{ l.rack.niveles * l.rack.estibas | number }} posiciones con producto ·
              {{ l.rack.unidades | number }} unidades
              @if (l.rack.unidades > 0) {
                · usado hasta el nivel {{ l.rack.nivelMaximo }} y la estiba
                {{ l.rack.estibaMaxima }}
              }
            </p>
          } @else {
            <p class="uso">Sin configurar.</p>
          }
          <div class="campos">
            <mat-form-field class="corto">
              <mat-label>Niveles</mat-label>
              <input
                matInput
                type="number"
                min="1"
                max="50"
                step="1"
                [name]="l.lado + '-niveles'"
                [(ngModel)]="l.valores.niveles"
              />
            </mat-form-field>
            <mat-form-field class="corto">
              <mat-label>Estibas por nivel</mat-label>
              <input
                matInput
                type="number"
                min="1"
                max="200"
                step="1"
                [name]="l.lado + '-estibas'"
                [(ngModel)]="l.valores.estibas"
              />
            </mat-form-field>
            <mat-form-field class="corto">
              <mat-label>Capacidad</mat-label>
              <input
                matInput
                type="number"
                min="0"
                step="1"
                [name]="l.lado + '-capacidad'"
                [(ngModel)]="l.valores.capacidad"
              />
            </mat-form-field>
            <mat-form-field class="ancho">
              <mat-label>Categoría</mat-label>
              <mat-select [name]="l.lado + '-categoria'" [(ngModel)]="l.valores.idCategoria">
                @for (c of d.categorias; track c.id) {
                  @if (c.activa || c.id === l.rack?.idCategoria) {
                    <mat-option [value]="c.id"
                      >{{ c.nombre }}{{ c.activa ? '' : ' (inactiva)' }}</mat-option
                    >
                  }
                }
              </mat-select>
            </mat-form-field>
          </div>
        </section>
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
        [disabled]="enviando() || lados.length === 0"
        (click)="guardar()"
      >
        <mat-icon>save</mat-icon> Guardar racks
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    section {
      border-top: 1px solid var(--mat-sys-outline-variant);
      padding-top: 0.5rem;
    }
    h3 {
      margin: 0;
      font-size: 1rem;
    }
    .uso {
      margin: 0.25rem 0 0.75rem;
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.85rem;
    }
    .campos {
      display: flex;
      flex-wrap: wrap;
      gap: 0 1rem;
    }
    .corto {
      width: 9rem;
    }
    .ancho {
      width: 14rem;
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
export class DialogoRacksPasillo {
  protected readonly d = inject<DatosDialogoRacks>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<DialogoRacksPasillo, string>);
  private readonly api = inject(BodegaApi);

  protected readonly activas = this.d.categorias.filter((c) => c.activa);
  protected readonly lados: Lado[] = (['izquierdo', 'derecho'] as const)
    .filter((l) => (l === 'izquierdo' ? this.d.pasillo.rackIzquierdo : this.d.pasillo.rackDerecho))
    .map((lado) => {
      const rack = this.d.pasillo.racks.find((r) => r.lado === lado) ?? null;
      return {
        lado,
        titulo: lado === 'izquierdo' ? 'Rack izquierdo' : 'Rack derecho',
        rack,
        valores: {
          niveles: rack?.niveles ?? 4,
          estibas: rack?.estibas ?? 10,
          capacidad: rack?.capacidad ?? 0,
          idCategoria: rack?.idCategoria ?? this.activas[0]?.id ?? null,
        },
      };
    });
  protected readonly enviando = signal(false);
  protected readonly error = signal<string | null>(null);

  protected atajoGuardar(e: Event): void {
    e.preventDefault();
    void this.guardar();
  }

  private entrada(l: Lado | undefined): RackEntrada | null {
    if (!l) return null;
    return {
      niveles: Number(l.valores.niveles),
      estibas: Number(l.valores.estibas),
      capacidad: Number(l.valores.capacidad ?? 0),
      idCategoria: Number(l.valores.idCategoria ?? 0),
    };
  }

  protected async guardar(): Promise<void> {
    if (this.enviando() || this.lados.length === 0) return;
    this.enviando.set(true);
    this.error.set(null);
    try {
      const r = await this.api.guardarRacks(this.d.pasillo.id, {
        izquierdo: this.entrada(this.lados.find((l) => l.lado === 'izquierdo')),
        derecho: this.entrada(this.lados.find((l) => l.lado === 'derecho')),
      });
      this.ref.close(r.mensaje);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.enviando.set(false);
    }
  }
}
