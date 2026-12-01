import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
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
import { MatTooltipModule } from '@angular/material/tooltip';
import { confirmar } from '../../nucleo/confirmacion';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { nombrePais } from './formato-tercero';
import {
  type CatalogosContacto,
  type Contacto,
  type DatosContacto,
  type Opcion,
  TercerosApi,
} from './terceros-api';

type Filtro = 'activos' | 'todos';

/**
 * Pestaña Contactos del tercero (societe/contact.php y la ficha de contacto de integros): lista de
 * contactos con sus roles y, al elegir uno o "Nuevo contacto", el formulario en el mismo lugar.
 * Permisos: ver societe.contact.lire, crear/editar/activar societe.contact.creer, eliminar
 * societe.contact.supprimer.
 */
@Component({
  selector: 'erp-contactos-tercero',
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
    MatTooltipModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (cargando()) {
      <mat-progress-bar mode="indeterminate" />
    }
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }

    @if (editando(); as ed) {
      <div class="barra">
        <button mat-button (click)="volver()" [disabled]="ocupado()">
          <mat-icon>arrow_back</mat-icon> Contactos
        </button>
        <span class="espacio"></span>
        @if (ed !== 'nuevo' && puedeEditar()) {
          <button mat-stroked-button (click)="alternarEstado(ed)" [disabled]="ocupado()">
            <mat-icon>{{ ed.activo ? 'block' : 'check_circle' }}</mat-icon>
            {{ ed.activo ? 'Desactivar' : 'Activar' }}
          </button>
        }
        @if (ed !== 'nuevo' && puedeEliminar()) {
          <button mat-stroked-button class="peligro" (click)="eliminar(ed)" [disabled]="ocupado()">
            <mat-icon>delete</mat-icon> Eliminar
          </button>
        }
      </div>

      <form [formGroup]="form" (ngSubmit)="guardar()">
        <h3>{{ ed === 'nuevo' ? 'Nuevo contacto' : 'Contacto' }}</h3>
        <div class="fila">
          <mat-form-field class="corto">
            <mat-label>Tratamiento</mat-label>
            <mat-select formControlName="tratamiento">
              <mat-option [value]="null">—</mat-option>
              @for (t of catalogos()?.tratamientos ?? []; track t.codigo) {
                <mat-option [value]="t.codigo">{{ t.texto }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Nombre</mat-label>
            <input matInput formControlName="nombre" maxlength="50" autocomplete="off" />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Apellido</mat-label>
            <input matInput formControlName="apellido" maxlength="50" autocomplete="off" required />
            @if (form.controls.apellido.hasError('required')) {
              <mat-error>Obligatorio</mat-error>
            }
          </mat-form-field>
        </div>
        <div class="fila">
          <mat-form-field class="ancho">
            <mat-label>Cargo</mat-label>
            <input matInput formControlName="cargo" maxlength="255" autocomplete="off" />
          </mat-form-field>
        </div>
        <div class="fila">
          <mat-form-field>
            <mat-label>Correo</mat-label>
            <input matInput type="email" formControlName="correo" autocomplete="off" />
            @if (form.controls.correo.hasError('email')) {
              <mat-error>Correo inválido</mat-error>
            }
          </mat-form-field>
          <mat-form-field>
            <mat-label>Móvil</mat-label>
            <input matInput formControlName="movil" maxlength="30" autocomplete="off" />
          </mat-form-field>
        </div>
        <div class="fila">
          <mat-form-field>
            <mat-label>Teléfono</mat-label>
            <input matInput formControlName="telefono" maxlength="30" autocomplete="off" />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Teléfono personal</mat-label>
            <input matInput formControlName="telefonoPersonal" maxlength="30" autocomplete="off" />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Fax</mat-label>
            <input matInput formControlName="fax" maxlength="30" autocomplete="off" />
          </mat-form-field>
        </div>

        <h3>Dirección</h3>
        <div class="fila">
          <mat-form-field class="ancho">
            <mat-label>Dirección</mat-label>
            <input matInput formControlName="direccion" maxlength="255" autocomplete="off" />
            @if (puedeEditar() && direccionTercero()) {
              <button
                mat-icon-button
                matSuffix
                type="button"
                (click)="copiarDireccion()"
                matTooltip="Copiar la dirección del tercero"
                aria-label="Copiar la dirección del tercero"
              >
                <mat-icon>content_copy</mat-icon>
              </button>
            }
          </mat-form-field>
        </div>
        <div class="fila">
          <mat-form-field>
            <mat-label>Ciudad</mat-label>
            <input matInput formControlName="ciudad" maxlength="255" autocomplete="off" />
          </mat-form-field>
          <mat-form-field class="corto">
            <mat-label>Código postal</mat-label>
            <input matInput formControlName="codigoPostal" maxlength="25" autocomplete="off" />
          </mat-form-field>
        </div>
        <div class="fila">
          <mat-form-field>
            <mat-label>País</mat-label>
            <mat-select formControlName="idPais">
              <mat-option [value]="null">—</mat-option>
              @for (p of paises(); track p.id) {
                <mat-option [value]="p.id">{{ p.texto }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field>
            <mat-label>Departamento</mat-label>
            <mat-select formControlName="idDepartamento">
              <mat-option [value]="null">—</mat-option>
              @for (d of departamentos(); track d.id) {
                <mat-option [value]="d.id">{{ d.texto }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
        </div>

        <h3>Otros</h3>
        <div class="fila">
          <mat-form-field class="ancho">
            <mat-label>Contacto por defecto para</mat-label>
            <mat-select formControlName="roles" multiple>
              @for (g of gruposRoles(); track g.grupo) {
                <mat-optgroup [label]="g.grupo">
                  @for (r of g.roles; track r.id) {
                    <mat-option [value]="r.id">{{ r.texto }}</mat-option>
                  }
                </mat-optgroup>
              }
            </mat-select>
            <mat-hint>Se propone al hacer documentos de este tercero.</mat-hint>
          </mat-form-field>
        </div>
        <div class="fila">
          <mat-form-field class="corto">
            <mat-label>Cumpleaños</mat-label>
            <input matInput type="date" formControlName="cumpleanos" />
          </mat-form-field>
        </div>
        <div class="casillas">
          <mat-checkbox formControlName="privado" matTooltip="Solo lo ve quien lo creó"
            >Privado</mat-checkbox
          >
          <mat-checkbox formControlName="sincronizarEcommerce"
            >Enviar a la tienda en línea</mat-checkbox
          >
        </div>
        <div class="fila">
          <mat-form-field class="ancho">
            <mat-label>Nota pública</mat-label>
            <textarea matInput formControlName="notaPublica" rows="2"></textarea>
          </mat-form-field>
          <mat-form-field class="ancho">
            <mat-label>Nota privada</mat-label>
            <textarea matInput formControlName="notaPrivada" rows="2"></textarea>
          </mat-form-field>
        </div>

        @if (puedeEditar()) {
          <div class="pie">
            <button mat-button type="button" (click)="volver()" [disabled]="ocupado()">
              Cancelar
            </button>
            <button
              mat-flat-button
              type="submit"
              [disabled]="form.invalid || (ed !== 'nuevo' && !form.dirty) || ocupado()"
            >
              <mat-icon>save</mat-icon> {{ ed === 'nuevo' ? 'Crear contacto' : 'Guardar' }}
            </button>
          </div>
        }
      </form>
    } @else {
      <div class="barra">
        <mat-button-toggle-group
          [value]="filtro()"
          (change)="filtro.set($event.value)"
          hideSingleSelectionIndicator
          aria-label="Estado"
        >
          <mat-button-toggle value="activos">Activos</mat-button-toggle>
          <mat-button-toggle value="todos">Todos</mat-button-toggle>
        </mat-button-toggle-group>
        <span class="espacio"></span>
        @if (puedeEditar()) {
          <button mat-flat-button (click)="abrir('nuevo')">
            <mat-icon>person_add</mat-icon> Nuevo contacto
          </button>
        }
      </div>
      @if (visibles().length === 0 && !cargando()) {
        <p class="vacio">
          {{
            contactos().length === 0
              ? 'Este tercero no tiene contactos.'
              : 'No hay contactos activos.'
          }}
        </p>
      }
      <ul class="lista">
        @for (c of visibles(); track c.id) {
          <li>
            <button class="fila-contacto" type="button" (click)="abrir(c)">
              <span class="avatar" [class.inactivo]="!c.activo">{{ iniciales(c) }}</span>
              <span class="texto">
                <strong
                  >{{ nombre(c) }}
                  @if (c.privado) {
                    <mat-icon class="mini" matTooltip="Privado">lock</mat-icon>
                  }
                  @if (!c.activo) {
                    <span class="chip">Inactivo</span>
                  }
                </strong>
                <span class="secundario">{{ detalle(c) }}</span>
                @if (c.roles.length) {
                  <span class="roles">
                    @for (r of c.roles; track r) {
                      <span class="chip">{{ textoRol(r) }}</span>
                    }
                  </span>
                }
              </span>
              <mat-icon class="icono">chevron_right</mat-icon>
            </button>
          </li>
        }
      </ul>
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
    .barra {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.75rem;
      margin: 0.25rem 0 1rem;
    }
    .espacio {
      flex: 1;
    }
    .vacio {
      color: var(--mat-sys-on-surface-variant);
    }
    .lista {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    .lista li {
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
    .lista li:last-child {
      border-bottom: 0;
    }
    .fila-contacto {
      display: flex;
      align-items: center;
      gap: 0.75rem;
      width: 100%;
      padding: 0.6rem 0.25rem;
      border: 0;
      background: none;
      color: inherit;
      font: inherit;
      text-align: left;
      cursor: pointer;
      border-radius: 0;
    }
    .fila-contacto:hover,
    .fila-contacto:focus-visible {
      background: var(--mat-sys-surface-container-low);
    }
    .avatar {
      display: grid;
      place-items: center;
      width: 2.25rem;
      height: 2.25rem;
      border-radius: 0;
      background: var(--mat-sys-secondary-container);
      color: var(--mat-sys-on-secondary-container);
      font-size: 0.85rem;
      font-weight: 600;
      flex: none;
    }
    .avatar.inactivo {
      background: var(--mat-sys-surface-container-highest);
      color: var(--mat-sys-on-surface-variant);
    }
    .texto {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 0.15rem;
    }
    .texto strong {
      display: flex;
      align-items: center;
      gap: 0.35rem;
    }
    .secundario {
      font-size: 0.82rem;
      color: var(--mat-sys-on-surface-variant);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .roles {
      display: flex;
      flex-wrap: wrap;
      gap: 0.3rem;
    }
    .chip {
      padding: 0.05rem 0.5rem;
      border-radius: 0;
      font-size: 0.72rem;
      font-weight: 600;
      color: var(--mat-sys-on-surface-variant);
      background: var(--mat-sys-surface-container-high);
    }
    .mini {
      font-size: 1rem;
      width: 1rem;
      height: 1rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .icono {
      color: var(--mat-sys-on-surface-variant);
      flex: none;
    }
    button.peligro {
      color: var(--mat-sys-error);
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
    .fila mat-form-field {
      flex: 1;
      min-width: 12rem;
    }
    .fila .corto {
      flex: 0 1 11rem;
    }
    .fila .ancho {
      flex-basis: 100%;
    }
    .casillas {
      display: flex;
      flex-wrap: wrap;
      gap: 0.25rem 1.5rem;
      margin-bottom: 0.5rem;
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
export class ContactosTercero {
  private readonly api = inject(TercerosApi);
  private readonly sesion = inject(SesionService);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);

  readonly idTercero = input.required<number>();
  /** Dirección del tercero, para "Copiar la dirección del tercero". */
  readonly direccionTercero = input<{
    direccion: string | null;
    ciudad: string | null;
    codigoPostal: string | null;
    idPais: number | null;
    idDepartamento: number | null;
  } | null>(null);

  protected readonly contactos = signal<Contacto[]>([]);
  protected readonly catalogos = signal<CatalogosContacto | null>(null);
  protected readonly paises = signal<Opcion[]>([]);
  protected readonly departamentos = signal<Opcion[]>([]);
  protected readonly editando = signal<Contacto | 'nuevo' | null>(null);
  protected readonly filtro = signal<Filtro>('activos');
  protected readonly cargando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly puedeEditar = computed(() => this.sesion.tiene('societe.contact.creer'));
  protected readonly puedeEliminar = computed(() => this.sesion.tiene('societe.contact.supprimer'));

  protected readonly visibles = computed(() =>
    this.filtro() === 'todos' ? this.contactos() : this.contactos().filter((c) => c.activo),
  );
  private readonly rolesPorId = computed(
    () => new Map((this.catalogos()?.roles ?? []).map((r) => [r.id, r])),
  );
  protected readonly gruposRoles = computed(() => {
    const grupos = new Map<string, Array<{ id: number; texto: string }>>();
    for (const r of this.catalogos()?.roles ?? []) {
      grupos.set(r.grupo, [...(grupos.get(r.grupo) ?? []), r]);
    }
    return [...grupos].map(([grupo, roles]) => ({ grupo, roles }));
  });

  protected readonly form = new FormGroup({
    tratamiento: new FormControl<string | null>(null),
    nombre: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(50)] }),
    apellido: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(50)],
    }),
    cargo: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(255)] }),
    direccion: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(255)] }),
    codigoPostal: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(25)],
    }),
    ciudad: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(255)] }),
    idPais: new FormControl<number | null>(null),
    idDepartamento: new FormControl<number | null>(null),
    telefono: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(30)] }),
    telefonoPersonal: new FormControl('', {
      nonNullable: true,
      validators: [Validators.maxLength(30)],
    }),
    movil: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(30)] }),
    fax: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(30)] }),
    correo: new FormControl('', {
      nonNullable: true,
      validators: [Validators.email, Validators.maxLength(255)],
    }),
    cumpleanos: new FormControl('', { nonNullable: true }),
    privado: new FormControl(false, { nonNullable: true }),
    notaPublica: new FormControl('', { nonNullable: true }),
    notaPrivada: new FormControl('', { nonNullable: true }),
    roles: new FormControl<number[]>([], { nonNullable: true }),
    sincronizarEcommerce: new FormControl(false, { nonNullable: true }),
  });

  constructor() {
    effect(() => {
      const id = this.idTercero();
      untracked(() => void this.cargar(id));
    });
    this.form.controls.idPais.valueChanges.subscribe((p) => {
      this.form.controls.idDepartamento.setValue(null, { emitEvent: false });
      void this.cargarDepartamentos(p);
    });
  }

  /** Hay cambios sin guardar en el formulario abierto. */
  sucio(): boolean {
    return this.editando() !== null && this.form.dirty;
  }

  protected nombre(c: Pick<Contacto, 'nombre' | 'apellido'>): string {
    return [c.nombre, c.apellido].filter(Boolean).join(' ');
  }

  protected iniciales(c: Contacto): string {
    return ((c.nombre?.[0] ?? '') + (c.apellido[0] ?? '')).toUpperCase() || '?';
  }

  protected detalle(c: Contacto): string {
    return [c.cargo, c.correo, c.movil ?? c.telefono].filter(Boolean).join(' · ') || 'Sin datos';
  }

  protected textoRol(id: number): string {
    return this.rolesPorId().get(id)?.texto ?? `Rol ${id}`;
  }

  protected async abrir(c: Contacto | 'nuevo'): Promise<void> {
    this.error.set(null);
    this.editando.set(c);
    const d = c === 'nuevo' ? null : c;
    await this.cargarDepartamentos(d?.idPais ?? null);
    this.form.reset(
      {
        tratamiento: d?.tratamiento ?? null,
        nombre: d?.nombre ?? '',
        apellido: d?.apellido ?? '',
        cargo: d?.cargo ?? '',
        direccion: d?.direccion ?? '',
        codigoPostal: d?.codigoPostal ?? '',
        ciudad: d?.ciudad ?? '',
        idPais: d?.idPais ?? null,
        idDepartamento: d?.idDepartamento ?? null,
        telefono: d?.telefono ?? '',
        telefonoPersonal: d?.telefonoPersonal ?? '',
        movil: d?.movil ?? '',
        fax: d?.fax ?? '',
        correo: d?.correo ?? '',
        cumpleanos: d?.cumpleanos ?? '',
        privado: d?.privado ?? false,
        notaPublica: d?.notaPublica ?? '',
        notaPrivada: d?.notaPrivada ?? '',
        roles: d?.roles ?? [],
        sincronizarEcommerce: d?.sincronizarEcommerce ?? false,
      },
      { emitEvent: false },
    );
    if (this.puedeEditar()) this.form.enable({ emitEvent: false });
    else this.form.disable({ emitEvent: false });
  }

  protected async volver(): Promise<void> {
    if (this.form.dirty) {
      const ok = await confirmar(this.dialogo, {
        titulo: 'Cambios sin guardar',
        mensaje: 'Si vuelve a la lista se perderán los cambios del contacto.',
        aceptar: 'Descartar cambios',
        cancelar: 'Seguir editando',
      });
      if (!ok) return;
    }
    this.form.markAsPristine();
    this.editando.set(null);
  }

  protected copiarDireccion(): void {
    const t = this.direccionTercero();
    if (!t) return;
    this.form.patchValue({
      direccion: t.direccion ?? '',
      ciudad: t.ciudad ?? '',
      codigoPostal: t.codigoPostal ?? '',
      idPais: t.idPais,
    });
    void this.cargarDepartamentos(t.idPais).then(() =>
      this.form.controls.idDepartamento.setValue(t.idDepartamento),
    );
    this.form.markAsDirty();
  }

  private datos(): DatosContacto {
    const v = this.form.getRawValue();
    const o = (s: string) => (s.trim() ? s.trim() : null);
    return {
      ...v,
      nombre: o(v.nombre),
      apellido: v.apellido.trim(),
      cargo: o(v.cargo),
      direccion: o(v.direccion),
      codigoPostal: o(v.codigoPostal),
      ciudad: o(v.ciudad),
      telefono: o(v.telefono),
      telefonoPersonal: o(v.telefonoPersonal),
      movil: o(v.movil),
      fax: o(v.fax),
      correo: o(v.correo),
      cumpleanos: o(v.cumpleanos),
      notaPublica: o(v.notaPublica),
      notaPrivada: o(v.notaPrivada),
    };
  }

  protected async guardar(): Promise<void> {
    const ed = this.editando();
    if (!ed || this.form.invalid) return;
    await this.ejecutar(async () => {
      const id = this.idTercero();
      if (ed === 'nuevo') await this.api.crearContacto(id, this.datos());
      else await this.api.actualizarContacto(id, ed.id, this.datos());
      this.aviso.open(ed === 'nuevo' ? 'Contacto creado.' : 'Cambios guardados.', 'Cerrar', {
        duration: 3000,
      });
      this.form.markAsPristine();
      this.editando.set(null);
      await this.recargar();
    });
  }

  protected async alternarEstado(c: Contacto): Promise<void> {
    await this.ejecutar(async () => {
      const nuevo = await this.api.estadoContacto(this.idTercero(), c.id, !c.activo);
      this.editando.set(nuevo);
      this.aviso.open(nuevo.activo ? 'Contacto activado.' : 'Contacto desactivado.', 'Cerrar', {
        duration: 3000,
      });
      await this.recargar();
    });
  }

  protected async eliminar(c: Contacto): Promise<void> {
    await this.ejecutar(async () => {
      const revision = await this.api.contactoEliminable(this.idTercero(), c.id);
      if (!revision.eliminable) {
        const puede = c.activo && this.puedeEditar();
        const desactivar = await confirmar(this.dialogo, {
          titulo: 'No se puede eliminar',
          mensaje: `${this.nombre(c)} no se puede eliminar porque:`,
          detalles: revision.motivos,
          icono: 'info',
          aceptar: puede ? 'Desactivarlo en su lugar' : 'Entendido',
          cancelar: puede ? 'Volver' : null,
        });
        if (desactivar && puede) {
          this.editando.set(await this.api.estadoContacto(this.idTercero(), c.id, false));
          this.aviso.open('Contacto desactivado.', 'Cerrar', { duration: 3000 });
          await this.recargar();
        }
        return;
      }
      const ok = await confirmar(this.dialogo, {
        titulo: `Eliminar a ${this.nombre(c)}`,
        mensaje:
          'No está en documentos, agenda ni usuarios. Se borrarán el contacto y sus roles. Esta acción no se puede deshacer.',
        aceptar: 'Eliminar',
        icono: 'delete',
        peligro: true,
      });
      if (!ok) return;
      await this.api.eliminarContacto(this.idTercero(), c.id);
      this.form.markAsPristine();
      this.editando.set(null);
      this.aviso.open('Contacto eliminado.', 'Cerrar', { duration: 3000 });
      await this.recargar();
    });
  }

  private async cargar(idTercero: number): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const [catalogos, terceros, contactos] = await Promise.all([
        this.api.catalogosContacto(),
        this.api.catalogos(),
        this.api.contactos(idTercero),
      ]);
      this.catalogos.set(catalogos);
      this.paises.set(
        terceros.paises
          .map((p) => ({ id: p.id, texto: nombrePais(p.codigo, p.texto) }))
          .sort((a, b) => a.texto.localeCompare(b.texto, 'es')),
      );
      this.contactos.set(contactos);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.cargando.set(false);
    }
  }

  private async recargar(): Promise<void> {
    this.contactos.set(await this.api.contactos(this.idTercero()));
  }

  private async cargarDepartamentos(idPais: number | null): Promise<void> {
    if (idPais === null) {
      this.departamentos.set([]);
      return;
    }
    try {
      this.departamentos.set(await this.api.departamentos(idPais));
    } catch {
      this.departamentos.set([]);
    }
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
