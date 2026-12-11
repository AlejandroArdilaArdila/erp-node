import { ChangeDetectionStrategy, Component, inject, type OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { NominaConfiguracionApi, type OpcionAjuste, type PantallaAjustes, type SeccionAjustes, SECCIONES_AJUSTES } from './configuracion/configuracion-api';

const TITULOS: Record<SeccionAjustes, string> = {
  general: 'General',
  provisiones: 'Provisiones',
  'seguridad-social': 'Seguridad social',
  parafiscales: 'Parafiscales',
  'nomina-electronica': 'Nómina electrónica (DIAN)',
  certificado: 'Certificado laboral',
};

/** Ciudad de la empresa: se edita como una lista y el servidor la parte en DEPARTAMENTO + MUNICIPIO. */
const CIUDAD = 'NOMINA_CIUDAD_EMPRESA';
const OCULTAS = new Set(['DEPARTAMENTO', 'MUNICIPIO']);
const CLAVE = 'dian_cert_pass';
const PLANTILLA = 'NOMINA_CERT_TEMPLATE';
/** Listas con la opción "ninguno" (-1), como setup.php. */
const CON_NINGUNO = new Set(['NOMINA_TIPO_NOTA_CAUSACION', 'CEO']);

interface Campo {
  clave: string;
  etiqueta: string;
  tipo: 'texto' | 'lista' | 'clave' | 'plantilla';
  opciones: OpcionAjuste[];
}

/**
 * Ajustes del módulo de nómina (custom/nomina/admin/setup.php): constantes por secciones. Solo
 * administradores. Cada sección se guarda con su botón o con Ctrl+S dentro de ella. La clave del
 * certificado de la nómina electrónica nunca se muestra: vacía se conserva la guardada.
 */
@Component({
  selector: 'erp-ajustes-nomina',
  imports: [
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @if (pantalla()) {
      @for (s of secciones; track s) {
        <form
          class="tarjeta"
          (ngSubmit)="guardar(s)"
          (keydown.control.s)="atajoGuardar($event, s)"
          [attr.aria-label]="titulos[s]"
        >
          <h3>{{ titulos[s] }}</h3>
          <div class="campos" [class.una]="s === 'certificado'">
            @for (c of campos()[s]; track c.clave) {
              @switch (c.tipo) {
                @case ('lista') {
                  <mat-form-field>
                    <mat-label>{{ c.etiqueta }}</mat-label>
                    <mat-select [name]="c.clave" [(ngModel)]="valores[s][c.clave]">
                      @for (o of c.opciones; track o.valor) {
                        <mat-option [value]="o.valor">{{ o.label }}</mat-option>
                      }
                    </mat-select>
                  </mat-form-field>
                }
                @case ('clave') {
                  <mat-form-field>
                    <mat-label>{{ c.etiqueta }}</mat-label>
                    <input
                      matInput
                      type="password"
                      autocomplete="new-password"
                      [name]="c.clave"
                      [(ngModel)]="valores[s][c.clave]"
                    />
                    <mat-hint>{{
                      pantalla()?.claveCertificadoGuardada
                        ? 'Hay una clave guardada: vacío la conserva.'
                        : 'Sin clave guardada.'
                    }}</mat-hint>
                  </mat-form-field>
                }
                @case ('plantilla') {
                  <mat-form-field>
                    <mat-label>{{ c.etiqueta }}</mat-label>
                    <textarea
                      matInput
                      rows="12"
                      [name]="c.clave"
                      [(ngModel)]="valores[s][c.clave]"
                    ></textarea>
                  </mat-form-field>
                }
                @default {
                  <mat-form-field>
                    <mat-label>{{ c.etiqueta }}</mat-label>
                    <input matInput [name]="c.clave" [(ngModel)]="valores[s][c.clave]" />
                  </mat-form-field>
                }
              }
            }
          </div>
          <div class="acciones">
            <button mat-flat-button type="submit" [disabled]="ocupado()">
              <mat-icon>save</mat-icon> Guardar {{ titulos[s].toLowerCase() }}
            </button>
          </div>
        </form>
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 1rem;
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
      margin: 0;
    }
    .tarjeta {
      padding: 0.75rem 1rem;
      background: var(--mat-sys-surface-container-low);
      border: 1px solid color-mix(in srgb, var(--mat-sys-outline-variant) 45%, transparent);
    }
    h3 {
      margin: 0 0 0.75rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .campos {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(17rem, 1fr));
      gap: 0 1rem;
    }
    .campos.una {
      grid-template-columns: 1fr;
    }
    .acciones {
      display: flex;
      justify-content: flex-end;
    }
  `,
})
export class AjustesNomina implements OnInit {
  private readonly api = inject(NominaConfiguracionApi);
  private readonly aviso = inject(MatSnackBar);

  protected readonly secciones = SECCIONES_AJUSTES;
  protected readonly titulos = TITULOS;
  protected readonly pantalla = signal<PantallaAjustes | null>(null);
  protected readonly campos = signal<Record<SeccionAjustes, Campo[]>>(
    Object.fromEntries(SECCIONES_AJUSTES.map((s) => [s, []])) as unknown as Record<
      SeccionAjustes,
      Campo[]
    >,
  );
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  /** Lo que se edita, por sección (se reemplaza al cargar y al guardar). */
  protected valores = {} as Record<SeccionAjustes, Record<string, string>>;

  async ngOnInit(): Promise<void> {
    this.ocupado.set(true);
    try {
      this.mostrar(await this.api.ajustes());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  private opciones(p: PantallaAjustes, clave: string): OpcionAjuste[] | null {
    const k = p.catalogos;
    const base =
      clave === CIUDAD
        ? k.ciudades
        : clave === 'ARL'
          ? k.arl
          : clave === 'CAJACOMPENSACION'
            ? k.cajas
            : clave === 'PORC_ARL'
              ? k.riesgosArl
              : clave === 'NOMINA_TIPO_NOTA_CAUSACION'
                ? k.tiposNota
                : clave === 'CEO'
                  ? k.usuarios
                  : (k.listas[clave] ?? null);
    if (!base) return null;
    if (CON_NINGUNO.has(clave) && !base.some((o) => o.valor === '-1')) {
      return [{ valor: '-1', label: '— Ninguno —' }, ...base];
    }
    return base;
  }

  private mostrar(p: PantallaAjustes): void {
    this.pantalla.set(p);
    const valores = {} as Record<SeccionAjustes, Record<string, string>>;
    const campos = {} as Record<SeccionAjustes, Campo[]>;
    for (const s of SECCIONES_AJUSTES) {
      valores[s] = { ...(p.secciones[s] ?? {}) };
      const claves = Object.keys(valores[s]).filter((k) => !OCULTAS.has(k));
      if (s === 'nomina-electronica' && !claves.includes(CLAVE)) claves.push(CLAVE);
      if (s === 'general') {
        claves.unshift(CIUDAD);
        valores[s][CIUDAD] = p.ciudad;
      }
      if (s === 'nomina-electronica') valores[s][CLAVE] = '';
      campos[s] = claves.map((clave): Campo => {
        const opciones = this.opciones(p, clave);
        return {
          clave,
          etiqueta: p.etiquetas[clave] ?? clave,
          tipo:
            clave === CLAVE
              ? 'clave'
              : clave === PLANTILLA
                ? 'plantilla'
                : opciones
                  ? 'lista'
                  : 'texto',
          opciones: opciones ?? [],
        };
      });
    }
    this.valores = valores;
    this.campos.set(campos);
  }

  protected atajoGuardar(e: Event, s: SeccionAjustes): void {
    e.preventDefault();
    if (!this.ocupado()) void this.guardar(s);
  }

  protected async guardar(s: SeccionAjustes): Promise<void> {
    const cuerpo = { ...this.valores[s] };
    // Vacía, la clave del certificado se conserva (no se envía).
    if (s === 'nomina-electronica' && !cuerpo[CLAVE]) delete cuerpo[CLAVE];
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.mostrar(await this.api.guardarAjustes(s, cuerpo));
      this.aviso.open(`${TITULOS[s]}: ajustes guardados`, 'Cerrar', { duration: 4000 });
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
