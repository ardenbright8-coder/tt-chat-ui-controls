// 同步面板按钮大白话防按错（v1.18.48）：
// 酒馆自带「同步」面板里的「下载 / 上传」太容易搞反方向（一旦点反就拿旧数据盖掉新数据）。
// 按本机宿主身份（__TAURITAVERN_HOST__.kind）自动标清方向，只写 data-tt-sync-label 属性配合 CSS 显示，
// 不改按钮内部节点，避免同 React 重绘打架：
// - 手机端：下载 →「从电脑拉到手机」｜上传 →「从手机传到电脑」
// - 电脑端：下载 →「从手机拉到电脑」｜上传 →「从电脑传到手机」

const ATTR = 'data-tt-sync-label';

let observer = null;
let timer = null;
let runs = [];
let pausedUntil = 0;

export function isMobileClient() {
    const kind = globalThis.__TAURITAVERN_HOST__?.kind;
    if (kind === 'mobile') return true;
    if (kind === 'desktop') return false;
    const plat = globalThis.__TAURITAVERN_HOST__?.platform;
    if (plat === 'android' || plat === 'ios' || plat === 'ohos') return true;
    if (plat === 'windows' || plat === 'macos' || plat === 'linux') return false;
    return /Android|iPhone|iPad|iPod|Mobile|OpenHarmony/i.test(globalThis.navigator?.userAgent || '');
}

function rawButtonText(btn) {
    // 只读按钮内部真实 DOM 文字（伪元素 ::after 不会进 textContent）
    return String(btn.textContent || '').replace(/\s+/g, ' ').trim();
}

function isSyncPanelRoot(el) {
    if (!el || el.nodeType !== 1) return false;
    const txt = el.textContent || '';
    return (txt.includes('同步偏好') || txt.includes('二维码或配对链接') || txt.includes('Sync Preferences'))
        && (txt.includes('设备') || txt.includes('手动连接') || txt.includes('Devices'));
}

function findSyncContainers() {
    const candidates = document.querySelectorAll('dialog, .popup, [role="dialog"], .tt-sync-panel, .sync-panel');
    const out = [];
    for (const el of candidates) {
        if (isSyncPanelRoot(el)) out.push(el);
    }
    if (!out.length && isSyncPanelRoot(document.body)) {
        // 兜底：若同步面板未挂在 dialog 上，只找紧包「设备」和「同步偏好」的最小外层容器
        for (const div of document.querySelectorAll('body > div, #app div')) {
            if (isSyncPanelRoot(div) && ![...div.children].some(isSyncPanelRoot)) out.push(div);
        }
    }
    return out;
}

export function applySyncLabels() {
    const roots = findSyncContainers();
    if (!roots.length) return 0;
    const mobile = isMobileClient();
    const dlLabel = mobile ? '从电脑拉到手机' : '从手机拉到电脑';
    const ulLabel = mobile ? '从手机传到电脑' : '从电脑传到手机';
    const dlTip = mobile ? '用电脑上的数据更新这台手机' : '用手机上的数据更新这台电脑';
    const ulTip = mobile ? '把这台手机的数据传去更新电脑' : '把这台电脑的数据传去更新手机';

    let count = 0;
    for (const root of roots) {
        for (const btn of root.querySelectorAll('button, [role="button"], .menu_button')) {
            const t = rawButtonText(btn);
            if (t === '下载' || t === 'Download') {
                if (btn.getAttribute(ATTR) !== dlLabel) btn.setAttribute(ATTR, dlLabel);
                if (btn.title !== dlTip) btn.title = dlTip;
                count++;
            } else if (t === '上传' || t === 'Upload') {
                if (btn.getAttribute(ATTR) !== ulLabel) btn.setAttribute(ATTR, ulLabel);
                if (btn.title !== ulTip) btn.title = ulTip;
                count++;
            } else if (btn.hasAttribute(ATTR)) {
                // 按钮变成「同步中… / 取消」等其他状态时，立刻撤掉覆盖字，原样显示真实状态
                btn.removeAttribute(ATTR);
            }
        }
    }
    return count;
}

function schedule() {
    if (timer) return;
    const now = Date.now();
    if (now < pausedUntil) return;
    timer = setTimeout(() => {
        timer = null;
        const t = Date.now();
        runs = runs.filter((at) => t - at < 3000);
        runs.push(t);
        if (runs.length > 35) {
            pausedUntil = t + 8000;
            runs = [];
            return;
        }
        applySyncLabels();
    }, 80);
}

export function initSyncLabels() {
    cleanupSyncLabels();
    if (!document.body) return;
    applySyncLabels();
    observer = new MutationObserver((records) => {
        // 忽略自己改 data-tt-sync-label 或 title 触发的属性变化
        const relevant = records.some((r) => r.type === 'childList' || r.type === 'characterData');
        if (relevant) schedule();
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
}

export function cleanupSyncLabels() {
    if (observer) {
        observer.disconnect();
        observer = null;
    }
    if (timer) {
        clearTimeout(timer);
        timer = null;
    }
    document.querySelectorAll?.(`[${ATTR}]`)?.forEach((el) => el.removeAttribute(ATTR));
}

export const __test = { applySyncLabels, isMobileClient };
