/**
 * La tecla viene de un campo donde se escribe o se elige (las flechas son del campo, no de la fila):
 * input, textarea, select, contenido editable o un combobox (mat-select, autocompletar).
 */
export const enCampoEditable = (t: EventTarget | null): boolean => {
  const el = t as HTMLElement | null;
  return (
    !!el &&
    (!!el.closest?.('input, textarea, select, mat-select, [role="combobox"]') ||
      el.isContentEditable === true)
  );
};
