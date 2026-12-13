import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatRadioModule } from '@angular/material/radio';
import { MatTooltipModule } from '@angular/material/tooltip';
import { mensajeDeError } from '../../../../nucleo/sesion.service';
import type { OpcionEntrada, OpcionesEntrada } from '../generador-modelo';

export interface OpcionesListaEntrada {
  titulo: string;
  opciones: OpcionesEntrada | undefined;
  editable: boolean;
  /** Prueba la configuración en el servidor (solo administradores). */
  probar: ((o: OpcionesEntrada) => Promise<OpcionEntrada[]>) | null;
}

/**
 * Opciones de una lista de Entrada (abrirConfigLista de Dolibarr): escritas a mano (valor y
 * etiqueta) o las que devuelve un SQL (1.ª columna = valor, 2.ª = etiqueta).
 */
@Component({
  selector: 'erp-opciones-lista',
  imports: [
    FormsModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatRadioModule,
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './opciones-lista.html',
  styleUrl: './opciones-lista.scss',
})
export class OpcionesLista {
  protected readonly datos = inject<OpcionesListaEntrada>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<OpcionesLista, OpcionesEntrada>>(MatDialogRef);

  protected readonly tipo = signal<'manual' | 'consulta'>(this.datos.opciones?.tipo ?? 'manual');
  protected readonly manual = signal((this.datos.opciones?.manual ?? []).map((o) => ({ ...o })));
  protected consulta = this.datos.opciones?.consulta ?? '';
  protected colBusqueda: 1 | 2 = this.datos.opciones?.colBusqueda === 1 ? 1 : 2;

  protected readonly probando = signal(false);
  protected readonly muestra = signal<OpcionEntrada[] | null>(null);
  protected readonly error = signal<string | null>(null);

  protected agregar(): void {
    this.manual.update((l) => [...l, { valor: '', etiqueta: '' }]);
  }

  protected cambiar(i: number, campo: 'valor' | 'etiqueta', texto: string): void {
    this.manual.update((l) => l.map((o, j) => (j === i ? { ...o, [campo]: texto } : o)));
  }

  protected quitar(i: number): void {
    this.manual.update((l) => l.filter((_, j) => j !== i));
  }

  private resultado(): OpcionesEntrada {
    if (this.tipo() === 'consulta') {
      return {
        tipo: 'consulta',
        consulta: this.consulta.trim(),
        manual: [],
        colBusqueda: this.colBusqueda,
      };
    }
    const manual = this.manual()
      .map((o) => ({ valor: o.valor.trim(), etiqueta: o.etiqueta.trim() }))
      .filter((o) => o.valor !== '' || o.etiqueta !== '')
      .map((o) => ({ valor: o.valor, etiqueta: o.etiqueta || o.valor }));
    return { tipo: 'manual', manual, consulta: '' };
  }

  protected async probar(): Promise<void> {
    if (!this.datos.probar) return;
    this.probando.set(true);
    this.error.set(null);
    try {
      this.muestra.set(await this.datos.probar(this.resultado()));
    } catch (e) {
      this.muestra.set(null);
      this.error.set(mensajeDeError(e));
    } finally {
      this.probando.set(false);
    }
  }

  protected aceptar(): void {
    this.ref.close(this.resultado());
  }
}
