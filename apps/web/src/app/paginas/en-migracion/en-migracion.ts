import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MessageModule } from 'primeng/message';
import { MODULOS } from '../../nucleo/menu';

/** Módulo que todavía no tiene pantallas propias: se sigue usando en Dolibarr (ADR 0009). */
@Component({
  selector: 'erp-en-migracion',
  imports: [MessageModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (modulo(); as m) {
      <h1><i [class]="m.icono"></i> {{ m.titulo }}</h1>
      <p-message severity="info">
        Este módulo todavía se está migrando. Mientras tanto, siga usándolo en el ERP actual.
      </p-message>
    } @else {
      <h1>Módulo no encontrado</h1>
    }
  `,
  styles: `
    h1 {
      display: flex;
      gap: 0.6rem;
      align-items: center;
      font-size: 1.4rem;
      margin: 0 0 1rem;
    }
  `,
})
export class EnMigracion {
  /** :clave de la ruta /m/:clave (withComponentInputBinding). */
  readonly clave = input.required<string>();
  protected readonly modulo = computed(() => MODULOS.find((m) => m.clave === this.clave()) ?? null);
}
