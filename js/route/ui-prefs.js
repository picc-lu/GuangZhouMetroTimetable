// ========== 路径规划 UI · 偏好设置与历史记录 ==========

const ROUTE_PREFS_KEY   = 'route_prefs';
const ROUTE_HISTORY_KEY = 'route_history';
const ROUTE_HISTORY_MAX = 5;

function loadRoutePrefs() {
    try {
        const raw = localStorage.getItem(ROUTE_PREFS_KEY);
        if (!raw) return null;
        const obj = JSON.parse(raw);
        if (!obj || typeof obj !== 'object') return null;
        // 兼容旧版本：丢弃已废弃的 advancedOpen 字段
        delete obj.advancedOpen;
        return obj;
    } catch (_) { return null; }
}

function saveRoutePrefs(prefs) {
    try { localStorage.setItem(ROUTE_PREFS_KEY, JSON.stringify(prefs)); } catch (_) {}
}

function loadRouteHistory() {
    try {
        const raw = localStorage.getItem(ROUTE_HISTORY_KEY);
        if (!raw) return { starts: [], ends: [] };
        const obj = JSON.parse(raw);
        return {
            starts: Array.isArray(obj.starts) ? obj.starts : [],
            ends:   Array.isArray(obj.ends)   ? obj.ends   : [],
        };
    } catch (_) {
        return { starts: [], ends: [] };
    }
}

function saveRouteHistory(history) {
    try { localStorage.setItem(ROUTE_HISTORY_KEY, JSON.stringify(history)); } catch (_) {}
}

function pushRouteHistory(kind, station) {
    if (!station) return;
    const history = loadRouteHistory();
    const arr = kind === 'start' ? history.starts : history.ends;
    const idx = arr.indexOf(station);
    if (idx >= 0) arr.splice(idx, 1);
    arr.unshift(station);
    if (arr.length > ROUTE_HISTORY_MAX) arr.length = ROUTE_HISTORY_MAX;
    saveRouteHistory(history);
}

function getRouteHistoryArr(kind) {
    const history = loadRouteHistory();
    return kind === 'start' ? history.starts : history.ends;
}

function routeHistoryKind(inputEl) {
    if (!inputEl) return null;
    if (inputEl.id === 'route-start') return 'start';
    if (inputEl.id === 'route-end')   return 'end';
    return null;
}

/** 把保存的偏好应用到弹窗 UI */
function applyRoutePrefs(ov) {
    if (!ov) return;
    const prefs = loadRoutePrefs();
    if (!prefs) return;

    // 排序模式
    if (['conservative', 'fastest', 'fewer-transfers'].includes(prefs.sortMode)) {
        const radio = ov.querySelector(`input[name="route-sort"][value="${prefs.sortMode}"]`);
        if (radio) radio.checked = true;
    }

    // 时间模式
    if (typeof prefs.arriveMode === 'boolean') {
        _routeArriveMode = prefs.arriveMode;
        const wrap = ov.querySelector('#route-time-mode');
        if (wrap) {
            wrap.querySelectorAll('.route-time-mode-btn').forEach(b => {
                b.classList.toggle('active',
                    (b.dataset.mode === 'arrive') === _routeArriveMode);
            });
            // 滑块动画：同步容器类
            wrap.classList.toggle('mode-arrive', _routeArriveMode);
        }
        const nowBtn = ov.querySelector('#route-now');
        if (nowBtn) nowBtn.style.display = _routeArriveMode ? 'none' : '';
    }

    // 单次换乘上限
    const mtc = ov.querySelector('#route-max-transfer-check');
    const mti = ov.querySelector('#route-max-transfer-min');
    if (mtc && mti) {
        if (prefs.maxTransferChecked) {
            mtc.checked = true;
            mti.disabled = false;
            if (typeof prefs.maxTransferMin === 'number' &&
                prefs.maxTransferMin >= 0 && prefs.maxTransferMin <= 60) {
                mti.value = String(prefs.maxTransferMin);
            }
        } else {
            mtc.checked = false;
            mti.disabled = true;
        }
    }

    // 步行速度
    if (prefs.walkSpeed) {
        const walkRadio = ov.querySelector(`input[name="route-walk-speed"][value="${prefs.walkSpeed}"]`);
        if (walkRadio) walkRadio.checked = true;
    }

    // 不走站外换乘
    const aoc = ov.querySelector('#route-avoid-outdoor-check');
    if (aoc) aoc.checked = !!prefs.avoidOutOfStation;

    // 尽量不走客控中的换乘站
    const acc = ov.querySelector('#route-avoid-ctrl-check');
    if (acc) acc.checked = !!prefs.avoidCtrlTransfer;

    // 尽量不坐APM
    const aapm = ov.querySelector('#route-avoid-apm-check');
    if (aapm) aapm.checked = !!prefs.avoidAPM;

    // 不再恢复 advancedOpen：每次打开弹窗都默认收起
}

// ========== 会话恢复机制 ==========
const ROUTE_SESSION_KEY = 'gz_route_session_state';

function saveRouteSession() {
    if (!_routeOverlay) return;

    const startInput = _routeOverlay.querySelector('#route-start');
    const endInput = _routeOverlay.querySelector('#route-end');
    if (!startInput || !endInput || !startInput.value.trim() || !endInput.value.trim()) return;

    const isSystemTime = (_routeDepartMin === null);
    const actualDepartMin = isSystemTime ? getRouteDepartMin() : _routeDepartMin;

    const state = {
        start: startInput.value.trim(),
        end: endInput.value.trim(),
        departMin: actualDepartMin,
        isSystemTime: isSystemTime,
        arriveMode: _routeArriveMode,
        sortMode: _routeOverlay.querySelector('input[name="route-sort"]:checked')?.value || 'fastest',
        maxTransferChecked: _routeOverlay.querySelector('#route-max-transfer-check')?.checked,
        maxTransferMin: _routeOverlay.querySelector('#route-max-transfer-min')?.value,
        avoidOutdoor: _routeOverlay.querySelector('#route-avoid-outdoor-check')?.checked,
        avoidCtrl: _routeOverlay.querySelector('#route-avoid-ctrl-check')?.checked,
        avoidAPM: _routeOverlay.querySelector('#route-avoid-apm-check')?.checked,
        walkSpeed: _routeOverlay.querySelector('input[name="route-walk-speed"]:checked')?.value,
        expandedCard: _routeOverlay.querySelector('.route-card.expanded')?.dataset.pathKey || null,

        // 新增：保存时刻 + 第一名耗时（分钟）
        savedAt: Date.now(),
        fastestDurationMin: getFastestRouteDurationMin()
    };

    try {
        localStorage.setItem(ROUTE_SESSION_KEY, JSON.stringify(state));
    } catch (_) {}
}

// 读取并清空状态
function popRouteSession() {
    try {
        const raw = localStorage.getItem(ROUTE_SESSION_KEY);
        if (!raw) return null;
        localStorage.removeItem(ROUTE_SESSION_KEY);
        const state = JSON.parse(raw);

        // 超过有效期（= 上次规划第一名耗时）则丢弃
        if (isRouteSessionExpired(state)) return null;

        return state;
    } catch (_) {
        return null;
    }
}

// 清除状态（用户主动关闭弹窗时调用）
function clearRouteSession() {
    localStorage.removeItem(ROUTE_SESSION_KEY);
}

// 获取当前规划结果中第一名的路径总耗时（分钟）
// 获取不到时返回 null（此时不设置过期限制，按旧行为处理）
function getFastestRouteDurationMin() {
    // 1) 优先从规划结果缓存读取
    //    如果项目里的全局变量名不同，请替换成实际的缓存变量
    // 实际全局缓存名是 _currentRouteResults（_renderRouteResults 中写入），
    // 之前读的 _lastRouteResults/_routeResultsCache 项目中不存在，导致耗时永远取不到、会话永不过期
    const cache = (typeof window !== 'undefined')
        ? (window._currentRouteResults || window._lastRouteResults || window._routeResultsCache || null)
        : null;
    if (Array.isArray(cache) && cache.length > 0) {
        const first = cache[0];
        // totalCost 为方案总耗时（秒），与卡片展示的"12分48秒"同源
        const sec = first.totalCost ?? first.totalDurationSec ?? first.durationSec ?? first.totalTimeSec ?? first.totalTime;
        if (typeof sec === 'number' && isFinite(sec) && sec > 0) return sec / 60;

        const min = first.totalDurationMin ?? first.durationMin;
        if (typeof min === 'number' && isFinite(min) && min > 0) return min;
    }

    // 2) 退而求其次：从第一张结果卡片的 data 属性读取
    if (typeof _routeOverlay !== 'undefined' && _routeOverlay) {
        const card = _routeOverlay.querySelector('.route-card');
        if (card) {
            const raw = card.dataset.durationMin || card.dataset.duration || '';
            const v = parseFloat(raw);
            if (isFinite(v) && v > 0) return v;
        }
    }
    return null;
}

// 校验会话是否已超过有效期（有效期 = 上次规划第一名的路径耗时）
function isRouteSessionExpired(state) {
    if (!state) return true;

    // 旧版本会话没有 savedAt / fastestDurationMin，视为不过期
    if (typeof state.savedAt !== 'number' ||
        typeof state.fastestDurationMin !== 'number' ||
        !isFinite(state.fastestDurationMin) || state.fastestDurationMin <= 0) {
        return false;
    }

    const elapsedMin = (Date.now() - state.savedAt) / 60000;
    return elapsedMin > state.fastestDurationMin;
}