import { ClicDoble } from '../../nucleo/clic-doble';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute, Router } from '@angular/router';
import { map } from 'rxjs';
import { confirmar } from '../../nucleo/confirmacion';
import { PanelLateral } from '../../nucleo/panel-lateral';
import { mensajeDeError, SesionService } from '../../nucleo/sesion.service';
import { FichaGrupoComponente } from './ficha-grupo';
import { type FichaGrupo, type GrupoFila, GruposApi } from './grupos-api';

/**
 * Grupos de usuarios (reemplaza user/group/list.php de Dolibarr). Pocos registros: tarjetas con
 * miembros y permisos; la ficha se abre en el panel lateral (?ficha=7 o ?ficha=nuevo).
 */
@Component({
  selector: 'erp-listado-grupos',
  imports: [
    ClicDoble,
    MatButtonModule,
    MatIconModule,
    MatTooltipModule,
    PanelLateral,
    FichaGrupoComponente,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="cabecera">
      <h1><mat-icon>groups</mat-icon> Grupos de usuarios</h1>
      <span class="total">{{ grupos().length }}</span>
      <span class="espacio"></span>
      @if (puedeCrear()) {
        <button mat-flat-button (click)="abrir('nuevo')">
          <mat-icon>group_add</mat-icon> Nuevo grupo
        </button>
      }
    </header>
    <p class="sub">
      Los permisos de un grupo se suman a los de cada miembro. Úselos para dar el mismo acceso a
      varios usuarios (por ejemplo, Cajeros o Supervisores) sin marcarlos uno por uno.
    </p>
    @if (error(); as e) {
      <p class="error" role="alert"><mat-icon>error</mat-icon> {{ e }}</p>
    }
    <section class="tarjetas">
      @for (g of grupos(); track g.id) {
        <button class="tarjeta" [urlDobleClic]="'/v/grupos/' + g.id" (clicSimple)="abrir(g.id)">
          <mat-icon class="icono">groups</mat-icon>
          <span class="nombre">{{ g.nombre }}</span>
          <span class="datos">
            <span
              ><mat-icon>person</mat-icon> {{ g.miembros }}
              {{ g.miembros === 1 ? 'miembro' : 'miembros' }}</span
            >
            <span><mat-icon>key</mat-icon> {{ g.permisos }} permisos</span>
          </span>
          @if (g.nota) {
            <span class="nota">{{ g.nota }}</span>
          }
        </button>
      } @empty {
        <p class="sub">Todavía no hay grupos.</p>
      }
    </section>

    @if (ficha(); as f) {
      <erp-panel-lateral
        [titulo]="titulo()"
        subtitulo="Grupo"
        [urlVentana]="f === 'nuevo' ? null : '/v/grupos/' + f"
        (cerrar)="cerrar()"
      >
        <erp-ficha-grupo [id]="f" (guardado)="guardado($event)" (eliminado)="eliminado($event)" />
      </erp-panel-lateral>
    }
  `,
  styles: `
    .cabecera {
      display: flex;
      align-items: center;
      gap: 1rem;
      flex-wrap: wrap;
    }
    h1 {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      margin: 0;
      font-size: 1.5rem;
    }
    h1 mat-icon {
      color: var(--mat-sys-primary);
    }
    .total,
    .sub {
      color: var(--mat-sys-on-surface-variant);
    }
    .espacio {
      flex: 1;
    }
    .error {
      display: flex;
      gap: 0.5rem;
      align-items: center;
      color: var(--mat-sys-error);
    }
    .tarjetas {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr));
      gap: 1rem;
    }
    .tarjeta {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 0.5rem;
      padding: 1rem;
      text-align: left;
      font: inherit;
      color: var(--mat-sys-on-surface);
      cursor: pointer;
      border-radius: 0;
      border: 1px solid var(--mat-sys-outline-variant);
      background: var(--mat-sys-surface);
    }
    .tarjeta:hover {
      border-color: var(--mat-sys-primary);
    }
    .tarjeta:focus-visible {
      outline: 2px solid var(--mat-sys-primary);
      outline-offset: 2px;
    }
    .icono {
      color: var(--mat-sys-primary);
    }
    .nombre {
      font: var(--mat-sys-title-medium);
    }
    .datos {
      display: flex;
      gap: 1rem;
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
    }
    .datos span {
      display: inline-flex;
      align-items: center;
      gap: 0.25rem;
    }
    .datos mat-icon {
      font-size: 1rem;
      width: 1rem;
      height: 1rem;
    }
    .nota {
      font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant);
      overflow: hidden;
      text-overflow: ellipsis;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
    }
  `,
})
export class ListadoGrupos implements OnInit {
  private readonly api = inject(GruposApi);
  private readonly sesion = inject(SesionService);
  private readonly router = inject(Router);
  private readonly ruta = inject(ActivatedRoute);
  private readonly dialogo = inject(MatDialog);

  protected readonly grupos = signal<GrupoFila[]>([]);
  protected readonly error = signal<string | null>(null);
  protected readonly puedeCrear = computed(() => this.sesion.tiene('user.user.creer'));
  private readonly fichaComp = viewChild(FichaGrupoComponente);

  protected readonly ficha = toSignal(
    this.ruta.queryParamMap.pipe(
      map((p): number | 'nuevo' | null => {
        const v = p.get('ficha');
        if (v === 'nuevo') return 'nuevo';
        const n = Number(v);
        return v && Number.isInteger(n) && n > 0 ? n : null;
      }),
    ),
    { initialValue: null },
  );
  protected readonly titulo = computed(() => {
    const f = this.ficha();
    if (f === 'nuevo') return 'Nuevo grupo';
    return this.grupos().find((g) => g.id === f)?.nombre ?? 'Grupo';
  });

  ngOnInit(): void {
    void this.cargar();
  }

  private async cargar(): Promise<void> {
    try {
      this.grupos.set(await this.api.listar());
    } catch (e) {
      this.error.set(mensajeDeError(e));
    }
  }

  protected abrir(id: number | 'nuevo'): void {
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: id } });
  }

  protected async cerrar(): Promise<void> {
    if (this.fichaComp()?.sucio()) {
      const ok = await confirmar(this.dialogo, {
        titulo: 'Cambios sin guardar',
        mensaje: 'Si cierra la ficha se perderán los cambios.',
        aceptar: 'Cerrar sin guardar',
        cancelar: 'Seguir editando',
      });
      if (!ok) return;
    }
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: null } });
  }

  protected guardado(g: FichaGrupo): void {
    const fila: GrupoFila = {
      id: g.id,
      nombre: g.nombre,
      nota: g.nota,
      miembros: g.miembrosLista.length,
      permisos: g.permisos,
      creado: g.creado,
      modificado: g.modificado,
    };
    const existe = this.grupos().some((x) => x.id === g.id);
    this.grupos.update((l) =>
      existe
        ? l.map((x) => (x.id === g.id ? fila : x))
        : [...l, fila].sort((a, b) => a.nombre.localeCompare(b.nombre)),
    );
    if (this.ficha() === 'nuevo') {
      void this.router.navigate([], {
        relativeTo: this.ruta,
        queryParams: { ficha: g.id },
        replaceUrl: true,
      });
    }
  }

  protected eliminado(id: number): void {
    this.grupos.update((l) => l.filter((x) => x.id !== id));
    void this.router.navigate([], { relativeTo: this.ruta, queryParams: { ficha: null } });
  }
}
