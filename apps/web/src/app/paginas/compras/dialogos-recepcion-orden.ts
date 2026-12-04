import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import type {
  ClasificacionRecibido,
  MetodosPedido,
  PedidoOrdenCompra,
  PorRecibirOrden,
  RecepcionOrdenCompra,
  TipoRecibido,
} from './compras-api';
import { aDecimal, decimalCorto, decimalValido } from './numeros-compra';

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
        Registra que la orden se envió a {{ d.proveedor ?? 'el proveedor' }}. Después se recibe
        la mercancía.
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
    () => /^\d{4}-\d{2}-\d{2}$/.test(this.fecha()) && (!this.d.metodos.obligatorio || !!this.metodo()),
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
        La orden aprobada queda cancelada sin pedirla. Se puede reabrir después. El motivo queda
        en los eventos.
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

// ── Recibir ──

export interface DatosRecibirOrden {
  ref: string;
  porRecibir: PorRecibirOrden;
}

interface FilaRecibir {
  idLinea: number;
  ref: string | null;
  pendiente: string;
  cantidad: string;
  idAlmacen: number | null;
}

/**
 * Recibir productos: cantidad y bodega por línea (vienen con lo pendiente y la bodega de la
 * orden). Las líneas en 0 no se reciben.
 */
@Component({
  selector: 'erp-dialogo-recibir-orden',
  imports: [
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>Recibir {{ d.ref }}</h2>
    <mat-dialog-content>
      <p class="ayuda">
        @if (d.porRecibir.mueveStock) {
          Lo recibido entra al inventario de la bodega elegida.
        } @else {
          Se registra lo recibido. El inventario no cambia aquí: entra con la factura del
          proveedor (o como esté configurada la empresa).
        }
      </p>
      @if (filas().length === 0) {
        <p>No queda nada por recibir.</p>
      } @else {
        <table class="tabla-recibir">
          <thead>
            <tr>
              <th>Producto</th>
              <th class="num">Pendiente</th>
              <th>Recibe</th>
              <th>Bodega</th>
            </tr>
          </thead>
          <tbody>
            @for (f of filas(); track f.idLinea; let i = $index) {
              <tr>
                <td>{{ f.ref }}</td>
                <td class="num">{{ f.pendiente }}</td>
                <td>
                  <input
                    class="cantidad"
                    inputmode="decimal"
                    [class.mal]="!cantidadValida(f)"
                    [ngModel]="f.cantidad"
                    (ngModelChange)="cambiar(i, { cantidad: $event })"
                    [attr.aria-label]="'Cantidad recibida de ' + f.ref"
                  />
                </td>
                <td>
                  <select
                    [ngModel]="f.idAlmacen"
                    (ngModelChange)="cambiar(i, { idAlmacen: $event })"
                    [attr.aria-label]="'Bodega de ' + f.ref"
                  >
                    <option [ngValue]="null">Elegir…</option>
                    @for (a of d.porRecibir.almacenes; track a.id) {
                      <option [ngValue]="a.id">{{ a.nombre }}</option>
                    }
                  </select>
                </td>
              </tr>
            }
          </tbody>
        </table>
        <div class="atajos">
          <button mat-button type="button" (click)="todo()">Recibir todo lo pendiente</button>
          <button mat-button type="button" (click)="nada()">Poner en 0</button>
        </div>
      }
      <mat-form-field class="ancho">
        <mat-label>Comentario (remisión, quién recibió…)</mat-label>
        <input
          matInput
          maxlength="255"
          [ngModel]="comentario()"
          (ngModelChange)="comentario.set($event)"
        />
      </mat-form-field>
      <mat-checkbox [ngModel]="cerrar()" (ngModelChange)="cerrar.set($event)">
        Si llegó todo, dar la orden por recibida
      </mat-checkbox>
      @if (problema(); as p) {
        <p class="mal">{{ p }}</p>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button mat-flat-button (click)="aceptar()" [disabled]="!!problema()">Recibir</button>
    </mat-dialog-actions>
  `,
  styles:
    ESTILOS +
    `
    .tabla-recibir {
      width: 100%;
      min-width: min(36rem, 80vw);
      border-collapse: collapse;
      margin-bottom: 0.5rem;
    }
    .tabla-recibir th,
    .tabla-recibir td {
      text-align: left;
      padding: 0.25rem 0.5rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
    .tabla-recibir .num {
      text-align: right;
    }
    .tabla-recibir input,
    .tabla-recibir select {
      font: inherit;
      padding: 0.25rem;
    }
    .cantidad {
      width: 6rem;
      text-align: right;
    }
    .atajos {
      display: flex;
      gap: 0.5rem;
      margin-bottom: 0.5rem;
    }
  `,
})
export class DialogoRecibirOrden {
  protected readonly d = inject<DatosRecibirOrden>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<DialogoRecibirOrden, RecepcionOrdenCompra>);
  protected readonly filas = signal<FilaRecibir[]>(
    this.d.porRecibir.lineas
      .filter((l) => this.d.porRecibir.masDeLoPedido || Number(l.pendiente) > 0)
      .map((l) => ({
        idLinea: l.idLinea,
        ref: l.ref,
        pendiente: decimalCorto(l.pendiente),
        cantidad: decimalCorto(l.pendiente),
        idAlmacen: l.idAlmacen,
      })),
  );
  protected readonly comentario = signal('');
  protected readonly cerrar = signal(true);

  protected cantidadValida(f: FilaRecibir): boolean {
    const t = f.cantidad.trim();
    if (!t || t === '0') return true;
    if (!decimalValido(t)) return false;
    return this.d.porRecibir.masDeLoPedido || Number(aDecimal(t)) <= Number(f.pendiente);
  }

  private recibe(f: FilaRecibir): boolean {
    const t = f.cantidad.trim();
    return !!t && decimalValido(t, { positivo: true });
  }

  protected readonly problema = computed(() => {
    const filas = this.filas();
    if (filas.some((f) => !this.cantidadValida(f))) {
      return 'Revise las cantidades: números positivos, sin pasar de lo pendiente.';
    }
    const recibidas = filas.filter((f) => this.recibe(f));
    if (recibidas.length === 0) return 'Indique cuánto llegó de al menos un producto.';
    if (recibidas.some((f) => f.idAlmacen === null)) return 'Elija la bodega de cada producto.';
    return null;
  });

  protected cambiar(i: number, c: Partial<FilaRecibir>): void {
    this.filas.update((fs) => fs.map((f, j) => (j === i ? { ...f, ...c } : f)));
  }

  protected todo(): void {
    this.filas.update((fs) => fs.map((f) => ({ ...f, cantidad: f.pendiente })));
  }

  protected nada(): void {
    this.filas.update((fs) => fs.map((f) => ({ ...f, cantidad: '0' })));
  }

  protected aceptar(): void {
    if (this.problema()) return;
    const comentario = this.comentario().trim();
    this.ref.close({
      lineas: this.filas()
        .filter((f) => this.recibe(f))
        .map((f) => ({
          idLinea: f.idLinea,
          cantidad: aDecimal(f.cantidad),
          idAlmacen: f.idAlmacen!,
        })),
      cerrar: this.cerrar(),
      ...(comentario ? { comentario } : {}),
    });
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
        Cambia el estado sin registrar cantidades ni mover inventario. Para registrar lo que
        llegó, use Recibir.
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
