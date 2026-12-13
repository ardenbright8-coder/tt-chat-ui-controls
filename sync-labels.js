// 同步面板按钮大白话防按错（v1.18.48）：
// 酒馆自带「同步」面板里的「下载 / 上传」太容易搞反方向（一旦点反就拿旧数据盖掉新数据）。
// 按本机宿主身份（__TAURITAVERN_HOST__.kind）自动标清方向，只写 data-tt-sync-label 属性配合 CSS 显示，
// 不改按钮内部节点，避免同 React 重绘打架：
// - 手机端：下载 →「从电脑拉到手机」｜上传 →「从手机传到电脑」
// - 电脑端：下载 →「从手机拉到电脑」｜上传 →「从电脑传到手机」
// v1.18.49：1.18.48 盯整页（连字的改动一起盯），页面一动就把整页的字（含全部聊天记录）读一遍，
// 打字时输入法卡死、一个字都打不上（用户 2026-12-13，豆包输入法）。改成只看弹窗：
// 有弹窗冒出来、或者点了一下时，才去弹窗里找同步面板；不再读整页，也不再盯文字改动。

const ATTR = 'data-tt-sync-label';
const PANEL_SEL = 'dialog, .popup, [role="dialog"], .tt-sync-panel, .sync-panel';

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
    return [...document.querySelectorAll(PANEL_SEL)].filter(isSyncPanelRoot);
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

let followTimers = [];

// 弹窗刚冒出来时里面的内容可能还没画完，过一会儿再补看两次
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

function scheduleWithFollowUps() {
    schedule();
    followTimers.forEach(clearTimeout);
    followTimers = [400, 1200].map((ms) => setTimeout(schedule, ms));
}

// 新加进来的节点里有没有弹窗：只看这一个节点，不读字
function hasPanel(node) {
    if (node?.nodeType !== 1) return false;
    return node.matches(PANEL_SEL) || !!node.querySelector(PANEL_SEL);
}

// 点了一下（比如点「同步中…」「取消」）时，按钮的字会变；页面上没弹窗就什么都不做
function onClick() {
    if (document.querySelector(PANEL_SEL)) scheduleWithFollowUps();
}

export function initSyncLabels() {
    cleanupSyncLabels();
    if (!document.body) return;
    applySyncLabels();
    observer = new MutationObserver((records) => {
        for (const r of records) {
            for (const node of r.addedNodes) {
                if (hasPanel(node)) { scheduleWithFollowUps(); return; }
            }
        }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener('click', onClick, true);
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
    followTimers.forEach(clearTimeout);
    followTimers = [];
    document.removeEventListener('click', onClick, true);
    document.querySelectorAll?.(`[${ATTR}]`)?.forEach((el) => el.removeAttribute(ATTR));
}

export const __test = { applySyncLabels, isMobileClient };
