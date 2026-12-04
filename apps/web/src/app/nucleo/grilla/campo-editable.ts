/** La tecla viene de un campo donde se escribe (las flechas mueven el cursor, no la fila). */
export const enCampoEditable = (t: EventTarget | null): boolean => {
  const el = t as HTMLElement | null;
  return !!el && (!!el.closest?.('input, textarea, select') || el.isContentEditable === true);
};
