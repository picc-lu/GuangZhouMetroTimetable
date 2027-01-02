// ========== 路径规划 UI · 规划流程与空结果建议 ==========

// ====== 临近站点映射表 ======
const NEARBY_STATION_MAP = {
    '流花': ['越秀公园'], '越秀公园': ['流花'],
    '乐嘉路': ['飞翔公园'], '飞翔公园': ['乐嘉路'],
    '石牌桥': ['体育中心'], '体育中心': ['石牌桥'],
    '广州塔': ['赤岗塔'], '赤岗塔': ['广州塔'],
    '中大': ['中大南门'], '中大南门': ['中大'],
    '石溪': ['工业大道南'], '工业大道南': ['石溪'],
    '花城广场北': ['体育西路', '黄埔大道'], '体育西路': ['花城广场北', '天河南'], '黄埔大道': ['花城广场北'],
    '建设六马路': ['淘金'], '淘金': ['建设六马路'],
    '天河南': ['体育西路'],
    '珠江新城': ['花城大道'], '花城大道': ['珠江新城']
};

/** 取某站点的临近站别名列表（统一成数组，兼容旧的单值写法） */
function getNearbyAliases(stationName) {
    if (typeof NEARBY_STATION_MAP === 'undefined' || !stationName) return [];
    const val = NEARBY_STATION_MAP[stationName];
    if (!val) return [];
    return Array.isArray(val) ? val : [val];
}

// ========== 检测未收录站点 ==========
let _outdatedStationsCache = null; // 缓存结果

function invalidateOutdatedStationsCache() {
    _outdatedStationsCache = null;
}

function getOutdatedStations() {
    if (_outdatedStationsCache !== null) return _outdatedStationsCache;
    if (typeof ROUTE_GRAPH === 'undefined' || !ROUTE_GRAPH.loaded) return [];
    if (typeof LINE_STATIONS === 'undefined') return [];

    const result = [];
    for (const [line, stations] of Object.entries(LINE_STATIONS)) {
        // 排除 APM 和有轨电车
        if (line.includes('APM') || line.includes('有轨')) continue;

        for (const st of stations) {
            if (!st || st === '开始' || st === '结束') continue;

            // 如果本地图里查不到这个站
            if (!resolveGraphStationNode(st, 'start')) {
                result.push({line, station: st});
            }
        }
    }
    _outdatedStationsCache = result;
    return result;
}

// ========== 辅助检测函数 ==========
/** 检查该站是否存在于官方实时数据中 */
function isStationInOfficialData(stationName) {
    if (!stationName) return false;

    // 如果有 STATION_INDEX，直接 O(1) 判断
    if (typeof STATION_INDEX !== 'undefined' && STATION_INDEX[stationName]) {
        return true;
    }

    // 兜底（防止索引未构建时漏判）
    for (const arr of Object.values(LINE_STATIONS)) {
        if (arr.includes(stationName)) return true;
    }
    return false;
}

/* ==========================================
   空结果引导
   ========================================== */
function buildRouteSuggestions(r, currentCfg) {
    const suggestions = [];
    const reasons = r.rejected ? r.rejected.map(x => x.reason).join(' ') : '';
    const uniqueReasons = r.rejected ? [...new Set(r.rejected.map(x => x.reason))] : [];

    // 1. 单次换乘上限被卡住 → 建议放宽或关闭
    if (currentCfg.maxTransferMin != null && reasons.includes('超过设定上限')) {
        if (currentCfg.maxTransferMin < 60) {
            const nextLimit = currentCfg.maxTransferMin + 1;
            suggestions.push({
                action: 'set-max-transfer',
                label: `单次换乘放宽至 ${nextLimit} 分钟`,
                value: nextLimit,
            });
        }
        suggestions.push({
            action: 'disable-max-transfer',
            label: '关闭单次换乘限制',
            value: '',
        });
    }

    // 2. 不走站外换乘被卡住 → 建议关闭
    if (currentCfg.avoidOutOfStation && reasons.includes('站外换乘')) {
        suggestions.push({
            action: 'allow-outdoor',
            label: '允许站外换乘',
            value: '',
        });
    }

    // 3. 尽量不走客控中换乘站 → 建议关闭
    if (currentCfg.avoidCtrlTransfer) {
        suggestions.push({
            action: 'allow-ctrl',
            label: '允许经过客控换乘站',
            value: '',
        });
    }

    // 4. 首末班车问题 → 建议调整时间
    const lastTrainReason = uniqueReasons.find(x =>
        x.includes('已无运营') || x.includes('已停运') || x.includes('末班车')
    );
    if (lastTrainReason) {
        const targetMin = getRouteDepartMin();
        if (_routeArriveMode) {
            const later = targetMin + 30;
            if (later <= 26 * 60) {
                suggestions.push({
                    action: 'later-arrive',
                    label: `目标到达延后 30 分钟（${fmtHM(later)}）`,
                    value: 30,
                });
            }
        } else {
            if (targetMin < 6 * 60) {
                const later = targetMin + 30;
                if (later <= 26 * 60) {
                    suggestions.push({
                        action: 'later-depart',
                        label: `延后 30 分钟出发（${fmtHM(later)}）`,
                        value: 30,
                    });
                }
            } else {
                const earlier = targetMin - 30;
                if (earlier >= 5 * 60) {
                    suggestions.push({
                        action: 'earlier-depart',
                        label: `提前 30 分钟出发（${fmtHM(earlier)}）`,
                        value: 30,
                    });
                }
            }
        }
    }

    return suggestions;
}

function applyRouteSuggestion(action, value) {
    if (!_routeOverlay) return;
    if (!action) return;
    if (action === 'disable-max-transfer') {
        const mtc = _routeOverlay.querySelector('#route-max-transfer-check');
        if (mtc) {
            mtc.checked = false;
            mtc.dispatchEvent(new Event('change'));
        }
    } else if (action === 'set-max-transfer') {
        const mtc = _routeOverlay.querySelector('#route-max-transfer-check');
        const mti = _routeOverlay.querySelector('#route-max-transfer-min');
        if (mtc && mti) {
            mtc.checked = true;
            mtc.dispatchEvent(new Event('change'));
            mti.value = String(value);
        }
    } else if (action === 'allow-outdoor') {
        const aoc = _routeOverlay.querySelector('#route-avoid-outdoor-check');
        if (aoc) aoc.checked = false;
    } else if (action === 'allow-ctrl') {
        const acc = _routeOverlay.querySelector('#route-avoid-ctrl-check');
        if (acc) acc.checked = false;
    } else if (action === 'earlier-depart') {
        const delta = parseInt(value, 10) || 30;
        _routeDepartMin = getRouteDepartMin() - delta;
        refreshRouteTimeTriggers();
        setRouteMeta(routeMetaText());
    } else if (action === 'later-arrive' || action === 'later-depart') {
        const delta = parseInt(value, 10) || 30;
        _routeDepartMin = getRouteDepartMin() + delta;
        refreshRouteTimeTriggers();
        setRouteMeta(routeMetaText());
    }

    setTimeout(() => runRoutePlanning(), 80);
}

/* ==========================================
   规划主流程（已模块化拆分）
   ========================================== */
let _isRoutePlanning = false; // 防止并发点击的状态锁

async function runRoutePlanning() {
    if (_isRoutePlanning) return;
    if (!_routeOverlay) return;

    const startInput = _routeOverlay.querySelector('#route-start');
    const endInput = _routeOverlay.querySelector('#route-end');
    const resultsEl = _routeOverlay.querySelector('#route-results');
    const goBtn = _routeOverlay.querySelector('#route-go');
    const advWrap = _routeOverlay.querySelector('#route-advanced');
    const advToggle = _routeOverlay.querySelector('#route-advanced-toggle');

    if (!startInput || !endInput || !resultsEl || !goBtn) return;
    if (goBtn.disabled || goBtn.classList.contains('loading')) return;

    // 1. 如果处于系统时间模式，点击规划时自动同步刷新时间为当前时间
    if (_routeDepartMin === null) {
        refreshRouteTimeTriggers();
        setRouteMeta(routeMetaText());
        updateSortOptionStatus();
        updateCtrlOptionStatus();
    }

    // 2. 自动收起高级设置面板
    const wasOpen = advWrap && advWrap.classList.contains('open');
    if (wasOpen) {
        advWrap.classList.remove('open');
        advToggle.setAttribute('aria-expanded', 'false');
    }

    const start = startInput.value.trim();
    const end = endInput.value.trim();
    const startField = startInput.closest('.route-field');
    const endField = endInput.closest('.route-field');

    // 清除上一次的错误状态
    if (startField) startField.classList.remove('input-error');
    if (endField) endField.classList.remove('input-error');

    // 漏填校验
    if (!start || !end) {
        if (!start && startField) startField.classList.add('input-error');
        if (!end && endField) endField.classList.add('input-error');
        _routeOverlay.querySelector('#route-meta').style.display = 'none';
        resultsEl.style.display = 'none';
        return;
    }

    // 基础校验通过，显示下方区域
    _routeOverlay.querySelector('#route-meta').style.display = '';
    resultsEl.style.display = '';

    if (start === end) {
        resultsEl.innerHTML = `<div class="route-error">起点和终点不能相同</div>`;
        return;
    }

    // ==========================================
    // 核心修复：校验通过后，立刻加锁并改变 UI
    // ==========================================
    _isRoutePlanning = true;
    goBtn.disabled = true;
    goBtn.classList.add('loading');
    resultsEl.classList.add('is-loading');

    if (!resultsEl.querySelector('.route-card')) {
        resultsEl.innerHTML = '';
    }

    _routeLastArrivedAt = null;

    try {
        // 等待动画帧，防止界面卡顿
        if (wasOpen) {
            await new Promise(resolve => setTimeout(resolve, 300));
        } else {
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        }

        // 执行主规划流水线
        await _executePlanningPipeline(start, end, resultsEl);
    } catch (e) {
        resultsEl.innerHTML = `<div class="route-error">规划失败：${escapeHtml(e.message || String(e))}</div>`;
    } finally {
        // 释放锁并恢复 UI
        _isRoutePlanning = false;
        _routeActiveDepartMin = null;
        goBtn.disabled = false;
        goBtn.classList.remove('loading');
        resultsEl.classList.remove('is-loading');
        setRouteMeta(routeMetaText(true));

        saveRouteSession();
    }
}

function _applyWaitRatioToResults(results) {
    if (typeof _routeWaitRatio === 'undefined' || _routeWaitRatio === 0.5 || !results) return;
    results.forEach(item => {
        if (item._waitRatioApplied) return;
        const segs = (typeof parseRouteSegments === 'function') ? parseRouteSegments(item.path) : [];
        if (segs.length === 0) return;

        const ratioDiff = _routeWaitRatio - 0.5;
        const startTime = item.actualDepartMin || _routeActiveDepartMin || getRouteDepartMin();
        const h1 = typeof getHeadwayAt === 'function' ? getHeadwayAt(segs[0].fullLine, startTime) : 0;

        // 到达模式：不改时刻、只修正总耗时，维持原增量口径
        if (_routeArriveMode) {
            let delta = 0;
            if (h1 && !item.isStartTruncateWait) delta += h1 * ratioDiff;
            if (item.interchanges) {
                item.interchanges.forEach(o => {
                    if (o.isTruncateWait) return;
                    const toLine = o.key.split('|')[3];
                    const boardT = (typeof o.boardingTime === 'number') ? o.boardingTime : startTime;
                    const h = typeof getHeadwayAt === 'function' ? getHeadwayAt(toLine, boardT) : 0;
                    if (h) delta += h * ratioDiff;
                });
            }
            if (Math.abs(delta) > 0.01) item.totalCost += delta * 60;
            item._waitRatioApplied = true;
            return;
        }

        // 出发模式：按时间顺序单遍传播。每个上车点的实际等待 = min(发车间隔×比例, 修正后末班车余量)，
        // 与 UI 钟表显示口径一致；余量修正后明显为负（与徽章 -0.5 口径对齐）则该方案不可行
        const timedEvents = [];
        let cum = 0;
        let infeasible = false;

        if (h1 && !item.isStartWaitFirstTrain) {
            const baseWait = item.isStartTruncateWait ? (item.startWaitMin || 0) : h1 * 0.5;
            let newWait = h1 * _routeWaitRatio;
            if (typeof item.startMargin === 'number' && !isNaN(item.startMargin)) {
                newWait = Math.min(newWait, Math.max(0, item.startMargin));
            }
            const startDelta = Math.max(0, newWait - baseWait);
            cum += startDelta;
            timedEvents.push({time: startTime, delta: startDelta});
        }

        if (item.interchanges) {
            for (const o of item.interchanges) {
                const shift = cum; // 上游累计增量：本点时刻后移量
                const toLine = o.key.split('|')[3];
                const boardT = (typeof o.boardingTime === 'number') ? o.boardingTime : startTime;
                const h = typeof getHeadwayAt === 'function' ? getHeadwayAt(toLine, boardT) : 0;
                const oldMargin = (typeof o.marginMin === 'number' && !isNaN(o.marginMin)) ? o.marginMin : null;
                const newMargin = oldMargin === null ? null : oldMargin - shift;

                if (newMargin !== null && newMargin < -0.5) infeasible = true;

                // 等首班车的等待为固定值，不随估算比例增长，但仍接收上游偏移
                if (h && !o.isWaitFirstTrain) {
                    const baseWait = (o.isTruncateWait && oldMargin !== null) ? oldMargin : h * 0.5;
                    let newWait = h * _routeWaitRatio;
                    if (newMargin !== null) newWait = Math.min(newWait, Math.max(0, newMargin));
                    const oDelta = Math.max(0, newWait - baseWait);
                    cum += oDelta;
                    timedEvents.push({time: boardT, delta: oDelta});
                }

                if (typeof o.timeMin === 'number') o.timeMin += shift;
                if (typeof o.boardingTime === 'number') o.boardingTime += shift;
                if (newMargin !== null) o.marginMin = newMargin;
            }
        }

        // 体育西路虚拟换乘的到达时刻同样后移其前面事件的累计增量
        if (typeof item.tyxArriveTime === 'number') {
            let cumTyx = 0;
            for (const ev of timedEvents) {
                if (ev.time < item.tyxArriveTime) cumTyx += ev.delta;
            }
            if (Math.abs(cumTyx) > 0.01) {
                item.tyxArriveTime += cumTyx;
                if (typeof item.tyxMargin === 'number' && !isNaN(item.tyxMargin)) {
                    item.tyxMargin -= cumTyx;
                    if (item.tyxMargin < -0.5) infeasible = true;
                }
            }
        }

        if (Math.abs(cum) > 0.01) {
            item.totalCost += cum * 60;
            item.arriveMin += cum;
        }

        // 同步徽章警示三角所用的余量数组：换乘点余量已按比例扣减，
        // 否则"剩X分"标签与线路徽章的三角/圆圈判定会不一致
        if (item.boardingMargins && item.interchanges) {
            for (let i = 0; i < item.interchanges.length; i++) {
                if (i + 1 < item.boardingMargins.length) {
                    const mm = item.interchanges[i].marginMin;
                    item.boardingMargins[i + 1] = (mm === 'unknown') ? null : mm;
                }
            }
            const validMargins = item.boardingMargins.filter(m => m != null && !isNaN(m));
            item.urgentCount = validMargins.filter(m => m < 15).length;
        }
        item._waitRatioInfeasible = infeasible;
        item._waitRatioApplied = true;
    });
}

/**
 * 核心流水线：串联配置读取、算路、排序与渲染
 */
async function _executePlanningPipeline(start, end, resultsEl) {
    await loadRouteGraph();

    // 1. 读取配置项
    const cfg = _getRoutePlanningOptions();
    const departMin = getRouteDepartMin();

    // 2. 处理临近站，获取合法组合
    const comboResult = _getValidStationCombos(start, end);
    if (comboResult.error) {
        resultsEl.innerHTML = `<div class="route-error">${comboResult.error}</div>`;
        return;
    }
    const {startCands, endCands, validCombos} = comboResult;

    // 3. 获取客控数据
    let ctrlStationsForPlanner = null;
    let stationCtrl = null;
    const now = new Date();
    const isDeadTime = now.getHours() >= 2 && now.getHours() <= 4;

    // 每次规划前，先清空/隐藏上一次的通告
    const officialMsgWrap = _routeOverlay.querySelector('#route-official-msg-wrap');
    if (officialMsgWrap) officialMsgWrap.style.display = 'none';

    if (!isTimeFarFromNow() && !isDeadTime) {
        try {
            stationCtrl = await fetchStationControllers(true);
            if (cfg.avoidCtrlTransfer && stationCtrl) {
                ctrlStationsForPlanner = Object.keys(stationCtrl);
            }

            // ====== 新增：渲染官方通告 ======
            if (typeof window._currentOfficialMsg !== 'undefined' && window._currentOfficialMsg.trim() && officialMsgWrap) {

                const plainTextMsg = window._currentOfficialMsg.replace(/<[^>]+>/g, '').trim();
                const ignoreRegex = /尊敬的乘客，由于高峰客流较大，目前[\s\S]+实行客流控制，请乘客避开高峰错峰出行。/;

                if (ignoreRegex.test(plainTextMsg)) {
                    // 如果匹配到特定格式的通告，则直接隐藏并跳过渲染
                    officialMsgWrap.style.display = 'none';
                } else {
                    // 不符合过滤条件，正常执行原有的渲染逻辑
                    let msgHtml = window._currentOfficialMsg.trim()
                        .replace(/<p>/gi, '<div style="margin-bottom:8px;">')
                        .replace(/<\/p>/gi, '</div>')
                        .replace(/<div style="margin-bottom:8px;"><\/div>/g, ''); // 清理空标签
                }
                if (!msgHtml.includes('<div')) {
                    msgHtml = `<div>${msgHtml}</div>`;
                }

                officialMsgWrap.innerHTML = `
                    <div class="route-official-notice" style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; margin-bottom:12px; overflow:hidden;">
                        <div class="official-msg-header" style="padding:12px; font-size:13px; font-weight:600; color:#334155; display:flex; justify-content:space-between; align-items:center; cursor:pointer; user-select:none;">
                            <div style="display:flex; align-items:center; gap:6px;">
                                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="color:#3b82f6; flex-shrink:0;">
                                    <path d="M3 11l18-5v12L3 14v-3z"></path>
                                    <path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"></path>
                                </svg>
                                <span>广州地铁官方通告</span>
                            </div>
                            <svg class="official-toggle-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0; transition:transform 0.3s;"><polyline points="6 9 12 15 18 9"></polyline></svg>
                        </div>
                        <div class="official-msg-body" style="padding: 0 12px; font-size: 12px; color: #475569; line-height: 1.6; transition: max-height 0.3s ease, padding 0.3s ease; max-height: 0px; overflow: hidden;">
                            <div style="padding-bottom: 12px;" class="official-msg-content">
                                ${msgHtml}
                            </div>
                        </div>
                    </div>
                `;
                officialMsgWrap.style.display = 'block';

                // 绑定抽屉展开/折叠动画
                const header = officialMsgWrap.querySelector('.official-msg-header');
                const body = officialMsgWrap.querySelector('.official-msg-body');
                const icon = officialMsgWrap.querySelector('.official-toggle-icon');
                let isExpanded = false;

                header.addEventListener('click', () => {
                    isExpanded = !isExpanded;
                    if (isExpanded) {
                        // 利用 scrollHeight 自动计算展开高度
                        body.style.maxHeight = body.scrollHeight + 'px';
                        if (icon) icon.style.transform = 'rotate(180deg)';
                    } else {
                        body.style.maxHeight = '0px';
                        if (icon) icon.style.transform = 'rotate(0deg)';
                    }
                });
            }
            // =================================

        } catch (_) {
        }
    }

    // 4. 分支执行算路
    // 尽量不坐APM：起终点不在 APM 沿线站时生效，以软降权方式传入算路排序（与客控同口径，不剔除候选，保证结果凑满）
    if (cfg.avoidAPM && (_touchesApmEndpoint(startCands) || _touchesApmEndpoint(endCands))) {
        cfg.avoidAPM = false;
    }
    let r;
    if (_routeArriveMode) {
        r = await _performArrivePlanning(validCombos, departMin, cfg, ctrlStationsForPlanner);
        _routeActiveDepartMin = null;
    } else {
        _routeActiveDepartMin = departMin;
        r = await _performDepartPlanning(validCombos, departMin, cfg, ctrlStationsForPlanner);
    }

    // 5. 票价与客控后处理
    if (!r.error && r.results && r.results.length > 0) {
        if (stationCtrl) {
            r.results.forEach(item => {
                item.stationWarnings = extractStationWarnings(item.path, stationCtrl);
            });
        }
        await Promise.all(r.results.map(async item => {
            try {
                const getMappedStationName = (station, lineName) => {
                    if (lineName === 'TNH1' || lineName === '南海有轨1号线') {
                        if (station === '虫雷 岗' || station === '礌岗') return '虫雷 岗（有轨）';
                    }
                    return station;
                };

                const segs = (typeof parseRouteSegments === 'function') ? parseRouteSegments(item.path) : [];

                const hasAPM = segs.some(s => s.fullLine === 'APM');
                let hasTNH1GuangfoDirect = false;
                for (let i = 0; i < segs.length - 1; i++) {
                    const s1 = segs[i], s2 = segs[i + 1];
                    // 只有 TNH1 和 广佛线 直接换乘（礌岗）才算出闸
                    if ((s1.fullLine === 'TNH1' && s2.fullLine === '广佛线') ||
                        (s1.fullLine === '广佛线' && s2.fullLine === 'TNH1')) {
                        hasTNH1GuangfoDirect = true;
                        break;
                    }
                }
                const needSplit = hasAPM || hasTNH1GuangfoDirect;

                if (!needSplit) {
                    let queryStart = item._realStart;
                    let queryEnd = item._realEnd;

                    // 核心修复：如果路径的第一段是 TNH1，把起点站名替换为“虫雷 岗（有轨）”
                    const firstSeg = segs[0];
                    if (firstSeg && (firstSeg.fullLine === 'TNH1' || firstSeg.fullLine === '南海有轨1号线')) {
                        if (queryStart === '虫雷 岗' || queryStart === '礌岗') {
                            queryStart = '虫雷 岗（有轨）';
                        }
                    }
                    // 如果最后一段是 TNH1，同理替换终点
                    const lastSeg = segs[segs.length - 1];
                    if (lastSeg && (lastSeg.fullLine === 'TNH1' || lastSeg.fullLine === '南海有轨1号线')) {
                        if (queryEnd === '虫雷 岗' || queryEnd === '礌岗') {
                            queryEnd = '虫雷 岗（有轨）';
                        }
                    }

                    let overallFare = await fetchRouteFare(queryStart, queryEnd);

                    if (overallFare != null) {
                        item.fare = overallFare;
                        return; // 查到总价直接返回
                    }
                }

                // 3. 需要强制拆分，或者查不到总价时的兜底分段计算
                const INDEPENDENT_FARE_LINES = ['APM', '海珠有轨1号线', '海珠有轨', '黄埔有轨1号线', '黄埔有轨2号线'];
                // 南海有轨1号线(TNH1) 已并入线网联程票制（如 广州塔→林岳北=6 元已含有轨段），
                // 仅当其与广佛线在礌岗直接换乘（需出闸）时才按独立票制拆分计费
                const isIndependentSeg = (seg, idx) => {
                    if (INDEPENDENT_FARE_LINES.includes(seg.fullLine)) return true;
                    if (seg.fullLine === 'TNH1' || seg.fullLine === '南海有轨1号线') {
                        const prev = segs[idx - 1], next = segs[idx + 1];
                        return (prev && prev.fullLine === '广佛线') || (next && next.fullLine === '广佛线');
                    }
                    return false;
                };
                const hasIndependentLine = segs.some((s, i) => isIndependentSeg(s, i));

                if (!hasIndependentLine) {
                    const fare = await fetchRouteFare(item._realStart, item._realEnd);
                    if (fare != null) item.fare = fare;
                } else {
                    let totalFare = 0;
                    let segmentStart = item._realStart;
                    let validFare = false; // 标记是否至少查到了一段票价

                    for (let si = 0; si < segs.length; si++) {
                        const seg = segs[si];
                        if (isIndependentSeg(seg, si)) {
                            if (segmentStart !== seg.fromStation) {
                                const f1 = await fetchRouteFare(segmentStart, seg.fromStation);
                                if (f1 != null) {
                                    totalFare += f1;
                                    validFare = true;
                                }
                            }

                            const actualFrom = getMappedStationName(seg.fromStation, seg.fullLine);
                            const actualTo = getMappedStationName(seg.toStation, seg.fullLine);
                            let fSeg;
                            if (seg.fullLine === 'APM') {
                                // APM 为独立票制单一票价 2 元，必须直接兜底：
                                // 查票价表会经邻近站映射误取线网票价（如 黄埔大道→广州塔 被算成 花城广场北→广州塔=3 元）
                                fSeg = (typeof APM_FIXED_FARE === 'number') ? APM_FIXED_FARE : 2;
                            } else {
                                fSeg = await fetchRouteFare(actualFrom, actualTo);
                            }
                            if (fSeg != null) {
                                totalFare += fSeg;
                                validFare = true;
                            }

                            segmentStart = seg.toStation;
                        }
                    }
                    if (segmentStart !== item._realEnd) {
                        const f2 = await fetchRouteFare(segmentStart, item._realEnd);
                        if (f2 != null) {
                            totalFare += f2;
                            validFare = true;
                        }
                    }

                    if (validFare) item.fare = totalFare;
                }
            } catch (e) {
                console.warn('票价计算失败', e);
            }
        }));
    }

    updateStartEndWarning(stationCtrl, startCands[0].real, endCands[0].real);

    if (r.error) {
        resultsEl.innerHTML = `<div class="route-error">${escapeHtml(r.error)}</div>`;
        hideAllRouteLegends();
        return;
    }

    // 6. 渲染结果
    _renderRouteResults(r, start, end, cfg, resultsEl);

    if (resultsEl.querySelector('.route-card') && !resultsEl.querySelector('.route-footer-notice')) {
        resultsEl.insertAdjacentHTML('beforeend', `
            <div class="route-footer-notice">
                <div>「候车」指已在站台等待列车</div>
                <div>时长包括平均等车、列车行驶、停站、换乘时长</div>
                <div>规划到达时间仅供参考</div>
            </div>
        `);
    }
}

/**
 * 读取路径规划的各项参数配置
 */
function _getRoutePlanningOptions() {
    const sortRadio = _routeOverlay.querySelector('input[name="route-sort"]:checked');
    const sortMode = sortRadio ? sortRadio.value : 'fastest';

    let maxTransferMin = null;
    const mtc = _routeOverlay.querySelector('#route-max-transfer-check');
    const mti = _routeOverlay.querySelector('#route-max-transfer-min');
    if (mtc && mtc.checked && mti) {
        const v = parseInt(mti.value, 10);
        if (!isNaN(v) && v >= 0) maxTransferMin = Math.min(v, 60);
    }

    let avoidOutOfStation = false;
    const aoc = _routeOverlay.querySelector('#route-avoid-outdoor-check');
    if (aoc) avoidOutOfStation = aoc.checked;

    let avoidCtrlTransfer = false;
    const acc = _routeOverlay.querySelector('#route-avoid-ctrl-check');
    if (acc && !isTimeFarFromNow()) avoidCtrlTransfer = acc.checked;

    let avoidAPM = false;
    const aapm = _routeOverlay.querySelector('#route-avoid-apm-check');
    if (aapm) avoidAPM = aapm.checked;

    let walkSpeed = 1.5;
    const walkSpeedRadio = _routeOverlay.querySelector('input[name="route-walk-speed"]:checked');
    if (walkSpeedRadio) {
        const v = parseFloat(walkSpeedRadio.value);
        if (!isNaN(v) && v > 0) walkSpeed = v;
    }

    if (typeof ROUTE_GRAPH !== 'undefined' && ROUTE_GRAPH.loaded) {
        ROUTE_GRAPH.userWalkSpeed = walkSpeed;
    }

    saveRoutePrefs({
        sortMode,
        maxTransferChecked: !!(mtc && mtc.checked),
        maxTransferMin: (mtc && mtc.checked && mti) ? (parseInt(mti.value, 10) || 0) : 5,
        avoidOutOfStation,
        avoidCtrlTransfer,
        avoidAPM,
        walkSpeed,
        arriveMode: _routeArriveMode,
    });

    return {sortMode, maxTransferMin, avoidOutOfStation, avoidCtrlTransfer, avoidAPM};
}

// ====== 尽量不坐APM ======
// 起终点命中这些 APM 沿线站时，开关自动失效（乘客大概率就是要坐 APM 进出）
const APM_AVOID_IGNORED_STATIONS = ['体育中心南', '天河南', '黄埔大道', '妇儿中心', '花城大道', '大剧院', '海心沙'];

function _touchesApmEndpoint(cands) {
    // 只看用户实际输入的主候选站（alias 展开出的邻近站不算，
    // 否则输入"花城广场北"会因邻近站含"黄埔大道"而误忽略开关）
    const primary = (cands || [])[0];
    if (!primary) return false;
    return APM_AVOID_IGNORED_STATIONS.includes(primary.real) ||
           APM_AVOID_IGNORED_STATIONS.includes(primary.input);
}

function _pathUsesAPM(path) {
    return !!(path && Array.isArray(path.nodes) &&
        path.nodes.some(n => String(n).split('|')[0] === 'APM'));
}

/**
 * 处理临近站映射，构建合法的起终点组合
 */
function _getValidStationCombos(start, end) {
    const startAliases = getNearbyAliases(start);
    const endAliases = getNearbyAliases(end);
    const isMutualNearby = startAliases.includes(end) || endAliases.includes(start);

    const startCands = [];
    const startIsValid = !!resolveGraphStationNode(start, 'start');
    if (startIsValid) startCands.push({input: start, real: start});
    if (!isMutualNearby || !startIsValid) {
        for (const alias of startAliases) {
            if (alias === start) continue;
            if (!resolveGraphStationNode(alias, 'start')) continue;
            if (startCands.some(c => c.real === alias)) continue;
            startCands.push({input: start, real: alias});
        }
    }

    const endCands = [];
    const endIsValid = !!resolveGraphStationNode(end, 'end');
    if (endIsValid) endCands.push({input: end, real: end});
    if (!isMutualNearby || !endIsValid) {
        for (const alias of endAliases) {
            if (alias === end) continue;
            if (!resolveGraphStationNode(alias, 'end')) continue;
            if (endCands.some(c => c.real === alias)) continue;
            endCands.push({input: end, real: alias});
        }
    }

    if (startCands.length === 0) {
        let msg = `起点「${escapeHtml(start)}」不存在，请检查站名后重试`;
        if (isStationInOfficialData(start)) msg = `起点「${escapeHtml(start)}」属于官方已有数据，但本地路网图暂未收录（本地图未更新）。`;
        return {error: msg};
    }
    if (endCands.length === 0) {
        let msg = `终点「${escapeHtml(end)}」不存在，请检查站名后重试`;
        if (isStationInOfficialData(end)) msg = `终点「${escapeHtml(end)}」属于官方已有数据，但本地路网图暂未收录（本地图未更新）。`;
        return {error: msg};
    }

    const validCombos = [];
    for (const s of startCands) {
        for (const e of endCands) {
            if (s.real !== e.real) validCombos.push({s, e});
        }
    }

    if (validCombos.length === 0) {
        return {error: '起点和终点不能相同'};
    }

    return {startCands, endCands, validCombos};
}

/**
 * 到达模式：二分查找最晚出发时刻
 */
async function _performArrivePlanning(validCombos, targetArriveMin, cfg, ctrlStationsForPlanner) {
    let allValidResults = [];
    let isAnyFallbackDelay = false; // 新增

    for (const combo of validCombos) {
        const subR = await planRoutes(combo.s.real, combo.e.real, 12 * 60, cfg.sortMode, cfg.maxTransferMin, cfg.avoidOutOfStation, true, ctrlStationsForPlanner, cfg.avoidAPM);
        if (subR.error || !subR.results || subR.results.length === 0) continue;
        if (subR.isFallbackDelay) isAnyFallbackDelay = true;

        for (const item of subR.results) {
            // 【修改点】：将步长改为 1 分钟，确保能精确逼近目标到达时间
            const STEP = 1;
            const EARLIEST = Math.max(5 * 60, targetArriveMin - 4 * 60);
            let bestDepart = null;
            let bestCheck = null;

            for (let t = targetArriveMin; t >= EARLIEST; t -= STEP) {
                const check = checkReachability(item.path, t);
                if (check.feasible && Math.floor(check.arriveMin) <= targetArriveMin) {
                    bestDepart = t;
                    bestCheck = check;
                    break; // 从晚到早，第一个满足条件的即为最晚出发
                }
            }

            if (bestDepart !== null && bestCheck) {
                item._earlyMin = targetArriveMin - bestCheck.arriveMin;

                item.actualDepartMin = bestDepart;
                item.arriveMin = bestCheck.arriveMin;
                item.boardingMargins = bestCheck.boardingMargins;
                item.interchanges = parseInterchangeKeys(item.path, bestDepart);
                item.startMargin = (bestCheck.boardingMargins && bestCheck.boardingMargins.length > 0) ? bestCheck.boardingMargins[0] : null;

                if (bestCheck.boardings && bestCheck.boardings.length > 0) {
                    item.startWaitMin = bestCheck.boardings[0].waitTime;
                    item.isStartWaitFirstTrain = !!bestCheck.boardings[0].isWaitFirstTrain;
                    item.isStartTruncateWait = !!bestCheck.boardings[0].isTruncateWait;
                    item.actualStartBoardTime = bestCheck.boardings[0].boardTimeMin + bestCheck.boardings[0].waitTime;
                } else {
                    item.startWaitMin = 0;
                    item.actualStartBoardTime = bestDepart;
                }
                const validMargins = item.boardingMargins.filter(m => m != null && m !== 'unknown' && !isNaN(m));
                item.urgentCount = validMargins.filter(m => m < 15).length;

                item._realStart = combo.s.real;
                item._realEnd = combo.e.real;
                item._mappedStart = combo.s.real !== combo.s.input ? `(${combo.s.real})` : '';
                item._mappedEnd = combo.e.real !== combo.e.input ? `(${combo.e.real})` : '';

                allValidResults.push(item);
            }
        }
    }

    let pool = allValidResults.filter(item => item._earlyMin <= 20);
    if (pool.length === 0) {
        pool = allValidResults;
    }

    _applyWaitRatioToResults(pool);

    pool.sort((a, b) => {
        // 尽量不坐APM：含APM方案整体降权（软降权，不剔除）
        if (cfg.avoidAPM) {
            const aIsAPM = _pathUsesAPM(a.path);
            const bIsAPM = _pathUsesAPM(b.path);
            if (aIsAPM !== bIsAPM) return aIsAPM ? 1 : -1;
        }
        if (Math.abs(b.actualDepartMin - a.actualDepartMin) > 0.01) return b.actualDepartMin - a.actualDepartMin;
        return a.totalCost - b.totalCost;
    });

    const seenPaths = new Set();
    const finalResults = [];
    for (const item of pool) {
        const pathKey = item.path.nodes.join('|');
        if (seenPaths.has(pathKey)) continue;
        seenPaths.add(pathKey);
        finalResults.push(item);
        if (finalResults.length >= 5) break;
    }

    finalResults.forEach((item, idx) => {
        item.rank = idx + 1;
    });

    return {
        results: finalResults,
        rejected: [],
        totalPaths: 0,
        feasibleCount: finalResults.length,
        isFallbackDelay: isAnyFallbackDelay
    };
}

/**
 * 出发模式：计算各条路径并去重
 */
async function _performDepartPlanning(validCombos, actualDepartMin, cfg, ctrlStationsForPlanner) {
    let allResults = [];
    let allRejected = [];
    let isAnyFallbackDelay = false; // 新增
    // 换乘少模式会把候选截断到前 N 条，真正最快的方案常因换乘次数多而落选。
    // 这里单独收集各站点对截断前的最快方案，保证「比最快优先首位慢」与最快优先第一名同口径。
    const fastestExtras = [];

    for (const combo of validCombos) {
        const subR = await planRoutes(combo.s.real, combo.e.real, actualDepartMin, cfg.sortMode, cfg.maxTransferMin, cfg.avoidOutOfStation, false, ctrlStationsForPlanner, cfg.avoidAPM);
        if (subR.error) continue;
        if (subR.isFallbackDelay) isAnyFallbackDelay = true;

        if (subR.fastestItem) fastestExtras.push(subR.fastestItem);

        if (subR.results && subR.results.length > 0) {
            subR.results.forEach(item => {
                item._realStart = combo.s.real;
                item._realEnd = combo.e.real;
                item._mappedStart = combo.s.real !== combo.s.input ? `(${combo.s.real})` : '';
                item._mappedEnd = combo.e.real !== combo.e.input ? `(${combo.e.real})` : '';
            });
            allResults = allResults.concat(subR.results);
        }
        if (subR.rejected) allRejected = allRejected.concat(subR.rejected);
    }

    _applyWaitRatioToResults(allResults);

    // 等车估算加大后，部分方案的上车时刻会越过末班车（余量明显为负），
    // 该估算档下不再可行，过滤掉并记录拒绝原因
    const ratioInfeasible = allResults.filter(x => x._waitRatioInfeasible);
    if (ratioInfeasible.length > 0) {
        allResults = allResults.filter(x => !x._waitRatioInfeasible);
        ratioInfeasible.forEach(x => allRejected.push({
            reason: `按当前等车时间估算，换乘后已错过末班车，已排除`,
            totalCost: x.totalCost,
        }));
    }

    // 换乘少模式各站点对只保留前 N 条，真正最快的方案常因换乘次数多而落选。
    // 把截断前的最快方案按同口径修正等车估算后一并纳入基准，
    // 保证「比最快优先首位慢」对标的是最快优先第一名，而不是换乘少列表内的最快。
    _applyWaitRatioToResults(fastestExtras);
    const baselinePool = allResults.concat(fastestExtras.filter(x => !x._waitRatioInfeasible));

    const globalFastestCost = baselinePool.length > 0 ? Math.min(...baselinePool.map(x => x.totalCost)) : null;

    // 排序逻辑抽离
    allResults = _sortCombinedRoutes(allResults, cfg.sortMode, globalFastestCost, cfg.avoidAPM);

    const seenPaths = new Set();
    const finalResults = [];
    for (const item of allResults) {
        const pathKey = item.path.nodes.join('|');
        if (seenPaths.has(pathKey)) continue;
        seenPaths.add(pathKey);
        finalResults.push(item);
        if (finalResults.length >= 5) break;
    }

    if (globalFastestCost != null) {
        finalResults.forEach(item => {
            item.deltaFromFastest = item.totalCost - globalFastestCost;
        });
    }

    let currentRank = 0, lastArrive = null;
    finalResults.forEach((item, idx) => {
        const arriveFloor = Math.floor(item.arriveMin);
        if (lastArrive === null || arriveFloor !== lastArrive) {
            currentRank = idx + 1;
            lastArrive = arriveFloor;
        }
        item.rank = currentRank;
    });

    return {
        results: finalResults,
        rejected: allRejected,
        totalPaths: 0,
        feasibleCount: finalResults.length,
        isFallbackDelay: isAnyFallbackDelay
    };
}

/**
 * 合并结果的排序与过滤逻辑
 */
function _sortCombinedRoutes(allResults, sortMode, globalFastestCost, avoidAPM = false) {
    // 尽量不坐APM：跨站点对合并后重新排序时，含APM方案整体降权（软降权，不剔除）
    const apmPenalty = (a, b) => {
        if (!avoidAPM) return 0;
        const aIsAPM = _pathUsesAPM(a.path);
        const bIsAPM = _pathUsesAPM(b.path);
        if (aIsAPM !== bIsAPM) return aIsAPM ? 1 : -1;
        return 0;
    };
    if (sortMode === 'fewer-transfers') {
        allResults = allResults.filter(r => globalFastestCost != null && (r.totalCost - globalFastestCost) <= FEWER_TRANSFERS_MAX_DELTA_SEC);
        allResults.sort((a, b) => apmPenalty(a, b) || a.interchanges.length - b.interchanges.length || a.totalCost - b.totalCost);
    } else if (sortMode === 'conservative') {
        const getMarginsArray = (item) => {
            const allMargins = [...(item.boardingMargins || [])];
            if (item.tyxMargin != null && item.tyxMargin !== 'unknown' && !isNaN(item.tyxMargin)) {
                allMargins.push(item.tyxMargin);
            }
            const valid = allMargins.filter(m => m != null && m !== 'unknown' && !isNaN(m));
            valid.sort((a, b) => a - b);
            return valid;
        };

        allResults.sort((a, b) => {
            const penalty = apmPenalty(a, b);
            if (penalty !== 0) return penalty;

            const arrA = getMarginsArray(a);
            const arrB = getMarginsArray(b);

            const isSafeA = arrA.length === 0 || arrA[0] > 20;
            const isSafeB = arrB.length === 0 || arrB[0] > 20;

            if (isSafeA && !isSafeB) return -1;
            if (!isSafeA && isSafeB) return 1;

            if (!isSafeA && !isSafeB) {
                const len = Math.max(arrA.length, arrB.length);
                for (let i = 0; i < len; i++) {
                    const m1 = arrA[i] !== undefined ? arrA[i] : 9999;
                    const m2 = arrB[i] !== undefined ? arrB[i] : 9999;
                    if (Math.abs(m1 - m2) > 0.1) {
                        return m2 - m1;
                    }
                }
            }

            return a.totalCost - b.totalCost;
        });
    } else {
        allResults.sort((a, b) => apmPenalty(a, b) || a.totalCost - b.totalCost);
    }
    return allResults;
}

/**
 * 渲染结果（包含空态处理、图例、HTML生成、事件绑定）
 */
function _renderRouteResults(r, start, end, cfg, resultsEl) {
    window._currentRouteResults = r.results;
    const sortMode = cfg.sortMode;
    // 处理“换乘少”无结果的特例
    if (r.results.length === 0 && sortMode === 'fewer-transfers' && r.feasibleCount > 0) {
        hideAllRouteLegends();
        resultsEl.innerHTML = `
            <div class="route-empty">
                <div class="route-empty-title">换乘少的方案时间代价较大</div>
                <div class="route-empty-detail">已过滤比最优慢 30 分钟以上的换乘少方案，当前没有可用的换乘少路径。</div>
                <div class="route-suggest-actions">
                    <button type="button" class="route-suggest-btn" data-action="switch-to-fastest">切回最快方案</button>
                </div>
            </div>
        `;
        resultsEl.querySelectorAll('.route-suggest-btn[data-action="switch-to-fastest"]').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const radio = _routeOverlay.querySelector('input[name="route-sort"][value="fastest"]');
                if (radio) {
                    radio.checked = true;
                    void runRoutePlanning();
                }
            });
        });
        return;
    }

    // 处理通用空结果
    if (r.results.length === 0) {
        let html = `<div class="route-empty"><div class="route-empty-title">当前时刻没有可用的路径</div>`;

        let suggestions = [];
        if (_routeArriveMode) {
            const targetArriveMin = getRouteDepartMin();
            const LIMIT = 26 * 60;
            if (targetArriveMin + 30 <= LIMIT) suggestions.push({
                action: 'later-arrive',
                label: `目标到达延后 30 分钟（${fmtHM(targetArriveMin + 30)}）`,
                value: 30
            });
            if (targetArriveMin + 60 <= LIMIT) suggestions.push({
                action: 'later-arrive',
                label: `目标到达延后 1 小时（${fmtHM(targetArriveMin + 60)}）`,
                value: 60
            });
        } else {
            // 传入完整的 cfg
            suggestions = buildRouteSuggestions(r, cfg);
            // 不推荐调整出发时间，改为提供附近站点下车选点
            suggestions = suggestions.filter(s => s.action !== 'earlier-depart' && s.action !== 'later-depart');
        }

        // 将按钮和外部导航统一包裹在 route-suggest-actions 中
        if (suggestions.length > 0 || (typeof IS_TOY_ENV === 'undefined' || !IS_TOY_ENV) || !_routeArriveMode) {
            html += `<div class="route-empty-suggest">💡 试试这些调整</div><div class="route-suggest-actions">`;

            // 附近站点下车选点入口置于首位（只要是出发模式即显示）；独占整行
            if (!_routeArriveMode) {
                html += `<button type="button" class="route-suggest-btn btn-full-row" id="route-btn-alternate">📍 在「${end}」附近站点下车（地图选点）</button>`;
            }

            html += suggestions.map(s => `<button type="button" class="route-suggest-btn" data-action="${s.action}" data-value="${escapeHtml(String(s.value ?? ''))}">${escapeHtml(s.label)}</button>`).join('');

            // 合并外部导航按钮；独占整行
            if (typeof IS_TOY_ENV === 'undefined' || !IS_TOY_ENV) {
                html += `<button type="button" class="route-suggest-btn btn-full-row" id="route-btn-external">🗺️ 使用外部地图导航</button>`;
            }
            html += `</div>`;
        }

        html += `</div>`;
        hideAllRouteLegends();
        resultsEl.innerHTML = html;

        const extBtn = resultsEl.querySelector('#route-btn-external');
        if (extBtn) extBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            openExternalMap(start, end);
        });

        const altBtn = resultsEl.querySelector('#route-btn-alternate');
        if (altBtn) altBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            startAlternatePlan(start, end);
        });

        resultsEl.querySelectorAll('.route-suggest-btn:not(#route-btn-external)').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                applyRouteSuggestion(btn.dataset.action, btn.dataset.value);
            });
        });
        return;
    }

    // ---- 正常渲染有结果的情况 ----
    let hasUrgent10 = false, hasUrgent20 = false;
    r.results.forEach(item => {
        const allMargins = [...(item.boardingMargins || [])];
        if (item.tyxMargin != null && item.tyxMargin !== 'unknown' && !isNaN(item.tyxMargin)) {
            allMargins.push(item.tyxMargin);
        }
        allMargins.forEach(m => {
            if (m != null && m !== 'unknown') {
                // 与线路徽章口径一致：极限修正后的略负余量仍属最危险区间
                if (m > -0.5 && m <= 10) hasUrgent10 = true;
                else if (m > 10 && m <= 20) hasUrgent20 = true;
            }
        });
    });

    const legendEl = _routeOverlay.querySelector('#route-legend');
    if (legendEl) legendEl.style.display = (hasUrgent10 || hasUrgent20) ? 'flex' : 'none';
    const row20El = _routeOverlay.querySelector('#route-legend-row-20');
    if (row20El) row20El.style.display = hasUrgent20 ? 'flex' : 'none';
    const row10El = _routeOverlay.querySelector('#route-legend-row-10');
    if (row10El) row10El.style.display = hasUrgent10 ? 'flex' : 'none';

    let headlineHtml = '';

    // ====== 新增：显示区间延误/中断横幅（抽屉式） ======
    if (typeof window._currentLineDelays !== 'undefined' && window._currentLineDelays.length > 0) {
        const delaysList = window._currentLineDelays.map(d => {
            const typeStr = d.type === 'INTERRUPT' ? '中断' : '延误';
            const s = escapeHtml(formatStationForDisplay(d.startStation));
            const e = escapeHtml(formatStationForDisplay(d.endStation));

            // 有 dirKeyword 则为单向，否则为双向
            const isSingleDir = !!d.dirKeyword;
            const arrow = isSingleDir ? '→' : '↔';
            const dirText = isSingleDir ? `（往${escapeHtml(d.dirKeyword)}方向）` : '';

            return {text: `<b>${s} ${arrow} ${e}</b> ${dirText} 列车${typeStr}`};
        });

        // 去重
        const uniqueDelays = [];
        const seenDelayTexts = new Set();
        delaysList.forEach(item => {
            if (!seenDelayTexts.has(item.text)) {
                seenDelayTexts.add(item.text);
                uniqueDelays.push(item);
            }
        });

        const delayListHtml = uniqueDelays.map(item => `
            <div style="margin-top: 6px; display: flex; align-items: flex-start; gap: 6px;">
                <span style="color:#c26100; line-height:1.5;">•</span> 
                <span style="color:#c26100; line-height:1.5;">${item.text}</span>
            </div>
        `).join('');

        headlineHtml += `
            <div class="route-delay-notice" style="background:#fff7ed; border:1px solid #fdba74; color:#c26100; border-radius:8px; margin-bottom:12px; overflow:hidden;">
                <div class="route-delay-header" style="padding:12px; font-size:13px; font-weight:600; display:flex; justify-content:space-between; align-items:center; cursor:pointer; user-select:none;">
                    <div style="display:flex; align-items:center; gap:8px; line-height:1.5;">
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;">
                            <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>
                            <line x1="12" y1="9" x2="12" y2="13"></line>
                            <line x1="12" y1="17" x2="12.01" y2="17"></line>
                        </svg>
                        <span>当前路网部分区间受故障影响，已为您避开 <span style="font-weight:normal; opacity:0.9;">(共 ${uniqueDelays.length} 段)</span></span>
                    </div>
                    <svg class="delay-toggle-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0; transition:transform 0.3s;"><polyline points="6 9 12 15 18 9"></polyline></svg>
                </div>
                <div class="route-delay-body" style="padding: 0 12px; font-size: 12px; transition: max-height 0.3s ease, padding 0.3s ease; max-height: 0px; overflow: hidden;">
                    <div style="padding-bottom: 12px;">
                        ${delayListHtml}
                    </div>
                </div>
            </div>
        `;
    }

    const outdated = getOutdatedStations();
    if (outdated.length > 0) {
        const grouped = {};
        outdated.forEach(item => {
            if (!grouped[item.line]) grouped[item.line] = [];
            grouped[item.line].push(item.station);
        });
        let detailsHtml = '';
        Object.keys(grouped).slice(0, 3).forEach(line => {
            detailsHtml += `<div><b>${line}</b>：${grouped[line].join('、')}</div>`;
        });
        headlineHtml += `<div class="route-outdated-notice">
            <div style="font-size: 14px; margin-bottom: 4px;">检测到官方存在新站点，本地线路图未更新，规划结果可能不是最优：</div>
            <div style="font-weight: 500; font-size: 12px; line-height: 1.6; opacity: 0.9;">${detailsHtml}</div></div>`;
    }

    let hasCtrlLightning = false;
    let hasFutureCtrlLightning = false;
    const now = new Date();
    let nowMin = now.getHours() * 60 + now.getMinutes();
    if (nowMin < 300) nowMin += 1440;  // 0:00~4:59 归入次日凌晨（5:00 服务日分界）

    r.results.forEach(item => {
        if (item.stationWarnings && item.stationWarnings.length > 0) {
            const transferStations = item.interchanges.map(o => o.key.split('|')[0]);
            item.stationWarnings.forEach(w => {
                if (transferStations.includes(w.station)) {
                    hasCtrlLightning = true;
                    const inter = item.interchanges.find(o => o.key.split('|')[0] === w.station);
                    if (inter && inter.timeMin != null && (inter.timeMin - nowMin) >= 60) {
                        hasFutureCtrlLightning = true;
                    }
                }
            });
        }
    });

    if (hasCtrlLightning) {
        const svgHtml = `<svg viewBox="0 0 24 24" class="ctrl-lightning-icon"><path d="M13 2 L5 13 h6 l-1 9 l9 -12 h-6 l1 -8 z" fill="#f59e0b" stroke="#1f2b3c" stroke-width="1.8" stroke-linejoin="round"/></svg>`;
        const futureSvgHtml = hasFutureCtrlLightning ? `<svg viewBox="0 0 24 24" class="ctrl-lightning-icon" style="margin-left:6px;"><path d="M13 2 L5 13 h6 l-1 9 l9 -12 h-6 l1 -8 z" fill="none" stroke="#94a3b8" stroke-width="1.8" stroke-linejoin="round" stroke-dasharray="2,2"/></svg>` : '';

        let text = '换乘站客控中，请留意车站指引';
        if (hasFutureCtrlLightning) {
            text = '客控中（虚线表示距到达超过1小时，仅供参考）';
        }

        headlineHtml += `<div class="route-ctrl-lightning-hint">
            ${svgHtml}${futureSvgHtml}
            <span>${text}</span>
        </div>`;
    }
    resultsEl.innerHTML = headlineHtml + r.results.map((item, idx) => renderRouteCard(item, idx, item._realStart, item._realEnd, sortMode)).join('');

    if (r.isFallbackDelay) {
        headlineHtml += `
            <div class="route-delay-fallback-warning" style="background:#fff7ed; border:1px solid #fdba74; color:#c2410c; border-radius:8px; padding:10px 12px; font-size:13px; margin-bottom:12px; font-weight:500; display:flex; align-items:flex-start; gap:8px; line-height:1.5;">
                <span style="font-size:16px; flex-shrink:0;">⚠️</span>
                <span>避开延误后<b>无其他可用路径</b>，以下为您展示包含延误区间的备用方案，请留意现场车站指引。</span>
            </div>
        `;
    }
    resultsEl.innerHTML = headlineHtml + r.results.map((item, idx) => renderRouteCard(item, idx, item._realStart, item._realEnd, sortMode)).join('');

    if (!localStorage.getItem('gz_route_guide_shown')) {
        const tapEl = resultsEl.querySelector('#route-guide-tap');
        if (tapEl) {
            setTimeout(() => {
                // 10 秒后若依然存在，则自动隐藏
                if (tapEl && tapEl.parentNode) {
                    tapEl.remove();
                    const card = resultsEl.querySelector('.route-card.guide-pulse');
                    if (card) card.classList.remove('guide-pulse');
                    localStorage.setItem('gz_route_guide_shown', '1');
                }
            }, 10000);
        }
    }

    const delayNotice = resultsEl.querySelector('.route-delay-notice');
    if (delayNotice) {
        const header = delayNotice.querySelector('.route-delay-header');
        const body = delayNotice.querySelector('.route-delay-body');
        const icon = delayNotice.querySelector('.delay-toggle-icon');
        let isExpanded = false;

        header.addEventListener('click', () => {
            isExpanded = !isExpanded;
            if (isExpanded) {
                body.style.maxHeight = body.scrollHeight + 'px'; // 自动计算高度
                if (icon) icon.style.transform = 'rotate(180deg)';
            } else {
                body.style.maxHeight = '0px';
                if (icon) icon.style.transform = 'rotate(0deg)';
            }
        });
    }

    // 绑定结果卡片事件
    _bindRouteCardEvents(resultsEl);
}

/**
 * 抽离结果卡片上的展开/收起等 UI 交互事件
 */
function _bindRouteCardEvents(resultsEl) {
    // 1. 全局捕获地图按钮点击（使用捕获阶段拦截，最稳妥）
    if (!resultsEl.dataset.mapBtnBound) {
        resultsEl.dataset.mapBtnBound = '1';
        resultsEl.addEventListener('click', (e) => {
            const mapBtn = e.target.closest('.route-map-btn');
            if (mapBtn) {
                e.preventDefault();
                e.stopPropagation(); // 阻止卡片展开

                const idx = parseInt(mapBtn.dataset.index, 10);
                const item = (window._currentRouteResults || [])[idx];

                console.log('[地图] 点击查看地图，获取到 item:', item);

                if (item && typeof window.showRouteMap === 'function') {
                    window.showRouteMap(item);
                } else {
                    console.warn('未找到对应的路径数据，或者 showRouteMap 未定义');
                }
            }
        });
    }

    // 2. 原有的卡片展开逻辑，需拦截 map-btn
    resultsEl.querySelectorAll('.route-card').forEach(card => {
        card.addEventListener('click', (e) => {
            // 核心修改：这里加上 .route-map-btn 的拦截，防止点击按钮时触发展开
            if (e.target.closest('.route-guide') ||
                e.target.closest('.route-stations-toggle') ||
                e.target.closest('.route-station-more-btn') ||
                e.target.closest('.route-map-btn')) return;

            if (card.classList.contains('guide-pulse')) {
                card.classList.remove('guide-pulse');
                const tapEl = card.querySelector('.route-guide-tap');
                if (tapEl) tapEl.remove();
                localStorage.setItem('gz_route_guide_shown', '1');
            }

            const isExpanding = !card.classList.contains('expanded');
            card.classList.toggle('expanded');
            if (isExpanding) {
                const routeBody = card.closest('.route-body');
                if (!routeBody) return;
                const preventScroll = (ev) => {
                    ev.preventDefault();
                };
                routeBody.addEventListener('wheel', preventScroll, {passive: false});
                routeBody.addEventListener('touchmove', preventScroll, {passive: false});
                routeBody.style.pointerEvents = 'none';
                const unlock = () => {
                    routeBody.removeEventListener('wheel', preventScroll);
                    routeBody.removeEventListener('touchmove', preventScroll);
                    routeBody.style.pointerEvents = '';
                };
                setTimeout(() => {
                    const bodyRect = routeBody.getBoundingClientRect();
                    const cardRect = card.getBoundingClientRect();
                    const padding = 10;
                    let scrollDistance = 0;
                    if (cardRect.height > bodyRect.height - padding) scrollDistance = (cardRect.top - bodyRect.top) - 10;
                    else if (cardRect.bottom > bodyRect.bottom) scrollDistance = cardRect.bottom - bodyRect.bottom + padding;

                    if (scrollDistance > 5) {
                        routeBody.scrollTo({top: routeBody.scrollTop + scrollDistance, behavior: 'smooth'});
                        setTimeout(unlock, 500);
                    } else {
                        unlock();
                    }
                }, 120);
            }
            setTimeout(saveRouteSession, 100);
        });
    });

    resultsEl.querySelectorAll('.route-station-more-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const card = btn.closest('.route-card');
            if (!card) return;
            const collapsedEl = card.querySelector('.route-stations-collapsed');
            const fullEl = card.querySelector('.route-stations-full');
            const toggleWrap = card.querySelector('.route-stations-toggle-wrap');
            const toggleBtn = toggleWrap ? toggleWrap.querySelector('.route-stations-toggle') : null;
            if (!collapsedEl || !fullEl || !toggleWrap) return;
            collapsedEl.style.display = 'none';
            fullEl.style.display = '';
            toggleWrap.style.display = '';
            if (toggleBtn) {
                toggleBtn.dataset.expanded = '1';
                const textEl = toggleBtn.querySelector('.route-stations-toggle-text');
                if (textEl) textEl.textContent = '收起站点列表';
            }
        });
    });

    resultsEl.querySelectorAll('.route-stations-toggle').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const card = btn.closest('.route-card');
            if (!card) return;
            const collapsedEl = card.querySelector('.route-stations-collapsed');
            const fullEl = card.querySelector('.route-stations-full');
            if (!collapsedEl || !fullEl) return;
            const expanded = btn.dataset.expanded === '1';
            const total = btn.dataset.total;
            const textEl = btn.querySelector('.route-stations-toggle-text');
            if (expanded) {
                collapsedEl.style.display = '';
                fullEl.style.display = 'none';
                btn.dataset.expanded = '0';
                if (textEl) textEl.textContent = `展开全部 ${total} 站`;
                const wrap = btn.closest('.route-stations-toggle-wrap');
                if (wrap) wrap.style.display = 'none';
            } else {
                collapsedEl.style.display = 'none';
                fullEl.style.display = '';
                btn.dataset.expanded = '1';
                if (textEl) textEl.textContent = '收起站点列表';
            }
        });
    });

    // 4. 绑定图标提示与长车门展开
    resultsEl.querySelectorAll('[data-tooltip]').forEach(el => {
        el.addEventListener('click', (e) => {
            if (el.classList.contains('route-map-btn')) return;

            e.stopPropagation();

            // 处理长车门标签的展开/收起
            if (el.classList.contains('tag-door') && el.classList.contains('is-long')) {
                // 如果已经存有定时器，先清除，防止多次点击造成时间叠加
                if (el._collapseTimeout) {
                    clearTimeout(el._collapseTimeout);
                    el._collapseTimeout = null;
                }

                el.classList.toggle('collapsed');

                // 判断当前是否处于展开状态（即移除了 collapsed 类）
                const isExpanded = !el.classList.contains('collapsed');

                // 如果展开了，就在 10 秒后自动收起
                if (isExpanded) {
                    el._collapseTimeout = setTimeout(() => {
                        el.classList.add('collapsed');
                        el._collapseTimeout = null;
                    }, 10000); // 10000 毫秒 = 10 秒
                }
                return;
            }

            // 提示框逻辑保持不变
            const tipText = el.getAttribute('data-tooltip') || el.getAttribute('title');
            if (tipText && typeof showTagTooltip === 'function') {
                showTagTooltip(el, tipText);
            }
        });
    });
}

/**
 * 从路径里提取命中的车站管制事件（按站名去重）。
 */
function extractStationWarnings(path, stationCtrl) {
    const warnings = [];
    const seen = new Set();
    for (const node of path.nodes) {
        const parts = node.split('|');
        if (parts.length < 2) continue;
        const name = parts[1];
        if (name === '开始' || name === '结束') continue;
        if (seen.has(name)) continue;
        seen.add(name);
        const ctrl = stationCtrl[name];
        if (ctrl) {
            warnings.push({
                station: name,
                type: ctrl.type,
                typeText: ctrl.typeText,
            });
        }
    }
    return warnings;
}

/**
 * 渲染"起终点异常"横幅。
 */
function updateStartEndWarning(stationCtrl, startName, endName) {
    const wrap = _routeOverlay?.querySelector('#route-startend-warning');
    if (!wrap) return;

    if (!stationCtrl) {
        wrap.style.display = 'none';
        wrap.innerHTML = '';
        return;
    }

    const startCtrl = stationCtrl[startName];
    const endCtrl = stationCtrl[endName];

    if (!startCtrl && !endCtrl) {
        wrap.style.display = 'none';
        wrap.innerHTML = '';
        return;
    }

    // 按 typeText 分组
    const groups = new Map();   // typeText → [{role, name}]
    if (startCtrl) {
        if (!groups.has(startCtrl.typeText)) groups.set(startCtrl.typeText, []);
        groups.get(startCtrl.typeText).push({role: '起点', name: startName});
    }
    if (endCtrl) {
        if (!groups.has(endCtrl.typeText)) groups.set(endCtrl.typeText, []);
        groups.get(endCtrl.typeText).push({role: '终点', name: endName});
    }

    wrap.innerHTML = [...groups.entries()].map(([typeText, entries]) => {
        const body = entries.map(e =>
            `<span class="route-sew-tag">${escapeHtml(e.role)}</span>` +
            `<span class="route-sew-name">${escapeHtml(e.name)}</span>`
        ).join('<span class="route-sew-sep">·</span>');

        return `<div class="route-sew-item">
            <span class="route-sew-type">${escapeHtml(typeText)}</span>
            <span class="route-sew-body">${body}</span>
        </div>`;
    }).join('');

    wrap.style.display = 'flex';
}

/** 唤起外部地图 App */
function openExternalMap(start, end) {
    // 加上"广州市"和"地铁站"作为后缀，提高外部地图搜索的精准度
    const startStr = encodeURIComponent(`广州市 ${start}地铁站`);
    const endStr = encodeURIComponent(`广州市 ${end}地铁站`);

    const ua = navigator.userAgent.toLowerCase();
    // 严格判断真正的苹果移动设备（排除桌面端 Mac 和伪装 UA 的 Windows）
    const isIOS = /iphone|ipad|ipod/.test(ua) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

    if (isIOS) {
        // 使用 Apple Maps 的通用 HTTPS 链接，iOS 上会自动拉起原生 App
        const url = `https://maps.apple.com/?saddr=${startStr}&daddr=${endStr}&dirflg=r`;
        window.open(url, '_blank');
    } else {
        // 其他设备（Windows、安卓、Mac）：使用高德地图网页版
        // 手机会自动唤起高德App，电脑会打开高德网页版
        const url = `https://uri.amap.com/navigation?from=${startStr}&to=${endStr}&mode=bus&policy=1&src=mypage&coordinate=gaode&callnative=1`;
        window.open(url, '_blank');
    }
}

let _tagTooltipTimer = null;
let _tagTooltipTarget = null;

function showTagTooltip(el, text, duration = 1500) {
    let tip = document.getElementById('tag-tooltip');
    if (!tip) {
        tip = document.createElement('div');
        tip.id = 'tag-tooltip';
        tip.className = 'tag-tooltip';
        document.body.appendChild(tip);

        // 全局监听滚动，实时更新位置（解决跟着滑的问题）
        // 使用 capture: true 能够监听到 .route-body 内部的滚动
        const updatePos = () => updateTagTooltipPos();
        window.addEventListener('scroll', updatePos, {passive: true, capture: true});
    }

    tip.textContent = text;
    _tagTooltipTarget = el; // 记录当前触发 Tooltip 的元素

    // 强制重绘以触发过渡动画
    tip.classList.remove('show');
    void tip.offsetWidth;
    tip.classList.add('show');

    updateTagTooltipPos(); // 初始化位置

    if (_tagTooltipTimer) clearTimeout(_tagTooltipTimer);
    _tagTooltipTimer = setTimeout(() => {
        tip.classList.remove('show');
        _tagTooltipTarget = null;
    }, duration);
}

// 独立的位置更新函数
function updateTagTooltipPos() {
    const tip = document.getElementById('tag-tooltip');
    if (!tip || !_tagTooltipTarget || !tip.classList.contains('show')) return;

    // 如果目标元素已经不可见（比如被折叠了），直接隐藏
    const rect = _tagTooltipTarget.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
        tip.classList.remove('show');
        return;
    }

    // 根据目标元素的最新位置更新 Tooltip（fixed 定位）
    tip.style.left = (rect.left + rect.width / 2) + 'px';
    tip.style.top = rect.top + 'px';
}