import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { conDescendientes, rutas } from './arbol';
import {
  type Categoria,
  CategoriasApi,
  type ClaveTipoCategoria,
  type DatosCategoria,
  type FichaCategoria,
} from './categorias-api';

const COLOR = /^#?[0-9a-fA-F]{6}$/;

/**
 * Ficha de una categoría (reemplaza categories/card.php y edit.php): etiqueta, descripción,
 * categoría padre (del mismo tipo, sin ella misma ni sus subcategorías), color, posición y
 * visibilidad. Eliminar explica qué la usa; sus subcategorías pasan al padre.
 * `id` = número para ver/editar o 'nuevo' (con `tipo` y, si se quiere, `idPadre`).
 */
@Component({
  selector: 'erp-ficha-categoria',
  imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }

    @if (categoria(); as c) {
      @if (puedeEliminar()) {
        <div class="acciones">
          <button mat-stroked-button class="peligro" (click)="eliminar(c)" [disabled]="ocupado()">
            <mat-icon>delete</mat-icon> Eliminar
          </button>
        </div>
      }
    }

    @if (listo()) {
      <form [formGroup]="form" (ngSubmit)="guardar()" class="formulario">
        <div class="fila-nombre">
          <mat-form-field class="nombre">
            <mat-label>Etiqueta</mat-label>
            <input matInput formControlName="nombre" autocomplete="off" maxlength="180" required />
            @if (form.controls.nombre.hasError('required')) {
              <mat-error>La etiqueta es obligatoria</mat-error>
            }
          </mat-form-field>
          <mat-form-field class="codigo">
            <mat-label>Código rápido</mat-label>
            <input
              matInput
              formControlName="codigo"
              autocomplete="off"
              maxlength="7"
              (input)="mayusculas()"
            />
            @if (form.controls.codigo.hasError('pattern')) {
              <mat-error>Solo letras y números, sin tildes</mat-error>
            } @else {
              <mat-hint>Opcional, hasta 7</mat-hint>
            }
          </mat-form-field>
        </div>
        <mat-form-field class="ancho-total">
          <mat-label>Categoría padre</mat-label>
          <mat-select formControlName="idPadre">
            <mat-option [value]="null">— Ninguna (categoría raíz) —</mat-option>
            @for (p of padres(); track p.id) {
              <mat-option [value]="p.id">{{ p.texto }}</mat-option>
            }
          </mat-select>
          @if (cambiaPadre()) {
            <mat-hint>Se mueve con sus subcategorías y elementos.</mat-hint>
          }
        </mat-form-field>
        <mat-form-field class="ancho-total">
          <mat-label>Descripción</mat-label>
          <textarea matInput formControlName="descripcion" rows="3"></textarea>
        </mat-form-field>
        <div class="fila">
          <mat-form-field class="corto">
            <mat-label>Color</mat-label>
            <span matTextPrefix class="prefijo-color">
              <input
                type="color"
                class="selector-color"
                aria-label="Elegir color"
                [value]="colorValido() ?? '#000000'"
                [disabled]="form.controls.color.disabled"
                (input)="elegirColor($event)"
              />
            </span>
            <input matInput formControlName="color" placeholder="#rrggbb" autocomplete="off" />
            @if (form.controls.color.value) {
              <button
                matIconSuffix
                mat-icon-button
                type="button"
                aria-label="Quitar color"
                (click)="quitarColor()"
                [disabled]="form.controls.color.disabled"
              >
                <mat-icon>close</mat-icon>
              </button>
            }
            @if (form.controls.color.hasError('pattern')) {
              <mat-error>Use el formato #rrggbb</mat-error>
            }
          </mat-form-field>
          <mat-form-field class="corto">
            <mat-label>Posición</mat-label>
            <input matInput type="number" min="0" formControlName="posicion" />
            <mat-hint>Orden entre sus hermanas (menor primero)</mat-hint>
          </mat-form-field>
        </div>
        <mat-checkbox formControlName="visible">Visible</mat-checkbox>

        @if (categoria(); as c) {
          <dl class="info">
            <dt>Creada</dt>
            <dd>{{ fecha(c.creado) }}</dd>
            <dt>Modificada</dt>
            <dd>{{ fecha(c.modificado) }}</dd>
          </dl>
        }

        @if (puedeEditar()) {
          <div class="pie">
            @if (!esNueva()) {
              <button
                mat-button
                type="button"
                (click)="descartar()"
                [disabled]="!form.dirty || ocupado()"
              >
                Descartar cambios
              </button>
            }
            <button
              mat-flat-button
              type="submit"
              [disabled]="form.invalid || (!esNueva() && !form.dirty) || ocupado()"
            >
              <mat-icon>save</mat-icon> {{ esNueva() ? 'Crear categoría' : 'Guardar' }}
            </button>
          </div>
        }
      </form>
    }
  `,
  styles: `
    :host {
      display: block;
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .resumen {
      display: flex;
      align-items: center;
      gap: 1rem;
      margin-bottom: 0.75rem;
    }
    .muestra {
      flex: none;
      display: grid;
      place-items: center;
      width: 3rem;
      height: 3rem;
      color: #fff;
      text-shadow: 0 0 2px rgb(0 0 0 / 0.5);
    }
    .muestra.sin-color {
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
      text-shadow: none;
    }
    .resumen-texto {
      display: flex;
      flex-direction: column;
      gap: 0.15rem;
      min-width: 0;
    }
    .resumen-texto > span {
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.9rem;
    }
    .chips {
      display: flex;
      flex-wrap: wrap;
      gap: 0.4rem;
      margin-top: 0.2rem;
    }
    .chip {
      display: inline-flex;
      align-items: center;
      gap: 0.25rem;
      padding: 0.1rem 0.55rem;
      font-size: 0.78rem;
      font-weight: 600;
      color: var(--mat-sys-on-surface-variant);
      background: var(--mat-sys-surface-container-high);
    }
    .chip mat-icon {
      font-size: 1rem;
      width: 1rem;
      height: 1rem;
    }
    .chip.oculta {
      color: #9a5b00;
      background: color-mix(in srgb, #9a5b00 12%, transparent);
    }
    .acciones {
      display: flex;
      gap: 0.5rem;
      margin-bottom: 1rem;
    }
    button.peligro {
      color: var(--mat-sys-error);
    }
    .formulario mat-form-field {
      margin-bottom: 0.9rem;
    }
    .ancho-total {
      width: 100%;
    }
    .fila-nombre {
      display: flex;
      gap: 0.75rem;
    }
    .fila-nombre .nombre {
      flex: 1;
      min-width: 0;
    }
    .fila-nombre .codigo {
      width: 9.5rem;
    }
    .fila-nombre .codigo input {
      text-transform: uppercase;
      font-family: var(--erp-fuente-mono, ui-monospace, monospace);
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      gap: 0 1rem;
    }
    .fila .corto {
      flex: 0 1 14rem;
    }
    .prefijo-color {
      display: inline-flex;
      margin-right: 0.5rem;
    }
    .selector-color {
      width: 1.75rem;
      height: 1.75rem;
      padding: 0;
      border: 1px solid var(--mat-sys-outline-variant);
      background: none;
      cursor: pointer;
    }
    .info {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 0.25rem 1rem;
      margin: 1rem 0 0;
      font-size: 0.875rem;
    }
    .info dt {
      color: var(--mat-sys-on-surface-variant);
    }
    .info dd {
      margin: 0;
    }
    .pie {
      position: sticky;
      bottom: -1.5rem;
      display: flex;
      justify-content: flex-end;
      gap: 0.5rem;
      margin-top: 1.5rem;
      padding: 0.75rem 0;
      background: var(--mat-sys-surface);
      border-top: 1px solid var(--mat-sys-outline-variant);
    }
  `,
})
export class FichaCategoriaComponente {
  private readonly api = inject(CategoriasApi);
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);

  readonly id = input.required<number | 'nuevo'>();
  /** Al crear: tipo y padre propuesto. */
  readonly tipo = input<ClaveTipoCategoria | null>(null);
  readonly idPadre = input<number | null>(null);
  readonly cargado = output<FichaCategoria>();
  readonly cambiado = output<FichaCategoria>();
  readonly creado = output<FichaCategoria>();
  readonly eliminado = output<number>();

  protected readonly categoria = signal<FichaCategoria | null>(null);
  /** Las del mismo tipo (para elegir el padre). */
  private readonly hermanas = signal<Categoria[]>([]);
  protected readonly cargando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly listo = signal(false);

  protected readonly esNueva = computed(() => this.id() === 'nuevo');
  protected readonly puedeEditar = computed(() => this.sesion.tiene('categorie.creer'));
  protected readonly puedeEliminar = computed(
    () => !this.esNueva() && this.sesion.tiene('categorie.supprimer'),
  );

  protected readonly form = new FormGroup({
    nombre: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(180)],
    }),
    codigo: new FormControl('', {
      nonNullable: true,
      validators: [Validators.pattern(/^[A-Z0-9]{0,7}$/)],
    }),
    descripcion: new FormControl('', { nonNullable: true }),
    idPadre: new FormControl<number | null>(null),
    color: new FormControl('', { nonNullable: true, validators: [Validators.pattern(COLOR)] }),
    posicion: new FormControl(0, {
      nonNullable: true,
      validators: [Validators.required, Validators.min(0)],
    }),
    visible: new FormControl(true, { nonNullable: true }),
  });
  private readonly valorColor = toSignal(this.form.controls.color.valueChanges, {
    initialValue: '',
  });
  private readonly valorPadre = toSignal(this.form.controls.idPadre.valueChanges, {
    initialValue: null,
  });

  protected readonly colorValido = computed(() => {
    const c = this.valorColor().trim();
    return COLOR.test(c) ? `#${c.replace(/^#/, '').toLowerCase()}` : null;
  });
  protected readonly cambiaPadre = computed(() => {
    const c = this.categoria();
    return c !== null && this.valorPadre() !== c.idPadre;
  });

  /** Posibles padres: del mismo tipo, sin ella misma ni sus descendientes, por ruta. */
  protected readonly padres = computed(() => {
    const lista = this.hermanas();
    const propia = this.id();
    const excluir = propia === 'nuevo' ? new Set<number>() : conDescendientes(lista, propia);
    const r = rutas(lista);
    return lista
      .filter((c) => !excluir.has(c.id))
      .map((c) => ({ id: c.id, texto: r.get(c.id) ?? c.nombre }))
      .sort((a, b) => a.texto.localeCompare(b.texto, 'es'));
  });

  constructor() {
    effect(() => {
      const id = this.id();
      const tipo = this.tipo();
      untracked(() => void this.cargar(id, tipo));
    });
    effect(() => {
      if (this.puedeEditar()) this.form.enable({ emitEvent: false });
      else this.form.disable({ emitEvent: false });
    });
  }

  /** Hay cambios sin guardar. */
  sucio(): boolean {
    return this.form.dirty;
  }

  /** Vuelve a leer la ficha (p. ej. después de cambiar sus elementos). */
  recargar(): void {
    void this.cargar(this.id(), this.tipo());
  }

  protected rutaTexto(c: FichaCategoria): string {
    return c.ruta.map((r) => r.nombre).join(' › ');
  }

  protected fecha(t: string | null): string {
    if (!t) return '—';
    const [d, h] = t.split(' ');
    const [a, m, dia] = (d ?? '').split('-');
    return `${dia}/${m}/${a} ${h?.slice(0, 5) ?? ''}`;
  }

  protected elegirColor(e: Event): void {
    this.form.controls.color.setValue((e.target as HTMLInputElement).value);
    this.form.markAsDirty();
  }

  protected quitarColor(): void {
    this.form.controls.color.setValue('');
    this.form.markAsDirty();
  }

  private async cargar(id: number | 'nuevo', tipo: ClaveTipoCategoria | null): Promise<void> {
    this.error.set(null);
    this.cargando.set(true);
    try {
      const ficha = id === 'nuevo' ? null : await this.api.ficha(id);
      const clave = ficha?.tipo ?? tipo;
      if (!clave) throw new Error('Falta el tipo de categoría.');
      this.hermanas.set(await this.api.arbol(clave));
      this.categoria.set(ficha);
      this.llenar(ficha);
      this.listo.set(true);
      if (ficha) this.cargado.emit(ficha);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  private llenar(c: FichaCategoria | null): void {
    this.form.reset({
      nombre: c?.nombre ?? '',
      codigo: c?.codigo ?? '',
      descripcion: c?.descripcion ?? '',
      idPadre: c ? c.idPadre : this.idPadre(),
      color: c?.color ? `#${c.color}` : '',
      posicion: c?.posicion ?? 0,
      visible: c?.visible ?? true,
    });
    if (!this.puedeEditar()) this.form.disable({ emitEvent: false });
  }

  /** El código rápido se escribe en mayúsculas. */
  protected mayusculas(): void {
    const c = this.form.controls.codigo;
    const v = c.value.toUpperCase();
    if (v !== c.value) c.setValue(v);
  }

  protected descartar(): void {
    this.llenar(this.categoria());
  }

  private datos(): DatosCategoria {
    const v = this.form.getRawValue();
    return {
      nombre: v.nombre.trim(),
      codigo: v.codigo.trim().toUpperCase() || null,
      descripcion: v.descripcion.trim() || null,
      idPadre: v.idPadre,
      color: this.colorValido()?.slice(1) ?? null,
      posicion: Math.max(0, Math.trunc(Number(v.posicion) || 0)),
      visible: v.visible,
    };
  }

  protected async guardar(): Promise<void> {
    if (this.form.invalid) return;
    await this.ejecutar(async () => {
      const id = this.id();
      if (id === 'nuevo') {
        const tipo = this.tipo();
        if (!tipo) return;
        const c = await this.api.crear({ ...this.datos(), tipo });
        this.form.markAsPristine();
        this.aviso.open(`Categoría ${c.nombre} creada.`, 'Cerrar', { duration: 4000 });
        this.creado.emit(c);
      } else {
        const c = await this.api.actualizar(id, this.datos());
        this.categoria.set(c);
        this.cargado.emit(c);
        this.hermanas.set(await this.api.arbol(c.tipo));
        this.llenar(c);
        this.aviso.open('Cambios guardados.', 'Cerrar', { duration: 3000 });
        this.cambiado.emit(c);
        this.cargado.emit(c);
      }
    });
  }

  protected async eliminar(c: FichaCategoria): Promise<void> {
    await this.ejecutar(async () => {
      const r = await this.api.eliminable(c.id);
      if (!r.eliminable) {
        await confirmar(this.dialogo, {
          titulo: 'No se puede eliminar',
          mensaje: `La categoría ${c.nombre} todavía tiene:`,
          detalles: r.motivos,
          icono: 'info',
          aceptar: 'Entendido',
          cancelar: null,
        });
        return;
      }
      const destino = c.ruta.length > 0 ? (c.ruta.at(-1)?.nombre ?? '') : 'la raíz';
      const ok = await confirmar(this.dialogo, {
        titulo: `Eliminar ${c.nombre}`,
        mensaje:
          r.subcategorias.length > 0
            ? `Sus subcategorías pasan a ${destino}. Esta acción no se puede deshacer.`
            : 'No tiene elementos. Esta acción no se puede deshacer.',
        detalles: r.subcategorias,
        aceptar: 'Eliminar',
        icono: 'delete',
        peligro: true,
      });
      if (!ok) return;
      await this.api.eliminar(c.id);
      this.aviso.open(`Categoría ${c.nombre} eliminada.`, 'Cerrar', { duration: 4000 });
      this.eliminado.emit(c.id);
    });
  }

  private async ejecutar(trabajo: () => Promise<void>): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      await trabajo();
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
