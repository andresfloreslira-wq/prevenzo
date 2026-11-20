document.getElementById('print')?.addEventListener('click', () => window.print());
// Minimapas GPS: si una tesela no carga (sin conexión con el servidor de mapas), se oculta y queda la grilla de fondo.
for (const img of document.querySelectorAll('img.gps-tile')) {
  const hide = () => { img.style.visibility = 'hidden'; };
  if (img.complete && img.naturalWidth === 0) hide(); else img.addEventListener('error', hide);
}
// "Descargar PDF": con ?print=1 se abre directamente el diálogo de impresión (Guardar como PDF) cuando ya
// cargaron las firmas, logos y el minimapa (o a los 4 segundos, lo que ocurra primero).
if (new URLSearchParams(location.search).get('print') === '1') {
  const imgs = [...document.images].filter((i) => !i.complete);
  const ready = Promise.all(imgs.map((i) => new Promise((r) => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }); })));
  Promise.race([ready, new Promise((r) => setTimeout(r, 4000))]).then(() => setTimeout(() => window.print(), 150));
}
