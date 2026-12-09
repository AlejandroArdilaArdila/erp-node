import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { Atajo } from '../../nucleo/atajos/atajo';
import { mensajeDeError } from '../../nucleo/sesion.service';
import {
  PresupuestosApi,
  type EnvioCorreoPresupuesto,
  type FormularioCorreoPresupuesto,
} from './presupuestos-api';

export interface DatosCorreoPresupuesto {
  id: number;
  ref: string;
  formulario: FormularioCorreoPresupuesto;
}

const CORREO = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[A-Za-z]{2,}$/;

/**
 * Enviar el presupuesto por correo (el "Enviar correo" de la ficha de cotizaciones de integros):
 * remitente, destinatarios (el cliente y sus contactos) y correos escritos, copia, plantilla (al
 * cambiarla se vuelven a llenar el asunto y el mensaje), el mensaje como se verá o su HTML, y el
 * PDF adjunto. Las variables que no se pudieron reemplazar se avisan.
 *
 * Atajos: H ver o editar el texto (HTML) del mensaje, G (o Ctrl+S) envía.
 */
@Component({
  selector: 'erp-correo-presupuesto',
  imports: [
    Atajo,
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatDialogModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'guardar($event)' },
  template: `
    <h2 mat-dialog-title><mat-icon>mail</mat-icon> Enviar {{ d.ref }} por correo</h2>
    <mat-dialog-content>
      @if (error(); as e) {
        <p class="mal" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
      }
      <div class="fila">
        <mat-form-field>
          <mat-label>De</mat-label>
          <mat-select required [ngModel]="remitente()" (ngModelChange)="remitente.set($event)">
            @for (r of f().remitentes; track r.tipo) {
              <mat-option [value]="r.tipo">{{ r.etiqueta }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field>
          <mat-label>Plantilla</mat-label>
          <mat-select [ngModel]="f().plantilla" (ngModelChange)="cambiarPlantilla($event)">
            <mat-option [value]="null">Sin plantilla</mat-option>
            @for (p of f().plantillas; track p.id) {
              <mat-option [value]="p.id">{{ p.etiqueta }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      </div>
      <mat-form-field>
        <mat-label>Para</mat-label>
        <mat-select
          multiple
          cdkFocusInitial
          [ngModel]="destinatarios()"
          (ngModelChange)="destinatarios.set($event)"
        >
          @for (x of f().destinatarios; track x.id) {
            <mat-option [value]="x.id">{{ x.etiqueta }}</mat-option>
          }
        </mat-select>
      </mat-form-field>
      <div class="fila">
        <mat-form-field>
          <mat-label>Otros correos (separados por coma)</mat-label>
          <input matInput [ngModel]="paraLibre()" (ngModelChange)="paraLibre.set($event)" />
          @if (!libreValido(paraLibre())) {
            <mat-hint class="mal">Revise los correos</mat-hint>
          }
        </mat-form-field>
        <mat-form-field>
          <mat-label>Copia</mat-label>
          <input matInput [ngModel]="copia()" (ngModelChange)="copia.set($event)" />
          @if (!libreValido(copia())) {
            <mat-hint class="mal">Revise los correos</mat-hint>
          }
        </mat-form-field>
      </div>
      <mat-form-field>
        <mat-label>Asunto</mat-label>
        <input matInput required [ngModel]="asunto()" (ngModelChange)="asunto.set($event)" />
      </mat-form-field>
      @if (f().sinReemplazar.length) {
        <p class="aviso">
          <mat-icon>warning</mat-icon> Variables sin reemplazar: {{ f().sinReemplazar.join(', ') }}
        </p>
      }
      <div class="cabeza-mensaje">
        <span>Mensaje</span>
        <button
          mat-button
          erpAtajo="H"
          erpAtajoEtiqueta="Ver o editar el HTML del mensaje"
          (click)="html.set(!html())"
        >
          <mat-icon>{{ html() ? 'visibility' : 'code' }}</mat-icon>
          {{ html() ? 'Ver como queda' : 'Editar' }}
        </button>
      </div>
      @if (html()) {
        <mat-form-field>
          <textarea
            matInput
            rows="14"
            class="codigo"
            [ngModel]="mensaje()"
            (ngModelChange)="mensaje.set($event)"
          ></textarea>
        </mat-form-field>
      } @else {
        @if (esHtml()) {
          <div class="vista" [innerHTML]="mensaje()"></div>
        } @else {
          <div class="vista texto">{{ mensaje() }}</div>
        }
      }
      @if (f().adjunto; as a) {
        <mat-checkbox [ngModel]="adjuntar()" (ngModelChange)="adjuntar.set($event)">
          Adjuntar el PDF ({{ a }})
        </mat-checkbox>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>Cancelar</button>
      <button
        mat-flat-button
        erpAtajo="G"
        erpAtajoEtiqueta="Enviar el correo"
        (click)="enviar()"
        [disabled]="!valido() || ocupado()"
      >
        <mat-icon>send</mat-icon> Enviar
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    h2 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    mat-dialog-content {
      display: flex;
      flex-direction: column;
    }
    .fila {
      display: flex;
      gap: 1rem;
    }
    .fila > * {
      flex: 1;
    }
    .cabeza-mensaje {
      display: flex;
      align-items: center;
      justify-content: space-between;
      color: var(--mat-sys-on-surface-variant);
    }
    .vista {
      border: 1px solid var(--mat-sys-outline-variant);
      padding: 0.75rem;
      max-height: 22rem;
      overflow: auto;
      margin-bottom: 1rem;
    }
    .texto {
      white-space: pre-wrap;
    }
    .codigo {
      font-family: monospace;
    }
    .mal {
      color: var(--mat-sys-error);
      display: flex;
      align-items: center;
      gap: 0.25rem;
    }
    .aviso {
      color: var(--mat-sys-tertiary);
      display: flex;
      align-items: center;
      gap: 0.25rem;
    }
  `,
})
export class CorreoPresupuesto {
  protected readonly d = inject<DatosCorreoPresupuesto>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<CorreoPresupuesto, { para: string }>);
  private readonly api = inject(PresupuestosApi);

  protected readonly f = signal(this.d.formulario);
  protected readonly remitente = signal(this.d.formulario.remitente);
  protected readonly destinatarios = signal(this.d.formulario.seleccionados);
  protected readonly paraLibre = signal('');
  protected readonly copia = signal('');
  protected readonly asunto = signal(this.d.formulario.asunto);
  protected readonly mensaje = signal(this.d.formulario.mensaje);
  protected readonly adjuntar = signal(this.d.formulario.adjunto !== null);
  protected readonly html = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);

  /** Como dol_textishtml: un mensaje sin etiquetas se envía como texto plano. */
  protected readonly esHtml = computed(() => /<\/?[a-z][^>]*>|&[a-z]+;|&#\d+;/i.test(this.mensaje()));

  protected readonly libreValido = (v: string) =>
    v
      .split(/[,;]/)
      .map((x) => x.trim())
      .filter((x) => x !== '')
      .every((x) => CORREO.test(x));

  protected readonly valido = computed(
    () =>
      this.remitente() !== null &&
      (this.destinatarios().length > 0 || this.paraLibre().trim() !== '') &&
      this.libreValido(this.paraLibre()) &&
      this.libreValido(this.copia()) &&
      this.asunto().trim() !== '',
  );

  /** Otra plantilla: el servidor vuelve a llenar el asunto y el mensaje con sus variables. */
  protected async cambiarPlantilla(plantilla: number | null): Promise<void> {
    this.error.set(null);
    try {
      const f = await this.api.formularioCorreo(this.d.id, plantilla ?? 0);
      this.f.set({ ...f, plantilla: plantilla ?? null });
      this.asunto.set(f.asunto);
      this.mensaje.set(f.mensaje);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected guardar(e: Event): void {
    e.preventDefault();
    void this.enviar();
  }

  protected async enviar(): Promise<void> {
    const remitente = this.remitente();
    if (!this.valido() || this.ocupado() || remitente === null) return;
    const envio: EnvioCorreoPresupuesto = {
      remitente,
      destinatarios: this.destinatarios(),
      paraLibre: this.paraLibre().trim(),
      copia: this.copia().trim(),
      asunto: this.asunto().trim(),
      mensaje: this.mensaje(),
      adjuntar: this.f().adjunto !== null && this.adjuntar(),
      plantilla: this.f().plantilla,
    };
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.enviarCorreo(this.d.id, envio);
      this.ref.close({ para: r.para });
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
