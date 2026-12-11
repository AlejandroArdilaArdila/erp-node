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
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { confirmar } from '../../nucleo/confirmacion';
import { ResumenFicha } from '../../nucleo/resumen-ficha';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import {
  type DatosPuesto,
  type ElementoPuesto,
  type FichaPuestoTrabajo as Ficha,
  type OpcionesPuestoTrabajo,
  PuestosTrabajoApi,
  type TipoPuesto,
} from './fabricacion-api';
import {
  textoEstadoPuesto,
  textoTarifa,
  textoTipoPuesto,
  TIPOS_PUESTO,
  usaMaquinas,
  usaPersonas,
} from './textos-puesto-trabajo';

/** Tarifa por hora: hasta 15 enteros y 8 decimales, sin signo (el servidor rechaza negativos). */
const TARIFA = /^\d{1,15}([.,]\d{1,8})?$/;
const OPERARIOS = /^\d{1,7}$/;
const ICONOS: Record<string, string> = Object.fromEntries(
  TIPOS_PUESTO.map((t) => [t.valor, t.icono]),
);

/** Opciones de un selector múltiple: las elegibles más las que ya tiene el puesto. */
function unir(
  elegibles: Array<{ id: number; nombre: string }>,
  actuales: ElementoPuesto[],
): Array<{ id: number; nombre: string }> {
  const vistos = new Set(elegibles.map((e) => e.id));
  return [
    ...elegibles,
    ...actuales
      .filter((a) => !vistos.has(a.id))
      .map((a) => ({ id: a.id, nombre: a.nombre ?? `#${a.id} (no existe)` })),
  ];
}

/**
 * Ficha de un puesto de trabajo (reemplaza workstation/workstation_card.php del ERP clásico): datos,
 * tarifas por hora (las usa el costo de las listas de materiales), grupos de usuarios y recursos
 * (máquinas). Crear y editar con workstation.workstation.write (también activar / desactivar),
 * eliminar con .delete. Como en el clásico, un puesto de máquina no muestra operarios ni grupos y
 * uno humano no muestra máquinas (los datos se conservan). `id` = número o 'nuevo'.
 */
@Component({
  selector: 'erp-ficha-puesto-trabajo',
  imports: [
    ReactiveFormsModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatSelectModule,
    ResumenFicha,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }

    @if (puesto(); as p) {
      <erp-resumen-ficha
        [titulo]="p.etiqueta || p.ref"
        [detalle]="'Ref. ' + p.ref + ' · ' + tipo(p.tipo)"
        [icono]="icono(p.tipo)"
        [inactivo]="p.estado !== 1"
      >
        <span class="chip" [class.activo]="p.estado === 1">{{ estado(p.estado) }}</span>
        @if (p.tarifaOperario || p.tarifaMaquina) {
          <span class="chip">{{ tarifas(p) }} por hora</span>
        }
      </erp-resumen-ficha>

      @if (puedeEditar() || puedeEliminar()) {
        <div class="acciones">
          @if (puedeEditar()) {
            <button mat-stroked-button (click)="cambiarEstado(p)" [disabled]="ocupado()">
              <mat-icon>{{ p.estado === 1 ? 'block' : 'check_circle' }}</mat-icon>
              {{ p.estado === 1 ? 'Desactivar' : 'Activar' }}
            </button>
          }
          @if (puedeEliminar()) {
            <button mat-stroked-button class="peligro" (click)="eliminar(p)" [disabled]="ocupado()">
              <mat-icon>delete</mat-icon> Eliminar
            </button>
          }
        </div>
      }
    }

    @if (listo()) {
      <form [formGroup]="form" (ngSubmit)="guardar()" class="formulario">
        <fieldset>
          <h3>Puesto de trabajo</h3>
          <mat-button-toggle-group formControlName="tipo" aria-label="Tipo" class="tipo">
            @for (t of tipos; track t.valor) {
              <mat-button-toggle [value]="t.valor"
                ><mat-icon>{{ t.icono }}</mat-icon> {{ t.texto }}</mat-button-toggle
              >
            }
          </mat-button-toggle-group>
          <div class="fila">
            <mat-form-field class="corto">
              <mat-label>Referencia</mat-label>
              <input
                matInput
                formControlName="ref"
                autocomplete="off"
                [placeholder]="esNuevo() ? (opciones()?.siguienteRef ?? '') : ''"
                [required]="!esNuevo() || !opciones()?.siguienteRef"
              />
              @if (esNuevo() && opciones()?.siguienteRef; as s) {
                <mat-hint>Vacía: la siguiente ({{ s }})</mat-hint>
              }
            </mat-form-field>
            <mat-form-field>
              <mat-label>Etiqueta</mat-label>
              <input matInput formControlName="etiqueta" autocomplete="off" required />
            </mat-form-field>
          </div>
          @if (esNuevo()) {
            <mat-checkbox formControlName="activo">Activo</mat-checkbox>
          }
        </fieldset>

        <fieldset>
          <h3>Capacidad y tarifas por hora</h3>
          <div class="fila">
            @if (personas()) {
              <mat-form-field class="corto">
                <mat-label>Operarios requeridos</mat-label>
                <input matInput formControlName="operarios" inputmode="numeric" />
                @if (form.controls.operarios.hasError('pattern')) {
                  <mat-error>Número entero mayor o igual a 0</mat-error>
                }
              </mat-form-field>
            }
            <mat-form-field class="corto">
              <mat-label>Tarifa del operario</mat-label>
              <span matTextPrefix>$&nbsp;</span>
              <input class="moneda" matInput formControlName="tarifaOperario" inputmode="decimal" />
              <mat-hint>Costo estimado por hora</mat-hint>
              @if (form.controls.tarifaOperario.hasError('pattern')) {
                <mat-error>Número mayor o igual a 0, hasta 8 decimales</mat-error>
              }
            </mat-form-field>
            <mat-form-field class="corto">
              <mat-label>Tarifa de la máquina</mat-label>
              <span matTextPrefix>$&nbsp;</span>
              <input class="moneda" matInput formControlName="tarifaMaquina" inputmode="decimal" />
              <mat-hint>Costo estimado por hora</mat-hint>
              @if (form.controls.tarifaMaquina.hasError('pattern')) {
                <mat-error>Número mayor o igual a 0, hasta 8 decimales</mat-error>
              }
            </mat-form-field>
          </div>
          <p class="ayuda">
            El costo de un servicio de una lista de materiales con este puesto es horas × (tarifa
            del operario + tarifa de la máquina).
          </p>
        </fieldset>

        @if (personas() || maquinas()) {
          <fieldset>
            <h3>Personas y máquinas</h3>
            @if (personas()) {
              <mat-form-field class="ancho-total">
                <mat-label>Grupos de usuarios</mat-label>
                <mat-select formControlName="grupos" multiple>
                  @for (g of grupos(); track g.id) {
                    <mat-option [value]="g.id">{{ g.nombre }}</mat-option>
                  } @empty {
                    <mat-option disabled>No hay grupos de usuarios</mat-option>
                  }
                </mat-select>
              </mat-form-field>
            }
            @if (maquinas()) {
              <mat-form-field class="ancho-total">
                <mat-label>Máquinas (recursos)</mat-label>
                <mat-select formControlName="recursos" multiple>
                  @for (r of recursos(); track r.id) {
                    <mat-option [value]="r.id">{{ r.nombre }}</mat-option>
                  } @empty {
                    <mat-option disabled>No hay recursos registrados</mat-option>
                  }
                </mat-select>
                <mat-hint>Recursos del módulo de recursos del ERP clásico</mat-hint>
              </mat-form-field>
            }
          </fieldset>
        }

        @if (puesto(); as p) {
          <h3>Información</h3>
          <dl class="info">
            <dt>Creado</dt>
            <dd>{{ fecha(p.creado) }}{{ p.creadoPor ? ' · ' + p.creadoPor : '' }}</dd>
            <dt>Modificado</dt>
            <dd>{{ fecha(p.modificado) }}{{ p.modificadoPor ? ' · ' + p.modificadoPor : '' }}</dd>
          </dl>
        }

        @if (puedeEditar()) {
          <div class="pie">
            @if (!esNuevo()) {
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
              [disabled]="form.invalid || (!esNuevo() && !form.dirty) || ocupado()"
            >
              <mat-icon>save</mat-icon> {{ esNuevo() ? 'Crear puesto' : 'Guardar' }}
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
    .acciones {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin-bottom: 1rem;
    }
    button.peligro {
      color: var(--mat-sys-error);
    }
    fieldset {
      border: 0;
      margin: 0;
      padding: 0;
      min-width: 0;
    }
    h3 {
      margin: 1rem 0 0.5rem;
      font-size: 0.85rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--mat-sys-on-surface-variant);
    }
    .fila {
      display: flex;
      flex-wrap: wrap;
      gap: 0 1rem;
    }
    .formulario mat-form-field {
      margin-bottom: 0.9rem;
    }
    .fila mat-form-field {
      flex: 1;
      min-width: 12rem;
    }
    .fila .corto {
      flex: 0 1 14rem;
    }
    .tipo {
      margin-bottom: 1rem;
    }
    .tipo mat-icon {
      font-size: 18px;
      width: 18px;
      height: 18px;
      vertical-align: -3px;
    }
    .ancho-total {
      width: 100%;
    }
    .ayuda {
      margin: 0 0 0.5rem;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .info {
      display: grid;
      grid-template-columns: max-content 1fr;
      gap: 0.35rem 1rem;
      margin: 0;
      font-size: 0.9rem;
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
export class FichaPuestoTrabajo {
  private readonly api = inject(PuestosTrabajoApi);
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);

  /** Número del puesto o 'nuevo'. */
  readonly id = input.required<number | 'nuevo'>();
  readonly cambiado = output<Ficha>();
  readonly creado = output<Ficha>();
  readonly eliminado = output<number>();
  /** La ficha se cargó o se guardó (para el título del panel). */
  readonly cargada = output<Ficha>();

  protected readonly puesto = signal<Ficha | null>(null);
  protected readonly opciones = signal<OpcionesPuestoTrabajo | null>(null);
  protected readonly listo = signal(false);
  protected readonly cargando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly esNuevo = computed(() => this.id() === 'nuevo');
  protected readonly puedeEditar = computed(() =>
    this.sesion.tiene('workstation.workstation.write'),
  );
  protected readonly puedeEliminar = computed(
    () => !this.esNuevo() && this.sesion.tiene('workstation.workstation.delete'),
  );
  protected readonly tipos = TIPOS_PUESTO;
  protected readonly tipo = textoTipoPuesto;
  protected readonly estado = textoEstadoPuesto;

  protected readonly form = new FormGroup({
    tipo: new FormControl<TipoPuesto>('HUMAN', { nonNullable: true }),
    ref: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(128)] }),
    etiqueta: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(255)],
    }),
    activo: new FormControl(true, { nonNullable: true }),
    operarios: new FormControl('', {
      nonNullable: true,
      validators: [Validators.pattern(OPERARIOS)],
    }),
    tarifaOperario: new FormControl('', {
      nonNullable: true,
      validators: [Validators.pattern(TARIFA)],
    }),
    tarifaMaquina: new FormControl('', {
      nonNullable: true,
      validators: [Validators.pattern(TARIFA)],
    }),
    grupos: new FormControl<number[]>([], { nonNullable: true }),
    recursos: new FormControl<number[]>([], { nonNullable: true }),
  });

  private readonly valorTipo = toSignal(this.form.controls.tipo.valueChanges, {
    initialValue: 'HUMAN' as TipoPuesto,
  });
  protected readonly personas = computed(() => usaPersonas(this.valorTipo()));
  protected readonly maquinas = computed(() => usaMaquinas(this.valorTipo()));
  protected readonly grupos = computed(() =>
    unir(this.opciones()?.grupos ?? [], this.puesto()?.grupos ?? []),
  );
  protected readonly recursos = computed(() =>
    unir(this.opciones()?.recursos ?? [], this.puesto()?.recursos ?? []),
  );

  constructor() {
    effect(() => {
      const id = this.id();
      untracked(() => void this.cargar(id));
    });
  }

  /** Hay cambios sin guardar (para preguntar antes de cerrar el panel). */
  sucio(): boolean {
    return this.form.dirty;
  }

  protected icono(t: string | null): string {
    return ICONOS[t ?? ''] ?? 'handyman';
  }

  protected tarifas(p: Ficha): string {
    return [p.tarifaOperario, p.tarifaMaquina]
      .filter((t): t is string => !!t)
      .map((t) => `$ ${textoTarifa(t)}`)
      .join(' + ');
  }

  protected fecha(t: string | null): string {
    if (!t) return '—';
    const [d, h] = t.split(' ');
    const [a, m, dia] = (d ?? '').split('-');
    return `${dia}/${m}/${a} ${h?.slice(0, 5) ?? ''}`;
  }

  private async cargar(id: number | 'nuevo'): Promise<void> {
    this.error.set(null);
    this.cargando.set(true);
    try {
      const [opciones, ficha] = await Promise.all([
        this.puedeEditar() ? this.api.opciones() : Promise.resolve(null),
        id === 'nuevo' ? Promise.resolve(null) : this.api.puesto(id),
      ]);
      if (id !== this.id()) return;
      this.opciones.set(opciones);
      this.puesto.set(ficha);
      this.llenar(ficha);
      this.listo.set(true);
      if (ficha) this.cargada.emit(ficha);
    } catch (e) {
      if (id === this.id()) this.error.set(mensajeDeError(e));
    } finally {
      if (id === this.id()) this.cargando.set(false);
    }
  }

  private llenar(p: Ficha | null): void {
    this.form.reset({
      tipo: (p?.tipo as TipoPuesto | null) ?? 'HUMAN',
      ref: p?.ref ?? '',
      etiqueta: p?.etiqueta ?? '',
      activo: true,
      operarios: p && p.operarios !== null ? String(p.operarios) : '',
      tarifaOperario: p?.tarifaOperario ? limpio(p.tarifaOperario) : '',
      tarifaMaquina: p?.tarifaMaquina ? limpio(p.tarifaMaquina) : '',
      grupos: p?.grupos.map((g) => g.id) ?? [],
      recursos: p?.recursos.map((r) => r.id) ?? [],
    });
    // Editar exige la ref; al crear, vacía toma la siguiente (si la numeración es la estándar).
    const ref = this.form.controls.ref;
    ref.setValidators(
      p || !this.opciones()?.siguienteRef
        ? [Validators.required, Validators.maxLength(128)]
        : [Validators.maxLength(128)],
    );
    ref.updateValueAndValidity({ emitEvent: false });
    if (this.puedeEditar()) this.form.enable({ emitEvent: false });
    else this.form.disable({ emitEvent: false });
  }

  protected descartar(): void {
    this.llenar(this.puesto());
  }

  /** Los campos ocultos por el tipo se envían igual: el clásico también los conserva. */
  private datos(): DatosPuesto {
    const v = this.form.getRawValue();
    const dec = (s: string) => (s.trim() ? s.trim().replace(',', '.') : null);
    return {
      ref: v.ref.trim(),
      etiqueta: v.etiqueta.trim(),
      tipo: v.tipo,
      operarios: v.operarios.trim() ? Number(v.operarios.trim()) : null,
      tarifaOperario: dec(v.tarifaOperario),
      tarifaMaquina: dec(v.tarifaMaquina),
      grupos: v.grupos,
      recursos: v.recursos,
    };
  }

  protected async guardar(): Promise<void> {
    if (this.form.invalid) return;
    await this.ejecutar(async () => {
      const id = this.id();
      if (id === 'nuevo') {
        const p = await this.api.crear({
          ...this.datos(),
          estado: this.form.controls.activo.value ? 1 : 0,
        });
        this.form.markAsPristine();
        this.aviso.open(`Puesto ${p.ref} creado.`, 'Cerrar', { duration: 4000 });
        this.creado.emit(p);
      } else {
        this.actualizado(await this.api.actualizar(id, this.datos()), 'Cambios guardados.');
      }
    });
  }

  protected async cambiarEstado(p: Ficha): Promise<void> {
    const activar = p.estado !== 1;
    const ok = await confirmar(this.dialogo, {
      titulo: `${activar ? 'Activar' : 'Desactivar'} ${p.ref}`,
      mensaje: activar
        ? 'El puesto vuelve a estar disponible.'
        : 'El puesto queda inactivo. Las listas de materiales que ya lo usan lo conservan.',
      aceptar: activar ? 'Activar' : 'Desactivar',
      icono: activar ? 'check_circle' : 'block',
    });
    if (!ok) return;
    await this.ejecutar(async () => {
      const nuevo = await this.api.cambiarEstado(p.id, activar);
      // Solo cambió el estado: lo que se esté editando se conserva.
      this.puesto.set(nuevo);
      this.aviso.open(`Puesto ${activar ? 'activado' : 'desactivado'}.`, 'Cerrar', {
        duration: 3000,
      });
      this.cambiado.emit(nuevo);
      this.cargada.emit(nuevo);
    });
  }

  protected async eliminar(p: Ficha): Promise<void> {
    const ok = await confirmar(this.dialogo, {
      titulo: `Eliminar ${p.ref}`,
      mensaje:
        'Se borrarán el puesto, sus grupos de usuarios y sus máquinas. No se puede si lo usa una lista de materiales, una orden de fabricación o un producto. Esta acción no se puede deshacer.',
      aceptar: 'Eliminar',
      icono: 'delete',
      peligro: true,
    });
    if (!ok) return;
    await this.ejecutar(async () => {
      await this.api.eliminar(p.id);
      this.aviso.open(`Puesto ${p.ref} eliminado.`, 'Cerrar', { duration: 4000 });
      this.eliminado.emit(p.id);
    });
  }

  private actualizado(p: Ficha, mensaje: string): void {
    this.puesto.set(p);
    this.llenar(p);
    this.aviso.open(mensaje, 'Cerrar', { duration: 3000 });
    this.cambiado.emit(p);
    this.cargada.emit(p);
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

/** '12500.00000000' → '12500'; '0.50000000' → '0.5'. */
function limpio(t: string): string {
  return t.includes('.') ? t.replace(/0+$/, '').replace(/\.$/, '') : t;
}
