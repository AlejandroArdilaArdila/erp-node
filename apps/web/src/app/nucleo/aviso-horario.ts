import { HttpClient } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  type OnInit,
  signal,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { SesionService } from './sesion.service';

type RevisionHorario =
  | {
      cerrada: false;
      vence: string | null;
      porHorario: boolean;
      avisoMinutos: number;
      ahora: string;
    }
  | { cerrada: true; mensaje: string };

/** Cada cuánto se revisa la sesión contra el horario (check_session.php revisaba cada 45 s). */
const CADA_MS = 45_000;
const MENSAJE_FIN = 'Terminó tu horario de acceso. Podrás entrar de nuevo en tu próxima franja.';
const MENSAJE_VENCIDA = 'Tu sesión venció. Vuelve a ingresar.';

/** Mensaje que la pantalla de ingreso muestra al llegar (por `history.state`). */
export const CLAVE_MENSAJE_CIERRE = 'mensajeCierre';

/**
 * Aviso del control por horario (reemplaza el widget de integrosac): revisa la sesión cada 45 s;
 * los últimos minutos antes de que termine el horario muestra una cuenta regresiva, y al llegar
 * a cero (o si el administrador cambió el horario) cierra la sesión y lleva al ingreso con el
 * motivo. Sin control por horario avisa igual antes del vencimiento normal de la sesión.
 */
@Component({
  selector: 'erp-aviso-horario',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (visible()) {
      <div class="aviso" [class.urgente]="urgente()" role="status" aria-live="polite">
        <mat-icon>{{ urgente() ? 'alarm' : 'schedule' }}</mat-icon>
        <span>
          {{ porHorario() ? 'Tu horario de acceso termina' : 'Tu sesión vence' }} en
          <strong>{{ cuenta() }}</strong>. Guarda lo que estés haciendo: la sesión se cerrará.
        </span>
      </div>
    }
  `,
  styles: `
    .aviso {
      position: fixed;
      right: 1rem;
      bottom: 1rem;
      z-index: 1100;
      display: flex;
      align-items: center;
      gap: 0.6rem;
      max-width: 26rem;
      padding: 0.75rem 1rem;
      border-left: 5px solid #f57f17;
      background: #fff8e1;
      color: #4e3500;
      box-shadow: 0 4px 16px rgb(0 0 0 / 0.18);
      font-size: 0.9rem;
    }
    .aviso.urgente {
      border-left-color: #c62828;
      background: #ffebee;
      color: #5f1010;
    }
    mat-icon {
      flex: none;
    }
    strong {
      font-variant-numeric: tabular-nums;
      font-size: 1.05rem;
    }
  `,
})
export class AvisoHorario implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly router = inject(Router);
  private readonly sesion = inject(SesionService);
  private readonly destroy = inject(DestroyRef);

  private readonly vence = signal<number | null>(null);
  protected readonly porHorario = signal(false);
  private readonly avisoMs = signal(10 * 60_000);
  private readonly ahora = signal(Date.now());
  /** Diferencia entre el reloj del servidor y el del equipo, para que la cuenta no dependa de él. */
  private desfase = 0;
  private cerrando = false;

  private readonly restante = computed(() => {
    const v = this.vence();
    return v === null ? null : v - this.ahora();
  });
  protected readonly visible = computed(() => {
    const r = this.restante();
    return r !== null && r > 0 && r <= this.avisoMs();
  });
  protected readonly urgente = computed(() => (this.restante() ?? Infinity) <= 60_000);
  protected readonly cuenta = computed(() => {
    const s = Math.max(0, Math.ceil((this.restante() ?? 0) / 1000));
    const m = Math.floor(s / 60);
    return m > 0 ? `${m}:${String(s % 60).padStart(2, '0')} min` : `${s} s`;
  });

  ngOnInit(): void {
    void this.revisar();
    const revision = setInterval(() => void this.revisar(), CADA_MS);
    const reloj = setInterval(() => {
      this.ahora.set(Date.now() + this.desfase);
      const r = this.restante();
      if (r !== null && r <= 0) void this.cerrar(this.porHorario() ? MENSAJE_FIN : MENSAJE_VENCIDA);
    }, 1000);
    const alVolver = () => {
      if (document.visibilityState === 'visible') void this.revisar();
    };
    document.addEventListener('visibilitychange', alVolver);
    this.destroy.onDestroy(() => {
      clearInterval(revision);
      clearInterval(reloj);
      document.removeEventListener('visibilitychange', alVolver);
    });
  }

  private async revisar(): Promise<void> {
    if (this.cerrando) return;
    try {
      const r = await firstValueFrom(this.http.get<RevisionHorario>('/api/web/sesion/horario'));
      if (r.cerrada) {
        await this.cerrar(r.mensaje);
        return;
      }
      this.desfase = new Date(r.ahora).getTime() - Date.now();
      this.ahora.set(Date.now() + this.desfase);
      this.avisoMs.set(r.avisoMinutos * 60_000);
      // También avisa antes del vencimiento normal de la sesión (o si le apagaron el horario
      // después de entrar: la sesión ya estaba acortada al fin de la franja).
      this.porHorario.set(r.porHorario);
      this.vence.set(r.vence ? new Date(r.vence).getTime() : null);
    } catch {
      // Sin red o 401 (lo atiende el interceptor): se intenta en la próxima revisión.
    }
  }

  private async cerrar(mensaje: string): Promise<void> {
    if (this.cerrando) return;
    this.cerrando = true;
    this.vence.set(null);
    this.sesion.olvidar();
    await this.router.navigate(['/login'], { state: { [CLAVE_MENSAJE_CIERRE]: mensaje } });
  }
}
