import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import type {
  ClasificacionRecibido,
  MetodosPedido,
  PedidoOrdenCompra,
  TipoRecibido,
} from './compras-api';

/** Hoy en hora local, AAAA-MM-DD (para los campos de fecha). */
function hoy(): string {
  const d = new Date();
  const dos = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
}

const ESTILOS = `
  .ayuda {
    margin-top: 0;
    color: var(--mat-sys-on-surface-variant);
  }
  .ancho {
    width: 100%;
  }
  .rejilla {
    display: grid;
    grid-template-columns: repeat(2, minmax(10rem, 1fr));
    gap: 0 1rem;
    min-width: min(28rem, 80vw);
  }
  .mal {
    color: var(--mat-sys-error);
  }
  button.peligro {
    background: var(--mat-sys-error);
    color: var(--mat-sys-on-error);
  }
`;

// ── Pedir al proveedor ──

export interface DatosPedirOrden {
  ref: string;
  proveedor: string | null;
  metodos: MetodosPedido;
}

/** Pedir la orden al proveedor: fecha, cómo se pidió y un comentario. */
@Component({
  selector: 'erp-dialogo-pedir-orden',
  imports: [
    FormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>Pedir {{ d.ref }}</h2>
    <mat-dialog-content>
      <p class="ayuda">
        Registra que la orden se envió a {{ d.proveedor ?? 'el proveedor' }}. Después se recibe la
        mercancía.
      </p>
      <div class="rejilla">
        <mat-form-field>
          <mat-label>Fecha del pedido</mat-label>
          <input matInput type="date" [ngModel]="fecha()" (ngModelChange)="fecha.set($event)" />
        </mat-form-field>
        <mat-form-field>
          <mat-label>Cómo se pidió</mat-label>
          <mat-select [ngModel]="metodo()" (ngModelChange)="metodo.set($event)">
            @if (!d.metodos.obligatorio) {
              <mat-option [value]="null">—</mat-option>
            }
            @for (m of d.metodos.metodos; track m.id) {
              <mat-option [value]="m.id">{{ m.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      </div>
      <mat-form-field class="ancho">
        <mat-label>Comentario</mat-label>
        <input
          matInput
          maxlength="255"
          [ngModel]="comentario()"
          (ngModelChange)="comentario.set($event)"
        />
        <mat-hint>Queda en la nota privada de la orden y en los eventos.</mat-hint>
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button mat-flat-button (click)="aceptar()" [disabled]="!valido()">Pedir</button>
    </mat-dialog-actions>
  `,
  styles: ESTILOS,
})
export class DialogoPedirOrden {
  protected readonly d = inject<DatosPedirOrden>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<DialogoPedirOrden, PedidoOrdenCompra>);
  protected readonly fecha = signal(hoy());
  protected readonly metodo = signal<number | null>(null);
  protected readonly comentario = signal('');
  protected readonly valido = computed(
    () =>
      /^\d{4}-\d{2}-\d{2}$/.test(this.fecha()) && (!this.d.metodos.obligatorio || !!this.metodo()),
  );

  protected aceptar(): void {
    if (!this.valido()) return;
    const comentario = this.comentario().trim();
    this.ref.close({
      fecha: this.fecha(),
      idMetodo: this.metodo(),
      ...(comentario ? { comentario } : {}),
    });
  }
}

// ── Motivo (cancelar) ──

/** Motivo de la cancelación (opcional). Devuelve el texto ('' sin motivo) o nada si se cancela. */
@Component({
  selector: 'erp-dialogo-cancelar-orden',
  imports: [FormsModule, MatButtonModule, MatDialogModule, MatFormFieldModule, MatInputModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>Cancelar {{ ref }}</h2>
    <mat-dialog-content>
      <p class="ayuda">
        La orden aprobada queda cancelada sin pedirla. Se puede reabrir después. El motivo queda en
        los eventos.
      </p>
      <mat-form-field class="ancho">
        <mat-label>Motivo</mat-label>
        <input
          matInput
          maxlength="255"
          [ngModel]="motivo()"
          (ngModelChange)="motivo.set($event)"
          cdkFocusInitial
        />
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Volver</button>
      <button mat-flat-button class="peligro" (click)="aceptar()">Cancelar la orden</button>
    </mat-dialog-actions>
  `,
  styles: ESTILOS,
})
export class DialogoCancelarOrden {
  protected readonly ref = inject<{ ref: string }>(MAT_DIALOG_DATA).ref;
  private readonly ref$ = inject(MatDialogRef<DialogoCancelarOrden, string>);
  protected readonly motivo = signal('');

  protected aceptar(): void {
    this.ref$.close(this.motivo().trim());
  }
}

// ── Clasificar recibido ──

/** Dar por recibida (o cerrada) sin registrar cantidades. No mueve inventario. */
@Component({
  selector: 'erp-dialogo-clasificar-recibido',
  imports: [
    FormsModule,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>Clasificar la recepción de {{ ref }}</h2>
    <mat-dialog-content>
      <p class="ayuda">
        Cambia el estado sin registrar cantidades ni mover inventario. Para registrar lo que llegó,
        use Recibir.
      </p>
      <div class="rejilla">
        <mat-form-field>
          <mat-label>¿Qué pasó?</mat-label>
          <mat-select [ngModel]="tipo()" (ngModelChange)="tipo.set($event)">
            @for (t of tipos; track t.valor) {
              <mat-option [value]="t.valor">{{ t.nombre }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        @if (tipo() === 'total') {
          <mat-form-field>
            <mat-label>Fecha de recepción</mat-label>
            <input matInput type="date" [ngModel]="fecha()" (ngModelChange)="fecha.set($event)" />
          </mat-form-field>
        }
      </div>
      <mat-form-field class="ancho">
        <mat-label>Comentario</mat-label>
        <input
          matInput
          maxlength="255"
          [ngModel]="comentario()"
          (ngModelChange)="comentario.set($event)"
        />
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button mat-flat-button (click)="aceptar()" [disabled]="!tipo()">Guardar</button>
    </mat-dialog-actions>
  `,
  styles: ESTILOS,
})
export class DialogoClasificarRecibido {
  protected readonly ref = inject<{ ref: string }>(MAT_DIALOG_DATA).ref;
  private readonly ref$ = inject(MatDialogRef<DialogoClasificarRecibido, ClasificacionRecibido>);
  protected readonly tipos: Array<{ valor: TipoRecibido; nombre: string }> = [
    { valor: 'total', nombre: 'Llegó todo (o no se espera más)' },
    { valor: 'parcial', nombre: 'Llegó una parte' },
    { valor: 'nunca', nombre: 'Nunca llegó' },
    { valor: 'cancelada', nombre: 'Se canceló' },
  ];
  protected readonly tipo = signal<TipoRecibido | null>(null);
  protected readonly fecha = signal(hoy());
  protected readonly comentario = signal('');

  protected aceptar(): void {
    const tipo = this.tipo();
    if (!tipo) return;
    const comentario = this.comentario().trim();
    this.ref$.close({
      tipo,
      ...(tipo === 'total' ? { fecha: this.fecha() } : {}),
      ...(comentario ? { comentario } : {}),
    });
  }
}
