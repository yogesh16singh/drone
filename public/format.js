export const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
})[char]);
export const timestamp = value => value ? new Date(value).toLocaleTimeString([],{
  hour:'2-digit', minute:'2-digit', second:'2-digit'
}) : '—';
export const tag = text => '<span class="tag ' + esc(text.toLowerCase()) + '">' + esc(text) + '</span>';
export const button = (action, label, extra = '') => '<button type="button" data-action="' + action + '" ' + extra + '>' + esc(label) + '</button>';
export const clock = milliseconds => {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(value => String(value).padStart(2, '0')).join(':');
};
