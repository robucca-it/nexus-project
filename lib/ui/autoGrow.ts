/** Kotak tulis satu baris; bertambah tinggi hanya bila isinya lebih dari satu baris (batasnya di CSS). */
export function autoGrow(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = "";
  if (el.scrollHeight > el.clientHeight) el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
}
