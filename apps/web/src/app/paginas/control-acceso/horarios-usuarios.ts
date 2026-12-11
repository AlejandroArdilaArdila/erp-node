import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatInputModule } from '@angular/material/input';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import {
  FilterService,
  type GridComponent,
  GridModule,
  type RecordClickEventArgs,
  ResizeService,
  SortService,
  ToolbarService,
} from '@syncfusion/ej2-angular-grids';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { BarraGrilla } from '../../nucleo/grilla/barra-grilla';
import { VistaGrilla } from '../../nucleo/grilla/vista-grilla';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { Syncfusion } from '../../nucleo/syncfusion';
import {
  type ConfiguracionHorario,
  type DetalleHorarioUsuario,
  HorariosUsuarioApi,
  MODOS_HORARIO,
  textoEstado,
  type UsuarioHorario,
} from './horarios-usuario-api';
import { DIAS_VISTA, SemanaHorario } from './semana-horario';

interface FilaFranja {
  inicio: string;
  fin: string;
  medianoche: boolean;
}

/**
 * Administración · Horarios de usuarios (reemplaza custom/integrosac/admin/users_schedule.php):
 * a cada usuario se le asigna un perfil de horario o su propio horario (franjas por día, sin
 * marcaciones), y se puede apagar sin perderlo. Los administradores nunca se bloquean.
 *
 * Arriba, el control por horario (antes en setup.php): encenderlo, minutos de aviso antes del
 * cierre de la sesión y «Acceso 24 horas» para quien no tenga horario.
 *
 * Atajos: A encender/apagar el control, M minutos de aviso, V «Acceso 24 horas» para quien no
 * tenga horario, J aplicar la configuración (o Ctrl+S sin el panel abierto), H pasar a todos a
 * 24 horas; B buscar en la grilla, Enter abrir el usuario elegido; en el panel G (o Ctrl+S)
 * guardar, Q dejar sin acceso los días elegidos, L lunes a viernes, F agregar franja.
 */
@Component({
  selector: 'erp-horarios-usuarios',
  imports: [
    Atajo,
    BarraGrilla,
    FormsModule,
    GridModule,
    MatButtonModule,
    MatButtonToggleModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    MatSlideToggleModule,
    PanelLateral,
    SemanaHorario,
    VistaGrilla,
  ],
  providers: [SortService, FilterService, ToolbarService, ResizeService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'atajoGuardar($event)' },
  template: `
    <header class="cabecera">
      <h1><mat-icon>manage_accounts</mat-icon> Horarios de usuarios</h1>
      @if (control(); as c) {
        <span class="estado-control" [class.encendido]="c.activo">
          <mat-icon>{{ c.activo ? 'schedule' : 'history_toggle_off' }}</mat-icon>
          {{ c.activo ? 'Control por horario encendido' : 'Control por horario apagado' }}
        </span>
      }
    </header>

    @if (control(); as c) {
      @if (c.instalado) {
        <section class="control" [class.encendido]="activoCtl">
          <mat-slide-toggle erpAtajo="A" [(ngModel)]="activoCtl" name="activoCtl">
            <strong>Control por horario</strong>
            <small>{{ activoCtl ? 'Solo se entra dentro del horario; la sesión se cierra al terminar' : 'Apagado: nadie se bloquea por horario' }}</small>
          </mat-slide-toggle>
          <mat-form-field subscriptSizing="dynamic" class="minutos">
            <mat-label>Avisar antes del cierre</mat-label>
            <input matInput erpAtajo="M" type="number" min="1" max="60" name="avisoMinutos" [(ngModel)]="avisoMinutos" />
            <span matTextSuffix>min</span>
          </mat-form-field>
          <mat-checkbox erpAtajo="V" [(ngModel)]="nuevos24h" name="nuevos24h">
            «Acceso 24 horas» para quien no tenga horario
          </mat-checkbox>
          <div class="acciones-control">
            @if (c.sinHorario > 0) {
              <span class="alerta-sin" [class.riesgo]="activoCtl && !nuevos24h">
                <mat-icon>{{ activoCtl && !nuevos24h ? 'warning' : 'info' }}</mat-icon>
                {{ c.sinHorario }} {{ c.sinHorario === 1 ? 'usuario sin horario' : 'usuarios sin horario' }}
              </span>
            }
            <button mat-stroked-button type="button" erpAtajo="H" [disabled]="ocupado()" (click)="todos24h()">
              <mat-icon>all_inclusive</mat-icon> Todos con 24 horas
            </button>
            <button
              mat-flat-button
              type="button"
              erpAtajo="J"
              [disabled]="ocupado() || !cambiosControl()"
              (click)="guardarControl()"
            >
              <mat-icon>save</mat-icon> Aplicar
            </button>
          </div>
        </section>
      }
    }

    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    <div class="indicadores">
      @for (t of tarjetas(); track t.modo) {
        <button
          type="button"
          class="indicador"
          [class]="'indicador ' + t.modo"
          [class.activo]="filtroModo() === t.modo"
          (click)="filtrar(t.modo)"
        >
          <strong>{{ t.cantidad }}</strong><span>{{ t.texto }}</span>
        </button>
      }
    </div>

    <div class="grilla">
      <ejs-grid
        #grilla
        erpVistaGrilla="control-acceso-horarios-usuarios"
        #vista="vistaGrilla"
        [dataSource]="filas()"
        locale="es"
        height="100%"
        [allowSorting]="true"
        [allowFiltering]="true"
        [filterSettings]="{ type: 'FilterBar', showFilterBarOperator: false, showFilterBarStatus: false }"
        [allowResizing]="true"
        [showColumnChooser]="true"
        gridLines="Both"
        [enableHover]="true"
        (recordClick)="clic($event)"
        (keydown.enter)="abrirSeleccionado()"
      >
        <ng-template #toolbarTemplate>
          <erp-barra-grilla
            [vista]="vista"
            [filtrosActivos]="filtroModo() ? 1 : 0"
            [exportable]="true"
            [ocupado]="ocupado()"
            (recargar)="cargar()"
            (quitarFiltros)="filtroModo.set(null); grilla.clearFiltering()"
          />
        </ng-template>
        <e-columns>
          <e-column field="nombre" headerText="Usuario" width="240">
            <ng-template #template let-u>
              <span class="usuario">
                <span class="avatar">{{ inicial(u) }}</span>
                <span class="datos"><strong>{{ u.nombre }}</strong><small>{{ u.login }}</small></span>
              </span>
            </ng-template>
          </e-column>
          <e-column field="modo" headerText="Horario" width="200">
            <ng-template #template let-u>
              <span [class]="'chip-modo ' + u.modo">{{ textoModo(u) }}</span>
            </ng-template>
          </e-column>
          <e-column field="perfil" headerText="Perfil" width="200" />
          <e-column field="franjasPropias" headerText="Franjas propias" width="140" textAlign="Right" />
          <e-column field="login" headerText="Login" width="150" [visible]="false" />
        </e-columns>
      </ejs-grid>
    </div>

    @if (detalle(); as d) {
      <erp-panel-lateral [titulo]="d.usuario.nombre" subtitulo="Horario de acceso" (cerrar)="cerrar()">
        <div class="panel">
          <div class="estado" [class.dentro]="d.ahora.dentro" [class.fuera]="!d.ahora.dentro">
            <mat-icon>{{ d.ahora.dentro ? 'schedule' : 'schedule_send' }}</mat-icon>
            @if (d.usuario.admin) {
              Es administrador: el horario nunca lo bloquea.
            } @else if (d.usuario.modo === 'sin') {
              Sin horario: con el control por horario encendido no podrá entrar.
            } @else if (d.usuario.modo === 'inactivo') {
              Horario apagado: no se le aplica.
            } @else {
              {{ estadoTexto(d) }}
            }
          </div>

          <h3>Horario</h3>
          <mat-button-toggle-group
            [value]="modoElegido()"
            (change)="modoElegido.set($event.value)"
            aria-label="Tipo de horario"
          >
            <mat-button-toggle value="perfil">Perfil</mat-button-toggle>
            <mat-button-toggle value="propio">Horario propio</mat-button-toggle>
            <mat-button-toggle value="sin">Sin horario</mat-button-toggle>
          </mat-button-toggle-group>

          @if (modoElegido() === 'perfil') {
            <mat-form-field subscriptSizing="dynamic" class="perfil">
              <mat-label>Perfil de horario</mat-label>
              <mat-select [(ngModel)]="idPerfil" name="perfil">
                @for (p of perfiles(); track p.id) {
                  <mat-option [value]="p.id">{{ p.nombre }}</mat-option>
                }
              </mat-select>
              @if (perfiles().length === 0) {
                <mat-hint>No hay perfiles: créelos en «Perfiles de horario».</mat-hint>
              }
            </mat-form-field>
          }
          @if (cambioModo()) {
            <div class="acciones">
              <button mat-flat-button type="button" erpAtajo="G" [disabled]="ocupado()" (click)="asignar()">
                <mat-icon>save</mat-icon> Guardar
              </button>
            </div>
          }

          @if (d.usuario.conHorario) {
            <mat-slide-toggle [checked]="d.usuario.activo" [disabled]="ocupado()" (change)="activar($event.checked)">
              {{ d.usuario.activo ? 'Horario encendido' : 'Horario apagado (no se aplica)' }}
            </mat-slide-toggle>
          }

          @if (!cambioModo() && (d.usuario.idPerfil || d.usuario.conHorario || modoElegido() === 'propio')) {
            <erp-semana-horario
              [dias]="d.semana"
              [alto]="300"
              [editable]="esPropio()"
              (elegir)="editarDia($event)"
            />
          }

          @if (editor()) {
            <section class="editor">
              <h3>Franjas propias</h3>
              <div class="chips-dias">
                @for (x of dias; track x.dia) {
                  <button
                    type="button"
                    class="chip"
                    [class.activo]="diasElegidos().includes(x.dia)"
                    [attr.aria-pressed]="diasElegidos().includes(x.dia)"
                    (click)="alternarDia(x.dia)"
                  >
                    {{ x.corto }}
                  </button>
                }
                <button mat-button type="button" erpAtajo="L" (click)="diasElegidos.set([1, 2, 3, 4, 5])">
                  Lunes a viernes
                </button>
              </div>
              @for (f of franjas(); track $index; let i = $index) {
                <div class="franja">
                  <label>Desde <input type="time" [(ngModel)]="f.inicio" [name]="'i' + i" /></label>
                  <label>
                    Hasta
                    <input type="time" [(ngModel)]="f.fin" [name]="'f' + i" [disabled]="f.medianoche" />
                  </label>
                  <mat-checkbox [(ngModel)]="f.medianoche" [name]="'m' + i">Hasta medianoche</mat-checkbox>
                  <button mat-icon-button type="button" aria-label="Quitar franja" (click)="quitarFranja(i)">
                    <mat-icon>close</mat-icon>
                  </button>
                </div>
              }
              <button mat-button type="button" erpAtajo="F" class="agregar" (click)="agregarFranja()">
                <mat-icon>add</mat-icon> Agregar franja
              </button>
              <div class="acciones">
                <button mat-flat-button type="button" erpAtajo="G" [disabled]="ocupado()" (click)="guardarDias()">
                  <mat-icon>save</mat-icon> Guardar
                </button>
                <button mat-stroked-button type="button" class="peligro" erpAtajo="Q" [disabled]="ocupado()" (click)="quitarDias()">
                  <mat-icon>event_busy</mat-icon> Dejar sin acceso
                </button>
                <button mat-button type="button" (click)="editor.set(false)">Cancelar</button>
              </div>
            </section>
          }
        </div>
      </erp-panel-lateral>
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      padding: 1rem;
      height: 100%;
      box-sizing: border-box;
    }
    .cabecera h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      font-size: 1.35rem;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.6rem 0.8rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .indicadores {
      display: grid;
      grid-template-columns: repeat(5, 1fr);
      gap: 0.6rem;
    }
    .indicador {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      padding: 0.5rem 0.8rem;
      border: 1px solid var(--mat-sys-outline-variant);
      border-left: 4px solid var(--color, #185fa5);
      background: var(--mat-sys-surface);
      color: inherit;
      font: inherit;
      cursor: pointer;
    }
    .indicador.activo {
      background: var(--mat-sys-primary-container);
    }
    .indicador strong {
      font-size: 1.3rem;
    }
    .indicador span {
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .perfil,
    .chip-modo.perfil {
      --color: #185fa5;
    }
    .propio {
      --color: #1d9e75;
    }
    .inactivo {
      --color: #9e9e9e;
    }
    .sin {
      --color: #c62828;
    }
    .admin {
      --color: #6a1b9a;
    }
    .estado-control {
      display: inline-flex;
      align-items: center;
      gap: 0.3rem;
      padding: 0.2rem 0.6rem;
      font-size: 0.85rem;
      background: var(--mat-sys-surface-container-high);
    }
    .estado-control.encendido {
      background: #e3f2e7;
      color: #14662f;
    }
    .control {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.75rem 1.5rem;
      padding: 0.7rem 1rem;
      border: 1px solid var(--mat-sys-outline-variant);
      border-left: 4px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-low);
    }
    .control.encendido {
      border-left-color: #1b7f3b;
    }
    .control mat-slide-toggle strong,
    .control mat-slide-toggle small {
      display: block;
    }
    .control mat-slide-toggle small {
      font-size: 0.78rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .minutos {
      width: 11rem;
    }
    .acciones-control {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin-left: auto;
    }
    .alerta-sin {
      display: inline-flex;
      align-items: center;
      gap: 0.25rem;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .alerta-sin.riesgo {
      color: #8a5200;
      font-weight: 600;
    }
    .grilla {
      flex: 1;
      min-height: 18rem;
    }
    .usuario {
      display: flex;
      align-items: center;
      gap: 0.5rem;
    }
    .avatar {
      display: inline-grid;
      place-items: center;
      width: 1.8rem;
      height: 1.8rem;
      border-radius: 50%;
      font-weight: 600;
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .datos {
      display: flex;
      flex-direction: column;
      line-height: 1.15;
    }
    .datos small {
      color: var(--mat-sys-on-surface-variant);
    }
    .chip-modo {
      display: inline-block;
      padding: 0.1rem 0.5rem;
      border-left: 3px solid var(--color);
      background: color-mix(in srgb, var(--color) 12%, transparent);
      font-size: 0.82rem;
    }
    .panel {
      display: flex;
      flex-direction: column;
      gap: 0.8rem;
      padding: 0.5rem 0;
    }
    .panel h3 {
      margin: 0.3rem 0 0;
      font-size: 0.95rem;
    }
    .estado {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.6rem 0.8rem;
      border-left: 4px solid #9e9e9e;
      background: var(--mat-sys-surface-container-low);
    }
    .estado.dentro {
      border-left-color: #2e7d32;
    }
    .estado.fuera {
      border-left-color: #f57f17;
    }
    .perfil {
      max-width: 22rem;
    }
    .acciones {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
    }
    .peligro {
      color: var(--mat-sys-error);
    }
    .editor {
      display: flex;
      flex-direction: column;
      gap: 0.6rem;
      padding: 0.8rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface-container-lowest);
    }
    .chips-dias {
      display: flex;
      flex-wrap: wrap;
      gap: 0.35rem;
      align-items: center;
    }
    .chip {
      min-width: 3rem;
      padding: 0.4rem 0.6rem;
      border: 1px solid var(--mat-sys-outline);
      background: var(--mat-sys-surface);
      color: inherit;
      font: inherit;
      cursor: pointer;
    }
    .chip.activo {
      background: #1d9e75;
      border-color: #1d9e75;
      color: #fff;
    }
    .franja {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.8rem;
    }
    .franja input {
      font: inherit;
      padding: 0.25rem 0.3rem;
      margin-left: 0.3rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface);
      color: inherit;
      width: 8.5rem;
    }
    .agregar {
      align-self: flex-start;
    }
    @media (max-width: 900px) {
      .indicadores {
        grid-template-columns: repeat(2, 1fr);
      }
    }
  `,
})
export class HorariosUsuarios implements OnInit {
  private readonly api = inject(HorariosUsuarioApi);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);
  private readonly grilla = viewChild<GridComponent>('grilla');

  protected readonly dias = DIAS_VISTA;
  protected readonly usuarios = signal<UsuarioHorario[]>([]);
  protected readonly perfiles = signal<Array<{ id: number; nombre: string }>>([]);
  protected readonly filtroModo = signal<string | null>(null);
  protected readonly detalle = signal<DetalleHorarioUsuario | null>(null);
  protected readonly modoElegido = signal<'perfil' | 'propio' | 'sin'>('perfil');
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected idPerfil: number | null = null;

  protected readonly control = signal<ConfiguracionHorario | null>(null);
  protected activoCtl = false;
  protected avisoMinutos = 10;
  protected nuevos24h = false;

  protected readonly editor = signal(false);
  protected readonly diasElegidos = signal<number[]>([]);
  protected readonly franjas = signal<FilaFranja[]>([]);

  protected readonly filas = computed(() => {
    const m = this.filtroModo();
    return m ? this.usuarios().filter((u) => u.modo === m) : this.usuarios();
  });

  protected readonly tarjetas = computed(() => {
    const cuenta = (m: string) => this.usuarios().filter((u) => u.modo === m).length;
    return [
      { modo: 'perfil', texto: 'Con perfil', cantidad: cuenta('perfil') },
      { modo: 'propio', texto: 'Horario propio', cantidad: cuenta('propio') },
      { modo: 'inactivo', texto: 'Horario apagado', cantidad: cuenta('inactivo') },
      { modo: 'sin', texto: 'Sin horario', cantidad: cuenta('sin') },
      { modo: 'admin', texto: 'Administradores', cantidad: cuenta('admin') },
    ];
  });

  /** Modo actual del usuario abierto en el panel (perfil/propio/sin). */
  private readonly modoActual = computed(() => {
    const u = this.detalle()?.usuario;
    if (!u || !u.conHorario) return 'sin';
    return u.idPerfil ? 'perfil' : 'propio';
  });

  protected readonly esPropio = computed(
    () => this.modoActual() === 'propio' && this.modoElegido() === 'propio',
  );

  constructor() {
    inject(Syncfusion).preparar();
  }

  ngOnInit(): void {
    void this.cargar();
  }

  protected inicial(u: UsuarioHorario): string {
    return (u.nombre.trim()[0] ?? '?').toUpperCase();
  }

  protected textoModo(u: UsuarioHorario): string {
    if (u.modo === 'perfil') return `Perfil · ${u.perfil}`;
    return MODOS_HORARIO[u.modo];
  }

  protected estadoTexto(d: DetalleHorarioUsuario): string {
    return textoEstado(d.ahora);
  }

  protected cambioModo(): boolean {
    const d = this.detalle();
    if (!d) return false;
    const elegido = this.modoElegido();
    if (elegido !== this.modoActual()) return true;
    return elegido === 'perfil' && this.idPerfil !== d.usuario.idPerfil;
  }

  protected filtrar(modo: string): void {
    this.filtroModo.update((m) => (m === modo ? null : modo));
  }

  protected cambiosControl(): boolean {
    const c = this.control();
    return (
      !!c &&
      (c.activo !== this.activoCtl ||
        c.avisoMinutos !== Number(this.avisoMinutos) ||
        c.nuevos24h !== this.nuevos24h)
    );
  }

  protected async guardarControl(): Promise<void> {
    if (!this.cambiosControl()) return;
    await this.accionControl(() =>
      this.api.guardarConfiguracion({
        activo: this.activoCtl,
        avisoMinutos: Number(this.avisoMinutos),
        nuevos24h: this.nuevos24h,
      }),
    );
  }

  protected async todos24h(): Promise<void> {
    const c = this.control();
    if (!c) return;
    const ok = await confirmar(this.dialogo, {
      titulo: 'Todos con «Acceso 24 horas»',
      mensaje: `${c.fueraDe24h} ${c.fueraDe24h === 1 ? 'usuario pasa' : 'usuarios pasan'} al perfil «Acceso 24 horas» y pierden el horario que tenían. No se puede deshacer.`,
      aceptar: 'Pasar a todos',
    });
    if (ok) await this.accionControl(() => this.api.pasarTodosA24h());
  }

  private async accionControl(fn: () => Promise<{ mensaje: string }>): Promise<void> {
    this.ocupado.set(true);
    try {
      const r = await fn();
      this.aviso.open(r.mensaje, undefined, { duration: 4000 });
      this.ocupado.set(false);
      await this.cargar();
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async cargar(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const [r, c] = await Promise.all([this.api.listar(), this.api.configuracion()]);
      this.usuarios.set(r.usuarios);
      this.perfiles.set(r.perfiles);
      this.control.set(c);
      this.activoCtl = c.activo;
      this.avisoMinutos = c.avisoMinutos;
      this.nuevos24h = c.nuevos24h;
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected clic(e: RecordClickEventArgs): void {
    const u = e.rowData as UsuarioHorario | undefined;
    if (u) void this.abrir(u.id);
  }

  protected abrirSeleccionado(): void {
    if (this.detalle()) return;
    const u = this.grilla()?.getSelectedRecords()[0] as UsuarioHorario | undefined;
    if (u) void this.abrir(u.id);
  }

  protected async abrir(id: number): Promise<void> {
    this.ocupado.set(true);
    try {
      const d = await this.api.detalle(id);
      this.editor.set(false);
      this.detalle.set(d);
      this.modoElegido.set(!d.usuario.conHorario ? 'sin' : d.usuario.idPerfil ? 'perfil' : 'propio');
      this.idPerfil = d.usuario.idPerfil ?? this.perfiles()[0]?.id ?? null;
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
    } finally {
      this.ocupado.set(false);
    }
  }

  protected cerrar(): void {
    this.detalle.set(null);
    this.editor.set(false);
  }

  protected atajoGuardar(e: Event): void {
    e.preventDefault();
    if (this.ocupado()) return;
    if (!this.detalle()) {
      void this.guardarControl();
      return;
    }
    if (this.editor()) void this.guardarDias();
    else if (this.cambioModo()) void this.asignar();
  }

  protected async asignar(): Promise<void> {
    const d = this.detalle();
    if (!d) return;
    const modo = this.modoElegido();
    if (modo === 'sin' && d.usuario.franjasPropias > 0) {
      const ok = await confirmar(this.dialogo, {
        titulo: 'Quitar el horario',
        mensaje: `Se borran también las ${d.usuario.franjasPropias} franjas propias de ${d.usuario.nombre}.`,
        aceptar: 'Quitar',
        peligro: true,
        icono: 'event_busy',
      });
      if (!ok) return;
    }
    await this.ejecutar(d.usuario.id, () =>
      this.api.asignar(d.usuario.id, { modo, idPerfil: modo === 'perfil' ? this.idPerfil : null }),
    );
  }

  protected async activar(activo: boolean): Promise<void> {
    const d = this.detalle();
    if (d) await this.ejecutar(d.usuario.id, () => this.api.activar(d.usuario.id, activo));
  }

  protected editarDia(dia: number): void {
    const d = this.detalle();
    if (!d || !this.esPropio()) return;
    const actuales = d.propias.find((x) => x.dia === dia)?.franjas ?? [];
    this.franjas.set(
      (actuales.length ? actuales : [{ inicio: '08:00', fin: '18:00' }]).map((f) => ({
        inicio: f.inicio,
        fin: f.fin === '24:00' ? '23:59' : f.fin,
        medianoche: f.fin === '24:00',
      })),
    );
    this.diasElegidos.set([dia]);
    this.editor.set(true);
  }

  protected alternarDia(dia: number): void {
    this.diasElegidos.update((ds) => (ds.includes(dia) ? ds.filter((x) => x !== dia) : [...ds, dia]));
  }

  protected agregarFranja(): void {
    this.franjas.update((fs) => [...fs, { inicio: '14:00', fin: '18:00', medianoche: false }]);
  }

  protected quitarFranja(i: number): void {
    this.franjas.update((fs) => fs.filter((_, j) => j !== i));
  }

  protected async guardarDias(): Promise<void> {
    const d = this.detalle();
    if (!d) return;
    const franjas = this.franjas().map((f) => ({
      inicio: f.inicio,
      fin: f.medianoche ? '24:00' : f.fin,
    }));
    await this.ejecutar(d.usuario.id, () =>
      this.api.guardarDias(d.usuario.id, { dias: this.diasElegidos(), franjas }),
    );
  }

  protected async quitarDias(): Promise<void> {
    const d = this.detalle();
    if (!d || this.diasElegidos().length === 0) return;
    await this.ejecutar(d.usuario.id, () => this.api.quitarDias(d.usuario.id, this.diasElegidos()));
  }

  /** Ejecuta, avisa, recarga la grilla y el panel. */
  private async ejecutar(id: number, fn: () => Promise<{ mensaje: string }>): Promise<void> {
    this.ocupado.set(true);
    try {
      const r = await fn();
      this.aviso.open(r.mensaje, undefined, { duration: 4000 });
      this.ocupado.set(false);
      await Promise.all([this.cargar(), this.abrir(id)]);
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
    } finally {
      this.ocupado.set(false);
    }
  }
}
