import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  type OnInit,
  output,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { CampoBuscar, type OpcionBusqueda } from './campo-buscar';
import { type CuentasRol, NominaConfiguracionApi, type RolNomina } from './configuracion/configuracion-api';

/** Las cuentas que se editan de un rol (texto del código; vacío = sin cuenta). */
export interface CuentasEditadas {
  cuentaDebito: string;
  cuentaCredito: string;
  cuentaDebito100: string;
  cuentaCredito100: string;
}

interface FilaRol {
  rol: RolNomina;
  original: CuentasEditadas;
  nombres: Record<keyof CuentasEditadas, string>;
}

const CAMPOS: Array<{ campo: keyof CuentasEditadas; etiqueta: string; de100: boolean }> = [
  { campo: 'cuentaDebito', etiqueta: 'Cuenta débito', de100: false },
  { campo: 'cuentaCredito', etiqueta: 'Cuenta crédito', de100: false },
  { campo: 'cuentaDebito100', etiqueta: 'Débito (100 %)', de100: true },
  { campo: 'cuentaCredito100', etiqueta: 'Crédito (100 %)', de100: true },
];

/**
 * Cuentas contables por rol de nómina (sub-pestañas por rol de "Entidades de Seguridad Social" y
 * "Conceptos de Nómina" de configuracion.php). Los conceptos llevan además las cuentas al 100 %.
 * Guarda solo los roles cambiados (`guardarRol`). Ctrl+S guarda.
 */
@Component({
  selector: 'erp-editor-cuentas-rol',
  imports: [CampoBuscar, MatButtonModule, MatIconModule, MatProgressBarModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'atajoGuardar($event)' },
  template: `
    @if (ocupado()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    @for (f of filas(); track f.rol.id) {
      <section class="tarjeta">
        <h3>{{ f.rol.codigo }} · {{ f.rol.descripcion }}</h3>
        <div class="fila">
          @for (c of campos(); track c.campo) {
            <erp-campo-buscar
              [etiqueta]="c.etiqueta"
              mostrar="valor"
              [buscar]="buscarCuenta"
              [ayuda]="nombre(f, c.campo)"
              [texto]="valor(f.rol.id, c.campo)"
              (textoChange)="cambiar(f.rol.id, c.campo, $event)"
              (elegir)="elegida(f.rol.id, c.campo, $event)"
            />
          }
        </div>
      </section>
    } @empty {
      <p class="vacio">No hay roles de nómina configurados.</p>
    }
    <div class="acciones">
      <span class="ayuda">Escriba parte del código o del nombre de la cuenta. Ctrl+S guarda.</span>
      <button
        mat-flat-button
        type="button"
        [disabled]="ocupado() || cambiados().size === 0"
        (click)="guardar()"
      >
        <mat-icon>save</mat-icon> Guardar cuentas
      </button>
    </div>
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
      color: var(--mat-sys-on-surface-variant);
    }
    .fila {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr));
      gap: 0 0.75rem;
    }
    .vacio,
    .ayuda {
      color: var(--mat-sys-on-surface-variant);
      margin: 0;
    }
    .acciones {
      display: flex;
      justify-content: flex-end;
      align-items: center;
      gap: 1rem;
    }
  `,
})
export class EditorCuentasRol implements OnInit {
  private readonly api = inject(NominaConfiguracionApi);
  private readonly aviso = inject(MatSnackBar);

  readonly roles = input.required<RolNomina[]>();
  readonly cuentasPorRol = input.required<Record<string, CuentasRol>>();
  /** Conceptos: también las cuentas al 100 %. */
  readonly con100 = input(false);
  readonly guardarRol = input.required<(idRol: number, c: CuentasEditadas) => Promise<unknown>>();
  readonly guardado = output<void>();

  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly campos = computed(() => CAMPOS.filter((c) => this.con100() || !c.de100));
  protected readonly filas = signal<FilaRol[]>([]);
  private readonly valores = signal(new Map<number, CuentasEditadas>());
  protected readonly cambiados = signal(new Set<number>());
  private readonly elegidos = signal(new Map<string, string>());

  protected readonly buscarCuenta = async (q: string): Promise<OpcionBusqueda[]> =>
    (await this.api.cuentasPuc(q)).map((c) => ({
      valor: c.codigo,
      texto: `${c.codigo} · ${c.nombre}`,
    }));

  ngOnInit(): void {
    const porRol = new Map(Object.values(this.cuentasPorRol()).map((c) => [c.idRol, c]));
    const filas = this.roles().map((rol): FilaRol => {
      const c = porRol.get(rol.id);
      return {
        rol,
        original: {
          cuentaDebito: c?.cuentaDebito ?? '',
          cuentaCredito: c?.cuentaCredito ?? '',
          cuentaDebito100: c?.cuentaDebito100 ?? '',
          cuentaCredito100: c?.cuentaCredito100 ?? '',
        },
        nombres: {
          cuentaDebito: c?.nombreDebito ?? '',
          cuentaCredito: c?.nombreCredito ?? '',
          cuentaDebito100: c?.nombreDebito100 ?? '',
          cuentaCredito100: c?.nombreCredito100 ?? '',
        },
      };
    });
    this.filas.set(filas);
    this.valores.set(new Map(filas.map((f) => [f.rol.id, { ...f.original }])));
  }

  protected valor(idRol: number, campo: keyof CuentasEditadas): string {
    return this.valores().get(idRol)?.[campo] ?? '';
  }

  protected nombre(f: FilaRol, campo: keyof CuentasEditadas): string | null {
    const elegido = this.elegidos().get(`${f.rol.id}:${campo}`);
    if (elegido !== undefined) return elegido;
    return this.valor(f.rol.id, campo) === f.original[campo] ? f.nombres[campo] || null : null;
  }

  protected cambiar(idRol: number, campo: keyof CuentasEditadas, texto: string): void {
    const actual = this.valores().get(idRol);
    if (!actual) return;
    const nuevos = new Map(this.valores());
    nuevos.set(idRol, { ...actual, [campo]: texto });
    this.valores.set(nuevos);
    const e = new Map(this.elegidos());
    e.delete(`${idRol}:${campo}`);
    this.elegidos.set(e);
    this.cambiados.update((s) => new Set(s).add(idRol));
  }

  protected elegida(idRol: number, campo: keyof CuentasEditadas, o: OpcionBusqueda | null): void {
    if (!o) return;
    this.cambiar(idRol, campo, o.valor);
    this.elegidos.update((m) => new Map(m).set(`${idRol}:${campo}`, o.texto));
  }

  protected atajoGuardar(e: Event): void {
    e.preventDefault();
    if (!this.ocupado() && this.cambiados().size > 0) void this.guardar();
  }

  protected async guardar(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      for (const idRol of [...this.cambiados()].sort((a, b) => a - b)) {
        const v = this.valores().get(idRol);
        if (!v) continue;
        await this.guardarRol()(idRol, v);
        this.cambiados.update((s) => {
          const n = new Set(s);
          n.delete(idRol);
          return n;
        });
      }
      this.aviso.open('Cuentas guardadas', 'Cerrar', { duration: 4000 });
      this.guardado.emit();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
