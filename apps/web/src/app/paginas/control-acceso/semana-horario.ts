import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { MatTooltipModule } from '@angular/material/tooltip';

/** Marcación esperada dentro de una franja (solo en perfiles). */
export interface MarcacionVista {
  codigo: string;
  descripcion: string;
  color: string;
  hora: string | null;
  toleranciaMin?: number | null;
}

export interface DiaVista {
  /** 0 = domingo … 6 = sábado. */
  dia: number;
  franjas: Array<{ inicio: string; fin: string; marcaciones?: MarcacionVista[] }>;
  /** Minutos de trabajo; si falta se cuentan de las franjas. */
  minutos?: number;
}

/** Lunes primero; 0 = domingo como lo guarda el ERP. */
export const DIAS_VISTA = [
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
const HORAS_GUIA = [0, 3, 6, 9, 12, 15, 18, 21, 24];

interface Bloque {
  arriba: number;
  alto: number;
  texto: string;
  clase: 'trabajo' | 'descanso' | 'acceso';
}

const minutosDe = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));

/** '8 h 15 min' a partir de minutos. */
export function textoHoras(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/**
 * Semana de acceso (lunes a domingo, de 0 a 24 h): franjas de trabajo en azul, almuerzo y break
 * en naranja, «solo acceso» rayado, marcaciones esperadas como puntos y una línea en la hora
 * actual de hoy. Con `editable`, cada día es un botón (`elegir`).
 */
@Component({
  selector: 'erp-semana-horario',
  imports: [MatTooltipModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="semana" aria-label="Semana" [style.--alto.px]="alto()">
      <div class="regla">
        @for (h of horasGuia; track h) {
          <span [style.top.px]="(h * 60 * alto()) / 1440">{{ h }}:00</span>
        }
      </div>
      @for (c of columnas(); track c.dia) {
        <button
          type="button"
          class="dia"
          [class.hoy]="c.dia === hoy"
          [class.fija]="!editable()"
          [disabled]="!editable()"
          [attr.aria-label]="'Horario del ' + c.nombre"
          (click)="elegir.emit(c.dia)"
        >
          <span class="titulo-dia">
            <strong>{{ c.corto }}</strong>
            <small>{{ c.minutos ? horas(c.minutos) : 'Sin acceso' }}</small>
          </span>
          <span class="carril" [class.sin]="c.bloques.length === 0">
            @for (h of horasGuia; track h) {
              <i class="guia" [style.top.px]="(h * 60 * alto()) / 1440"></i>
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
            @if (c.dia === hoy) {
              <i class="ahora" [style.top.px]="lineaAhora()" matTooltip="Ahora"></i>
            }
          </span>
        </button>
      }
    </section>
    <p class="leyenda">
      <span><i class="muestra trabajo"></i> {{ conMarcaciones() ? 'Trabajo' : 'Con acceso' }}</span>
      @if (conMarcaciones()) {
        <span><i class="muestra descanso"></i> Almuerzo y break</span>
        <span><i class="muestra acceso"></i> Solo acceso</span>
        <span><i class="muestra punto-muestra"></i> Marcación esperada</span>
      }
      <span><i class="muestra linea-ahora"></i> Ahora</span>
      @if (editable()) {
        <span class="pista">Clic en un día para cambiar su horario.</span>
      }
    </p>
  `,
  styles: `
    :host {
      display: flex;
      flex-direction: column;
      gap: 0.5rem;
    }
    .semana {
      display: grid;
      grid-template-columns: 3rem repeat(7, 1fr);
      gap: 0.35rem;
      align-items: end;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface);
      padding: 0.9rem 1rem;
    }
    .regla {
      position: relative;
      height: var(--alto);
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
    .dia.fija {
      cursor: default;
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
      height: var(--alto);
      background: var(--mat-sys-surface-container-lowest);
      border: 1px solid var(--mat-sys-outline-variant);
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
    .dia:not(.fija):hover .carril,
    .dia:not(.fija):focus-visible .carril {
      outline: 2px solid #185fa5;
      outline-offset: -1px;
    }
    .guia {
      position: absolute;
      left: 0;
      right: 0;
      border-top: 1px dashed var(--mat-sys-outline-variant);
    }
    .ahora {
      position: absolute;
      left: -3px;
      right: -3px;
      border-top: 2px solid #c62828;
      z-index: 2;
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
      background: repeating-linear-gradient(45deg, #5c8fc6, #5c8fc6 8px, #4f82b9 8px, #4f82b9 16px);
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
    .muestra.linea-ahora {
      height: 0;
      border-top: 2px solid #c62828;
    }
    .pista {
      margin-left: auto;
    }
  `,
})
export class SemanaHorario {
  readonly dias = input.required<DiaVista[]>();
  readonly editable = input(false);
  /** Altura en píxeles de las 24 horas. */
  readonly alto = input(480);
  readonly elegir = output<number>();

  protected readonly horasGuia = HORAS_GUIA;
  protected readonly hoy = new Date().getDay();
  private readonly reloj = signal(new Date());

  protected readonly lineaAhora = computed(() => {
    const d = this.reloj();
    return ((d.getHours() * 60 + d.getMinutes()) * this.alto()) / 1440;
  });

  protected readonly conMarcaciones = computed(() =>
    this.dias().some((d) => d.franjas.some((f) => (f.marcaciones ?? []).length > 0)),
  );

  protected readonly columnas = computed(() =>
    DIAS_VISTA.map((x) => {
      const dia = this.dias().find((y) => y.dia === x.dia);
      const minutos =
        dia?.minutos ??
        (dia?.franjas ?? []).reduce((a, f) => a + minutosDe(f.fin) - minutosDe(f.inicio), 0);
      return { ...x, minutos, ...this.dibujar(dia) };
    }),
  );

  constructor() {
    const t = setInterval(() => this.reloj.set(new Date()), 60_000);
    inject(DestroyRef).onDestroy(() => clearInterval(t));
  }

  protected horas(min: number): string {
    return textoHoras(min);
  }

  /** Bloques y puntos de un día (0–24 h → 0–alto px). */
  private dibujar(dia: DiaVista | undefined): {
    bloques: Bloque[];
    puntos: Array<{ arriba: number; color: string; texto: string }>;
  } {
    const alto = this.alto();
    const px = (h: string) => (minutosDe(h) * alto) / 1440;
    const bloques: Bloque[] = [];
    const puntos: Array<{ arriba: number; color: string; texto: string }> = [];
    const hayMarcaciones = this.conMarcaciones();
    for (const f of dia?.franjas ?? []) {
      const marcaciones = f.marcaciones ?? [];
      // En perfiles, una franja sin marcaciones es «solo acceso»; en horarios propios (que
      // nunca tienen marcaciones) se pinta como acceso normal.
      const acceso = hayMarcaciones && marcaciones.length === 0;
      bloques.push({
        arriba: px(f.inicio),
        alto: Math.max(4, px(f.fin) - px(f.inicio)),
        texto: `${acceso ? 'Acceso' : hayMarcaciones ? 'Trabajo' : ''} ${f.inicio}–${f.fin}`.trim(),
        clase: acceso ? 'acceso' : 'trabajo',
      });
      for (const par of PARES) {
        const a = marcaciones.find((m) => m.codigo === par.inicio)?.hora;
        const b = marcaciones.find((m) => m.codigo === par.fin)?.hora;
        if (a && b && b > a) {
          bloques.push({
            arriba: px(a),
            alto: Math.max(3, px(b) - px(a)),
            texto: `${par.nombre} ${a}–${b}`,
            clase: 'descanso',
          });
        }
      }
      for (const m of marcaciones) {
        if (m.hora) {
          const extra = m.toleranciaMin ? ` · alerta ${m.toleranciaMin} min` : '';
          puntos.push({ arriba: px(m.hora), color: m.color, texto: `${m.descripcion} ${m.hora}${extra}` });
        }
      }
    }
    return { bloques, puntos };
  }
}
