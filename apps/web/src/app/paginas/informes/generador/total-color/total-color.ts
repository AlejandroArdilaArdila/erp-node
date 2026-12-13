import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import type { ReglaColor, Totalizar } from '../generador-modelo';

export interface ValoresTotalColor {
  totalizar: Totalizar;
  colorReglas: ReglaColor[];
}

export interface TotalColorEntrada extends ValoresTotalColor {
  /** Título de la columna que se configura. */
  titulo: string;
  /** Las otras columnas, para comparar contra ellas. */
  columnas: string[];
  editable: boolean;
}

/**
 * Totalizar y color condicional de una columna (abrirModalTotalizarColor de Dolibarr): el total
 * va al pie de la grilla, del informe y del PDF; cada regla pinta el fondo o la letra de la
 * celda cuando su valor cumple la condición, contra un número o contra otra columna de la fila.
 */
@Component({
  selector: 'erp-total-color',
  imports: [
    FormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './total-color.html',
  styleUrl: './total-color.scss',
})
export class TotalColor {
  protected readonly datos = inject<TotalColorEntrada>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<TotalColor, ValoresTotalColor>>(MatDialogRef);

  protected readonly totalizar = signal<Totalizar>(this.datos.totalizar ?? '');
  protected readonly reglas = signal<ReglaColor[]>(
    (this.datos.colorReglas ?? []).map((r) => ({ ...r })),
  );

  protected readonly operadores: Array<{ valor: ReglaColor['operador']; texto: string }> = [
    { valor: '<', texto: '<' },
    { valor: '<=', texto: '≤' },
    { valor: '>', texto: '>' },
    { valor: '>=', texto: '≥' },
    { valor: '=', texto: '=' },
    { valor: '!=', texto: '≠' },
    { valor: 'entre', texto: 'entre' },
  ];

  protected agregar(): void {
    this.reglas.update((l) => [
      ...l,
      { operador: '<', compararCon: 'valor', valor: 0, aplicaA: 'fondo', color: '#ef4444' },
    ]);
  }

  protected cambiar(i: number, cambio: Partial<ReglaColor>): void {
    this.reglas.update((l) => l.map((r, j) => (j === i ? { ...r, ...cambio } : r)));
  }

  protected numero(v: string): number | undefined {
    const n = Number(v);
    return v.trim() === '' || !Number.isFinite(n) ? undefined : n;
  }

  protected quitar(i: number): void {
    this.reglas.update((l) => l.filter((_, j) => j !== i));
  }

  protected aceptar(): void {
    this.ref.close({ totalizar: this.totalizar(), colorReglas: this.reglas() });
  }
}
