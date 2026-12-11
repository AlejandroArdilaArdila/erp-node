import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { Atajo } from '../../nucleo/atajos/atajo';
import { mensajeDeError } from '../../nucleo/sesion.service';
import { HorariosUsuarioApi, type MiHorario as Datos, textoEstado } from './horarios-usuario-api';
import { SemanaHorario, textoHoras } from './semana-horario';

const minutos = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));

/**
 * «Mi horario» (reemplaza custom/integrosac/my_schedule.php): cada usuario ve su semana de
 * acceso, si está dentro de ella ahora y hasta cuándo, o cuándo vuelve a tener acceso.
 *
 * Atajos: R recargar.
 */
@Component({
  selector: 'erp-mi-horario',
  imports: [Atajo, MatButtonModule, MatIconModule, SemanaHorario],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>event_available</mat-icon> Mi horario</h1>
      <button mat-stroked-button type="button" erpAtajo="R" [disabled]="ocupado()" (click)="cargar()">
        <mat-icon>refresh</mat-icon> Recargar
      </button>
    </header>

    @if (error(); as e) {
      <div class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</div>
    }

    @if (datos(); as d) {
      @if (!d.instalado) {
        <p class="vacio"><mat-icon>info</mat-icon> El control de acceso no está instalado: entras sin restricción de horario.</p>
      } @else {
        <div class="tarjetas">
          <section class="tarjeta principal" [class]="'tarjeta principal ' + claseEstado()">
            <mat-icon>{{ icono() }}</mat-icon>
            <div>
              <strong>{{ titulo() }}</strong>
              <span>{{ detalleEstado() }}</span>
            </div>
          </section>
          <section class="tarjeta">
            <strong>{{ textoHoras(minutosSemana()) }}</strong>
            <span>de acceso a la semana</span>
          </section>
          <section class="tarjeta">
            <strong>{{ d.modo === 'perfil' ? d.perfil : d.modo === 'propio' ? 'Propio' : '—' }}</strong>
            <span>{{ d.modo === 'perfil' ? 'perfil de horario' : 'horario' }}</span>
          </section>
          <section class="tarjeta">
            <strong>{{ d.controlActivo ? 'Encendido' : 'Apagado' }}</strong>
            <span>control por horario</span>
          </section>
        </div>
        @if (d.modo === 'perfil' || d.modo === 'propio') {
          <erp-semana-horario [dias]="d.semana" />
        }
      }
    }
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.9rem;
      padding: 1rem;
      height: 100%;
      box-sizing: border-box;
      overflow: auto;
    }
    .cabecera {
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .cabecera h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      font-size: 1.35rem;
    }
    .error,
    .vacio {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.6rem 0.8rem;
    }
    .error {
      background: var(--mat-sys-error-container);
      color: var(--mat-sys-on-error-container);
    }
    .tarjetas {
      display: grid;
      grid-template-columns: 2fr 1fr 1fr 1fr;
      gap: 0.6rem;
    }
    .tarjeta {
      display: flex;
      flex-direction: column;
      justify-content: center;
      padding: 0.7rem 0.9rem;
      border: 1px solid var(--mat-sys-outline-variant);
      border-left: 4px solid #185fa5;
      background: var(--mat-sys-surface);
    }
    .tarjeta strong {
      font-size: 1.2rem;
    }
    .tarjeta span {
      font-size: 0.82rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .principal {
      flex-direction: row;
      align-items: center;
      gap: 0.8rem;
    }
    .principal div {
      display: flex;
      flex-direction: column;
    }
    .principal mat-icon {
      font-size: 2.2rem;
      width: 2.2rem;
      height: 2.2rem;
    }
    .principal.dentro {
      border-left-color: #2e7d32;
      background: color-mix(in srgb, #2e7d32 8%, var(--mat-sys-surface));
    }
    .principal.dentro mat-icon {
      color: #2e7d32;
    }
    .principal.fuera {
      border-left-color: #f57f17;
      background: color-mix(in srgb, #f57f17 8%, var(--mat-sys-surface));
    }
    .principal.fuera mat-icon {
      color: #f57f17;
    }
    .principal.libre {
      border-left-color: #6a1b9a;
    }
    @media (max-width: 900px) {
      .tarjetas {
        grid-template-columns: 1fr 1fr;
      }
    }
  `,
})
export class MiHorario implements OnInit {
  private readonly api = inject(HorariosUsuarioApi);
  protected readonly datos = signal<Datos | null>(null);
  protected readonly ocupado = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly textoHoras = textoHoras;

  protected readonly minutosSemana = computed(
    () =>
      this.datos()?.semana.reduce(
        (a, d) => a + d.franjas.reduce((b, f) => b + minutos(f.fin) - minutos(f.inicio), 0),
        0,
      ) ?? 0,
  );

  protected readonly claseEstado = computed(() => {
    const d = this.datos();
    if (!d || !d.ahora || !d.controlActivo) return 'libre';
    return d.ahora.dentro ? 'dentro' : 'fuera';
  });

  protected readonly icono = computed(() =>
    ({ libre: 'lock_open', dentro: 'schedule', fuera: 'schedule_send' })[this.claseEstado()],
  );

  protected readonly titulo = computed(() => {
    const d = this.datos();
    if (!d) return '';
    if (d.modo === 'admin') return 'Sin restricción de horario';
    if (!d.controlActivo) return 'Sin restricción por ahora';
    if (d.modo === 'sin') return 'No tienes horario asignado';
    if (d.modo === 'inactivo') return 'Tu horario está apagado';
    return d.ahora?.dentro ? 'Estás dentro de tu horario' : 'Estás fuera de tu horario';
  });

  protected readonly detalleEstado = computed(() => {
    const d = this.datos();
    if (!d) return '';
    if (d.modo === 'admin') return 'Como administrador puedes entrar a cualquier hora.';
    if (!d.controlActivo) {
      return d.ahora
        ? `El control por horario está apagado. ${textoEstado(d.ahora)}.`
        : 'El control por horario está apagado: entras a cualquier hora.';
    }
    if (d.modo === 'sin') return 'Pide al administrador que te asigne uno.';
    if (d.modo === 'inactivo') return 'No se te aplica hasta que el administrador lo encienda.';
    // El título ya dice si está dentro o fuera: aquí solo hasta cuándo o cuándo vuelve.
    return (
      textoEstado(d.ahora)
        .replace('Dentro del horario hasta', 'Hasta')
        .replace('Fuera de horario · próximo', 'Próximo')
        .replace('Fuera de horario: no', 'No') + '.'
    );
  });

  ngOnInit(): void {
    void this.cargar();
  }

  protected async cargar(): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    try {
      this.datos.set(await this.api.miHorario());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    } finally {
      this.ocupado.set(false);
    }
  }
}
