document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-copy]');
  if (!b) return;
  const text = document.getElementById(b.dataset.copy).textContent;
  try { await navigator.clipboard.writeText(text); b.textContent = 'Copied'; } catch { b.textContent = 'Select and copy'; }
  setTimeout(() => { b.textContent = 'Copy'; }, 1800);
});
document.addEventListener('submit', (e) => {
  const b = e.target.querySelector('button[type=submit]');
  if (b) setTimeout(() => { b.disabled = true; b.textContent = b.dataset.busy || 'One moment'; }, 0);
});
addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });
// Código de socio: quien se va y vuelve en 30 días sigue contando para él. Solo se envía dentro de un formulario.
try {
  const partner = /^[a-z0-9]{8}$/; const here = new URLSearchParams(location.search).get('ref') || '';
  if (partner.test(here)) localStorage.setItem('ref', JSON.stringify({ code: here, until: Date.now() + 30 * 864e5 }));
  const saved = JSON.parse(localStorage.getItem('ref'));
  if (saved && saved.until < Date.now()) localStorage.removeItem('ref');
  else if (saved && partner.test(saved.code)) {
    for (const form of document.querySelectorAll('form[action="/free"], form[action="/order"]')) {
      const input = form.elements.ref || form.appendChild(Object.assign(document.createElement('input'), { type: 'hidden', name: 'ref' }));
      if (!partner.test(input.value)) input.value = saved.code;
    }
  }
} catch { /* sin almacenamiento, el código solo vale en esta visita */ }
