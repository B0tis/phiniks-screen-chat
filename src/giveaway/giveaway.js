const countEl = document.getElementById('count');
const api = window.tsc;

function render(data) {
  if (!data) return;
  countEl.textContent = data.status === 'loading' && !data.count
    ? '…'
    : Number(data.count || 0).toLocaleString('de-DE');
}

function applySize(size) {
  const next = size === 'small' || size === 'large' ? size : 'line';
  document.body.classList.remove('size-line', 'size-small', 'size-large');
  document.body.classList.add(`size-${next}`);
}

function setEditing(editing) {
  document.body.classList.toggle('editing', !!editing);
}

api.onGiveaway(render);
api.onSettings((settings) => applySize(settings.giveaway?.size));
api.onLockState((locked) => setEditing(!locked));
api.getInitialState().then((state) => {
  render(state.giveaway);
  applySize(state.settings?.giveaway?.size);
  setEditing(!state.locked);
});
