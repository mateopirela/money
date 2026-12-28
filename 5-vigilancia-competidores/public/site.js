// Mejora opcional: avisa de que el envío está en marcha. Todo funciona sin este archivo.
document.addEventListener('submit', (e) => {
  const b = e.target.querySelector('button[data-busy]');
  if (!b) return;
  setTimeout(() => { b.disabled = true; b.textContent = b.dataset.busy; }, 0);
});
addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });
