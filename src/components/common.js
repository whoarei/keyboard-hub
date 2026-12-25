export const $ = (s, root = document) => root.querySelector(s);
export const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
export const icon = (name) => {
  const p = {
    light:
      '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/>',
    keys: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 9h.01M11 9h.01M15 9h.01M19 9h.01M7 12h.01M11 12h.01M15 12h.01M8 16h8"/>',
    macro: '<path d="M4 5h16M4 12h16M4 19h16M8 2v6m8 1v6M8 16v6"/>',
    profiles: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 4v16M12 8h5m-5 4h5m-5 4h3"/>',
    settings:
      '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.05.05-1.86 1.86-.05-.05A1.7 1.7 0 0 0 16 18.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1v.1h-2.6v-.1a1.7 1.7 0 0 0-1.1-1.7 1.7 1.7 0 0 0-1.88.34l-.05.05-1.86-1.86.05-.05A1.7 1.7 0 0 0 7.5 15a1.7 1.7 0 0 0-1.6-1h-.1v-2.6h.1a1.7 1.7 0 0 0 1.7-1.1 1.7 1.7 0 0 0-.34-1.88l-.05-.05L9.07 6.5l.05.05A1.7 1.7 0 0 0 11 6.9a1.7 1.7 0 0 0 1-1.6v-.1h2.6v.1A1.7 1.7 0 0 0 15.7 7a1.7 1.7 0 0 0 1.88-.34l.05-.05 1.86 1.86-.05.05A1.7 1.7 0 0 0 19.1 10a1.7 1.7 0 0 0 1.6 1h.1v2.6h-.1a1.7 1.7 0 0 0-1.3 1.4Z"/>',
    refresh:
      '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M5.5 9A7 7 0 0 1 18 6l2 1M4 17l2 1a7 7 0 0 0 12.5-3"/>',
    sync: '<path d="M12 3v12m-4-4 4 4 4-4M5 17v3h14v-3"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
  };
  return /* HTML */ `
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.6"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      ${p[name] || ''}
    </svg>
  `;
};
let toastTimer;
export function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2700);
}
export function header({ state, profile }, title, subtitle, kicker) {
  return /* HTML */ `
    <div class="page-head">
      <div>
        <div class="eyebrow">${kicker}</div>
        <h1>${title}</h1>
        <p>${subtitle}</p>
      </div>
      <div class="profile-pill">
        <small>当前方案</small>
        <select id="profile-select" aria-label="当前方案">
          ${state.profiles
            .map(
              (p) => /* HTML */ `
                <option value="${esc(p.id)}" ${p.id === profile.id ? 'selected' : ''}>${esc(p.name)}</option>
              `,
            )
            .join('')}
        </select>
      </div>
    </div>
  `;
}
export function safeNote() {
  return /* HTML */ `
    <div class="soft-note">
      ${icon('info')}
      <span>
        <b>本地草稿</b>
        · 改动自动保存在此电脑。宏同步会替换宏表与基础层；Fn 层和逐键灯光仍为本地草稿。
      </span>
    </div>
  `;
}
