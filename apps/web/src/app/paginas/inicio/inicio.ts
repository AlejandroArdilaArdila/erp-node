import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MODULOS } from '../../nucleo/menu';
import { SesionService } from '../../nucleo/sesion.service';

/** Inicio: saludo y accesos a los módulos que el usuario puede ver. */
@Component({
  selector: 'erp-inicio',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h1>Hola, {{ sesion.usuario()?.nombre }}</h1>
    <p class="sub">
      Esta es la nueva aplicación del ERP. Los módulos se van habilitando a medida que se migran.
    </p>
    <section class="accesos">
      @for (m of modulos(); track m.clave) {
        <a class="acceso" [routerLink]="['/m', m.clave]">
          <i [class]="m.icono"></i>
          <span>{{ m.titulo }}</span>
        </a>
      } @empty {
        <p>Su usuario todavía no tiene permisos sobre ningún módulo.</p>
      }
    </section>
  `,
  styles: `
    h1 {
      margin: 0 0 0.25rem;
      font-size: 1.5rem;
    }
    .sub {
      margin: 0 0 1.5rem;
      color: var(--p-text-muted-color);
    }
    .accesos {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr));
      gap: 0.75rem;
    }
    .acceso {
      display: flex;
      flex-direction: column;
      gap: 0.6rem;
      padding: 1rem;
      border-radius: 0.75rem;
      background: var(--p-surface-0);
      border: 1px solid var(--p-surface-200);
      color: var(--p-text-color);
      text-decoration: none;
    }
    .acceso:hover {
      border-color: var(--p-primary-color);
    }
    .acceso i {
      font-size: 1.3rem;
      color: var(--p-primary-color);
    }
  `,
})
export class Inicio {
  protected readonly sesion = inject(SesionService);
  protected readonly modulos = computed(() => MODULOS.filter((m) => this.sesion.tiene(m.permiso)));
}
