import { $, toast, icon } from './common.js';

export function updateStatus({ sync, store }) {
  const { device, results } = sync;
  $('#draft-notice').hidden = !store.problem;
  $('#draft-message').textContent = store.problem;
  $('#retry-save').textContent = store.conflict
    ? '重新加载'
    : store.needsReview
      ? '确认恢复的方案'
      : '重试保存';
  for (const id of ['refresh', 'refresh-settings']) {
    const button = $('#' + id);
    if (button) button.disabled = sync.checking || sync.busy;
  }
  const connected = !!device?.connected;
  for (const id of ['side-dot', 'top-dot']) $('#' + id)?.classList.toggle('online', connected);
  $('#side-status').textContent = connected ? '已连接 · USB' : '未连接';
  $('#top-status').textContent = connected ? '设备已连接' : '未检测到设备';
  const reason = sync.reason('light'),
    button = $('#sync');
  button.disabled = !!reason;
  button.title = reason || '写入当前模式、亮度、速度、颜色、颜色方式及方向';
  button.innerHTML = icon('sync') + '<span>' + (sync.writing('light') ? '正在同步…' : '同步灯效') + '</span>';
  const hint = $('#lighting-hint');
  if (hint) hint.textContent = reason || '将按上述全部参数写入设备；亮度和速度会转换为 0–15 级。';
  for (const [kind, id] of [
    ['light', 'lighting'],
    ['keys', 'keymap'],
    ['macro', 'macro'],
  ]) {
    const result = $('#' + id + '-result');
    if (result) result.textContent = results[kind];
  }
  if ($('#macro-preview-dialog')?.open) {
    const blocked = sync.reviewReason('macro');
    $('#macro-sync-confirm').disabled = !!blocked;
    $('#macro-review-reason').textContent = blocked;
  }
  if ($('#keymap-sync')) {
    const draft = sync.draft('keys'),
      blocked = sync.reason('keys', draft);
    $('#keymap-sync').disabled = !!blocked;
    $('#keymap-review-confirm').disabled = $('#keymap-review').open
      ? !!sync.reviewReason('keys', draft)
      : !!blocked;
    $('#keymap-hint').textContent =
      blocked || `当前有 ${draft.items.length} 项普通映射；确认前会再次展示写入范围。`;
  }
}

export function dismissReview() {
  for (const dialog of document.querySelectorAll('#macro-preview-dialog[open],#keymap-review[open]')) {
    dialog.close();
    toast('设备或草稿状态已变化，请重新检查写入范围');
  }
}
