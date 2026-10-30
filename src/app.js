const $ = (s, root = document) => root.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon = (name) => {
  const p = {light:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42"/>', keys:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 9h.01M11 9h.01M15 9h.01M19 9h.01M7 12h.01M11 12h.01M15 12h.01M8 16h8"/>', macro:'<path d="M4 5h16M4 12h16M4 19h16M8 2v6m8 1v6M8 16v6"/>', profiles:'<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 4v16M12 8h5m-5 4h5m-5 4h3"/>', settings:'<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.05.05-1.86 1.86-.05-.05A1.7 1.7 0 0 0 16 18.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1v.1h-2.6v-.1a1.7 1.7 0 0 0-1.1-1.7 1.7 1.7 0 0 0-1.88.34l-.05.05-1.86-1.86.05-.05A1.7 1.7 0 0 0 7.5 15a1.7 1.7 0 0 0-1.6-1h-.1v-2.6h.1a1.7 1.7 0 0 0 1.7-1.1 1.7 1.7 0 0 0-.34-1.88l-.05-.05L9.07 6.5l.05.05A1.7 1.7 0 0 0 11 6.9a1.7 1.7 0 0 0 1-1.6v-.1h2.6v.1A1.7 1.7 0 0 0 15.7 7a1.7 1.7 0 0 0 1.88-.34l.05-.05 1.86 1.86-.05.05A1.7 1.7 0 0 0 19.1 10a1.7 1.7 0 0 0 1.6 1h.1v2.6h-.1a1.7 1.7 0 0 0-1.3 1.4Z"/>', refresh:'<path d="M20 7v5h-5M4 17v-5h5"/><path d="M5.5 9A7 7 0 0 1 18 6l2 1M4 17l2 1a7 7 0 0 0 12.5-3"/>', sync:'<path d="M12 3v12m-4-4 4 4 4-4M5 17v3h14v-3"/>', info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>', plus:'<path d="M12 5v14M5 12h14"/>'};
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p[name] || ''}</svg>`;
};
const navs = [ ['light','灯光工坊','LIGHTING'], ['keys','按键映射','KEY MAPPING'], ['macro','宏管理器','MACROS'], ['profiles','配置方案','PROFILES'], ['settings','设备设置','SETTINGS'] ];
const effects = [ ['静态恒亮','让喜欢的颜色一直亮着','✳'], ['动态呼吸','柔和地明暗交替','◌'], ['光谱循环','在色彩之间流动','◈'], ['繁星点点','如星光般随机闪烁','✦'], ['涟漪扩散','从触点向外扩散','◎'], ['随波逐流','光线随方向流动','≋'], ['单点亮','每一次按下都有回应','⟡'], ['关闭背光','安静，专注于当下','◒'] ];
const allEffects = ['静态恒亮','单点亮','单熄灭','繁星点点','漫天飞雪','百花争艳','动态呼吸','光谱循环','彩泉涌动','多彩纵横','随波逐流','峰回路转','一触即发','一石二鸟','涟漪扩散','川流不息','重峦叠嶂','斜风细雨','来回穿梭','关闭背光','万众一心','流光溢彩','逐键自定义'];
const uid = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2,7)}`;
const newProfile = (name='我的配置') => ({id:uid(),name,light:{effect:'静态恒亮',brightness:75,speed:50,color:'#b5e882',perKey:{},randomColor:true,direction:'right'},mapping:{top:{},fn:{}},macros:[]});
const STORAGE='keystudio.gk600fs.v1';
const MAX_MACROS=100, MAX_MACRO_EVENTS=1000;
let state;
try { state=JSON.parse(localStorage.getItem(STORAGE)); if (!Array.isArray(state?.profiles) || !state.profiles.length) throw Error(); } catch { const p=newProfile('默认配置'); state={profiles:[p],activeId:p.id}; }
let page='light', selected=1, layer='top', macroId=null, recording=false, recordStart=0, recordingMacro=null, device=null, keys=[], mouseButton='左键';
let profileExporting=false, profileExportStatus='';
const pressed=new Set();
let toastTimer;
let lightingBusy=false, lightingOutcome=null;
let keymapBusy=false, keymapOutcome=null;
let macroBusy=false, macroOutcome=null, macroOutcomePersistent=false, macroOutcomeFresh=false, macroReviewSnapshot=null;
let deviceChecking=false, deviceRefreshPending=false, syncEpoch=0;
const DEVICE_POLL_INTERVAL_MS=5000;
const KEYMAP_HARDWARE_VALIDATED=true;
const active = () => state.profiles.find(p=>p.id===state.activeId) || state.profiles[0];
function invalidateMacroOutcome(){if(macroOutcomeFresh){macroOutcomeFresh=false;macroOutcomePersistent=true;macroOutcome='先前宏写入已获设备确认，但设备或草稿状态已变化，请检查键盘；尚未读回或验证实体按键执行。';}else if(!macroOutcomePersistent)macroOutcome=null;const result=$('#macro-result');if(result)result.textContent=macroOutcome||'';}
function invalidateSyncResults(){syncEpoch++;lightingOutcome=null;keymapOutcome=null;invalidateMacroOutcome();}
function normalize(p){p.light ||= {};p.light.effect ||= '静态恒亮';p.light.brightness ??=75;p.light.speed ??=50;p.light.color ||= '#b5e882';p.light.perKey ||= {};p.light.randomColor ??= true;p.light.direction ||= 'right';p.mapping ||= {top:{},fn:{}};p.mapping.top ||= {};p.mapping.fn ||= {};p.macros ||= [];for(const m of p.macros){m.repeat ||= {mode:'once',count:1};}return p;}
state.profiles.forEach(normalize); if(!state.profiles.some(p=>p.id===state.activeId)) state.activeId=state.profiles[0].id;
function save(){syncEpoch++;invalidateMacroOutcome();try {localStorage.setItem(STORAGE,JSON.stringify(state));return true;} catch {toast('本地存储空间不足，草稿未能保存');return false;}}
// Reserve room to release any keys currently held during a recording.
function canAddMacroEvents(m,count){const reserved=recording&&recordingMacro===m?pressed.size*2:0;if(m.events.length+count+reserved<=MAX_MACRO_EVENTS)return true;toast(`一个宏最多支持 ${MAX_MACRO_EVENTS} 个事件`);return false;}
function toast(text){const t=$('#toast');t.textContent=text;t.classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove('show'),2700)}
// A recording can end while a physical key is still down (button, focus loss,
// navigation, or profile/macro changes). Pair those presses before changing
// context, and clear the in-memory set so a later recording can capture them.
function stopRecording(reason='录制已停止'){
 if(!recording&&!pressed.size){recordingMacro=null;return;}
 const held=[...pressed];
 if(recording&&recordingMacro&&held.length){
  const delay=Math.min(65535,Math.max(0,Math.round(performance.now()-recordStart)));
  if(delay>0)recordingMacro.events.push({type:'延时',value:delay});
  for(const code of held)recordingMacro.events.push({type:'释放',value:code});
 }
 recording=false;recordingMacro=null;pressed.clear();
 const saved=save();
 if(saved)toast(held.length?`${reason}，已补全 ${held.length} 个按键的释放事件`:reason);
}
function renderNav(){ $('#nav').innerHTML=navs.map(([id,label])=>`<button class="nav-item ${page===id?'active':''}" data-page="${id}">${icon(id)}<span>${label}</span></button>`).join(''); $('#crumb-title').textContent=navs.find(n=>n[0]===page)?.[1]||''; }
function header(title,subtitle,kicker){return `<div class="page-head"><div><div class="eyebrow">${kicker}</div><h1>${title}</h1><p>${subtitle}</p></div><div class="profile-pill"><small>当前方案</small><select id="profile-select" aria-label="当前方案">${state.profiles.map(p=>`<option value="${esc(p.id)}" ${p.id===active().id?'selected':''}>${esc(p.name)}</option>`).join('')}</select></div></div>`;}
function labelFor(k){let t=(k.name || k.desc || '').replaceAll('&apos;',"'").replaceAll('&quot;', '"').replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>');const names={space:'SPACE',backspace:'⌫',enter:'ENTER',control:'CTRL',shift:'SHIFT',lctrl:'CTRL',rctrl:'CTRL',lshift:'SHIFT',rshift:'SHIFT',lalt:'ALT',ralt:'ALT',lwin:'WIN',rwin:'WIN',capslock:'CAPS',numlock:'NUM',tab:'TAB',del:'DEL',ins:'INS',home:'HOME',end:'END','page up':'PG↑','page down':'PG↓',pgup:'PG↑',pgdn:'PG↓',up:'↑',down:'↓',left:'←',right:'→'};return names[t.toLowerCase()]||t.toUpperCase();}
function keyboardMarkup(){const p=active();const isLight=page==='light';return `<div class="keyboard-shell" aria-label="GK600FS 键盘布局">${keys.map(k=>{const col=p.light.effect==='逐键自定义'?(p.light.perKey[k.key_index]||p.light.color):p.light.color;const style=`left:${k.rect_left/8}%;top:${k.rect_top/3}%;width:${k.rect_width/8}%;height:${k.rect_height/3}%;${isLight&&p.light.effect!=='关闭背光'?`box-shadow:0 3px 1px #151c1b,inset 0 -2px 7px ${esc(col)}80;`:''}`;let disabled=page==='keys'&&layer==='fn'&&k.fnlayer_disable;return `<button class="key ${selected===k.key_index?'selected':''} ${!isLight&&p.mapping[layer][k.key_index]?'mapped':''} ${disabled?'fn-disabled':''}" data-key="${k.key_index}" style="${style}" title="${esc(k.name)} · 索引 ${k.key_index}${disabled?' · Fn 层不可编辑':''}" aria-label="${esc(k.name)}，按键索引 ${k.key_index}">${esc(labelFor(k))}</button>`}).join('')}</div>`;}
function previewMarkup(title,subtitle,tag){return `<section class="panel preview-panel"><div class="panel-top"><div><div class="panel-kicker">${subtitle}</div><div class="panel-title">${title}</div></div><span class="panel-tag">${tag}</span></div><div class="keyboard-wrap">${keyboardMarkup()}</div><div class="keyboard-caption"><span><strong>GK600FS</strong> &nbsp; / &nbsp; 99 KEY LAYOUT</span><span class="caption-hint">点击按键进行编辑</span></div></section>`;}
function safeNote(){return `<div class="soft-note">${icon('info')}<span><b>本地草稿</b> · 改动自动保存在此电脑。宏同步会替换宏表与基础层；Fn 层和逐键灯光仍为本地草稿。</span></div>`;}
function lighting(){let p=active(), k=keys.find(x=>x.key_index===selected)||keys[0];return `${header('灯光工坊','为你的桌面，调出恰到好处的氛围。','MAKE IT YOURS / 01')}<div class="layout"><div>${previewMarkup('点亮你的桌面','LIGHTING PREVIEW','LIVE PREVIEW')}<div class="section-title"><div><h2>预设灯效</h2><p>选一个开始，也可以在右侧细调。</p></div><span class="count">${allEffects.length} 种模式可选</span></div><div class="effect-grid">${effects.map(([name,sub,sym])=>`<button class="effect-card ${p.light.effect===name?'active':''}" data-effect="${esc(name)}"><span class="effect-icon">${sym}</span><strong>${name}</strong><small>${sub}${lightModeLabel(name)==='（待实测）'?' · 待实测':''}</small></button>`).join('')}</div><div class="light-summary"><span></span> 此预览展示配置草稿，可能与设备实际灯效不同</div></div><aside class="panel control-panel"><div class="control-header"><div><h2>灯光设置</h2><p>细节由你决定</p></div><span class="tiny-badge">CUSTOMIZE</span></div><div class="field"><label for="effect-select">灯效模式</label><select id="effect-select">${allEffects.map(e=>`<option value="${esc(e)}" ${p.light.effect===e?'selected':''}>${esc(e)}${lightModeLabel(e)}</option>`).join('')}</select></div><div class="field"><div class="range-row"><label for="brightness">亮度</label><strong id="brightness-value">${p.light.brightness}%</strong></div><input id="brightness" type="range" min="0" max="100" value="${p.light.brightness}" /></div><div class="field"><div class="range-row"><label for="speed">动画速度</label><strong id="speed-value">${p.light.speed}% · ${lightLevel(p.light.speed)}/15</strong></div><input id="speed" type="range" min="0" max="100" value="${p.light.speed}" /></div><div class="field"><label for="random-color">颜色方式</label><select id="random-color"><option value="true" ${p.light.randomColor?'selected':''}>随机颜色</option><option value="false" ${!p.light.randomColor?'selected':''}>指定颜色</option></select></div><div class="field"><label for="direction">灯效方向</label><select id="direction">${directionOptions(p.light)}</select></div><div class="field"><label for="color">${p.light.effect==='逐键自定义'?`选中按键 · ${esc(labelFor(k))}`:'灯光颜色'}</label><div class="color-line"><div class="color-well"><input type="color" id="color" value="${esc(p.light.effect==='逐键自定义'?(p.light.perKey[selected]||p.light.color):p.light.color)}" aria-label="选择颜色" /></div><span class="color-hex" id="color-value">${esc((p.light.effect==='逐键自定义'?(p.light.perKey[selected]||p.light.color):p.light.color).toUpperCase())}</span><div class="swatches">${['#ff0000','#00ff00','#0000ff','#b5e882'].map(c=>`<button class="swatch" data-color="${c}" style="background:${c}" aria-label="颜色 ${c}"></button>`).join('')}</div></div></div>${p.light.effect==='逐键自定义'?'<button class="subtle-button" id="clear-key-colors">重置逐键颜色</button>':''}<div class="divider"></div><div class="soft-note sync-scope">${icon('info')}<span><b>灯效同步范围</b> · 会写入模式、亮度、速度、颜色、颜色方式与方向。灯效名称和模式编号来自原程序分析；部分模式已观察到设备灯光变化，并收到设备确认，具体表现未与原程序逐一对照。多彩纵横的上下方向来自静态分析；两种设置均已获设备确认，本次未观察到明显变化，实际方向效果尚未确认。速度可选 0–15 级；随波逐流约 20%、80% 及 10/15 已现场观察，其他参数组合尚未逐一验证。RGB 通道与一例混合色已目视验证。按键同步请到按键映射页，宏同步请到宏管理器；Fn 层和逐键灯光仍为本地草稿。</span></div><button class="subtle-button verified-setup" id="verified-setup">设置已验证速度 10/15</button><p class="sync-hint" id="lighting-hint"></p><p class="sync-result" id="lighting-result" role="status" aria-live="polite">${esc(lightingOutcome || '')}</p></aside></div>`;}
function mapping(){const p=active(),k=keys.find(x=>x.key_index===selected)||keys[0], m=p.mapping[layer][selected]||{type:'默认功能',value:''};const types=['默认功能','禁用按键','键盘按键','宏定义','鼠标功能','多媒体','Windows 快捷方式'];return `${header('按键映射','把顺手的动作，放在触手可及的地方。','MADE FOR YOUR FLOW / 02')}<div class="layout"><div>${previewMarkup('选择要编辑的按键','KEY MAPPING','KEYBOARD VIEW')}<div class="section-title"><div><h2>按键层</h2><p>分别为基础层和 Fn 组合层设置功能。</p></div><div class="tabs"><button data-layer="top" class="${layer==='top'?'active':''}">基础层</button><button data-layer="fn" class="${layer==='fn'?'active':''}">Fn 层</button></div></div><div class="soft-note">${icon('info')}<span>带绿点的按键包含自定义映射。Fn 层灰显的键在原配置中不可编辑。</span></div></div><aside class="panel control-panel"><div class="control-header"><div><h2>按键设置</h2><p>选择键盘上的按键开始</p></div><span class="tiny-badge">${layer==='top'?'TOP':'FN'} LAYER</span></div><div class="key-readout"><small>当前选中</small><strong>${esc(labelFor(k))}</strong><span>KEY ${k.key_index} &nbsp; / &nbsp; HID 0x${k.code.toString(16).toUpperCase().padStart(2,'0')}</span></div>${layer==='fn'&&k.fnlayer_disable?'<div class="soft-note warning">此按键在原软件中不可设置 Fn 层功能。</div>':`<div class="field"><label for="mapping-type">功能类型</label><select id="mapping-type">${types.map(t=>`<option ${m.type===t?'selected':''}>${t}</option>`).join('')}</select></div>${mappingValue(m,p)}<div class="actions-row"><button class="subtle-button" id="reset-mapping">恢复默认</button></div>`}<div class="divider"></div>${keymapControls()}${safeNote()}</aside></div>`;}
function mappingValue(m,p){if(['默认功能','禁用按键'].includes(m.type))return '';if(m.type==='宏定义')return `<div class="field"><label for="mapping-value">选择宏</label><select id="mapping-value"><option value="">请选择宏</option>${p.macros.map(x=>`<option value="${esc(x.id)}" ${m.value===x.id?'selected':''}>${esc(x.name)}</option>`).join('')}</select></div>`;const options=m.type==='鼠标功能'?['左键单击','中键单击','右键单击','双击','向上滚动','向下滚动','鼠标按钮4','鼠标按钮5']:m.type==='多媒体'?['播放/暂停','停止','上一首','下一首','音量 +','音量 -','静音']:m.type==='Windows 快捷方式'?['显示桌面','我的电脑','锁定计算机','关闭窗口','切换窗口','注销','睡眠','关机','重启']:null;if(options)return `<div class="field"><label for="mapping-value">功能</label><select id="mapping-value"><option value="">请选择</option>${options.map(o=>`<option ${m.value===o?'selected':''}>${o}</option>`).join('')}</select></div>`;return `<div class="field"><label for="mapping-value">目标按键</label><select id="mapping-value"><option value="">请选择</option>${keys.filter(k=>k.code>=4&&k.code<=164).map(k=>`<option value="${k.code}" ${String(m.value)===String(k.code)?'selected':''}>${esc(labelFor(k))} · 0x${k.code.toString(16).toUpperCase().padStart(2,'0')}</option>`).join('')}</select></div>`;}
function macroView(){let p=active();let m=p.macros.find(x=>x.id===macroId);if(!m&&p.macros.length){m=p.macros[0];macroId=m.id}return `${header('宏管理器','把一连串动作，变成一次轻松按下。','CREATE YOUR SHORTCUT / 03')}<div class="macro-layout"><section class="panel list-panel"><div class="list-header"><h2>我的宏 <span class="count">${p.macros.length}</span></h2><button class="small-button" id="add-macro">＋ 新建</button></div>${p.macros.length?p.macros.map(x=>`<button class="list-item ${x.id===m?.id?'active':''}" data-macro="${esc(x.id)}">${esc(x.name)}<small>${x.events.length} 个事件</small></button>`).join(''):'<div class="empty-state">还没有宏<br>新建一个开始编辑</div>'}</section><section class="panel editor-panel">${m?`<div class="editor-head"><div><div class="eyebrow">MACRO EDITOR</div><h2>${esc(m.name)}</h2><p>录制窗口内按键，或手动添加事件。</p></div><div class="actions-row"><button class="small-button" id="rename-macro">重命名</button><button class="small-button danger" id="delete-macro">删除</button></div></div><div class="toolbar"><button class="primary-button ${recording?'recording':''}" id="record-macro">${recording?'■ 停止录制':'● 开始录制'}</button><button class="subtle-button" id="add-key-event" ${recording?'disabled':''}>＋ 按键事件</button><button class="subtle-button" id="add-delay-event" ${recording?'disabled':''}>＋ 延时</button></div><div class="macro-options"><div class="field"><label for="repeat-mode">播放模式</label><select id="repeat-mode"><option value="once" ${m.repeat.mode==='once'?'selected':''}>播放一次</option><option value="count" ${m.repeat.mode==='count'?'selected':''}>播放多次</option><option value="toggle" ${m.repeat.mode==='toggle'?'selected':''}>再次按键时停止</option></select></div><div class="field"><label for="repeat-count">循环次数（1–255）</label><input id="repeat-count" type="number" min="1" max="255" step="1" value="${m.repeat.count}" ${m.repeat.mode==='count'?'':'disabled'} /></div><div class="field"><label for="mouse-event-button">鼠标事件</label><div class="mouse-event-controls"><select id="mouse-event-button" aria-label="鼠标按键">${['左键','中键','右键'].map(value=>`<option ${mouseButton===value?'selected':''}>${value}</option>`).join('')}</select><button class="subtle-button" id="mouse-event-down" ${recording?'disabled':''}>＋ 按下</button><button class="subtle-button" id="mouse-event-up" ${recording?'disabled':''}>＋ 释放</button></div></div></div><p class="light-summary">${recording?'正在录制当前窗口的按键，按 Esc 可停止。':'录制仅在本窗口聚焦时生效；系统级全局录制不可用。'}</p><div class="event-list">${m.events.length?m.events.map((e,i)=>`<div class="event-row"><span class="event-num">${String(i+1).padStart(2,'0')}</span><strong>${esc(e.type==='延时'?`${e.value} ms`:e.value)}</strong><span class="event-type">${esc(e.type)}</span><div class="event-buttons"><button data-event-up="${i}" ${recording?'disabled':''} title="上移">↑</button><button data-event-down="${i}" ${recording?'disabled':''} title="下移">↓</button><button data-event-delete="${i}" ${recording?'disabled':''} title="删除">×</button></div></div>`).join(''):'<div class="empty-state"><strong>从第一个动作开始</strong>录制按键或手动添加事件。</div>'}</div>`:'<div class="empty-state"><strong>准备好创建第一个宏了吗？</strong>在左侧新建宏，然后添加按键和延时。</div>'}${macroPreviewControls()}${safeNote()}</section></div>`;}
function profilesView(){const p=active();return `${header('配置方案','不同场景，切换不同的手感与风格。','YOUR SETUP / 04')}<div class="profile-layout"><section class="panel list-panel"><div class="list-header"><h2>我的方案</h2><button id="new-profile" class="small-button">＋ 新建</button></div>${state.profiles.map(x=>`<button class="list-item ${x.id===p.id?'active':''}" data-profile="${esc(x.id)}">${esc(x.name)}<small>${x.id===p.id?'当前使用':'本地方案'}</small></button>`).join('')}</section><section class="panel editor-panel"><div class="editor-head"><div><div class="eyebrow">ACTIVE PROFILE</div><h2>${esc(p.name)}</h2><p>灯效、按键和宏统一保存在这个方案中。</p></div><span class="tiny-badge">本地草稿</span></div><div class="settings-grid" style="margin-top:25px"><div class="key-readout"><small>当前灯效</small><strong style="font-size:17px">${esc(p.light.effect)}</strong><span>亮度 ${p.light.brightness}% · 速度 ${p.light.speed}%</span></div><div class="key-readout"><small>自定义内容</small><strong style="font-size:17px">${Object.keys(p.mapping.top).length+Object.keys(p.mapping.fn).length} 个按键</strong><span>${p.macros.length} 个宏 · ${Object.keys(p.light.perKey).length} 个逐键颜色</span></div></div><div class="toolbar"><button class="subtle-button" id="rename-profile">重命名</button><button class="subtle-button" id="duplicate-profile">复制方案</button><button class="subtle-button" id="export-profile" ${profileExporting?'disabled':''}>${profileExporting?'正在导出…':'导出 JSON'}</button><button class="subtle-button" id="import-profile">导入 JSON</button><button class="subtle-button danger" id="delete-profile" ${state.profiles.length===1?'disabled':''}>删除</button></div><p class="sync-result" id="profile-export-result" role="status" aria-live="polite">${esc(profileExportStatus)}</p><div style="margin-top:24px">${safeNote()}</div></section></div>`;}
function settingsView(){const status=device||{};const desktop=!!window.__TAURI__?.core?.invoke;const connectionHelp=!status.connected?(desktop?'本程序目前仅支持 USB 有线配置。请确认键盘处于有线模式，并检查数据线两端和电脑 USB 数据接口。':'浏览器预览无法检测 USB 设备，请打开桌面应用。'):'';return `${header('设备设置','一切尽在掌握，安心专注每一次按下。','YOUR DEVICE / 05')}<div class="settings-grid"><section class="panel settings-card"><div class="eyebrow">DEVICE INFORMATION</div><h2>设备信息</h2><p>通过系统 HID 接口只读检测设备状态。</p><div class="info-row"><span>连接状态</span><strong>${status.connected?'已连接':'未连接'}</strong></div><div class="info-row"><span>检测结果</span><strong id="device-status-message">${esc(status.message||'等待检测')}</strong></div>${connectionHelp?`<div class="soft-note warning device-connection-help">${icon('info')}<span>${esc(connectionHelp)}</span></div>`:''}<div class="info-row"><span>设备名称</span><strong>${esc(status.product||'Gaming Keyboard')}</strong></div><div class="info-row"><span>VID / PID</span><strong>${esc(status.vendor_id||'05AC')} / ${esc(status.product_id||'024F')}</strong></div><div class="info-row"><span>制造商</span><strong>${esc(status.manufacturer||'—')}</strong></div><div class="info-row"><span>设备版本</span><strong>${esc(status.version||'—')}</strong></div><div class="info-row"><span>Feature 报告长度</span><strong>${status.feature_report_length?`${esc(status.feature_report_length)} 字节`:'—'}</strong></div><button id="refresh-settings" class="subtle-button" style="margin-top:12px">重新检测设备</button></section><section class="panel settings-card"><div class="eyebrow">ABOUT THIS WORKSPACE</div><h2>关于配置同步</h2><p>设备通过 HID 查询识别。灯效同步会写入所列灯效参数；基础层普通键盘映射可整层替换；宏可与基础层整表同步；逐键灯光仍保存在本机。</p><div class="soft-note warning">${icon('info')}<span><b>同步会覆盖设备设置。</b>灯效同步写入整组灯效参数；基础层映射同步替换整层。宏同步会替换宏表和基础层；Fn 层和逐键灯光尚不可直接同步。预览显示的是本地草稿。</span></div><div class="info-row" style="margin-top:16px"><span>数据位置</span><strong>本机应用存储</strong></div><div class="info-row"><span>方案格式</span><strong>Keyboard Hub JSON</strong></div><div class="info-row"><span>应用版本</span><strong id="app-version">版本未知</strong></div></section></div>`;}
// Preview only: these are the keyboard names understood by the offline codec.
// This function never opens a device and must not be used as the sole guard for writes.
function macroKeyUsage(name){
 if(typeof name!=='string')return null;const n=name.trim();
 if(/^Key[A-Z]$/.test(n))return 4+n.charCodeAt(3)-65;
 if(/^[a-z]$/i.test(n))return 4+n.toUpperCase().charCodeAt(0)-65;
 const digit=/^(?:Digit)?([0-9])$/.exec(n);if(digit)return digit[1]==='0'?0x27:0x1e+Number(digit[1])-1;
 const f=/^F(\d+)$/.exec(n);if(f){const x=Number(f[1]);if(x>=1&&x<=12)return 0x39+x;if(x>=13&&x<=24)return 0x68+x-13;}
 const common={Enter:0x28,Escape:0x29,Esc:0x29,Backspace:0x2a,Tab:0x2b,Space:0x2c,Spacebar:0x2c,Minus:0x2d,Equal:0x2e,BracketLeft:0x2f,BracketRight:0x30,Backslash:0x31,Semicolon:0x33,Quote:0x34,Backquote:0x35,Comma:0x36,Period:0x37,Slash:0x38,CapsLock:0x39,PrintScreen:0x46,ScrollLock:0x47,Pause:0x48,Insert:0x49,Home:0x4a,PageUp:0x4b,Delete:0x4c,End:0x4d,PageDown:0x4e,ArrowRight:0x4f,ArrowLeft:0x50,ArrowDown:0x51,ArrowUp:0x52,NumLock:0x53,NumpadDivide:0x54,NumpadMultiply:0x55,NumpadSubtract:0x56,NumpadAdd:0x57,NumpadEnter:0x58,Numpad1:0x59,Numpad2:0x5a,Numpad3:0x5b,Numpad4:0x5c,Numpad5:0x5d,Numpad6:0x5e,Numpad7:0x5f,Numpad8:0x60,Numpad9:0x61,Numpad0:0x62,NumpadDecimal:0x63,ControlLeft:0xe0,ShiftLeft:0xe1,AltLeft:0xe2,MetaLeft:0xe3,ControlRight:0xe4,ShiftRight:0xe5,AltRight:0xe6,MetaRight:0xe7};
 return Object.hasOwn(common,n)?common[n]:null;
}
function macroPreviewDraft(p){
 const errors=[],slots=[],bindings=[],otherTop=[],byId=new Map(),ids=new Set();let bytes=400;
 if(!Array.isArray(p.macros))return {errors:['宏列表无效'],slots,bindings,otherTop,bytes:0};
 if(p.macros.length>100)errors.push('宏数量超过静态分析的 100 个目录槽。');
 p.macros.forEach((m,index)=>{
  const name=m?.name||`第 ${index+1} 个宏`,prefix=`宏“${name}”`;
  if(typeof m?.id!=='string'||!m.id||ids.has(m.id))errors.push(`${prefix}的标识无效或重复。`);else{ids.add(m.id);byId.set(m.id,index);}
  const events=Array.isArray(m?.events)?m.events:[];if(!events.length)errors.push(`${prefix}没有事件。`);if(events.length>1000)errors.push(`${prefix}超过 1000 项事件。`);
  if(!m?.repeat||!['once','count','toggle'].includes(m.repeat.mode)||!Number.isInteger(m.repeat.count)||m.repeat.count<1||m.repeat.count>255)errors.push(`${prefix}的播放设置无效。`);
  const held=new Set();let wireCount=0,previousAction=false;
  events.forEach((e,i)=>{
   const where=`${prefix}第 ${i+1} 项`;let action=false,key=null,down=false;
   if(e?.type==='延时'){if(!Number.isInteger(e.value)||e.value<0||e.value>65535)errors.push(`${where}延时无效。`);}
   else if(e?.type==='按下'||e?.type==='释放'){action=true;const usage=macroKeyUsage(e.value);if(usage===null)errors.push(`${where}按键“${String(e.value)}”尚不支持编码。`);else key=`key:${usage}`;down=e.type==='按下';}
   else if(e?.type==='鼠标按下'||e?.type==='鼠标释放'){action=true;if(!['左键','中键','右键'].includes(e.value))errors.push(`${where}鼠标按键无效。`);else key=`mouse:${e.value}`;down=e.type==='鼠标按下';}
   else errors.push(`${where}事件类型无效。`);
   if(key){if(down){if(held.has(key))errors.push(`${where}重复按下，缺少释放。`);held.add(key);}else if(!held.delete(key))errors.push(`${where}没有对应的按下事件。`);}
   if(action&&previousAction)wireCount++;wireCount++;previousAction=action;
  });
  if(held.size)errors.push(`${prefix}有 ${held.size} 个按键或鼠标按钮没有释放。`);
  if(events.length)bytes+=8+wireCount*4;
  slots.push({index,name,events:events.length,eventList:events.slice(0,20),wireCount,repeat:m?.repeat});
 });
 const padded=(Math.floor(bytes/64)+(bytes%64===0?1:2))*64;
 if(padded>0xe00)errors.push(`按当前静态规则估算数据为 ${padded} 字节，超过本地编码器的 3584 字节上限。`);
 for(const layerName of ['top','fn'])for(const [id,m] of Object.entries(p.mapping?.[layerName]||{})){
  const k=keys.find(x=>String(x.key_index)===id),label=k?labelFor(k):`索引 ${id}`;
  if(!k||k.key_index===96)errors.push(`${layerName==='top'?'基础层':'Fn 层'} ${label} 不能用于此预览。`);
  if(m?.type==='宏定义'){
   const index=byId.get(m.value);if(index===undefined)errors.push(`${layerName==='top'?'基础层':'Fn 层'} ${label} 引用了不存在的宏。`);
   if(layerName==='fn'&&k?.fnlayer_disable)errors.push(`Fn 层 ${label} 在原配置中不可编辑。`);
   bindings.push({layer:layerName,label,index,keyIndex:k?.key_index,macroId:m.value,name:index===undefined?'宏不存在':slots[index].name});
  }else if(layerName==='top'&&m?.type!=='默认功能'&&m?.type!=='键盘按键')errors.push(`基础层 ${label} 的“${m?.type||'未知功能'}”尚不能纳入写入预览。`);
  else if(layerName==='top'&&m?.type==='键盘按键'){
   const target=keys.find(x=>String(x.code)===m.value&&x.code>=4&&x.code<=164);
   if(!target)errors.push(`基础层 ${label} 的目标按键无效。`);else otherTop.push({label,target:labelFor(target),keyIndex:k?.key_index,usage:target.code});
  }
 }
 if(p.macros.length&&!bindings.some(b=>b.layer==='top'&&b.index!==undefined))errors.push('当前没有有效的基础层宏绑定，无法通过基础层按键触发宏。');
 return {errors,slots,bindings,otherTop,bytes,padded};
}
function macroSyncRequest(p=active()){
 const d=macroPreviewDraft(p);
 return {clearMacroTable:p.macros.length===0,macros:p.macros.map(m=>({id:m.id,events:m.events.map(e=>({type:e.type,value:e.value})),repeat:{mode:m.repeat.mode,count:m.repeat.count}})),
  bindings:d.bindings.filter(b=>b.layer==='top').map(b=>({keyIndex:b.keyIndex,macroId:b.macroId})).sort((a,b)=>a.keyIndex-b.keyIndex),
  mappings:d.otherTop.map(m=>({keyIndex:m.keyIndex,usage:m.usage})).sort((a,b)=>a.keyIndex-b.keyIndex)};
}
function macroSyncBlockReason(d=macroPreviewDraft(active())){
 if(recording)return '请先停止录制';
 if(macroBusy||keymapBusy||lightingBusy)return '正在与键盘通信';
 if(deviceChecking)return '正在检测设备';
 if(!window.__TAURI__?.core?.invoke)return '请在桌面应用中同步宏';
 if(!device?.connected)return '请先使用 USB 有线连接并检测键盘';
 if(page!=='macro')return '请在宏管理器中同步';
 if(d.errors.length)return `请先处理 ${d.errors.length} 项配置问题`;
 return '';
}
function macroPreviewControls(){const clear=active().macros.length===0;return `<div class="divider"></div><div class="soft-note warning">${icon('info')}<span><b>整表同步</b> · 宏同步会覆盖设备宏表与基础层；请先检查全部内容和影响。本次在 F12 上验证了播放一次及三次；其他按键、动作和模式尚未逐一验证。</span></div><button class="subtle-button" id="macro-preview" ${recording||macroBusy?'disabled':''}>${macroBusy?'正在同步宏…':clear?'检查并写入空宏表':'检查并同步宏'}</button><p class="sync-result" id="macro-result" role="status" aria-live="polite">${esc(macroOutcome||'')}</p><dialog id="macro-preview-dialog" aria-labelledby="macro-preview-title"><div class="keymap-review-content"><h2 id="macro-preview-title">${clear?'确认写入空宏表':'确认宏同步范围'}</h2><div id="macro-preview-body"></div><p class="sync-hint" id="macro-review-reason"></p><div class="actions-row"><button type="button" class="subtle-button" id="macro-preview-close">取消</button><button type="button" class="primary-button" id="macro-sync-confirm">${clear?'确认写入并替换基础层':'确认替换并同步'}</button></div></div></dialog>`;}
function showMacroPreview(){
 if(recording||macroBusy)return;const p=active(),d=macroPreviewDraft(p),reason=macroSyncBlockReason(d);
 macroReviewSnapshot=d.errors.length?null:JSON.stringify({profileId:p.id,request:macroSyncRequest(p)});
 const rows=d.slots.map(s=>{
  const playback=s.repeat?.mode==='count'?`播放 ${s.repeat.count} 次`:s.repeat?.mode==='toggle'?'再次按键时停止':s.repeat?.mode==='once'?'播放一次':'播放模式无效';
  const events=s.eventList.map(e=>`<li>${esc(e?.type)} · ${esc(e?.type==='延时'?`${e.value} ms`:e?.value)}</li>`).join('');
  return `<li><details><summary>槽 ${s.index} · ${esc(s.name)}：${s.events} 项事件，估算 ${s.wireCount} 条编码 · ${esc(playback)}</summary><ul>${events}</ul>${s.events>20?`<p>仅显示前 20 项；其余 ${s.events-20} 项请在宏编辑器查看。</p>`:''}</details></li>`;
 }).join('');
 const bindings=d.bindings.map(b=>`<li>${b.layer==='top'?'基础层':'Fn 层'} ${esc(b.label)} → ${esc(b.name)}${b.index===undefined?'':`（槽 ${b.index}）`}${b.layer==='fn'?'（仅草稿，不写入）':''}</li>`).join('');
 const otherTop=d.otherTop.map(x=>`<li>基础层 ${esc(x.label)} → ${esc(x.target)}</li>`).join('');
 $('#macro-preview-body').innerHTML=`<div class="soft-note warning"><span><b>${p.macros.length?'将替换设备整个宏表和整个基础层映射。':'将发送空宏表以替换设备宏表，并替换整个基础层映射。'}</b> 未列出的基础层键将恢复默认；设备配置无法从设备读回或备份。Fn 层草稿不会写入，但更改宏表槽位可能改变 Fn 层已有宏绑定。宏表和基础层分两步写入，任何一步失败都可能留下部分更新的状态，不能自动回滚，请检查键盘。</span></div>${p.macros.length?'':'<p>空宏表写入已获本次设备确认；应用尚未读回，无法证明设备中所有宏数据已物理擦除。</p>'}<p>当前方案：${esc(p.name)} · ${d.slots.length} 个宏 · 静态估算 ${d.padded??0} / 3584 字节；实际容量和其他组合尚未验证。同一宏的播放模式目前由所有引用它的按键共享。</p><p><b>宏目录（槽位按本地列表顺序）</b></p>${rows?`<ul class="keymap-review-list">${rows}</ul>`:'<p>没有宏。</p>'}<p><b>本地宏绑定</b></p>${bindings?`<ul class="keymap-review-list">${bindings}</ul>`:'<p>没有宏绑定。</p>'}<p><b>其他基础层映射</b></p>${otherTop?`<ul class="keymap-review-list">${otherTop}</ul>`:'<p>没有其他基础层映射。</p>'}${d.errors.length?`<div class="keymap-errors" role="alert"><b>需要处理的项目</b><ul>${d.errors.map(x=>`<li>${esc(x)}</li>`).join('')}</ul></div>`:'<p>本地格式检查通过；设备尚未读回，其他事件及模式的执行效果仍需验证。</p>'}`;
 $('#macro-review-reason').textContent=reason;
 $('#macro-sync-confirm').disabled=!!reason;
 $('#macro-preview-dialog').showModal();
}
async function confirmMacroSync(){
 const d=macroPreviewDraft(active()),reason=macroSyncBlockReason(d);
 if(reason){$('#macro-preview-dialog')?.close();macroReviewSnapshot=null;toast(reason);render();return}
 const profileId=active().id,request=macroSyncRequest(active());
 if(!macroReviewSnapshot||macroReviewSnapshot!==JSON.stringify({profileId,request})){$('#macro-preview-dialog')?.close();macroReviewSnapshot=null;toast('方案已变化，请重新检查同步范围');render();return}
 const requestEpoch=syncEpoch;macroReviewSnapshot=null;$('#macro-preview-dialog')?.close();keymapOutcome=null;macroBusy=true;window.__KEYSTUDIO_MACRO_BUSY__=true;macroOutcomePersistent=false;macroOutcomeFresh=false;macroOutcome='正在写入宏表与基础层…';render();
 try{
  const result=await window.__TAURI__.core.invoke('sync_macros',{request});
  if(!result?.applied)throw Error(result?.message||'设备未确认');
  const current=active(),same=current.id===profileId&&!macroPreviewDraft(current).errors.length&&JSON.stringify(macroSyncRequest(current))===JSON.stringify(request);
  if(requestEpoch!==syncEpoch||!same){macroOutcomeFresh=false;macroOutcomePersistent=true;macroOutcome='先前宏写入已获设备确认，但设备或草稿状态已变化，请检查键盘；尚未读回或验证实体按键执行。';if(!document.hidden)toast(macroOutcome)}
  else {macroOutcomeFresh=true;macroOutcomePersistent=false;macroOutcome='宏表和基础层命令已获设备确认，尚未读回或验证实体按键执行。';toast(macroOutcome)}
 }catch(e){macroOutcomeFresh=false;macroOutcomePersistent=true;macroOutcome=`宏同步失败：${String(e)}。宏表和基础层可能已部分更新，请检查键盘。`;if(!document.hidden)toast(macroOutcome)}
 finally{macroBusy=false;window.__KEYSTUDIO_MACRO_BUSY__=false;render();refreshAfterWrite()}
}

function render(){renderNav();let html=page==='light'?lighting():page==='keys'?mapping():page==='macro'?macroView():page==='profiles'?profilesView():settingsView();$('#content').innerHTML=html;bindContent();updateStatus();}
function bindContent(){
 $('#profile-select')?.addEventListener('change', e=>{stopRecording('切换方案，录制已停止');state.activeId=e.target.value;macroId=null;invalidateSyncResults();save();render()});
 document.querySelectorAll('[data-key]').forEach(el=>el.addEventListener('click',()=>{selected=Number(el.dataset.key);render()}));
 document.querySelectorAll('[data-layer]').forEach(el=>el.addEventListener('click',()=>{layer=el.dataset.layer;invalidateSyncResults();render()}));
 document.querySelectorAll('[data-effect]').forEach(el=>el.addEventListener('click',()=>{active().light.effect=el.dataset.effect;invalidateSyncResults();save();render()}));
 $('#effect-select')?.addEventListener('change',e=>{active().light.effect=e.target.value;invalidateSyncResults();save();render()});
 for(const field of ['brightness','speed']) $('#'+field)?.addEventListener('input',e=>{active().light[field]=Number(e.target.value);$('#'+field+'-value').textContent=e.target.value+'%'+(field==='speed'?' · '+lightLevel(e.target.value)+'/15':'');invalidateSyncResults();save();updateStatus()});
 $('#random-color')?.addEventListener('change',e=>{active().light.randomColor=e.target.value==='true';invalidateSyncResults();save();render()});
 $('#direction')?.addEventListener('change',e=>{active().light.direction=e.target.value;invalidateSyncResults();save();render()});
 $('#verified-setup')?.addEventListener('click',()=>{const l=active().light;l.speed=67;invalidateSyncResults();const saved=save();render();if(saved)toast('草稿速度已设为 10/15')});
 function setColor(c){if(!/^#[0-9a-f]{6}$/i.test(c))return;invalidateSyncResults();if(active().light.effect==='逐键自定义')active().light.perKey[selected]=c;else active().light.color=c;save();render()}
 $('#color')?.addEventListener('change',e=>setColor(e.target.value));document.querySelectorAll('[data-color]').forEach(el=>el.addEventListener('click',()=>setColor(el.dataset.color)));
 $('#clear-key-colors')?.addEventListener('click',()=>{active().light.perKey={};invalidateSyncResults();const saved=save();render();if(saved)toast('已重置逐键颜色草稿')});
 $('#mapping-type')?.addEventListener('change',e=>{if(e.target.value==='默认功能')delete active().mapping[layer][selected];else active().mapping[layer][selected]={type:e.target.value,value:''};invalidateSyncResults();save();render()});
 $('#mapping-value')?.addEventListener('change',e=>{const m=active().mapping[layer][selected];if(m){m.value=e.target.value;invalidateSyncResults();const saved=save();render();if(saved)toast('按键草稿已保存')}});
 $('#reset-mapping')?.addEventListener('click',()=>{delete active().mapping[layer][selected];invalidateSyncResults();const saved=save();render();if(saved)toast('已恢复此按键的默认草稿')});
 $('#keymap-sync')?.addEventListener('click',openKeymapReview);
 $('#keymap-review-cancel')?.addEventListener('click',()=>$('#keymap-review')?.close());
 $('#keymap-review-confirm')?.addEventListener('click',confirmKeymapReview);
 $('#macro-preview')?.addEventListener('click',showMacroPreview);
 $('#macro-preview-close')?.addEventListener('click',()=>{macroReviewSnapshot=null;$('#macro-preview-dialog')?.close()});
 $('#macro-sync-confirm')?.addEventListener('click',confirmMacroSync);
 $('#add-macro')?.addEventListener('click',()=>{if(active().macros.length>=MAX_MACROS){toast(`一个方案最多支持 ${MAX_MACROS} 个宏`);return}let name=prompt('为新宏命名','新建宏');if(name===null)return;name=name.trim().slice(0,60);if(!name){toast('名称不能为空');return}stopRecording('切换宏，录制已停止');let m={id:uid(),name,events:[],repeat:{mode:'once',count:1}};active().macros.push(m);macroId=m.id;save();render()});
 document.querySelectorAll('[data-macro]').forEach(el=>el.addEventListener('click',()=>{stopRecording('切换宏，录制已停止');macroId=el.dataset.macro;render()}));
 $('#rename-macro')?.addEventListener('click',()=>{const m=active().macros.find(x=>x.id===macroId);let name=prompt('重命名宏',m.name);if(name===null)return;if(!name.trim()){toast('名称不能为空');return}m.name=name.trim().slice(0,60);save();render()});
 $('#delete-macro')?.addEventListener('click',()=>{if(!confirm('删除这个宏？关联此宏的按键将恢复为默认草稿。'))return;stopRecording('删除宏，录制已停止');const p=active(),deletedId=macroId;let cleared=0;for(const layerName of ['top','fn']){for(const [id,m] of Object.entries(p.mapping[layerName])){if(m.type==='宏定义'&&m.value===deletedId){delete p.mapping[layerName][id];cleared++}}}p.macros=p.macros.filter(x=>x.id!==deletedId);macroId=null;invalidateSyncResults();const saved=save();render();if(saved)toast(cleared?`宏已删除，已清除 ${cleared} 个关联按键的草稿映射`:'宏已删除')});
 $('#record-macro')?.addEventListener('click',()=>{if(recording){stopRecording();render();return}pressed.clear();recordingMacro=active().macros.find(x=>x.id===macroId)||null;if(!recordingMacro||!canAddMacroEvents(recordingMacro,2)){recordingMacro=null;return}recording=true;recordStart=performance.now();render();toast('正在录制本窗口的按键，按 Esc 停止')});
 $('#add-key-event')?.addEventListener('click',()=>{let m=active().macros.find(x=>x.id===macroId);if(!canAddMacroEvents(m,2))return;let val=prompt('输入按键名称，例如 A 或 Enter','A');if(val===null||!val.trim())return;m.events.push({type:'按下',value:val.trim().slice(0,50)},{type:'释放',value:val.trim().slice(0,50)});save();render()});
 $('#repeat-mode')?.addEventListener('change',e=>{const m=active().macros.find(x=>x.id===macroId);m.repeat.mode=e.target.value;save();render()});
 $('#repeat-count')?.addEventListener('change',e=>{const n=Number(e.target.value);if(!Number.isInteger(n)||n<1||n>255){toast('请输入 1–255 的整数');e.target.value=active().macros.find(x=>x.id===macroId).repeat.count;return}active().macros.find(x=>x.id===macroId).repeat.count=n;save()});
 $('#mouse-event-button')?.addEventListener('change',e=>{mouseButton=e.target.value});
 for(const [id,type] of [['mouse-event-down','鼠标按下'],['mouse-event-up','鼠标释放']]) $('#'+id)?.addEventListener('click',()=>{const m=active().macros.find(x=>x.id===macroId);if(!canAddMacroEvents(m,1))return;m.events.push({type,value:$('#mouse-event-button').value});save();render()});
 $('#add-delay-event')?.addEventListener('click',()=>{const m=active().macros.find(x=>x.id===macroId);if(!canAddMacroEvents(m,1))return;let val=prompt('延时毫秒数','100');if(val===null)return;let n=Number(val);if(!Number.isFinite(n)||n<0||n>65535){toast('请输入 0–65535 的数字');return}m.events.push({type:'延时',value:Math.round(n)});save();render()});
 document.querySelectorAll('[data-event-delete]').forEach(el=>el.addEventListener('click',()=>{active().macros.find(x=>x.id===macroId).events.splice(Number(el.dataset.eventDelete),1);save();render()}));
 for(const dir of ['up','down'])document.querySelectorAll(`[data-event-${dir}]`).forEach(el=>el.addEventListener('click',()=>{const a=active().macros.find(x=>x.id===macroId).events,i=Number(el.dataset[dir==='up'?'eventUp':'eventDown']),j=i+(dir==='up'?-1:1);if(j<0||j>=a.length)return;[a[i],a[j]]=[a[j],a[i]];save();render()}));
 document.querySelectorAll('[data-profile]').forEach(el=>el.addEventListener('click',()=>{stopRecording('切换方案，录制已停止');state.activeId=el.dataset.profile;macroId=null;invalidateSyncResults();save();render()}));
 $('#new-profile')?.addEventListener('click',()=>{let n=prompt('为配置方案命名','新配置方案');if(n===null)return;if(!n.trim()){toast('名称不能为空');return}stopRecording('切换方案，录制已停止');let p=newProfile(n.trim().slice(0,60));state.profiles.push(p);state.activeId=p.id;macroId=null;invalidateSyncResults();save();render()});
 $('#rename-profile')?.addEventListener('click',()=>{let n=prompt('重命名配置方案',active().name);if(n===null)return;if(!n.trim()){toast('名称不能为空');return}active().name=n.trim().slice(0,60);save();render()});
 $('#duplicate-profile')?.addEventListener('click',()=>{stopRecording('复制方案，录制已停止');const p=structuredClone(active());p.id=uid();p.name=`${p.name.slice(0,57)} 副本`;state.profiles.push(p);state.activeId=p.id;macroId=null;invalidateSyncResults();const saved=save();render();if(saved)toast('已复制方案')});
 $('#delete-profile')?.addEventListener('click',()=>{if(state.profiles.length===1||!confirm('删除当前方案及其本地草稿？'))return;stopRecording('删除方案，录制已停止');state.profiles=state.profiles.filter(x=>x.id!==state.activeId);state.activeId=state.profiles[0].id;macroId=null;invalidateSyncResults();save();render()});
 $('#export-profile')?.addEventListener('click',async()=>{
  if(profileExporting)return;
  const profile=active(), contents=JSON.stringify({format:'keystudio-profile',version:1,profile},null,2);
  if(!window.__TAURI__?.core?.invoke){
   const blob=new Blob([contents],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');
   a.href=url;a.download=`${profile.name.replace(/[\\/:*?"<>|]/g,'_')}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
   profileExportStatus='已请求下载，请在浏览器下载列表中查看。';render();toast(profileExportStatus);return;
  }
  profileExporting=true;profileExportStatus='请选择方案文件的保存位置。';render();
  try{
   const path=await window.__TAURI__.core.invoke('export_profile',{name:profile.name,contents});
   profileExportStatus=path?`方案已保存至：${path}`:'已取消导出。';
   toast(path?'方案已导出，保存位置见下方。':'已取消导出');
  }catch(err){profileExportStatus=`导出失败：${String(err)}`;toast(profileExportStatus)}
  finally{profileExporting=false;render()}
 });
 $('#import-profile')?.addEventListener('click',()=>$('#import-file').click());
 $('#refresh-settings')?.addEventListener('click',refreshDevice);
}
function keymapDraft(){
 const items=[],errors=[]; const layout=new Map(keys.map(k=>[String(k.key_index),k]));
 for(const [id,m] of Object.entries(active().mapping.top)){
  const k=layout.get(id), label=k?labelFor(k):`索引 ${id}`;
  if(!k||k.key_index===96){errors.push(`${label}：该物理按键尚不支持同步`);continue}
  if(!m||m.type==='默认功能')continue;
  if(m.type!=='键盘按键'){errors.push(`${label}：${m.type||'未知类型'}尚不支持设备同步`);continue}
  const usage=typeof m.value==='string' && /^\d+$/.test(m.value)?Number(m.value):NaN;
  if(!Number.isInteger(usage)||usage<4||usage>164){errors.push(`${label}：请选择支持的普通键盘目标（修饰键和 Fn 尚不支持）`);continue}
  const target=keys.find(v=>v.code===usage);
  if(!target){errors.push(`${label}：目标按键不在当前布局中`);continue}
  items.push({keyIndex:k.key_index,usage,label,target:labelFor(target)});
 }
 items.sort((a,b)=>a.keyIndex-b.keyIndex);return {items,errors};
}
function keymapBlockReason(){
 if(!KEYMAP_HARDWARE_VALIDATED)return '基础层写入正在等待实机验证';
 if(keymapBusy||lightingBusy||macroBusy)return '正在与键盘通信';
 if(deviceChecking)return '正在检测设备';
 if(!window.__TAURI__?.core?.invoke)return '请在桌面应用中替换基础层';
 if(!device?.connected)return '请先使用 USB 有线连接并检测键盘';
 if(page!=='keys'||layer!=='top')return '请切换到基础层进行替换';
 const draft=keymapDraft();if(draft.errors.length)return `请先处理 ${draft.errors.length} 项不支持的映射`;
 return '';
}
function keymapControls(){
 const draft=keymapDraft(),reason=keymapBlockReason();
 return `<div class="soft-note warning keymap-warning">${icon('info')}<span><b>替换基础层整张映射表</b>：将写入当前方案中的普通键盘映射，未列出的基础层按键恢复默认；设备已有的其他基础层映射无法保留或读取。Fn 层和宏不会写入。已实测 F12→A 可输出 a；提交空基础层映射表后，F12 不再输出 a。其他组合及设备配置读回尚未验证。如需保留现有映射，请先另行记录；本应用无法读出或备份设备中的现有映射。</span></div>${draft.errors.length?`<div class="keymap-errors" role="alert"><b>以下项目不能同步，请修改或恢复默认：</b><ul>${draft.errors.map(e=>`<li>${esc(e)}</li>`).join('')}</ul></div>`:''}<button class="subtle-button keymap-sync" id="keymap-sync" ${reason?'disabled':''}>${keymapBusy?'正在替换…':'检查并替换基础层'}</button><p class="sync-hint" id="keymap-hint">${esc(reason||`当前有 ${draft.items.length} 项普通映射；确认前会再次展示写入范围。`)}</p><p class="sync-result" id="keymap-result" role="status" aria-live="polite">${esc(keymapOutcome||'')}</p><dialog id="keymap-review" aria-labelledby="keymap-review-title"><form method="dialog" class="keymap-review-content"><h2 id="keymap-review-title">确认替换基础层？</h2><p>这会覆盖设备的基础层整张映射表。下列项目之外的基础层按键将恢复默认，设备原有映射不能读取或保留。Fn 层和宏不会写入。</p><p><b>当前方案：${esc(active().name)}</b> · ${draft.items.length} 项普通映射</p>${draft.items.length?`<ul class="keymap-review-list">${draft.items.map(x=>`<li>${esc(x.label)} → ${esc(x.target)}</li>`).join('')}</ul>`:'<p>当前没有自定义映射：执行后整个基础层将恢复默认。</p>'}<div class="actions-row"><button type="button" class="subtle-button" id="keymap-review-cancel">取消</button><button type="button" class="primary-button" id="keymap-review-confirm">确认替换基础层</button></div></form></dialog>`;
}
function openKeymapReview(){const reason=keymapBlockReason();if(reason){toast(reason);return}$('#keymap-review').showModal();}
async function confirmKeymapReview(){
 const reason=keymapBlockReason();if(reason){$('#keymap-review')?.close();toast(reason);render();return}
 const draft=keymapDraft(),request={mappings:draft.items.map(({keyIndex,usage})=>({keyIndex,usage}))},profileId=active().id,requestEpoch=syncEpoch;
 $('#keymap-review')?.close();invalidateMacroOutcome();keymapBusy=true;keymapOutcome='正在替换基础层映射…';render();
 try{const result=await window.__TAURI__.core.invoke('replace_top_keymap',{request});if(!result?.applied)throw Error(result?.message||'设备未确认');const latest=keymapDraft(),same=active().id===profileId&&!latest.errors.length&&JSON.stringify(latest.items.map(({keyIndex,usage})=>({keyIndex,usage})))===JSON.stringify(request.mappings);if(requestEpoch!==syncEpoch){keymapOutcome=null;if(!document.hidden)toast('设备状态或草稿已变化，请重新检测后确认同步结果')}else{keymapOutcome=same?'基础层命令已获设备确认，尚未读回验证。':'之前的基础层命令已获设备确认；当前草稿已更改，尚未同步。';toast(keymapOutcome)}}catch(e){keymapOutcome=`替换失败：${String(e)}。设备状态可能已改变，请检查键盘。`;toast(keymapOutcome)}finally{keymapBusy=false;render();refreshAfterWrite()}
}
// The device's original nonzero menu branch provides these mode bytes.
// Seven modes have been observed under specific settings on this keyboard; other modes remain experimental.
const LIGHT_MODES={'关闭背光':'off','静态恒亮':'static','单点亮':'single_on','单熄灭':'single_off','繁星点点':'stars','漫天飞雪':'snowfall','百花争艳':'blossoms','动态呼吸':'breathing','光谱循环':'spectrum','彩泉涌动':'fountain','多彩纵横':'rainbow_lines','随波逐流':'wave','峰回路转':'winding','一触即发':'trigger','一石二鸟':'double_effect','涟漪扩散':'ripple','川流不息':'flowing','重峦叠嶂':'mountains','斜风细雨':'drizzle','来回穿梭':'shuttle'};
const DIRECTION_CODES={right:0,left:1,up:2,down:3};
function allowedDirections(effect){return effect==='多彩纵横'?['up','down']:['right','left'];}
function directionOptions(light){const valid=allowedDirections(light.effect),labels={right:'向右',left:'向左',up:'向上（效果未确认）',down:'向下（效果未确认）'};return `${valid.includes(light.direction)?'':'<option value="" selected disabled>请选择此模式的方向</option>'}${valid.map(d=>`<option value="${d}" ${light.direction===d?'selected':''}>${labels[d]}</option>`).join('')}`;}
const VERIFIED_LIGHT_MODES=new Set(['静态恒亮','随波逐流','动态呼吸','光谱循环','关闭背光','单点亮','单熄灭','繁星点点','涟漪扩散']);
const OBSERVED_LIGHT_MODES=new Set(['漫天飞雪','百花争艳','彩泉涌动','多彩纵横','峰回路转','一触即发','一石二鸟','川流不息','重峦叠嶂','斜风细雨','来回穿梭']);
function lightModeLabel(name){return !LIGHT_MODES[name]?'（仅草稿）':VERIFIED_LIGHT_MODES.has(name)?'':OBSERVED_LIGHT_MODES.has(name)?'（已观察到变化）':'（待实测）';}
const lightLevel = value => Math.max(0,Math.min(15,Math.round(Number(value)*15/100)));
function lightingRequest(){const l=active().light;const color=l.color;return {mode:LIGHT_MODES[l.effect],brightness:lightLevel(l.brightness),speed:lightLevel(l.speed),red:parseInt(color.slice(1,3),16),green:parseInt(color.slice(3,5),16),blue:parseInt(color.slice(5,7),16),randomColor:l.randomColor,direction:DIRECTION_CODES[l.direction]};}
function lightingBlockReason(){const l=active().light;if(macroBusy)return '正在同步宏和基础层';if(keymapBusy)return '正在写入基础层映射';if(lightingBusy)return '正在发送灯效设置';if(deviceChecking)return '正在检测设备';if(!window.__TAURI__?.core?.invoke)return '请在桌面应用中使用灯效同步';if(!device?.connected)return '请先使用 USB 有线连接并检测键盘';if(page!=='light')return '请在灯光工坊同步灯效';if(!LIGHT_MODES[l.effect])return '当前模式仅可保存为本地草稿，尚不可同步';if(!allowedDirections(l.effect).includes(l.direction))return l.effect==='多彩纵横'?'原方向不适用于多彩纵横，请选择向上或向下':'原方向不适用于此模式，请选择向右或向左';return '';}
function updateStatus(){for(const id of ['refresh','refresh-settings']){const button=$('#'+id);if(button)button.disabled=deviceChecking||lightingBusy||keymapBusy||macroBusy}const connected=!!device?.connected;for(const id of ['side-dot','top-dot'])$('#'+id)?.classList.toggle('online',connected);$('#side-status').textContent=connected?'已连接 · USB':'未连接';$('#top-status').textContent=connected?'设备已连接':'未检测到设备';const reason=lightingBlockReason(),button=$('#sync');button.disabled=!!reason;button.title=reason||'写入当前模式、亮度、速度、颜色、颜色方式及方向';button.innerHTML=`${icon('sync')}<span>${lightingBusy?'正在同步…':'同步灯效'}</span>`;const hint=$('#lighting-hint');if(hint)hint.textContent=reason||'将按上述全部参数写入设备；亮度和速度会转换为 0–15 级。';const lightResult=$('#lighting-result');if(lightResult)lightResult.textContent=lightingOutcome||'';const macroDialog=$('#macro-preview-dialog');if(macroDialog?.open){const d=macroPreviewDraft(active());let macroReason=macroSyncBlockReason(d);if(!macroReason&&(!macroReviewSnapshot||macroReviewSnapshot!==JSON.stringify({profileId:active().id,request:macroSyncRequest(active())})))macroReason='方案已变化，请关闭并重新检查同步范围';const confirm=$('#macro-sync-confirm'),reviewReason=$('#macro-review-reason');if(confirm)confirm.disabled=!!macroReason;if(reviewReason)reviewReason.textContent=macroReason}const keyButton=$('#keymap-sync');if(keyButton){const keyReason=keymapBlockReason();keyButton.disabled=!!keyReason;const keyHint=$('#keymap-hint');if(keyHint)keyHint.textContent=keyReason||`当前有 ${keymapDraft().items.length} 项普通映射；确认前会再次展示写入范围。`;const keyResult=$('#keymap-result');if(keyResult)keyResult.textContent=keymapOutcome||'';}}
async function applyLighting(){const reason=lightingBlockReason();if(reason){toast(reason);return}const request=lightingRequest(),profileId=active().id,requestEpoch=syncEpoch;lightingBusy=true;lightingOutcome='正在发送灯效设置…';render();try{const result=await window.__TAURI__.core.invoke('apply_lighting',{request});if(!result?.applied)throw Error(result?.message||'设备未确认');const current=active();const matches=current.id===profileId && JSON.stringify(lightingRequest())===JSON.stringify(request);if(requestEpoch!==syncEpoch){lightingOutcome=null;if(!document.hidden)toast('设备状态或草稿已变化，请重新检测后确认同步结果')}else{lightingOutcome=matches?'灯效命令已获设备确认，尚未读回验证。':'先前灯效命令已获设备确认；当前草稿已更改，尚未同步。';toast(lightingOutcome)}}catch(e){lightingOutcome=`同步失败：${String(e)}。设备状态可能已改变，请检查键盘。`;toast(lightingOutcome)}finally{lightingBusy=false;render();refreshAfterWrite()}}
$('#sync').addEventListener('click',applyLighting);
function refreshAfterWrite(){deviceRefreshPending=true;if(!document.hidden)void refreshDevice()}
function deviceFingerprint(value){return value?.connected?[value.vendor_id,value.product_id,value.manufacturer,value.product,value.version,value.interface,value.usage_page,value.usage,value.feature_report_length].join('|'):null;}
async function refreshDevice({notifyFailure=false}={}){const invoke=window.__TAURI__?.core?.invoke;if(!invoke){device={connected:false,message:'浏览器预览模式'};updateStatus();return}if(deviceChecking)return;if(lightingBusy||keymapBusy||macroBusy){deviceRefreshPending=true;return}deviceRefreshPending=false;deviceChecking=true;updateStatus();try{const previous=deviceFingerprint(device);const next=await invoke('get_device_status');const current=deviceFingerprint(next);if(device!==null&&(!current||previous!==current))invalidateSyncResults();device=next}catch(e){invalidateSyncResults();device={connected:false,message:String(e)};if(notifyFailure)toast('设备检测暂不可用')}finally{deviceChecking=false;updateStatus();if(page==='settings')render()}}
if(window.__TAURI__?.core?.invoke){setInterval(()=>{if(!document.hidden)refreshDevice()},DEVICE_POLL_INTERVAL_MS);document.addEventListener('visibilitychange',()=>{if(document.hidden){invalidateSyncResults();updateStatus()}else refreshDevice()});}
$('#nav').addEventListener('click',e=>{const button=e.target.closest('[data-page]');if(!button)return;stopRecording('切换页面，录制已停止');page=button.dataset.page;render()});
$('#refresh').innerHTML=icon('refresh');$('#refresh').addEventListener('click',async()=>{await refreshDevice({notifyFailure:true});toast(device?.connected?'已检测到键盘':'未检测到键盘')});$('#sync-icon').innerHTML=icon('sync');
function validateImportedProfile(data){
 const fail=detail=>{throw Error(`方案内容无效：${detail}`)};
 const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
 const short=(v,max=60)=>typeof v==='string'&&v.trim().length>0&&v.length<=max;
 const hex=v=>typeof v==='string'&&/^#[0-9a-f]{6}$/i.test(v);
 const p=data?.profile;
 if(!obj(data)||data.format!=='keystudio-profile'||data.version!==1||!obj(p))fail('不是受支持的方案格式');
 if(!short(p.name,1024)||!obj(p.light)||!obj(p.mapping)||!Array.isArray(p.macros))fail('缺少必要字段');
 const l=p.light;
 if((l.randomColor!==undefined&&typeof l.randomColor!=='boolean')||(l.direction!==undefined&&!Object.hasOwn(DIRECTION_CODES,l.direction)))fail('颜色方式或方向不正确');
 if(!allEffects.includes(l.effect)||!hex(l.color)||!Number.isFinite(l.brightness)||l.brightness<0||l.brightness>100||!Number.isFinite(l.speed)||l.speed<0||l.speed>100||!obj(l.perKey))fail('灯效参数不正确');
 const indices=new Set(keys.map(k=>String(k.key_index))); const perKey={};
 for(const [id,color] of Object.entries(l.perKey)){if(!indices.has(id)||!hex(color))fail('逐键颜色不正确');perKey[id]=color;}
 const allowedTypes=['默认功能','禁用按键','键盘按键','宏定义','鼠标功能','多媒体','Windows 快捷方式']; const mapping={top:{},fn:{}};
 for(const layerName of ['top','fn']){if(!obj(p.mapping[layerName]))fail('按键层不正确');for(const [id,m] of Object.entries(p.mapping[layerName])){if(!indices.has(id)||!obj(m)||!allowedTypes.includes(m.type)||typeof m.value!=='string'||m.value.length>100)fail('按键映射不正确');mapping[layerName][id]={type:m.type,value:m.value};}}
 const ids=new Set(); const macros=p.macros.map(m=>{if(!obj(m)||!short(m.id,100)||ids.has(m.id)||!short(m.name)||!Array.isArray(m.events))fail('宏内容不正确');ids.add(m.id);const events=m.events.map(e=>{if(!obj(e)||!['按下','释放','延时','鼠标按下','鼠标释放'].includes(e.type))fail('宏事件不正确');if(e.type==='延时'){if(!Number.isInteger(e.value)||e.value<0||e.value>65535)fail('宏延时不正确');return {type:e.type,value:e.value}}if(e.type==='鼠标按下'||e.type==='鼠标释放'){if(!['左键','中键','右键'].includes(e.value))fail('鼠标事件不正确');return {type:e.type,value:e.value}}if(!short(e.value,100))fail('宏按键不正确');return {type:e.type,value:e.value}});const repeat=m.repeat===undefined?{mode:'once',count:1}:m.repeat;if(!obj(repeat)||!['once','count','toggle'].includes(repeat.mode)||!Number.isInteger(repeat.count)||repeat.count<1||repeat.count>255)fail('宏播放设置不正确');return {id:m.id,name:m.name,events,repeat:{mode:repeat.mode,count:repeat.count}}});
 return {id:uid(),name:p.name.trim(),light:{effect:l.effect,brightness:l.brightness,speed:l.speed,color:l.color,perKey,randomColor:l.randomColor??true,direction:l.direction??'right'},mapping,macros};
}
$('#import-file').addEventListener('change',async e=>{try{const file=e.target.files[0];if(!file)return;if(file.size>16*1024*1024)throw Error('文件过大');const data=JSON.parse(await file.text());const p=validateImportedProfile(data);stopRecording('导入方案，录制已停止');const previousId=state.activeId;state.profiles.push(p);state.activeId=p.id;macroId=null;invalidateSyncResults();if(!save()){state.profiles.pop();state.activeId=previousId;render();return}render();toast('方案已导入本地草稿')}catch(err){toast(`导入失败：${err.message}`)}finally{e.target.value=''}});
window.addEventListener('keydown',e=>{if(!recording||page!=='macro'||e.repeat)return;if(e.key==='Escape'){stopRecording();render();e.preventDefault();return}e.preventDefault();const code=e.code||e.key;if(pressed.has(code))return;const m=recordingMacro;if(!m)return;const now=performance.now(),delay=Math.min(65535,Math.round(now-recordStart));const count=(m.events.length&&delay>0?1:0)+1+2;if(!canAddMacroEvents(m,count)){stopRecording('宏事件已达上限，录制已停止');render();return}pressed.add(code);if(m.events.length&&delay>0)m.events.push({type:'延时',value:delay});m.events.push({type:'按下',value:code});recordStart=now;save();render()});
window.addEventListener('keyup',e=>{const code=e.code||e.key;if(!recording||page!=='macro'||!pressed.has(code))return;e.preventDefault();pressed.delete(code);const m=recordingMacro;if(!m)return;const now=performance.now(),delay=Math.min(65535,Math.round(now-recordStart));if(delay>0)m.events.push({type:'延时',value:delay});m.events.push({type:'释放',value:code});recordStart=now;save();render()});
window.addEventListener('blur',()=>{if(macroOutcomeFresh)invalidateMacroOutcome();if(recording){stopRecording('窗口失去焦点，录制已停止');render()}});
window.addEventListener('beforeunload',()=>{if(recording)stopRecording('窗口关闭，录制已停止')});
try{const response=await fetch('./keyboard-layout.json');if(!response.ok)throw Error('无法加载键盘布局');keys=await response.json();if(!Array.isArray(keys)||!keys.length)throw Error('键盘布局为空');render();refreshDevice()}catch(err){$('#content').innerHTML=`<div class="panel editor-panel"><h1>无法加载键盘布局</h1><p>${esc(err.message)}</p></div>`;}
