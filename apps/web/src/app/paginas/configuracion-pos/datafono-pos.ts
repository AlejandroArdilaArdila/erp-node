import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, inject, type OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { firstValueFrom } from 'rxjs';
import { mensajeDeError } from '../../nucleo/sesion.service';

interface CampoDatafono {
  clave: string;
  etiqueta: string;
  tipo: 'url' | 'texto' | 'clave' | 'entero';
  valor: string;
  guardada?: boolean;
}

const BASE = '/api/web/configuracion-pos/datafono';

/**
 * Datáfono TEF (reemplaza integrospos/admin/setupDatafono.php): URLs, credenciales y tiempo de
 * validación. Las claves nunca se muestran: vacías = se conservan. Al guardar, las cajas reciben la
 * configuración en tiempo real (sin claves).
 */
@Component({
  selector: 'erp-datafono-pos',
  imports: [
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    <form class="tarjeta" (ngSubmit)="guardar()">
      <div class="campos">
        @for (c of campos(); track c.clave) {
          <mat-form-field [class.ancho]="c.tipo === 'url'">
            <mat-label>{{ c.etiqueta }}</mat-label>
            <input
              matInput
              [name]="c.clave"
              [type]="c.tipo === 'clave' ? 'password' : c.tipo === 'entero' ? 'number' : 'text'"
              [class.numero]="c.tipo === 'entero'"
              autocomplete="off"
              [placeholder]="
                c.tipo === 'clave' && c.guardada ? 'Guardada: escriba otra para cambiarla' : ''
              "
              [(ngModel)]="valores[c.clave]"
            />
          </mat-form-field>
        }
      </div>
      <div class="botones">
        <button mat-flat-button type="submit" [disabled]="ocupado()">
          <mat-icon>save</mat-icon> Guardar
        </button>
      </div>
    </form>
  `,
  styles: `
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .tarjeta {
      padding: 0.75rem 1rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    .campos {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr));
      gap: 0 1rem;
    }
    .ancho {
      grid-column: 1 / -1;
    }
    .numero {
      text-align: right;
    }
    .botones {
      display: flex;
      justify-content: flex-end;
    }
  `,
})
export class DatafonoPos implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly aviso = inject(MatSnackBar);
  protected readonly campos = signal<CampoDatafono[]>([]);
  protected valores: Record<string, string> = {};
  private original: Record<string, string> = {};
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);

  async ngOnInit(): Promise<void> {
    await this.cargar();
  }

  private async cargar(): Promise<void> {
    try {
      const c = await firstValueFrom(this.http.get<CampoDatafono[]>(BASE));
      this.original = Object.fromEntries(c.map((x) => [x.clave, x.valor]));
      this.valores = { ...this.original };
      this.campos.set(c);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected async guardar(): Promise<void> {
    const valores: Record<string, string> = {};
    for (const [k, v] of Object.entries(this.valores)) {
      if (String(v ?? '') !== this.original[k]) valores[k] = String(v ?? '');
    }
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await firstValueFrom(this.http.put<{ cambios: number }>(BASE, { valores }));
      this.aviso.open(
        r.cambios > 0
          ? 'Datáfono guardado. Las cajas lo reciben en tiempo real.'
          : 'No había cambios.',
        'Cerrar',
        { duration: 4000 },
      );
      await this.cargar();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
