// Swaps the picture of the cards when a theme is picked.
const cards = document.getElementById('cards');
for (const input of document.querySelectorAll('input[name="theme"]')) {
  const show = () => { cards.src = `img/${input.value}.png`; };
  input.addEventListener('change', show);
  if (input.checked) show(); // the browser may remember a choice after a reload
}
