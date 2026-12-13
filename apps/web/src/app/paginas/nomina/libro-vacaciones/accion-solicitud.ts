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
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatRadioModule } from '@angular/material/radio';
import { mensajeDeError } from '../../../nucleo/sesion.service';
import {
  type AccionLibro,
  type CalculoLibro,
  fechaCorta,
  LibroVacacionesApi,
  type PasoSolicitud,
  type SolicitudVacaciones,
  TEXTO_PASO,
} from './libro-vacaciones-api';

/** Lo que se abre en el panel de una solicitud: una acción o su historial. */
export type ModoSolicitud = AccionLibro | 'historial';

export interface BotonSolicitud {
  modo: ModoSolicitud;
  icono: string;
  texto: string;
}

const B: Record<ModoSolicitud, BotonSolicitud> = {
  proponer: { modo: 'proponer', icono: 'edit_calendar', texto: 'Cambiar fechas' },
  aceptar: { modo: 'aceptar', icono: 'thumb_up', texto: 'Aceptar la fecha sugerida' },
  cancelar: { modo: 'cancelar', icono: 'cancel', texto: 'Cancelar la solicitud' },
  aprobar: { modo: 'aprobar', icono: 'check_circle', texto: 'Aprobar' },
  sugerir: { modo: 'sugerir', icono: 'event_repeat', texto: 'Sugerir otra fecha' },
  rechazar: { modo: 'rechazar', icono: 'block', texto: 'Rechazar' },
  historial: { modo: 'historial', icono: 'history', texto: 'Historial' },
};

/**
 * Botones de una solicitud (como libro_vacaciones.js y vacaciones_perfil.js): el empleado cambia
 * sus fechas, acepta la sugerida o cancela; quien aprueba aprueba, sugiere otra fecha (o cambia la
 * sugerencia) y rechaza. Una liquidada, rechazada o cancelada solo tiene historial.
 */
export function botonesSolicitud(
  s: SolicitudVacaciones,
  propia: boolean,
  puedeAprobar: boolean,
): BotonSolicitud[] {
  const out: BotonSolicitud[] = [];
  if (puedeAprobar) {
    if (s.estado === 'pendiente' || s.estado === 'sugerida') out.push(B.aprobar);
    if (s.estado === 'pendiente' || s.estado === 'sugerida' || s.estado === 'aprobada') {
      out.push(
        s.estado === 'sugerida' ? { ...B.sugerir, texto: 'Cambiar la sugerencia' } : B.sugerir,
        B.rechazar,
      );
    }
  }
  if (propia) {
    if (s.estado === 'sugerida') out.push(B.aceptar, { ...B.proponer, texto: 'Proponer otra fecha' });
    if (s.estado === 'pendiente') out.push(B.proponer);
  }
  if ((propia || puedeAprobar) && ['pendiente', 'sugerida', 'aprobada'].includes(s.estado)) {
    out.push(B.cancelar);
  }
  out.push(B.historial);
  return out;
}

const hoy = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * Panel de una solicitud: la acción elegida (con fechas y cálculo en vivo para cambiar o sugerir,
 * motivo obligatorio para rechazar) o su historial. Lo usan Mis vacaciones, la pestaña
 * Vacaciones del perfil y la bandeja de aprobación.
 */
@Component({
  selector: 'erp-accion-solicitud',
  imports: [
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressBarModule,
    MatRadioModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let s = solicitud();
    <div class="formulario">
      <p class="resumen">
        <strong>{{ s.ref }}</strong> · {{ s.estado_label }}<br />
        Pidió del {{ fecha(s.fecha_inicio) }} al {{ fecha(s.fecha_fin) }} ({{ s.dias }} días),
        regresa el {{ fecha(s.fecha_regreso) }}.
        @if (s.estado === 'sugerida' && s.sugerida_inicio) {
          <br />Sugerida: del {{ fecha(s.sugerida_inicio) }} al {{ fecha(s.sugerida_fin) }}
          ({{ s.sugerida_dias }} días).
        }
        @if (s.comentario) {
          <br /><em>«{{ s.comentario }}»</em>
        }
      </p>

      @if (modo() === 'historial') {
        @if (pasos(); as ps) {
          <ol class="pasos">
            @for (p of ps; track $index) {
              <li>
                <span class="cuando">{{ fecha(p.fecha) }} {{ p.fecha.slice(11, 16) }}</span>
                <strong>{{ p.usuario || '—' }}</strong>: {{ textoPaso(p.accion) }}
                @if (p.fecha_inicio) {
                  (desde {{ fecha(p.fecha_inicio) }}{{ p.dias ? ', ' + p.dias + ' días' : '' }})
                }
                @if (p.comentario) {
                  <em>«{{ p.comentario }}»</em>
                }
              </li>
            } @empty {
              <li>Sin pasos registrados.</li>
            }
          </ol>
        }
      } @else {
        @if (modo() === 'aprobar' && s.estado === 'sugerida') {
          <mat-radio-group class="opciones" [(ngModel)]="aprobarSugerida" name="cuales">
            <mat-radio-button [value]="false">
              Las fechas que pidió el empleado (se descarta la sugerencia)
            </mat-radio-button>
            <mat-radio-button [value]="true">
              Las fechas sugeridas (el empleado las aceptó por fuera)
            </mat-radio-button>
          </mat-radio-group>
        }
        @if (conFechas()) {
          <mat-form-field>
            <mat-label>{{ modo() === 'sugerir' ? 'Inicio sugerido' : 'Inicio' }}</mat-label>
            <input
              matInput
              type="date"
              name="inicio"
              [min]="minimo()"
              [(ngModel)]="inicio"
              (ngModelChange)="calcular()"
            />
          </mat-form-field>
          <mat-form-field>
            <mat-label>Días hábiles</mat-label>
            <input
              matInput
              type="number"
              min="1"
              max="120"
              name="dias"
              [(ngModel)]="dias"
              (ngModelChange)="calcular()"
            />
          </mat-form-field>
          @if (calculo(); as c) {
            <p class="ayuda">
              Último día: <strong>{{ fecha(c.fin) }}</strong> · regresa el
              <strong>{{ fecha(c.regreso) }}</strong>
            </p>
            @for (a of c.avisos; track $index) {
              <p class="aviso" role="status"><mat-icon>warning</mat-icon> {{ a }}</p>
            }
          }
        }
        @if (modo() !== 'aceptar') {
          <mat-form-field>
            <mat-label>{{ modo() === 'rechazar' ? 'Motivo del rechazo' : 'Comentario (opcional)' }}</mat-label>
            <textarea matInput rows="3" name="comentario" [(ngModel)]="comentario"></textarea>
          </mat-form-field>
        }
        @if (error(); as e) {
          <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
        }
        <div class="acciones">
          <button
            mat-flat-button
            type="button"
            [disabled]="ocupado() || !listo()"
            (click)="confirmar()"
          >
            <mat-icon>{{ icono() }}</mat-icon> {{ textoConfirmar() }}
          </button>
        </div>
      }
      @if (ocupado()) {
        <mat-progress-bar mode="indeterminate" />
      }
    </div>
  `,
  styles: `
    .formulario {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
    }
    .resumen {
      margin: 0;
      line-height: 1.5;
    }
    .opciones {
      display: flex;
      flex-direction: column;
      gap: 0.25rem;
    }
    .pasos {
      margin: 0;
      padding-left: 1.25rem;
      display: flex;
      flex-direction: column;
      gap: 0.4rem;
    }
    .cuando {
      color: var(--mat-sys-on-surface-variant);
      margin-right: 0.35rem;
    }
    .ayuda {
      margin: 0;
      color: var(--mat-sys-on-surface-variant);
    }
    .aviso,
    .error {
      display: flex;
      align-items: center;
      gap: 0.35rem;
      margin: 0;
    }
    .aviso {
      color: var(--mat-sys-tertiary);
    }
    .error {
      color: var(--mat-sys-error);
    }
    .acciones {
      display: flex;
      justify-content: flex-end;
    }
  `,
})
export class AccionSolicitud implements OnInit {
  private readonly api = inject(LibroVacacionesApi);

  readonly solicitud = input.required<SolicitudVacaciones>();
  readonly modo = input.required<ModoSolicitud>();
  /** Con permiso de aprobar se puede pedir con inicio anterior a hoy (registrar por otro). */
  readonly puedeAprobar = input(false);
  /** Hecho: avisos que dejó el servidor (saldo, compañeros del centro de costo). */
  readonly hecho = output<string[]>();

  protected readonly fecha = fechaCorta;
  protected readonly textoPaso = (a: string) => TEXTO_PASO[a] ?? a;
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly calculo = signal<CalculoLibro | null>(null);
  protected readonly pasos = signal<PasoSolicitud[] | null>(null);
  protected inicio = '';
  protected dias = 1;
  protected comentario = '';
  protected aprobarSugerida = false;
  private turno = 0;

  protected readonly conFechas = computed(
    () => this.modo() === 'proponer' || this.modo() === 'sugerir',
  );
  /** La fecha sugerida nunca es pasada; el empleado tampoco pide con inicio pasado. */
  protected readonly minimo = computed(() =>
    this.modo() === 'sugerir' || !this.puedeAprobar() ? hoy() : null,
  );
  protected readonly icono = computed(() => B[this.modo()].icono);
  protected readonly textoConfirmar = computed(() => B[this.modo()].texto);

  async ngOnInit(): Promise<void> {
    const s = this.solicitud();
    const sugerida = s.estado === 'sugerida' && s.sugerida_inicio;
    this.inicio = (sugerida ? s.sugerida_inicio : s.fecha_inicio) ?? '';
    this.dias = (sugerida ? s.sugerida_dias : s.dias) ?? s.dias;
    if (this.modo() === 'historial') {
      this.ocupado.set(true);
      try {
        this.pasos.set(await this.api.historial(s.id));
      } catch (e) {
        this.error.set(mensajeDeError(e));
      } finally {
        this.ocupado.set(false);
      }
    } else if (this.conFechas()) {
      await this.calcular();
    }
  }

  protected listo(): boolean {
    if (this.modo() === 'rechazar') return this.comentario.trim() !== '';
    if (this.conFechas()) return this.inicio !== '' && this.dias > 0 && this.calculo() !== null;
    return true;
  }

  /** Último día, regreso y avisos de las fechas digitadas (el último pedido gana). */
  protected async calcular(): Promise<void> {
    const turno = ++this.turno;
    this.calculo.set(null);
    this.error.set(null);
    if (!this.inicio || !(this.dias > 0)) return;
    try {
      const c = await this.api.calcular({
        inicio: this.inicio,
        dias: Number(this.dias),
        excluir: this.solicitud().id,
      });
      if (turno === this.turno) this.calculo.set(c);
    } catch (e) {
      if (turno === this.turno) this.error.set(mensajeDeError(e));
    }
  }

  protected async confirmar(): Promise<void> {
    const s = this.solicitud();
    const modo = this.modo();
    if (modo === 'historial') return;
    // Aprobar con fecha sugerida: las sugeridas se aprueban con "aceptar" (ERP clásico ccb7658).
    const accion: AccionLibro = modo === 'aprobar' && this.aprobarSugerida ? 'aceptar' : modo;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const r = await this.api.accion(accion, {
        id: s.id,
        comentario: this.comentario.trim(),
        ...(this.conFechas() ? { inicio: this.inicio, dias: Number(this.dias) } : {}),
      });
      this.hecho.emit(r.avisos ?? []);
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
