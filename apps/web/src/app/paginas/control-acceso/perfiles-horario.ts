import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Atajo } from '../../nucleo/atajos/atajo';
import { confirmar } from '../../nucleo/confirmacion';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError } from '../../nucleo/sesion.service';
import {
  type DetallePerfil,
  type DiaPerfil,
  type MarcacionDia,
  type PerfilHorario,
  PerfilesHorarioApi,
  type TipoMarcacionPerfil,
} from './perfiles-horario-api';

/** Lunes primero; 0 = domingo como lo guarda el ERP. */
const DIAS = [
  { dia: 1, corto: 'Lun', nombre: 'Lunes' },
  { dia: 2, corto: 'Mar', nombre: 'Martes' },
  { dia: 3, corto: 'Mié', nombre: 'Miércoles' },
  { dia: 4, corto: 'Jue', nombre: 'Jueves' },
  { dia: 5, corto: 'Vie', nombre: 'Viernes' },
  { dia: 6, corto: 'Sáb', nombre: 'Sábado' },
  { dia: 0, corto: 'Dom', nombre: 'Domingo' },
];
const PARES = [
  { inicio: 'sal_almuerzo', fin: 'ret_almuerzo', nombre: 'Almuerzo' },
  { inicio: 'ent_break', fin: 'sal_break', nombre: 'Break' },
];
/** Altura de la semana en píxeles para las 24 horas. */
const ALTO = 480;
const HORAS_GUIA = [0, 3, 6, 9, 12, 15, 18, 21, 24];

interface FilaTipo {
  tipo: TipoMarcacionPerfil;
  marcada: boolean;
  hora: string;
  alerta: number;
  tolerancia: number;
}

interface Bloque {
  arriba: number;
  alto: number;
  texto: string;
  clase: 'trabajo' | 'descanso' | 'acceso';
}

const minutos = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
const horas = (min: number) => {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
};

/**
 * Administración · Perfiles de horario (reemplaza custom/integrosac/admin/schedules.php): cada
 * perfil es la semana de acceso de un grupo de usuarios, con las marcaciones que Control de
 * tiempo espera (entrada, almuerzo, break, salida). La semana se ve de un vistazo; un clic en un
 * día abre su franja en el panel lateral, y se puede guardar para varios días de una vez.
 *
 * Atajos: N nuevo perfil, G (o Ctrl+S) guardar, X eliminar perfil, H editar horario (lunes);
 * en el panel: L lunes a viernes, Q quitar el horario de los días elegidos.
 */
@Component({
  selector: 'erp-perfiles-horario',
  imports: [
    Atajo,
    FormsModule,
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSlideToggleModule,
    MatTooltipModule,
    PanelLateral,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(keydown.control.s)': 'atajoGuardar($event)' },
  template: `
    <header class="cabecera">
      <h1><mat-icon>event_available</mat-icon> Perfiles de horario</h1>
      <div class="acciones-cabecera">
        <button mat-flat-button type="button" erpAtajo="N" [disabled]="ocupado()" (click)="nuevo()">
          <mat-icon>add</mat-icon> Nuevo perfil
        </button>
      </div>
    </header>

    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    <div class="cuerpo">
      <aside class="lista" aria-label="Perfiles">
        @for (p of perfiles(); track p.id) {
          <button
            type="button"
            class="perfil"
            [class.elegido]="p.id === elegido()"
            (click)="elegir(p.id)"
          >
            <span class="nombre">
              {{ p.nombre }}
              @if (p.id === id24Horas()) {
                <span class="marca">24 h</span>
              }
            </span>
            @if (p.descripcion) {
              <small>{{ p.descripcion }}</small>
            }
            <span class="cifras-perfil">
              <span [class.vacio]="p.dias === 0">
                <mat-icon>calendar_view_week</mat-icon>{{ p.dias }}/7 días
              </span>
              <span><mat-icon>group</mat-icon>{{ p.usuarios }}</span>
            </span>
          </button>
        } @empty {
          @if (!ocupado()) {
            <p class="vacio-lista">
              <mat-icon>schedule</mat-icon>
              Todavía no hay perfiles. Cree el primero con «Nuevo perfil».
            </p>
          }
        }
      </aside>

      <main class="detalle">
        @if (creando()) {
          <section class="bloque formulario">
            <h2><mat-icon>add_circle</mat-icon> Nuevo perfil</h2>
            <div class="campos">
              <mat-form-field subscriptSizing="dynamic">
                <mat-label>Nombre</mat-label>
                <input matInput name="nombreNuevo" maxlength="255" [(ngModel)]="nombre" (keydown.enter)="guardarPerfil()" />
              </mat-form-field>
              <mat-form-field subscriptSizing="dynamic" class="ancho">
                <mat-label>Descripción</mat-label>
                <input matInput name="descNuevo" maxlength="2000" [(ngModel)]="descripcion" (keydown.enter)="guardarPerfil()" />
              </mat-form-field>
              <button mat-flat-button type="button" erpAtajo="G" [disabled]="ocupado()" (click)="guardarPerfil()">
                <mat-icon>save</mat-icon> Crear
              </button>
              <button mat-button type="button" (click)="cancelarNuevo()">Cancelar</button>
            </div>
          </section>
        } @else if (detalle(); as d) {
          <section class="bloque formulario">
            <div class="campos">
              <mat-form-field subscriptSizing="dynamic">
                <mat-label>Nombre</mat-label>
                <input matInput name="nombre" maxlength="255" [(ngModel)]="nombre" />
              </mat-form-field>
              <mat-form-field subscriptSizing="dynamic" class="ancho">
                <mat-label>Descripción</mat-label>
                <input matInput name="descripcion" maxlength="2000" [(ngModel)]="descripcion" />
              </mat-form-field>
              <button
                mat-flat-button
                type="button"
                erpAtajo="G"
                [disabled]="ocupado() || !cambioPerfil()"
                (click)="guardarPerfil()"
              >
                <mat-icon>save</mat-icon> Guardar
              </button>
              <button mat-stroked-button type="button" erpAtajo="H" [disabled]="ocupado()" (click)="editarDia(1)">
                <mat-icon>edit_calendar</mat-icon> Editar horario
              </button>
              <button
                mat-stroked-button
                type="button"
                class="peligro"
                erpAtajo="X"
                [disabled]="ocupado()"
                (click)="eliminar()"
              >
                <mat-icon>delete</mat-icon> Eliminar
              </button>
            </div>
            <div class="indicadores">
              <div><strong>{{ horasTexto(d.minutosSemana) }}</strong><span>{{ soloAcceso() ? 'de acceso' : 'de trabajo' }} a la semana</span></div>
              <div><strong>{{ diasConHorario() }}/7</strong><span>días con acceso</span></div>
              <div><strong>{{ d.perfil.usuarios }}</strong><span>usuarios con este perfil</span></div>
              <div><strong>{{ d.jornadasNomina }}</strong><span>jornadas de nómina</span></div>
            </div>
            @if (d.es24Horas) {
              <p class="nota"><mat-icon>all_inclusive</mat-icon> Es el perfil «Acceso 24 horas» de la configuración.</p>
            }
          </section>

          <section class="bloque semana" aria-label="Semana">
            <div class="regla" [style.height.px]="alto">
              @for (h of horasGuia; track h) {
                <span [style.top.px]="(h * 60 * alto) / 1440">{{ h }}:00</span>
              }
            </div>
            @for (c of columnas(); track c.dia) {
              <button
                type="button"
                class="dia"
                [class.hoy]="c.dia === hoy"
                [attr.aria-label]="'Editar el horario del ' + c.nombre"
                (click)="editarDia(c.dia)"
              >
                <span class="titulo-dia">
                  <strong>{{ c.corto }}</strong>
                  <small>{{ c.minutos ? horasTexto(c.minutos) : 'Sin acceso' }}</small>
                </span>
                <span class="carril" [class.sin]="c.bloques.length === 0" [style.height.px]="alto">
                  @for (h of horasGuia; track h) {
                    <i class="guia" [style.top.px]="(h * 60 * alto) / 1440"></i>
                  }
                  @for (b of c.bloques; track $index) {
                    <span
                      [class]="'bloque-hora ' + b.clase"
                      [style.top.px]="b.arriba"
                      [style.height.px]="b.alto"
                      [matTooltip]="b.texto"
                    >
                      @if (b.alto > 30) {
                        <em>{{ b.texto }}</em>
                      }
                    </span>
                  }
                  @for (m of c.puntos; track $index) {
                    <span
                      class="punto"
                      [style.top.px]="m.arriba"
                      [style.background]="m.color"
                      [matTooltip]="m.texto"
                    ></span>
                  }
                </span>
              </button>
            }
          </section>
          <p class="leyenda">
            <span><i class="muestra trabajo"></i> Trabajo</span>
            <span><i class="muestra descanso"></i> Almuerzo y break</span>
            <span><i class="muestra acceso"></i> Solo acceso</span>
            <span><i class="muestra punto-muestra"></i> Marcación esperada</span>
            <span class="pista">Clic en un día para cambiar su horario.</span>
          </p>
        } @else if (!ocupado() && perfiles().length) {
          <p class="vacio-lista"><mat-icon>touch_app</mat-icon> Elija un perfil.</p>
        }
      </main>
    </div>

    @if (editor()) {
      <erp-panel-lateral
        [titulo]="'Horario · ' + (detalle()?.perfil?.nombre ?? '')"
        subtitulo="Perfil de horario"
        (cerrar)="editor.set(false)"
      >
        <div class="editor">
          <h3>Días</h3>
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

          <mat-slide-toggle [(ngModel)]="hastaMedianoche" name="medianoche">
            Solo acceso, sin marcaciones (hasta medianoche)
          </mat-slide-toggle>

          @if (hastaMedianoche) {
            <mat-form-field subscriptSizing="dynamic" class="desde">
              <mat-label>Desde</mat-label>
              <input matInput type="time" name="desde" [(ngModel)]="desde" />
              <mat-hint>Entra desde esa hora hasta las 24:00.</mat-hint>
            </mat-form-field>
          } @else {
            <h3>Marcaciones esperadas</h3>
            <p class="ayuda">
              Entrada y salida son obligatorias y marcan la franja de acceso. Almuerzo y break van
              en pareja. La alerta avisa si llega tarde o sale temprano; la tolerancia es el margen
              para marcar.
            </p>
            <table class="tipos">
              <thead>
                <tr>
                  <th></th>
                  <th>Marcación</th>
                  <th>Hora</th>
                  <th>Alerta (min)</th>
                  <th>Tolerancia (min)</th>
                </tr>
              </thead>
              <tbody>
                @for (f of filas(); track f.tipo.id) {
                  <tr [class.apagada]="!f.marcada">
                    <td>
                      <mat-checkbox
                        [(ngModel)]="f.marcada"
                        [name]="'m' + f.tipo.id"
                        [disabled]="obligatorio(f)"
                        [attr.aria-label]="f.tipo.descripcion"
                      />
                    </td>
                    <td>
                      <span class="color" [style.background]="f.tipo.color"></span>
                      {{ f.tipo.descripcion }}
                    </td>
                    <td><input type="time" [(ngModel)]="f.hora" [name]="'h' + f.tipo.id" [disabled]="!f.marcada" /></td>
                    <td>
                      <input type="number" min="0" max="600" [(ngModel)]="f.alerta" [name]="'a' + f.tipo.id" [disabled]="!f.marcada" />
                    </td>
                    <td>
                      <input type="number" min="0" max="600" [(ngModel)]="f.tolerancia" [name]="'t' + f.tipo.id" [disabled]="!f.marcada" />
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          }

          <div class="acciones-editor">
            <button mat-flat-button type="button" erpAtajo="G" [disabled]="ocupado()" (click)="guardarDias()">
              <mat-icon>save</mat-icon> Guardar {{ textoDias() }}
            </button>
            <button mat-stroked-button type="button" class="peligro" erpAtajo="Q" [disabled]="ocupado()" (click)="quitarDias()">
              <mat-icon>event_busy</mat-icon> Dejar sin acceso
            </button>
            <button mat-button type="button" (click)="editor.set(false)">Cancelar</button>
          </div>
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
      overflow: auto;
    }
    .cabecera {
      display: flex;
      align-items: center;
      gap: 1rem;
    }
    .cabecera h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      font-size: 1.35rem;
    }
    .acciones-cabecera {
      margin-left: auto;
    }
    .error {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.6rem 0.8rem;
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .cuerpo {
      display: grid;
      grid-template-columns: 18rem 1fr;
      gap: 1rem;
      min-height: 0;
    }
    .lista {
      display: flex;
      flex-direction: column;
      gap: 0.4rem;
    }
    .perfil {
      display: flex;
      flex-direction: column;
      gap: 0.2rem;
      text-align: left;
      padding: 0.7rem 0.8rem;
      border: 1px solid var(--mat-sys-outline-variant);
      border-left: 4px solid transparent;
      background: var(--mat-sys-surface);
      color: inherit;
      font: inherit;
      cursor: pointer;
    }
    .perfil:hover,
    .perfil:focus-visible {
      background: var(--mat-sys-surface-container);
    }
    .perfil.elegido {
      border-left-color: #185fa5;
      background: var(--mat-sys-primary-container);
      color: var(--mat-sys-on-primary-container);
    }
    .perfil .nombre {
      font-weight: 600;
      display: flex;
      align-items: center;
      gap: 0.4rem;
    }
    .perfil small {
      color: var(--mat-sys-on-surface-variant);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .marca {
      font-size: 0.7rem;
      padding: 0 0.35rem;
      background: #185fa5;
      color: #fff;
    }
    .cifras-perfil {
      display: flex;
      gap: 0.9rem;
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .cifras-perfil span {
      display: inline-flex;
      align-items: center;
      gap: 0.2rem;
    }
    .cifras-perfil .vacio {
      color: var(--mat-sys-error);
    }
    .cifras-perfil mat-icon {
      font-size: 1rem;
      width: 1rem;
      height: 1rem;
    }
    .vacio-lista {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .detalle {
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      min-width: 0;
    }
    .bloque {
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface);
      padding: 0.9rem 1rem;
    }
    .bloque h2 {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin: 0 0 0.6rem;
      font-size: 1.05rem;
    }
    .campos {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.6rem;
    }
    .campos .ancho {
      flex: 1;
      min-width: 14rem;
    }
    .peligro {
      color: var(--mat-sys-error);
    }
    .indicadores {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 0.6rem;
      margin-top: 0.8rem;
    }
    .indicadores div {
      display: flex;
      flex-direction: column;
      padding: 0.5rem 0.7rem;
      background: var(--mat-sys-surface-container-low);
      border-left: 3px solid #185fa5;
    }
    .indicadores strong {
      font-size: 1.25rem;
    }
    .indicadores span {
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .nota {
      display: flex;
      align-items: center;
      gap: 0.4rem;
      margin: 0.6rem 0 0;
      color: #185fa5;
    }
    .semana {
      display: grid;
      grid-template-columns: 3rem repeat(7, 1fr);
      gap: 0.35rem;
      align-items: end;
    }
    .regla {
      position: relative;
      font-size: 0.7rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .regla span {
      position: absolute;
      right: 0.3rem;
      transform: translateY(-50%);
    }
    .dia {
      display: flex;
      flex-direction: column;
      gap: 0.35rem;
      padding: 0;
      border: 0;
      background: none;
      font: inherit;
      color: inherit;
      cursor: pointer;
    }
    .titulo-dia {
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 0.3rem 0;
      border-bottom: 2px solid var(--mat-sys-outline-variant);
    }
    .dia.hoy .titulo-dia {
      border-bottom-color: #185fa5;
      color: #185fa5;
    }
    .titulo-dia small {
      font-size: 0.75rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .carril {
      position: relative;
      display: block;
      background: var(--mat-sys-surface-container-lowest);
      border: 1px solid var(--mat-sys-outline-variant);
      transition: background 0.15s;
    }
    .carril.sin {
      background: repeating-linear-gradient(
        -45deg,
        var(--mat-sys-surface-container-low),
        var(--mat-sys-surface-container-low) 6px,
        var(--mat-sys-surface-container) 6px,
        var(--mat-sys-surface-container) 12px
      );
    }
    .dia:hover .carril,
    .dia:focus-visible .carril {
      outline: 2px solid #185fa5;
      outline-offset: -1px;
    }
    .guia {
      position: absolute;
      left: 0;
      right: 0;
      border-top: 1px dashed var(--mat-sys-outline-variant);
    }
    .bloque-hora {
      position: absolute;
      left: 12%;
      right: 12%;
      display: flex;
      align-items: flex-start;
      justify-content: center;
      overflow: hidden;
      font-size: 0.72rem;
      color: #fff;
    }
    .bloque-hora em {
      font-style: normal;
      padding-top: 0.2rem;
      text-align: center;
    }
    .bloque-hora.trabajo {
      background: linear-gradient(180deg, #2a75c4, #185fa5);
    }
    .bloque-hora.descanso {
      left: 18%;
      right: 18%;
      background: #f57f17;
    }
    .bloque-hora.acceso {
      background: repeating-linear-gradient(
        45deg,
        #5c8fc6,
        #5c8fc6 8px,
        #4f82b9 8px,
        #4f82b9 16px
      );
    }
    .punto {
      position: absolute;
      right: 4%;
      width: 9px;
      height: 9px;
      border-radius: 50%;
      border: 2px solid #fff;
      transform: translateY(-50%);
      box-shadow: 0 0 0 1px rgb(0 0 0 / 25%);
    }
    .leyenda {
      display: flex;
      flex-wrap: wrap;
      gap: 1.2rem;
      align-items: center;
      margin: 0;
      font-size: 0.8rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .leyenda span {
      display: inline-flex;
      align-items: center;
      gap: 0.35rem;
    }
    .muestra {
      display: inline-block;
      width: 14px;
      height: 10px;
    }
    .muestra.trabajo {
      background: #185fa5;
    }
    .muestra.descanso {
      background: #f57f17;
    }
    .muestra.acceso {
      background: #5c8fc6;
    }
    .muestra.punto-muestra {
      width: 9px;
      height: 9px;
      border-radius: 50%;
      background: #2e7d32;
    }
    .pista {
      margin-left: auto;
    }
    .editor {
      display: flex;
      flex-direction: column;
      gap: 0.8rem;
      padding: 0.5rem 0;
    }
    .editor h3 {
      margin: 0.3rem 0 0;
      font-size: 0.95rem;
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
      background: #185fa5;
      border-color: #185fa5;
      color: #fff;
    }
    .ayuda {
      margin: 0;
      font-size: 0.82rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .desde {
      max-width: 12rem;
    }
    .tipos {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.88rem;
    }
    .tipos th {
      text-align: left;
      font-weight: 600;
      padding: 0.35rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
    .tipos td {
      padding: 0.25rem 0.35rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
    }
    .tipos tr.apagada td {
      color: var(--mat-sys-on-surface-variant);
    }
    .tipos input {
      font: inherit;
      padding: 0.25rem 0.3rem;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface);
      color: inherit;
      width: 8.5rem;
    }
    .tipos input[type='number'] {
      width: 4.5rem;
      text-align: right;
    }
    .color {
      display: inline-block;
      width: 10px;
      height: 10px;
      border-radius: 50%;
      margin-right: 0.35rem;
      vertical-align: middle;
    }
    .acciones-editor {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      padding-top: 0.5rem;
    }
    @media (max-width: 900px) {
      .cuerpo {
        grid-template-columns: 1fr;
      }
      .indicadores {
        grid-template-columns: repeat(2, 1fr);
      }
    }
  `,
})
export class PerfilesHorario implements OnInit {
  private readonly api = inject(PerfilesHorarioApi);
  private readonly dialogo = inject(MatDialog);
  private readonly aviso = inject(MatSnackBar);

  protected readonly dias = DIAS;
  protected readonly alto = ALTO;
  protected readonly horasGuia = HORAS_GUIA;
  protected readonly hoy = new Date().getDay();

  protected readonly perfiles = signal<PerfilHorario[]>([]);
  protected readonly tipos = signal<TipoMarcacionPerfil[]>([]);
  protected readonly id24Horas = signal(0);
  protected readonly elegido = signal<number | null>(null);
  protected readonly detalle = signal<DetallePerfil | null>(null);
  protected readonly creando = signal(false);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected nombre = '';
  protected descripcion = '';

  protected readonly editor = signal(false);
  protected readonly diasElegidos = signal<number[]>([]);
  protected readonly filas = signal<FilaTipo[]>([]);
  protected hastaMedianoche = false;
  protected desde = '00:00';

  protected readonly diasConHorario = computed(
    () => this.detalle()?.dias.filter((d) => d.franjas.length > 0).length ?? 0,
  );

  /** Perfil sin marcaciones (como «Acceso 24 horas»): sus horas son de acceso, no de trabajo. */
  protected readonly soloAcceso = computed(
    () =>
      !!this.detalle()?.dias.some((d) => d.franjas.length) &&
      !this.detalle()!.dias.some((d) => d.franjas.some((f) => f.marcaciones.length)),
  );

  protected readonly columnas = computed(() => {
    const d = this.detalle();
    return DIAS.map((x) => {
      const dia = d?.dias.find((y) => y.dia === x.dia);
      return { ...x, minutos: dia?.minutos ?? 0, ...this.dibujar(dia) };
    });
  });

  protected readonly textoDias = computed(() => {
    const ds = this.diasElegidos();
    if (ds.length === 0) return '';
    if (ds.length === 1) return (DIAS.find((x) => x.dia === ds[0])?.nombre ?? '').toLowerCase();
    if (ds.length === 7) return 'toda la semana';
    if (ds.length === 5 && [1, 2, 3, 4, 5].every((x) => ds.includes(x))) return 'lunes a viernes';
    return DIAS.filter((x) => ds.includes(x.dia))
      .map((x) => x.corto)
      .join(', ');
  });

  ngOnInit(): void {
    void this.cargar();
  }

  protected horasTexto(min: number): string {
    return horas(min);
  }

  /** Bloques y puntos de un día en la semana (0–24 h → 0–ALTO px). */
  private dibujar(dia: DiaPerfil | undefined): {
    bloques: Bloque[];
    puntos: Array<{ arriba: number; color: string; texto: string }>;
  } {
    const px = (h: string) => (minutos(h) * ALTO) / 1440;
    const bloques: Bloque[] = [];
    const puntos: Array<{ arriba: number; color: string; texto: string }> = [];
    for (const f of dia?.franjas ?? []) {
      const acceso = f.marcaciones.length === 0;
      bloques.push({
        arriba: px(f.inicio),
        alto: Math.max(4, px(f.fin) - px(f.inicio)),
        texto: `${acceso ? 'Acceso' : 'Trabajo'} ${f.inicio}–${f.fin}`,
        clase: acceso ? 'acceso' : 'trabajo',
      });
      for (const par of PARES) {
        const a = f.marcaciones.find((m) => m.codigo === par.inicio)?.hora;
        const b = f.marcaciones.find((m) => m.codigo === par.fin)?.hora;
        if (a && b && b > a) {
          bloques.push({
            arriba: px(a),
            alto: Math.max(3, px(b) - px(a)),
            texto: `${par.nombre} ${a}–${b}`,
            clase: 'descanso',
          });
        }
      }
      for (const m of f.marcaciones) {
        if (m.hora) puntos.push({ arriba: px(m.hora), color: m.color, texto: this.textoMarcacion(m) });
      }
    }
    return { bloques, puntos };
  }

  private textoMarcacion(m: MarcacionDia): string {
    const extra = m.toleranciaMin ? ` · alerta ${m.toleranciaMin} min` : '';
    return `${m.descripcion} ${m.hora}${extra}`;
  }

  protected async cargar(seleccion?: number): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.listar();
      this.perfiles.set(r.perfiles);
      this.tipos.set(r.tipos);
      this.id24Horas.set(r.id24Horas);
      const id = seleccion ?? this.elegido() ?? r.perfiles[0]?.id ?? null;
      this.ocupado.set(false);
      if (id && r.perfiles.some((p) => p.id === id)) await this.elegir(id);
      else {
        this.elegido.set(null);
        this.detalle.set(null);
      }
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected async elegir(id: number): Promise<void> {
    this.creando.set(false);
    this.elegido.set(id);
    this.ocupado.set(true);
    try {
      const d = await this.api.detalle(id);
      this.detalle.set(d);
      this.nombre = d.perfil.nombre;
      this.descripcion = d.perfil.descripcion;
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }

  protected nuevo(): void {
    this.editor.set(false);
    this.creando.set(true);
    this.nombre = '';
    this.descripcion = '';
  }

  protected cancelarNuevo(): void {
    this.creando.set(false);
    const d = this.detalle();
    this.nombre = d?.perfil.nombre ?? '';
    this.descripcion = d?.perfil.descripcion ?? '';
  }

  protected cambioPerfil(): boolean {
    const d = this.detalle();
    return (
      !!d &&
      (d.perfil.nombre !== this.nombre.trim() ||
        (d.perfil.descripcion ?? '') !== this.descripcion.trim())
    );
  }

  protected atajoGuardar(e: Event): void {
    e.preventDefault();
    if (this.ocupado()) return;
    if (this.editor()) void this.guardarDias();
    else if (this.creando() || this.cambioPerfil()) void this.guardarPerfil();
  }

  protected async guardarPerfil(): Promise<void> {
    const datos = { nombre: this.nombre.trim(), descripcion: this.descripcion.trim() };
    await this.ejecutar(async () => {
      if (this.creando()) {
        const r = await this.api.crear(datos);
        this.creando.set(false);
        this.avisar(r.mensaje);
        await this.cargar(r.id);
        this.editarDia(1);
      } else {
        const id = this.elegido();
        if (!id) return;
        this.avisar((await this.api.editar(id, datos)).mensaje);
        await this.cargar(id);
      }
    });
  }

  protected async eliminar(): Promise<void> {
    const d = this.detalle();
    if (!d) return;
    const ok = await confirmar(this.dialogo, {
      titulo: 'Eliminar perfil',
      mensaje: `¿Eliminar el perfil «${d.perfil.nombre}» con todo su horario?`,
      aceptar: 'Eliminar',
      peligro: true,
      icono: 'delete',
    });
    if (!ok) return;
    await this.ejecutar(async () => {
      this.avisar((await this.api.eliminar(d.perfil.id)).mensaje);
      this.elegido.set(null);
      await this.cargar();
    });
  }

  /** Abre el panel con la franja del día (o los valores sugeridos de cada tipo si no tiene). */
  protected editarDia(dia: number): void {
    const d = this.detalle();
    if (!d) return;
    const franja = d.dias.find((x) => x.dia === dia)?.franjas[0];
    const marc = new Map((franja?.marcaciones ?? []).map((m) => [m.idTipo, m]));
    this.hastaMedianoche = !!franja && franja.marcaciones.length === 0;
    this.desde = this.hastaMedianoche ? franja!.inicio : '00:00';
    const sinFranja = !franja;
    this.filas.set(
      this.tipos().map((tipo) => {
        const m = marc.get(tipo.id);
        const obligatoria = tipo.codigo === 'entrada' || tipo.codigo === 'salida';
        return {
          tipo,
          marcada: !!m || (sinFranja && obligatoria),
          hora: m?.hora ?? tipo.hora ?? (tipo.codigo === 'salida' ? '17:00' : '08:00'),
          alerta: m?.toleranciaMin ?? tipo.toleranciaMin ?? 0,
          tolerancia: m?.toleranciaMarcacionMin ?? tipo.toleranciaMarcacionMin ?? 0,
        };
      }),
    );
    this.diasElegidos.set([dia]);
    this.editor.set(true);
  }

  protected obligatorio(f: FilaTipo): boolean {
    return f.tipo.codigo === 'entrada' || f.tipo.codigo === 'salida';
  }

  protected alternarDia(dia: number): void {
    this.diasElegidos.update((ds) =>
      ds.includes(dia) ? ds.filter((x) => x !== dia) : [...ds, dia],
    );
  }

  protected async guardarDias(): Promise<void> {
    const id = this.elegido();
    if (!id) return;
    const dias = this.diasElegidos();
    await this.ejecutar(async () => {
      const r = await this.api.guardarDias(id, {
        dias,
        hastaMedianoche: this.hastaMedianoche,
        desde: this.desde,
        marcaciones: this.hastaMedianoche
          ? []
          : this.filas()
              .filter((f) => f.marcada || this.obligatorio(f))
              .map((f) => ({
                idTipo: f.tipo.id,
                hora: f.hora,
                toleranciaMin: Number(f.alerta),
                toleranciaMarcacionMin: Number(f.tolerancia),
              })),
      });
      this.avisar(r.mensaje);
      this.editor.set(false);
      await this.cargar(id);
    });
  }

  protected async quitarDias(): Promise<void> {
    const id = this.elegido();
    const dias = this.diasElegidos();
    if (!id || dias.length === 0) return;
    const ok = await confirmar(this.dialogo, {
      titulo: 'Dejar sin acceso',
      mensaje: `Los usuarios de este perfil no podrán entrar ${this.textoDias()} cuando el control por horario esté encendido.`,
      aceptar: 'Dejar sin acceso',
      peligro: true,
      icono: 'event_busy',
    });
    if (!ok) return;
    await this.ejecutar(async () => {
      this.avisar((await this.api.quitarDias(id, dias)).mensaje);
      this.editor.set(false);
      await this.cargar(id);
    });
  }

  private async ejecutar(fn: () => Promise<void>): Promise<void> {
    this.ocupado.set(true);
    try {
      await fn();
    } catch (e) {
      this.aviso.open(mensajeDeError(e), 'Cerrar', { duration: 8000 });
    } finally {
      this.ocupado.set(false);
    }
  }

  private avisar(texto: string): void {
    this.aviso.open(texto, undefined, { duration: 4000 });
  }
}
