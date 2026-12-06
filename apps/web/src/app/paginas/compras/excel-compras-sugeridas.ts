import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { Atajo } from '../../nucleo/atajos/atajo';
import { mensajeDeError } from '../../nucleo/sesion.service';
import {
  ComprasSugeridasApi,
  type ParametrosComprasSugeridas,
  type ProveedorFormula,
} from './compras-sugeridas-api';

/** Proveedores por libro (como el servidor). */
const MAX = 20;

/**
 * Excel por proveedor (el diálogo "Exportar análisis por proveedores" de integros): una hoja por
 * proveedor, con los filtros actuales de la grilla. Teclas: B buscar; C descargar.
 */
@Component({
  selector: 'erp-excel-compras-sugeridas',
  imports: [
    Atajo,
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>Excel por proveedor</h2>
    <mat-dialog-content>
      <p class="ayuda">
        Una hoja por proveedor con los productos cuyo mejor precio es suyo (los mismos de la grilla),
        con el período, los almacenes y los filtros de arriba. Hasta {{ max }} proveedores.
      </p>
      @if (error(); as e) {
        <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      <mat-form-field subscriptSizing="dynamic" class="ancho">
        <mat-icon matIconPrefix>search</mat-icon>
        <input
          matInput
          erpAtajo="B"
          erpAtajoEtiqueta="Buscar proveedor"
          placeholder="Proveedor (nombre o código)"
          [ngModel]="q()"
          (ngModelChange)="q.set($event)"
        />
      </mat-form-field>
      <p class="pista">{{ elegidos().size }} de {{ max }} elegidos</p>
      <div class="lista" role="list">
        @for (p of visibles(); track p.id) {
          <mat-checkbox
            role="listitem"
            [checked]="elegidos().has(p.id)"
            [disabled]="!elegidos().has(p.id) && elegidos().size >= max"
            (change)="elegir(p.id, $event.checked)"
          >
            {{ p.nombre }} <span class="pista">· {{ p.productos }} productos</span>
          </mat-checkbox>
        } @empty {
          <p class="pista">Sin proveedores con precios de proveedor.</p>
        }
      </div>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button
        mat-flat-button
        erpAtajo="C"
        erpAtajoEtiqueta="Descargar el Excel"
        (click)="descargar()"
        [disabled]="elegidos().size === 0 || ocupado()"
      >
        <mat-icon>download</mat-icon> {{ ocupado() ? 'Generando…' : 'Descargar' }}
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    .ayuda {
      margin-top: 0;
      color: var(--mat-sys-on-surface-variant);
    }
    .error {
      color: var(--mat-sys-error);
      display: flex;
      gap: 0.5rem;
    }
    .ancho {
      width: 100%;
    }
    .lista {
      display: flex;
      flex-direction: column;
      max-height: 22rem;
      overflow: auto;
    }
    .pista {
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
  `,
})
export class ExcelComprasSugeridas implements OnInit {
  private readonly api = inject(ComprasSugeridasApi);
  private readonly ref = inject(MatDialogRef<ExcelComprasSugeridas, boolean>);
  private readonly parametros = inject<ParametrosComprasSugeridas>(MAT_DIALOG_DATA);
  protected readonly max = MAX;
  protected readonly q = signal('');
  protected readonly proveedores = signal<ProveedorFormula[]>([]);
  protected readonly elegidos = signal<ReadonlySet<number>>(new Set());
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly visibles = computed(() => {
    const q = this.q().trim().toLowerCase();
    return this.proveedores().filter(
      (p) =>
        q === '' ||
        p.nombre.toLowerCase().includes(q) ||
        (p.codigo ?? '').toLowerCase().includes(q) ||
        this.elegidos().has(p.id),
    );
  });

  async ngOnInit(): Promise<void> {
    try {
      this.proveedores.set((await this.api.formulas('')).proveedores);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected elegir(id: number, si: boolean): void {
    this.elegidos.update((s) => {
      const n = new Set(s);
      if (si && n.size < MAX) n.add(id);
      else n.delete(id);
      return n;
    });
  }

  protected async descargar(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await this.api.excelPorProveedor([...this.elegidos()], this.parametros);
      this.ref.close(true);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
