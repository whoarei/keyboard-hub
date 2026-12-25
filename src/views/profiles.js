import { $, esc, header, safeNote, toast } from '../components/common.js';
import { newProfile, uid, validateImportedProfile } from '../stores/profiles.js';
function exportContents(profile) {
  return JSON.stringify({ format: 'keystudio-profile', version: 1, profile }, null, 2);
}
function currentExport(w) {
  return (
    w.exportNotice &&
    w.profile.id === w.exportNotice.id &&
    exportContents(w.profile) === w.exportNotice.contents
  );
}
export function render(w) {
  const { state } = w;
  const p = w.profile;
  return /* HTML */ `
    ${header(w, '配置方案', '不同场景，切换不同的手感与风格。', 'YOUR SETUP / 04')}
    <div class="profile-layout">
      <section class="panel list-panel">
        <div class="list-header">
          <h2>我的方案</h2>
          <button id="new-profile" class="small-button">＋ 新建</button>
        </div>
        ${state.profiles
          .map(
            (x) => /* HTML */ `
              <button class="list-item ${x.id === p.id ? 'active' : ''}" data-profile="${esc(x.id)}">
                ${esc(x.name)}
                <small>${x.id === p.id ? '当前使用' : '本地方案'}</small>
              </button>
            `,
          )
          .join('')}
      </section>
      <section class="panel editor-panel">
        <div class="editor-head">
          <div>
            <div class="eyebrow">ACTIVE PROFILE</div>
            <h2>${esc(p.name)}</h2>
            <p>灯效、按键和宏统一保存在这个方案中。</p>
          </div>
          <span class="tiny-badge">本地草稿</span>
        </div>
        <div class="settings-grid" style="margin-top:25px">
          <div class="key-readout">
            <small>当前灯效</small>
            <strong style="font-size:17px">${esc(p.light.effect)}</strong>
            <span>亮度 ${p.light.brightness}% · 速度 ${p.light.speed}%</span>
          </div>
          <div class="key-readout">
            <small>自定义内容</small>
            <strong style="font-size:17px">
              ${Object.keys(p.mapping.top).length + Object.keys(p.mapping.fn).length} 个按键
            </strong>
            <span>${p.macros.length} 个宏 · ${Object.keys(p.light.perKey).length} 个逐键颜色</span>
          </div>
        </div>
        <div class="toolbar">
          <button class="subtle-button" id="rename-profile">重命名</button>
          <button class="subtle-button" id="duplicate-profile">复制方案</button>
          <button class="subtle-button" id="export-profile" ${w.profileExporting ? 'disabled' : ''}>
            ${w.profileExporting ? '正在导出…' : '导出 JSON'}
          </button>
          <button class="subtle-button" id="import-profile">导入 JSON</button>
          <button
            class="subtle-button danger"
            id="delete-profile"
            ${state.profiles.length === 1 ? 'disabled' : ''}
          >
            删除
          </button>
        </div>
        <p class="sync-result" id="profile-export-result" role="status" aria-live="polite"></p>
        <div style="margin-top:24px">${safeNote()}</div>
      </section>
    </div>
  `;
}

export function bind(w) {
  $('#profile-export-result').textContent = currentExport(w) ? w.exportNotice.message : '';
  const { state } = w;
  document.querySelectorAll('[data-profile]').forEach((el) =>
    el.addEventListener('click', () => {
      w.stopRecording('切换方案，录制已停止');
      state.activeId = el.dataset.profile;
      w.macroId = null;
      w.save();
      w.render();
    }),
  );
  $('#new-profile')?.addEventListener('click', () => {
    let n = prompt('为配置方案命名', '新配置方案');
    if (n === null) return;
    if (!n.trim()) {
      toast('名称不能为空');
      return;
    }
    w.stopRecording('切换方案，录制已停止');
    let p = newProfile(n.trim().slice(0, 60));
    state.profiles.push(p);
    state.activeId = p.id;
    w.macroId = null;
    w.save();
    w.render();
  });
  $('#rename-profile')?.addEventListener('click', () => {
    let n = prompt('重命名配置方案', w.profile.name);
    if (n === null) return;
    if (!n.trim()) {
      toast('名称不能为空');
      return;
    }
    w.profile.name = n.trim().slice(0, 60);
    w.save();
    w.render();
  });
  $('#duplicate-profile')?.addEventListener('click', () => {
    w.stopRecording('复制方案，录制已停止');
    const p = structuredClone(w.profile);
    p.id = uid();
    p.name = `${p.name.slice(0, 57)} 副本`;
    state.profiles.push(p);
    state.activeId = p.id;
    w.macroId = null;
    const saved = w.save();
    w.render();
    if (saved) toast('已复制方案');
  });
  $('#delete-profile')?.addEventListener('click', () => {
    if (state.profiles.length === 1 || !confirm('删除当前方案及其本地草稿？')) return;
    w.stopRecording('删除方案，录制已停止');
    state.profiles = state.profiles.filter((x) => x.id !== state.activeId);
    state.activeId = state.profiles[0].id;
    w.macroId = null;
    w.save();
    w.render();
  });
  $('#export-profile')?.addEventListener('click', async () => {
    if (w.profileExporting) return;
    const { id, name } = w.profile;
    const contents = exportContents(w.profile);
    const notice = { id, contents, message: '' };
    w.exportNotice = notice;
    if (!window.__TAURI__?.core?.invoke) {
      const blob = new Blob([contents], { type: 'application/json' }),
        url = URL.createObjectURL(blob),
        a = document.createElement('a');
      a.href = url;
      a.download = `${name.replace(/[\\/:*?"<>|]/g, '_')}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      notice.message = '已请求下载，请在浏览器下载列表中查看。';
      w.render();
      toast(notice.message);
      return;
    }
    w.profileExporting = true;
    notice.message = '请选择方案文件的保存位置。';
    w.render();
    try {
      const path = await window.__TAURI__.core.invoke('export_profile', { name, contents });
      notice.message = path ? `方案已保存至：${path}` : '已取消导出。';
      if (currentExport(w)) toast(path ? '方案已导出，保存位置见下方。' : '已取消导出');
      else if (path) toast(`已导出“${name}”的先前版本。当前方案未导出。`);
    } catch (err) {
      notice.message = `导出失败：${String(err)}`;
      toast(currentExport(w) ? notice.message : `先前方案“${name}”导出失败`);
    } finally {
      w.profileExporting = false;
      w.render();
    }
  });
  $('#import-profile')?.addEventListener('click', () => $('#import-file').click());
}
export function bindImport(w) {
  const { keys, state } = w;
  $('#import-file').addEventListener('change', async (e) => {
    try {
      const file = e.target.files[0];
      if (!file) return;
      if (file.size > 16 * 1024 * 1024) throw Error('文件过大');
      const data = JSON.parse(await file.text());
      const p = validateImportedProfile(data, keys);
      w.stopRecording('导入方案，录制已停止');
      const previousId = state.activeId;
      state.profiles.push(p);
      state.activeId = p.id;
      w.macroId = null;
      if (!w.save()) {
        state.profiles.pop();
        state.activeId = previousId;
        w.render();
        return;
      }
      w.render();
      toast('方案已导入本地草稿');
    } catch (err) {
      toast(`导入失败：${err.message}`);
    } finally {
      e.target.value = '';
    }
  });
}
