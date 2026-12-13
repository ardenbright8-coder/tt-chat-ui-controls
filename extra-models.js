// ≡「额外模型」统一面板：把算变量的文字小模型（MVU）和自动配图（出图）收进同一个二层入口，
// 并提供紧凑的「文字与变量」面板（换模型、思考开关、预设、角色卡底部脚本按钮收纳箱、每轮变量记录）。

import { openImageUnifiedPopup, getImageSummary } from './story-image.js';
import { watchHtml, onWatchChange, watchAction } from './mvu-watch.js';
import { listQrBarButtons, setQrButtonPinned, triggerQrButton } from './chat-tools.js';
import { jumpToMvu } from './more-tools.js';
import { tip } from './tip.js';
import { vlog } from './var-log.js';

const ctx = () => globalThis.SillyTavern?.getContext?.();
const VAR_QUICK_BUTTONS = ['重新处理变量', '重新读取初始变量'];
const GOOGLE_OPENAI_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';
const LOCAL_PLACEHOLDER = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i;

const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function findLiveMvuStoreSettings() {
    for (const el of document.querySelectorAll('#extensions_settings2 .inline-drawer, #extensions_settings .inline-drawer, #extensions_settings2 div, #extensions_settings div')) {
        const app = el.__vue_app__;
        if (!app?._context?.provides) continue;
        for (const sym of [...Object.getOwnPropertySymbols(app._context.provides), ...Object.keys(app._context.provides)]) {
            const val = app._context.provides[sym];
            if (val?._s instanceof Map) {
                for (const store of val._s.values()) {
                    if (store?.settings?.额外模型解析配置) return store.settings;
                }
            }
        }
    }
    if (globalThis.Mvu?.store?.settings?.额外模型解析配置) return globalThis.Mvu.store.settings;
    return null;
}

function readMvu() {
    return findLiveMvuStoreSettings() || ctx()?.extensionSettings?.mvu_settings || null;
}

function mutateMvuSettings(mutator) {
    const targets = [];
    const live = findLiveMvuStoreSettings();
    if (live) targets.push(live);
    const raw = ensureMvuSettings();
    if (raw && !targets.includes(raw)) targets.push(raw);
    for (const mvu of targets) {
        if (!mvu.额外模型解析配置 || typeof mvu.额外模型解析配置 !== 'object') mvu.额外模型解析配置 = {};
        mutator(mvu, mvu.额外模型解析配置);
    }
    ctx()?.saveSettingsDebounced?.();
    return targets[0] || null;
}

function ensureMvuSettings() {
    const c = ctx();
    if (!c?.extensionSettings) return null;
    const mvu = c.extensionSettings.mvu_settings = c.extensionSettings.mvu_settings && typeof c.extensionSettings.mvu_settings === 'object'
        ? c.extensionSettings.mvu_settings
        : {};
    const conf = mvu.额外模型解析配置 = mvu.额外模型解析配置 && typeof mvu.额外模型解析配置 === 'object'
        ? mvu.额外模型解析配置
        : {};
    if (typeof conf.关闭thinking !== 'boolean') conf.关闭thinking = true;
    if (!conf.破限方案) conf.破限方案 = '使用内置破限';
    if (typeof conf.其他预设名称 !== 'string') conf.其他预设名称 = '';
    if (!conf.模型来源) conf.模型来源 = '与插头相同';
    if (typeof conf.模型名称 !== 'string') conf.模型名称 = '';
    if (typeof conf.api地址 !== 'string') conf.api地址 = '';
    return mvu;
}

const isSameAsMain = (conf) => conf?.模型来源 === '与当前API相同' || conf?.模型来源 === '与插头相同';
const isThinkingClosed = (conf) => (conf ? conf.关闭thinking !== false : true);

function currentModelShort() {
    const mvu = readMvu();
    const conf = mvu?.额外模型解析配置;
    if (!conf) return '未设置';
    if (mvu.更新方式 && mvu.更新方式 !== '额外模型解析') return '主模型直出';
    if (isSameAsMain(conf)) return '跟随主聊天';
    return conf.模型名称?.trim() || '未填模型';
}

function currentPresetShort() {
    const conf = readMvu()?.额外模型解析配置;
    if (conf?.破限方案 === '使用其他预设' && conf.其他预设名称?.trim()) return conf.其他预设名称.trim();
    return '不用额外预设';
}

function getTextVarSummary() {
    const mvu = readMvu();
    if (!mvu) return '还没加载 MVU';
    const conf = mvu.额外模型解析配置 || {};
    const think = isThinkingClosed(conf) ? '思考已关' : '思考已开';
    if (mvu.更新方式 && mvu.更新方式 !== '额外模型解析') return `当前：${mvu.更新方式} · ${think}`;
    const model = isSameAsMain(conf) ? '跟随当前主聊天' : (conf.模型名称?.trim() || '未填模型');
    return `${model} · ${think}`;
}

function detectEntryKind(entry) {
    const mapSource = ctx()?.CONNECT_API_MAP?.[entry?.api]?.source || '';
    const raw = [
        entry?.api,
        entry?.source,
        entry?.chat_completion_source,
        entry?.['chat-completion-source'],
        mapSource,
    ].filter(Boolean).join(' ').toLowerCase();
    return /\b(google|makersuite)\b/.test(raw) ? 'google' : 'custom';
}

function connectionEntries() {
    const cm = ctx()?.extensionSettings?.connectionManager;
    const list = [];
    for (const p of Array.isArray(cm?.profiles) ? cm.profiles : []) {
        if (!p?.id) continue;
        list.push({
            key: `p:${p.id}`,
            group: '连接配置文件',
            name: p.name || p.id,
            raw: p,
            kind: detectEntryKind(p),
            url: p['api-url'] || p.api_url || p.apiUrl || p.custom_url || p.reverse_proxy || '',
            model: p.model || p['custom-model'] || p.custom_model || p['google-model'] || p.makersuite_model || '',
        });
    }
    for (const t of Array.isArray(cm?.modelTargets) ? cm.modelTargets : []) {
        if (!t?.id) continue;
        list.push({
            key: `t:${t.id}`,
            group: '模型',
            name: t.name || t.id,
            raw: t,
            kind: detectEntryKind(t),
            url: t['api-url'] || t.api_url || t.apiUrl || t.custom_url || t.reverse_proxy || '',
            model: t.model || t['custom-model'] || t.custom_model || '',
        });
    }
    return list;
}

function matchedEntryKey(conf, entries) {
    if (!conf || isSameAsMain(conf)) return '__same__';
    const url = String(conf.api地址 || '').trim();
    const model = String(conf.模型名称 || '').trim();
    const hit = entries.find((e) => {
        if (e.kind === 'google') return url.includes('generativelanguage.googleapis.com') && (!e.model || e.model === model);
        return Boolean(e.url && e.url === url && (!e.model || e.model === model));
    });
    return hit ? hit.key : '__custom__';
}

function syncScheme0(mvu, conf, syncEndpoint = false) {
    const list = Array.isArray(conf?.api方案列表) ? conf.api方案列表 : (Array.isArray(mvu?.api方案列表) ? mvu.api方案列表 : null);
    const s0 = list ? list[0] : null;
    if (!s0 || typeof s0 !== 'object') return;
    s0.关闭thinking = conf.关闭thinking !== false;
    if (syncEndpoint && conf.模型来源 === '自定义' && !LOCAL_PLACEHOLDER.test(String(s0.api地址 || '').trim())) {
        if (conf.api地址) s0.api地址 = conf.api地址;
        if (conf.模型名称) s0.模型名称 = conf.模型名称;
    }
}

function applyModelSelection({ selectValue, manualModel }) {
    const entries = connectionEntries();
    mutateMvuSettings((mvu, conf) => {
        mvu.更新方式 = '额外模型解析';
        if (selectValue === '__same__') {
            conf.模型来源 = '与插头相同';
        } else {
            conf.模型来源 = '自定义';
            const entry = entries.find((e) => e.key === selectValue) || null;
            if (entry) {
                if (entry.kind === 'google') {
                    conf.api地址 = GOOGLE_OPENAI_URL;
                } else if (entry.url) {
                    conf.api地址 = entry.url;
                } else if (String(entry.raw?.api || '').toLowerCase() === 'openai' && !conf.api地址) {
                    conf.api地址 = 'https://api.openai.com/v1';
                }
                const nextModel = (manualModel !== undefined ? String(manualModel).trim() : '') || entry.model || '';
                if (nextModel) conf.模型名称 = nextModel;
            } else if (manualModel !== undefined) {
                conf.模型名称 = String(manualModel).trim();
            }
        }
        syncScheme0(mvu, conf, true);
    });
    const cur = readMvu()?.额外模型解析配置;
    vlog('额外模型', selectValue === '__same__' ? 'MVU 模型 → 跟随主聊天（与插头相同）' : `MVU 模型 → 自定义（${cur?.模型名称 || '未填模型'}）`);
}

function toggleThinking() {
    const nextClosed = !isThinkingClosed(readMvu()?.额外模型解析配置);
    mutateMvuSettings((mvu, conf) => {
        conf.关闭thinking = nextClosed;
        syncScheme0(mvu, conf, false);
    });
    vlog('额外模型', `MVU 思考开关 → ${nextClosed ? '已关' : '已开'}`);
}

function listPresetNames() {
    const names = new Set();
    const add = (v) => {
        const s = typeof v === 'string' ? v.trim() : typeof v?.name === 'string' ? v.name.trim() : '';
        if (s) names.add(s);
    };
    const ccs = ctx()?.chatCompletionSettings;
    if (ccs && typeof ccs === 'object') {
        for (const src of [ccs.preset_names, ccs.openai_setting_names, ccs.presets, ccs.names]) {
            if (!src) continue;
            if (Array.isArray(src)) src.forEach(add);
            else if (typeof src === 'object') Object.keys(src).forEach(add);
        }
    }
    for (const opt of document.querySelectorAll('#settings_preset_openai option')) {
        const text = (opt.textContent || opt.label || opt.value || '').trim();
        if (text) names.add(text);
    }
    const conf = readMvu()?.额外模型解析配置;
    if (conf?.破限方案 === '使用其他预设' && conf.其他预设名称?.trim()) {
        names.add(conf.其他预设名称.trim());
    }
    return [...names];
}

function applyPresetSelection(name) {
    const picked = String(name ?? '').trim();
    mutateMvuSettings((_mvu, conf) => {
        if (!picked) {
            conf.破限方案 = '使用内置破限';
            conf.其他预设名称 = '';
        } else {
            conf.破限方案 = '使用其他预设';
            conf.其他预设名称 = picked;
        }
    });
    vlog('额外模型', picked ? `MVU 预设 → ${picked}` : 'MVU 预设 → 不用额外预设（内置极简）');
}

function closePopupAndRun(box, afterClose) {
    const dlg = box.closest?.('dialog, .popup') || document.querySelector('dialog.popup[open], .popup:last-of-type');
    dlg?.querySelector?.('.popup-button-ok')?.click();
    return afterClose;
}

async function runPopup(context, box, options, getPendingNext) {
    let finished = false;
    await context.callGenericPopup(box, context.POPUP_TYPE.TEXT, '', options);
    finished = true;
    const next = getPendingNext?.();
    if (next) await next();
    return finished;
}

export async function openTextVarPopup(opts = {}) {
    const context = ctx();
    if (!context?.callGenericPopup) { globalThis.toastr?.info?.('弹不出窗口', '文字与变量'); return; }

    const box = document.createElement('div');
    box.className = 'tt-autoimg tt-em-popup';

    let activeDrawer = '';
    let popupSettled = false;
    let pendingNext = null;
    const leaveTo = (fn) => {
        if (popupSettled) {
            closePopupAndRun(box);
            fn?.();
            return;
        }
        pendingNext = fn || null;
        closePopupAndRun(box);
        setTimeout(() => {
            if (pendingNext) {
                const run = pendingNext;
                pendingNext = null;
                run();
            }
        }, 250);
    };

    const quickVarButtonsHtml = () => {
        const names = new Set(listQrBarButtons().map((b) => b.name));
        const present = VAR_QUICK_BUTTONS.filter((name) => names.has(name));
        return present.map((name) => `<button type="button" class="menu_button tt-vars-act" data-name="${esc(name)}">${esc(name)}</button>`).join('');
    };

    box.innerHTML = `
<div class="tt-em-head">
  ${opts.onBack ? '<button type="button" class="menu_button tt-em-back">‹ 返回</button>' : ''}
  <h3 class="tt-tip-row">文字与变量 ${tip('上半截改算变量用的额外小模型（MVU）、开关思考、选预设，还能把输入框上面角色卡自带的脚本按钮收进「卡按钮收纳箱」（常用的勾「放外面」）；下半截看每一轮变量是谁算的、成没成，以及世界书每条给谁看。')}</h3>
</div>
<div class="tt-em-toolbar"></div>
<div class="tt-em-drawer" hidden></div>
<hr class="tt-em-sep">
<div class="tt-vars-watch"></div>
<div class="tt-em-quick-vars">${quickVarButtonsHtml()}</div>`;

    const toolbarEl = box.querySelector('.tt-em-toolbar');
    const drawerEl = box.querySelector('.tt-em-drawer');
    const watchBox = box.querySelector('.tt-vars-watch');
    const quickVarsBox = box.querySelector('.tt-em-quick-vars');

    const paintToolbar = () => {
        const closed = isThinkingClosed(readMvu()?.额外模型解析配置);
        const qrCount = listQrBarButtons().length;
        const chip = (key, label) => `<button type="button" class="menu_button tt-em-chip${activeDrawer === key ? ' is-open' : ''}" data-chip="${key}">${label}</button>`;
        toolbarEl.innerHTML = [
            chip('model', `换模型：${esc(currentModelShort())}`),
            `<button type="button" class="menu_button tt-em-chip" data-chip="think">思考：${closed ? '已关' : '已开'}</button>`,
            chip('preset', `预设：${esc(currentPresetShort())}`),
            chip('qr', `卡按钮收纳箱 (${qrCount})`),
        ].join('');
    };

    const paintDrawer = () => {
        if (!activeDrawer) {
            drawerEl.hidden = true;
            drawerEl.innerHTML = '';
            return;
        }
        drawerEl.hidden = false;
        if (activeDrawer === 'model') {
            const conf = readMvu()?.额外模型解析配置;
            const entries = connectionEntries();
            const curKey = matchedEntryKey(conf, entries);
            const groups = {};
            for (const e of entries) (groups[e.group] ||= []).push(e);
            const groupHtml = Object.entries(groups).map(([label, items]) => `<optgroup label="${esc(label)}">${items.map((e) => {
                const sub = e.model && e.model !== e.name ? `（${e.model}）` : '';
                return `<option value="${esc(e.key)}"${e.key === curKey ? ' selected' : ''}>${esc(e.name + sub)}</option>`;
            }).join('')}</optgroup>`).join('');
            const modelVal = isSameAsMain(conf) ? '' : (conf?.模型名称 || '');
            drawerEl.innerHTML = `
<div class="tt-em-drawer-body" data-pane="model">
  <select class="text_pole tt-em-model-select">
    <option value="__same__"${curKey === '__same__' ? ' selected' : ''}>跟随当前主聊天 API</option>
    ${groupHtml}
    <option value="__custom__"${curKey === '__custom__' ? ' selected' : ''}>自定义接口（手填模型名）</option>
  </select>
  <div class="tt-em-model-row">
    <input type="text" class="text_pole tt-em-model-input" placeholder="模型名称（跟随主聊天时不用填）" value="${esc(modelVal)}">
    <button type="button" class="menu_button tt-em-model-save">确定</button>
  </div>
  <div class="tt-em-quick-models">
    ${['gemini-flash-latest', 'gemini-3.8-flash', 'deepseek-v4-flash'].map((m) => `<button type="button" class="menu_button tt-em-qmodel" data-model="${m}">${m}</button>`).join('')}
  </div>
</div>`;
            return;
        }
        if (activeDrawer === 'preset') {
            const conf = readMvu()?.额外模型解析配置;
            const curPreset = conf?.破限方案 === '使用其他预设' ? (conf.其他预设名称 || '').trim() : '';
            const names = listPresetNames();
            drawerEl.innerHTML = `
<div class="tt-em-drawer-body" data-pane="preset">
  <select class="text_pole tt-em-preset-select">
    <option value=""${!curPreset ? ' selected' : ''}>不用额外预设（内置极简·最快）</option>
    ${names.map((n) => `<option value="${esc(n)}"${n === curPreset ? ' selected' : ''}>${esc(n)}</option>`).join('')}
  </select>
</div>`;
            return;
        }
        if (activeDrawer === 'qr') {
            const buttons = listQrBarButtons();
            const listHtml = buttons.length
                ? buttons.map((b) => `<div class="tt-em-qr-row" data-name="${esc(b.name)}">
  <button type="button" class="menu_button tt-em-qr-fire" data-name="${esc(b.name)}">${esc(b.name)}</button>
  <label class="checkbox_label tt-hold-check"><input type="checkbox" class="tt-em-qr-pin" data-name="${esc(b.name)}"${b.pinned ? ' checked' : ''}><span>放外面</span></label>
</div>`).join('')
                : '<small>当前角色卡没有底部脚本按钮</small>';
            drawerEl.innerHTML = `
<div class="tt-em-drawer-body" data-pane="qr">
  <div class="tt-em-qr-list">${listHtml}</div>
  <button type="button" class="menu_button tt-em-jump-mvu">跳去 MVU 原生设置</button>
</div>`;
        }
    };

    const paintWatch = async () => {
        const open = [...watchBox.querySelectorAll('details')].map((d) => d.open);
        try { watchBox.innerHTML = await watchHtml(); } catch (error) { watchBox.textContent = `读不到变量记录：${error?.message || error}`; return; }
        [...watchBox.querySelectorAll('details')].forEach((d, i) => { if (open[i]) d.open = true; });
    };

    paintToolbar();
    paintDrawer();
    paintWatch();
    const stopWatch = onWatchChange(paintWatch);

    box.addEventListener('input', (event) => {
        if (!event.target?.classList?.contains('tt-em-model-input')) return;
        const sel = box.querySelector('.tt-em-model-select');
        if (sel && sel.value === '__same__' && event.target.value.trim()) sel.value = '__custom__';
    });

    box.addEventListener('change', async (event) => {
        const target = event.target;
        if (target?.classList?.contains('tt-em-model-select')) {
            const val = target.value;
            const input = box.querySelector('.tt-em-model-input');
            if (val === '__same__') {
                if (input) input.value = '';
                applyModelSelection({ selectValue: '__same__' });
            } else {
                const entry = connectionEntries().find((e) => e.key === val);
                if (entry && input) input.value = entry.model || input.value || '';
                applyModelSelection({ selectValue: val, manualModel: entry ? entry.model : input?.value });
            }
            paintToolbar();
            paintWatch();
            return;
        }
        if (target?.classList?.contains('tt-em-preset-select')) {
            applyPresetSelection(target.value);
            paintToolbar();
            return;
        }
        if (target?.classList?.contains('tt-em-qr-pin')) {
            const name = target.dataset.name || '';
            setQrButtonPinned(name, !!target.checked);
            vlog('卡按钮', `「${name}」→ ${target.checked ? '放外面' : '收进收纳箱'}`);
            paintToolbar();
            return;
        }
        const sel = target?.closest?.('.tt-mw select[data-uid]');
        if (sel) {
            sel.disabled = true;
            await watchAction('pick', { uid: sel.dataset.uid, pick: sel.value });
            paintWatch();
        }
    });

    box.addEventListener('click', async (event) => {
        if (event.target.closest?.('.tt-em-back')) {
            leaveTo(() => opts.onBack?.());
            return;
        }
        const chip = event.target.closest?.('.tt-em-chip');
        if (chip) {
            const key = chip.dataset.chip;
            if (key === 'think') {
                toggleThinking();
                paintToolbar();
                return;
            }
            activeDrawer = activeDrawer === key ? '' : key;
            paintToolbar();
            paintDrawer();
            return;
        }
        const qm = event.target.closest?.('.tt-em-qmodel');
        if (qm) {
            const pickedModel = qm.dataset.model || '';
            const sel = box.querySelector('.tt-em-model-select');
            const input = box.querySelector('.tt-em-model-input');
            if (input) input.value = pickedModel;
            const selectValue = (!sel || sel.value === '__same__') ? '__custom__' : sel.value;
            if (sel && sel.value === '__same__') sel.value = '__custom__';
            applyModelSelection({ selectValue, manualModel: pickedModel });
            paintToolbar();
            paintWatch();
            return;
        }
        if (event.target.closest?.('.tt-em-model-save')) {
            const sel = box.querySelector('.tt-em-model-select');
            const input = box.querySelector('.tt-em-model-input');
            const typed = (input?.value || '').trim();
            const selectValue = (!sel || (sel.value === '__same__' && typed)) ? '__custom__' : sel.value;
            applyModelSelection({ selectValue, manualModel: typed });
            activeDrawer = '';
            paintToolbar();
            paintDrawer();
            paintWatch();
            return;
        }
        const fire = event.target.closest?.('.tt-em-qr-fire');
        if (fire) {
            const name = fire.dataset.name || '';
            if (!triggerQrButton(name)) {
                globalThis.toastr?.info?.('找不到这个按钮了', '卡按钮收纳箱');
                return;
            }
            vlog('卡按钮', `从收纳箱点了「${name}」`);
            quickVarsBox.innerHTML = quickVarButtonsHtml();
            return;
        }
        if (event.target.closest?.('.tt-em-jump-mvu')) {
            leaveTo(() => jumpToMvu('api'));
            return;
        }
        const watchAct = event.target.closest?.('.tt-mw-act');
        if (watchAct) {
            await watchAction(watchAct.dataset.act);
            paintWatch();
            return;
        }
        const act = event.target.closest?.('.tt-vars-act');
        if (act) {
            const name = act.dataset.name || '';
            if (!triggerQrButton(name)) {
                globalThis.toastr?.info?.('找不到这个按钮了', '文字与变量');
                return;
            }
            vlog('变量按钮', `从「文字与变量」点了「${name}」`);
            leaveTo(null);
        }
    });

    try {
        await runPopup(context, box, { wide: true, large: true, okButton: '关闭', allowVerticalScrolling: true }, () => {
            popupSettled = true;
            const fn = pendingNext;
            pendingNext = null;
            return fn;
        });
        popupSettled = true;
    } finally {
        stopWatch();
    }
}

export async function openExtraModelsHub(initialTab = '') {
    if (initialTab === 'image') {
        return await openImageUnifiedPopup({ onBack: () => openExtraModelsHub() });
    }
    if (initialTab === 'text') {
        return await openTextVarPopup({ onBack: () => openExtraModelsHub() });
    }
    const context = ctx();
    if (!context?.callGenericPopup) { globalThis.toastr?.info?.('弹不出窗口', '额外模型'); return; }

    const box = document.createElement('div');
    box.className = 'tt-autoimg tt-hub';
    const textNow = getTextVarSummary();
    const imgNow = typeof getImageSummary === 'function' ? (getImageSummary() || '') : '';
    const cards = [
        {
            key: 'text',
            icon: 'fa-sliders',
            name: '文字与变量',
            desc: '算变量的小模型、思考开关、预设；变量记录与卡按钮收纳',
            now: textNow,
        },
        {
            key: 'image',
            icon: 'fa-image',
            name: '出图',
            desc: '出图开关、写词小模型、风格、电脑图库；定妆照对话与配图预览',
            now: imgNow,
        },
    ];
    box.innerHTML = `<h3>额外模型</h3><div class="tt-hub-grid">${cards.map((c) => (
        `<div class="tt-hub-card menu_button" data-key="${c.key}"><i class="fa-solid ${c.icon}"></i><b>${esc(c.name)}</b><small>${esc(c.desc)}</small>${c.now ? `<span class="tt-hub-now">${esc(c.now)}</span>` : ''}</div>`
    )).join('')}</div>`;

    let popupSettled = false;
    let pendingNext = null;
    box.addEventListener('click', (event) => {
        const key = event.target.closest?.('.tt-hub-card')?.dataset.key;
        if (!key) return;
        const openChild = key === 'image'
            ? () => openImageUnifiedPopup({ onBack: () => openExtraModelsHub() })
            : () => openTextVarPopup({ onBack: () => openExtraModelsHub() });
        if (popupSettled) {
            closePopupAndRun(box);
            openChild();
            return;
        }
        pendingNext = openChild;
        closePopupAndRun(box);
        setTimeout(() => {
            if (pendingNext) {
                const run = pendingNext;
                pendingNext = null;
                run();
            }
        }, 250);
    });

    await runPopup(context, box, { wide: true, large: true, okButton: '关闭', allowVerticalScrolling: true }, () => {
        popupSettled = true;
        const fn = pendingNext;
        pendingNext = null;
        return fn;
    });
    popupSettled = true;
}

export const __test = {
    getTextVarSummary,
    connectionEntries,
    detectEntryKind,
    applyModelSelection,
    toggleThinking,
    listPresetNames,
    applyPresetSelection,
};
