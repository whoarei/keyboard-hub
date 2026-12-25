// One shared guard for the title bar and all writes. The native guard also
// protects system close requests and stays alive for the entire HID operation.
let pending = null;
export const pendingCommand = () => pending;
export function statusRequest() {
  const invoke = window.__TAURI__?.core?.invoke;
  return invoke ? invoke('get_device_status') : { connected: false, message: '浏览器预览模式' };
}

export const isWriting = () => pending !== null;
export function connectionKey(status) {
  if (!status?.connected) return null;
  return [
    status.connection_id,
    status.vendor_id,
    status.product_id,
    status.manufacturer,
    status.product,
    status.version,
    status.interface,
    status.usage_page,
    status.usage,
    status.feature_report_length,
  ].join('|');
}

export async function sendWrite(command, request, connectionId) {
  if (isWriting() || !Number.isInteger(connectionId) || connectionId <= 0)
    throw { stage: 'not_sent', message: '请稍后重新检测键盘并检查写入范围' };
  pending = command;
  const note = document.querySelector('#pending-write');
  const warn = setTimeout(() => {
    note.hidden = false;
  }, { apply_lighting: 5000, replace_top_keymap: 9000, sync_macros: 16000 }[command]);
  try {
    const result = await window.__TAURI__.core.invoke(command, { connectionId, request });
    if (!result?.applied) throw Error(result?.message || '设备未确认');
    return result;
  } finally {
    clearTimeout(warn);
    note.hidden = true;
    pending = null;
  }
}

export function explainFailure(label, error, macros = false) {
  const detail = error?.message || String(error);
  if (error?.stage === 'not_sent') return label + '：未发送。' + detail;
  if (error?.stage === 'macro_table' || error?.stage === 'top_after_macro') return label + '：' + detail;
  return (
    label +
    '：' +
    detail +
    (macros ? '。宏表和基础层可能已部分更新，请检查键盘。' : '。设备状态可能已改变，请检查键盘。')
  );
}
