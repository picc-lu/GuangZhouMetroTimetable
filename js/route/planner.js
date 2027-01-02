// ========== 路径规划主逻辑（含末班车可达性检查 + 排序模式） ==========

// planner.js 顶部断言（正确写法）
if (typeof ROUTE_GRAPH === 'undefined') throw new Error('[planner.js] 缺少 ROUTE_GRAPH');
if (typeof MinHeap === 'undefined') throw new Error('[planner.js] 缺少 MinHeap');
if (typeof dijkstraPath === 'undefined') throw new Error('[planner.js] 缺少 dijkstraPath');
// ...
// 出发模式：5 条
const PLAN_TARGET       = 5;
const PLAN_MAX_K        = PLAN_TARGET * 18;
const PLAN_MAX_CHECK    = PLAN_TARGET * 13;

// 到达模式：3 条（UI 只展示 3 条，直接少查避免浪费）
const PLAN_TARGET_ARRIVE    = 15;
const PLAN_MAX_K_ARRIVE     = PLAN_TARGET_ARRIVE * 5;
const PLAN_MAX_CHECK_ARRIVE = PLAN_TARGET_ARRIVE * 3;

// 换乘少模式：最多展示 5 条，需要更大候选池让 Yen 枚举到换乘更少的路径
const PLAN_TARGET_FEWER_TRANSFERS     = 5;
const PLAN_MAX_K_FEWER_TRANSFERS      = PLAN_TARGET_FEWER_TRANSFERS * 18;
const PLAN_MAX_CHECK_FEWER_TRANSFERS  = PLAN_TARGET_FEWER_TRANSFERS * 13;
const FEWER_TRANSFERS_MAX_DELTA_SEC   = 30 * 60;   // 超过 30 分钟的换乘少方案直接过滤

const LINE_NAME_ALIASES = {
    '3号线': ['3号线', '3号线北'],
    '3号线北': ['3号线', '3号线北'],
    '14号线': ['14号线', '14号线支线', '14号线(知识城)'],
    '14号线支线': ['14号线', '14号线支线', '14号线(知识城)'],
    '14号线(知识城)': ['14号线', '14号线支线', '14号线(知识城)'],
    'TNH1': ['TNH1', '南海有轨1号线'],
    '南海有轨1号线': ['TNH1', '南海有轨1号线']
};

function getLineAliases(line) {
    return LINE_NAME_ALIASES[line] || [line];
}

function getLineStationData(line, station) {
    for (const l of getLineAliases(line)) {
        let d = lineDirectionTime[l]?.[station];
        // 兼容别名
        if (!d && typeof STATION_NAME_ALIASES !== 'undefined' && STATION_NAME_ALIASES[station]) {
            d = lineDirectionTime[l]?.[STATION_NAME_ALIASES[station]];
        }
        if (!d && typeof canonicalStation === 'function') {
            const canon = canonicalStation(station);
            if (canon !== station) d = lineDirectionTime[l]?.[canon];
        }
        if (!d && typeof fareAlias === 'function') {
            const alias = fareAlias(station);
            if (alias !== station) d = lineDirectionTime[l]?.[alias];
        }

        if (d) return d;
    }
    return null;
}

const LINE3_NORTH_STATIONS = new Set([
    '机场北（T2）', '机场南', '高增', '人和', '龙归', '嘉禾望岗',
    '白云大道北', '永泰', '同和', '京溪南方医院', '梅花园', '燕塘',
    '广州东站', '林和西'
]);

const LINE3_MAIN_SOUTH = new Set([
    '海傍', '海涌路', '石碁南', '傍江', '番禺广场', '市桥', '汉溪长隆',
    '大石', '厦滘', '沥滘', '大塘', '客村', '广州塔', '珠江新城'
]);

const LINE3_BRANCH = new Set([
    '石牌桥', '岗顶', '华师', '五山', '天河客运站'
]);

function resolveJavaDirectionToWeb(javaLine, station, javaDir) {
    if (javaLine !== '3号线') return {line: javaLine, dir: javaDir};

    // 站名兼容：把图里的"机场北"映射到集合中的"机场北（T2）"
    const normStation = (s) => {
        if (!s) return s;
        if (s === '机场北') return '机场北（T2）';
        return s;
    };
    const s = normStation(station);

    if (LINE3_NORTH_STATIONS.has(s)) {
        if (javaDir === '海傍方向') return {line: '3号线北', dir: '体育西路方向'};
        if (javaDir === '体育西路方向') return {line: '3号线北', dir: '体育西路方向'};
        if (javaDir === '机场北方向') return {line: '3号线北', dir: '机场北（T2）方向'};
    }

    if (s === '体育西路') {
        if (javaDir === '海傍方向') return {line: '3号线', dir: '海傍方向'};
        if (javaDir === '机场北方向') return {line: '3号线北', dir: '机场北（T2）方向'};
        if (javaDir === '天河客运站方向') return {line: '3号线', dir: '天河客运站方向'};
        if (javaDir === '体育西路方向') return {line: '3号线', dir: '海傍方向'};
    }

    if (LINE3_MAIN_SOUTH.has(s)) {
        if (javaDir === '体育西路方向') return {line: '3号线', dir: '天河客运站方向'};
        if (javaDir === '海傍方向') return {line: '3号线', dir: '海傍方向'};
    }

    if (LINE3_BRANCH.has(s)) {
        if (javaDir === '天河客运站方向') return {line: '3号线', dir: '天河客运站方向'};
        if (javaDir === '体育西路方向') return {line: '3号线', dir: '海傍方向'};
    }

    return {line: javaLine, dir: javaDir};
}

/* ==========================================
   站名归一化：Web API 站名 → Java 图站名
   ========================================== */

// 手工维护的硬别名（自动匹配实在处理不了的才放这里）
const STATION_NAME_ALIASES = {
    '机场北（T2）': '机场北',
    '机场北': '机场北（T2）',
    // 礌岗：Web API 用「虫雷 岗」（带空格），Java 图用「礌岗」
    '虫雷 岗': '礌岗',
    '虫雷岗': '礌岗',
};

function getDelayBannedEdges(delays) {
    const banned = new Set();
    if (!delays || delays.length === 0 || typeof ROUTE_GRAPH === 'undefined' || !ROUTE_GRAPH.loaded) return banned;

    for (const [from, toMap] of ROUTE_GRAPH.edges.entries()) {
        const fp = from.split('|');
        if (fp.length < 4 || fp[3] !== '发动') continue;

        for (const to of toMap.keys()) {
            const tp = to.split('|');
            if (tp.length < 4 || tp[3] !== '到站') continue;

            const fromStation = fp[1];
            const toStation = tp[1];
            const dir = fp[2]; // 例如 "机场北方向"

            for (const delay of delays) {
                // 双向匹配站名（因为官方 code 里的顺序未必是列车实际行驶顺序）
                const matchForward = isSameStation(fromStation, delay.startStation) && isSameStation(toStation, delay.endStation);
                const matchBackward = isSameStation(fromStation, delay.endStation) && isSameStation(toStation, delay.startStation);

                if (matchForward || matchBackward) {
                    // 如果有方向关键字且当前边方向不匹配，则说明是反方向，不禁
                    if (delay.dirKeyword && !dir.includes(delay.dirKeyword)) {
                        continue;
                    }
                    banned.add(routeEdgeKey(from, to));
                }
            }
        }
    }
    return banned;
}

/**
 * 尝试把输入站名解析成 ROUTE_GRAPH 里的节点名。
 * @param {string} rawName  用户输入的站名
 * @param {'start'|'end'} kind
 * @returns {string|null}   返回完整节点名（如 "机场北|开始"），失败返回 null
 */
function resolveGraphStationNode(rawName, kind) {
    if (!rawName) return null;
    const suffix = kind === 'start' ? '|开始' : '|结束';
    const name = String(rawName).trim();

    // 1. 精确匹配
    if (ROUTE_GRAPH.nodes.has(name + suffix)) return name + suffix;

    // 2. 硬别名表（图节点名之间的双向兼容）
    const aliased = STATION_NAME_ALIASES[name];
    if (aliased && ROUTE_GRAPH.nodes.has(aliased + suffix)) return aliased + suffix;

    // 2b. canonical 站名（显示名 / API 名 → 图节点名）
    const canon = canonicalStation(name);
    if (canon !== name && ROUTE_GRAPH.nodes.has(canon + suffix)) return canon + suffix;

    // 3. 剥离括号尾缀后再试（全角/半角括号）
    const stripped = name.replace(/[（(][^）)]*[）)]/g, '').trim();
    if (stripped && stripped !== name && ROUTE_GRAPH.nodes.has(stripped + suffix)) {
        return stripped + suffix;
    }

    // 4. 前缀匹配：输入是某个站名的前缀（如"嘉禾" → "嘉禾望岗"）
    //    不再接受"输入是站名的子串/后缀"（如"村" → "芳村"），避免误匹配
    const candidates = [];
    for (const n of ROUTE_GRAPH.nodes) {
        if (!n.endsWith(suffix)) continue;
        const stationName = n.slice(0, -suffix.length);
        if (stationName === name) return n;
        if (stationName.startsWith(name) && name.length >= 2) {
            candidates.push(stationName);
        }
    }
    if (candidates.length > 0) {
        candidates.sort((a, b) => a.length - b.length);
        return candidates[0] + suffix;
    }

    return null;
}

/* ==========================================
   主流程：优先规避延误，无路可走则回退
   ========================================== */
async function planRoutes(startStation, endStation, departMin, sortMode = 'fastest', maxTransferMin = null, avoidOutOfStation = false, arriveMode = false, avoidCtrlStations = null, avoidAPM = false) {
    try {
        // 获取最新的车站管制信息（内部自带 60 秒缓存，不会频繁请求接口）
        const ctrlMap = await fetchStationControllers();
        if (ctrlMap) {
            const checkStopService = (stationName) => {
                if (!stationName) return null;

                // 兼容别名查询
                let namesToTry = [stationName];
                if (typeof STATION_NAME_ALIASES !== 'undefined' && STATION_NAME_ALIASES[stationName]) {
                    namesToTry.push(STATION_NAME_ALIASES[stationName]);
                }
                if (typeof canonicalStation === 'function') {
                    const canon = canonicalStation(stationName);
                    if (canon !== stationName) namesToTry.push(canon);
                }

                for (const name of namesToTry) {
                    const info = ctrlMap[name];
                    if (info && info.type === 'NOSTOP') {
                        return info.typeText || '停止对外服务';
                    }
                }
                return null;
            };

            const startStopReason = checkStopService(startStation);
            if (startStopReason) {
                return { error: `「${startStation}」站${startStopReason}，无法规划路线` };
            }

            const endStopReason = checkStopService(endStation);
            if (endStopReason) {
                return { error: `「${endStation}」站${endStopReason}，无法规划路线` };
            }
        }
    } catch (err) {
        console.warn('[路径规划] 获取车站管制信息失败，将跳过状态拦截', err);
    }

    await loadRouteGraph();
    await loadHeadwayData();
    applyDynamicHeadway(departMin);

    // 1. 基础禁边（站外换乘）
    const baseBanned = avoidOutOfStation ? getOutOfStationBannedEdges() : new Set();

    // 2. 获取并处理延误禁边
    const delays = typeof window._currentLineDelays !== 'undefined' ? window._currentLineDelays : [];
    const delayBanned = getDelayBannedEdges(delays);

    // 3. 合并所有禁边
    const allBanned = new Set([...baseBanned, ...delayBanned]);

    // 4. 第一次尝试：带延误规避
    const result = await _runPlanCore(startStation, endStation, departMin, sortMode, maxTransferMin, arriveMode, avoidCtrlStations, allBanned, avoidAPM);

    // 5. 回退判断：如果没结果，且确实是因为延误禁边导致的，尝试包含延误重新规划
    if (result.results.length === 0 && delayBanned.size > 0) {
        // 判断是不是完全因为时间（末班车）不行。如果纯粹是末班车不行，那绕路/不绕路都没用，不需要回退。
        const hasOnlyTimeRejects = result.rejected && result.rejected.length > 0 && result.rejected.every(r =>
                r.reason && (
                    r.reason.includes('末班车') ||
                    r.reason.includes('无运营') ||
                    r.reason.includes('已发出') ||
                    r.reason.includes('已停运')
                )
        );

        if (!hasOnlyTimeRejects) {
            console.warn('[路径] 避开延误导致无路可走，回退到含延误规划');
            const fallbackResult = await _runPlanCore(startStation, endStation, departMin, sortMode, maxTransferMin, arriveMode, avoidCtrlStations, baseBanned, avoidAPM);

            // 如果回退后有结果，打上标记
            if (fallbackResult.results.length > 0) {
                fallbackResult.results.forEach(item => item.hasDelay = true);
                fallbackResult.isFallbackDelay = true;
                return fallbackResult;
            }
        }
    }

    return result;
}

/* ==========================================
   核心规划执行（剥离了禁边计算）
   ========================================== */
async function _runPlanCore(startStation, endStation, departMin, sortMode, maxTransferMin, arriveMode, avoidCtrlStations, globalBannedEdges, avoidAPM = false) {
    // 不同模式使用不同上限
    let TARGET, MAX_K, MAX_CHECK;
    if (arriveMode) {
        TARGET    = PLAN_TARGET_ARRIVE;
        MAX_K     = PLAN_MAX_K_ARRIVE;
        MAX_CHECK = PLAN_MAX_CHECK_ARRIVE;
    } else if (sortMode === 'fewer-transfers') {
        TARGET    = PLAN_TARGET_FEWER_TRANSFERS;
        MAX_K     = PLAN_MAX_K_FEWER_TRANSFERS;
        MAX_CHECK = PLAN_MAX_CHECK_FEWER_TRANSFERS;
    } else {
        TARGET    = PLAN_TARGET;
        MAX_K     = PLAN_MAX_K;
        MAX_CHECK = PLAN_MAX_CHECK;
    }

    const startNode = resolveGraphStationNode(startStation, 'start');
    const endNode   = resolveGraphStationNode(endStation,   'end');
    if (!startNode) return { error: `起点「${startStation}」不在线路图中` };
    if (!endNode)   return { error: `终点「${endStation}」不在线路图中` };

    const paths = yenKShortestPaths(startNode, endNode, MAX_K, globalBannedEdges);
    const results = [];
    const rejected = [];
    let checkedCount = 0;

    // 路径校验阶段的耗时限制及连续失败剪枝
    const startComputeTime = performance.now();
    const MAX_COMPUTE_TIME = 1200; // 最多检查 1.2 秒
    let consecutiveNoTrainCount = 0; // 连续无车计数器
    const semanticKeys = new Set();

    for (const p of paths) {
        // 超时熔断
        if (performance.now() - startComputeTime > MAX_COMPUTE_TIME) {
            console.warn('[路径规划] 路径检查超时，提前结束');
            break;
        }

        const stationRoute = parseStationRoute(p);

        const segs = parseRouteSegments(p);
        // 加上 rawDirection，区分同起终点的内环/外环路径
        const semanticKey = segs
            .map(s => `${s.fullLine}|${s.fromStation}→${s.toStation}|${s.rawDirection || ''}`)
            .join('>');
        if (semanticKeys.has(semanticKey)) {
            rejected.push({
                reason: '等价路径（相同线路走向与站点）',
                totalCost: p.totalCost,
            });
            continue;
        }
        semanticKeys.add(semanticKey);

        // 检测完整站名序列（起点+途经+终点）中是否有任何重复
        const fullStations = [startStation, ...stationRoute, endStation];
        const seen = new Set();
        let duplicatedStation = null;
        for (const s of fullStations) {
            if (seen.has(s)) {
                duplicatedStation = s;
                break;
            }
            seen.add(s);
        }
        if (duplicatedStation) {
            rejected.push({
                reason: `路径重复经过「${duplicatedStation}」，已排除`,
                totalCost: p.totalCost,
            });
            continue;
        }

        // ====== 检测是否多次经过同一线路 ======
        const repeatReason = checkLineRepeat(p);
        if (repeatReason) {
            rejected.push({
                reason: repeatReason,
                totalCost: p.totalCost,
            });
            continue;
        }
        // =========================================

        const check = checkReachability(p, departMin);
        if (!check.feasible) {
            rejected.push({reason: check.reason, totalCost: p.totalCost});

            // 如果失败原因是没车/末班车过了，则累计连续失败次数
            if (check.reason && (
                check.reason.includes('无运营') ||
                check.reason.includes('已发出') ||
                check.reason.includes('停运')
            )) {
                consecutiveNoTrainCount++;
            } else {
                consecutiveNoTrainCount = 0;
            }

            // 如果连续 120 条更差的路径都无车，说明目前时间点已经全线收车，直接结束
            if (consecutiveNoTrainCount >= 120) {
                console.warn('[路径规划] 连续多条路径因末班车停运，提前结束搜索');
                break;
            }
            continue;
        }

        consecutiveNoTrainCount = 0;

        const segsCheck = (typeof parseRouteSegments === 'function') ? parseRouteSegments(p) : [];
        let isCrossSegInfeasible = false;
        for (let i = 0; i < segsCheck.length - 1; i++) {
            const segA = segsCheck[i];
            const segB = segsCheck[i + 1];
            // 发现是在体育西路被拆开的 3号线 虚拟换乘
            if (segA.fullLine === '3号线' && segB.fullLine === '3号线' && segA.toStation === '体育西路' && segB.fromStation === '体育西路') {
                // 计算到达体育西路的时间
                const arriveTyx = getBoardingTimeAtStation(p, '体育西路', '3号线') || departMin;
                const boardTyx = arriveTyx + 1; // 假设同站换乘最快 1 分钟
                const dir = getSegmentDirection(p, '体育西路', '3号线', segB.toStation);

                if (dir) {
                    // 检查在体育西路是否还能坐上这一段的末班车
                    const margin = getBoardingMargin('3号线', '体育西路', dir, boardTyx, [segB.toStation]);
                    if (margin === null) {
                        rejected.push({
                            reason: `在体育西路换乘3号线往${dir.replace('方向', '')}，到达时已无运营`,
                            totalCost: p.totalCost,
                        });
                        isCrossSegInfeasible = true;
                        break;
                    }
                }
            }
        }
        if (isCrossSegInfeasible) continue;

        const allMarginsForUrgent = [...(check.boardingMargins || [])];
        if (check.tyxMargin != null && check.tyxMargin !== 'unknown' && !isNaN(check.tyxMargin)) {
            allMarginsForUrgent.push(check.tyxMargin);
        }
        const urgentCount = allMarginsForUrgent
            .filter(m => m != null && m !== 'unknown' && m < 15)
            .length;

        // ====== 单次换乘步行时长过滤 ======
        const interchanges = parseInterchangeKeys(p, departMin);

        // 【新增】广州南站与石壁换乘连续性过滤
        let invalidSouthTransfer = false;
        for (let i = 0; i < interchanges.length - 1; i++) {
            const st1 = interchanges[i].key.split('|')[0];
            const st2 = interchanges[i + 1].key.split('|')[0];
            // 如果相邻的两个换乘站分别是 广州南站 和 石壁（不分前后顺序）
            if ((st1 === '广州南站' && st2 === '石壁') || (st1 === '石壁' && st2 === '广州南站')) {
                invalidSouthTransfer = true;
                break;
            }
        }
        if (invalidSouthTransfer) {
            rejected.push({
                reason: `换乘站相邻出现「广州南站」与「石壁」，已排除`,
                totalCost: p.totalCost,
            });
            continue;
        }

        if (maxTransferMin != null && maxTransferMin >= 0 && interchanges.length > 0) {
            const longTransfer = interchanges.find(o => o.walkMin > maxTransferMin);
            if (longTransfer) {
                rejected.push({
                    reason: `换乘步行约 ${Math.round(longTransfer.walkMin)} 分钟，超过设定上限 ${maxTransferMin} 分钟`,
                    totalCost: p.totalCost,
                });
                continue;
            }
        }

        results.push({
            path: p,
            totalCost: (check.arriveMin - departMin) * 60,
            arriveMin: check.arriveMin,
            stationRoute,
            route: parseInterchangeRoute(p, true),
            interchangeCost: parseInterchangeTimeCost(p),
            interchanges,
            urgentCount,
            boardingMargins: check.boardingMargins,
            startMargin: check.boardingMargins[0],
            startWaitMin: check.boardings && check.boardings[0] ? check.boardings[0].waitTime : 0,
            isStartWaitFirstTrain: check.boardings && check.boardings[0] ? check.boardings[0].isWaitFirstTrain : false,
            isStartTruncateWait: check.boardings && check.boardings[0] ? !!check.boardings[0].isTruncateWait : false,
            actualStartBoardTime: check.boardings && check.boardings[0] ? check.boardings[0].boardTimeMin + check.boardings[0].waitTime : departMin,
            tyxArriveTime: check.tyxArriveTime,
            tyxMargin: check.tyxMargin,
        });

        checkedCount++;
        if (checkedCount >= MAX_CHECK) break;
    }

    // ====== 全局最快（所有可行路径的最小总耗时）作为过滤基准 ======
    const globalFastestCost = results.length > 0
        ? Math.min(...results.map(r => r.totalCost))
        : null;

    // 截断前的真实最快方案。换乘少模式只保留前 N 条，最快那条常因换乘次数多而落选，
    // 需把它带回上层，作为「比最快优先首位慢」的差值基准，与最快优先第一名同口径。
    let fastestItem = null;
    if (results.length > 0) {
        fastestItem = results.reduce((a, b) => (b.totalCost < a.totalCost ? b : a), results[0]);
    }

    // ====== 排序 ======
    const ctrlSet = avoidCtrlStations ? new Set(avoidCtrlStations) : null;

    // 辅助函数：判断该路径的“换乘站”是否在客控名单中
    const isCtrlTransfer = (item) => {
        if (!ctrlSet || ctrlSet.size === 0) return false;
        return item.interchanges.some(o => {
            const stName = o.key.split('|')[0];
            return ctrlSet.has(stName);
        });
    };

    // 辅助函数：尽量不坐APM —— 与客控同口径的软降权（排后而非剔除，保证结果数凑满）
    const isAPMPath = (item) => {
        if (!avoidAPM) return false;
        return !!(item.path && Array.isArray(item.path.nodes) &&
            item.path.nodes.some(n => String(n).split('|')[0] === 'APM'));
    };

    const getMarginsArray = (item) => {
        const allMargins = [...(item.boardingMargins || [])];
        if (item.tyxMargin != null && item.tyxMargin !== 'unknown' && !isNaN(item.tyxMargin)) {
            allMargins.push(item.tyxMargin);
        }
        const valid = allMargins.filter(m => m != null && m !== 'unknown' && !isNaN(m));
        valid.sort((a, b) => a - b); // 升序
        return valid;
    };

    results.sort((a, b) => {
        // 1. 最高优先级：避开客控换乘站
        if (ctrlSet && ctrlSet.size > 0) {
            const aIsCtrl = isCtrlTransfer(a);
            const bIsCtrl = isCtrlTransfer(b);
            if (aIsCtrl !== bIsCtrl) {
                return aIsCtrl ? 1 : -1;
            }
        }

        // 1.5 同级优先级：尽量不坐APM（软降权，无其他方案时仍可选出）
        if (avoidAPM) {
            const aIsAPM = isAPMPath(a);
            const bIsAPM = isAPMPath(b);
            if (aIsAPM !== bIsAPM) {
                return aIsAPM ? 1 : -1;
            }
        }

        // 2. 次级优先级：用户选择的排序模式
        if (sortMode === 'conservative') {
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
                        return m2 - m1; // 降序，余量大的前
                    }
                }
            }
            return a.totalCost - b.totalCost;

        } else if (sortMode === 'fewer-transfers') {
            return a.interchanges.length - b.interchanges.length || a.totalCost - b.totalCost;
        } else {
            return a.totalCost - b.totalCost;
        }
    });

    // ====== 选前 N 条 ======
    let finalResults;
    let viewOptimalCost = null;

    if (results.length === 0) {
        return {results: [], rejected, totalPaths: paths.length, feasibleCount: 0};
    }

    if (sortMode === 'fewer-transfers') {
        const byTransferCount = new Map();
        for (const r of results) {
            if (globalFastestCost != null
                && (r.totalCost - globalFastestCost) > FEWER_TRANSFERS_MAX_DELTA_SEC) {
                continue;
            }
            const cnt = r.interchanges.length;
            if (!byTransferCount.has(cnt)) byTransferCount.set(cnt, []);
            byTransferCount.get(cnt).push(r);
        }
        const sortedCounts = [...byTransferCount.keys()].sort((a, b) => a - b);

        finalResults = [];
        for (const cnt of sortedCounts) {
            for (const r of byTransferCount.get(cnt)) {
                finalResults.push(r);
                if (finalResults.length >= TARGET) break;
            }
            if (finalResults.length >= TARGET) break;
        }
        if (finalResults.length > 0) {
            viewOptimalCost = Math.min(...finalResults.map(r => r.totalCost));
        }
    } else {
        finalResults = results.slice(0, TARGET);
    }

    if (globalFastestCost != null) {
        finalResults.forEach(item => {
            item.deltaFromFastest = item.totalCost - globalFastestCost;
        });
    }

    // 并列名次
    let lastArrive = null;
    let currentRank = 0;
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
        rejected,
        totalPaths: paths.length,
        feasibleCount: results.length,
        fastestItem,
    };
}

const REPEAT_CHECK_SKIP_LINES = new Set([
    '3号线',
    '11号线'
]);

/**
 * 检查路径中是否多次经过同一线路（按"连续段"计数，避免同站多节点重复统计）。
 * @returns {string|null} 若被拒绝，返回完整的错误理由；若通过，返回 null
 */
function checkLineRepeat(path) {
    const segments = [];
    let lastLine = null;

    for (const node of path.nodes) {
        const parts = node.split('|');
        if (parts.length < 2) continue;
        if (parts[1] === '开始' || parts[1] === '结束') continue;

        let lineName = parts[0];
        // 与 parseRouteSegments 保持一致：3号线北归并到 3号线
        if (lineName === '3号线北') lineName = '3号线';

        if (lineName === lastLine) continue;   // 同一段连续线路只计一次
        lastLine = lineName;
        segments.push(lineName);
    }

    const counts = {};
    for (const line of segments) {
        counts[line] = (counts[line] || 0) + 1;
    }

    // 1. 通用重复次数校验
    for (const [line, count] of Object.entries(counts)) {
        if (REPEAT_CHECK_SKIP_LINES.has(line)) {
            // 白名单线路最多出现 2 次
            if (count > 2) {
                return `路径多次经过「${line}」（${count}次），已排除`;
            }
        } else {
            // 其他线路最多出现 1 次
            if (count > 1) {
                return `路径多次经过「${line}」，已排除`;
            }
        }
    }

    // 2. 3号线特殊接驳模式校验
    if (counts['3号线'] === 2) {
        const idx1 = segments.indexOf('3号线');
        const idx2 = segments.lastIndexOf('3号线');

        // 获取两次 3号线 之间夹着的线路段
        const middle = segments.slice(idx1 + 1, idx2);

        // 允许情况：中间没有（即 3→3 连续），或者只夹着 11号线 / 6号线
        const isValidMiddle = middle.length === 0 ||
            (middle.length === 1 && (middle[0] === '11号线' || middle[0] === '6号线'));

        if (!isValidMiddle) {
            return `路径多次经过「3号线」且接驳方式非法（仅允许通过6号线或11号线接驳），已排除`;
        }
    }

    return null;
}

/* ==========================================
   站外换乘（需出闸）：琶洲 8↔11、五羊邨 5↔10
   ========================================== */
const OUT_OF_STATION_TRANSFER_RULES = [
    { station: '琶洲',   lines: new Set(['8号线',  '11号线']) },
    { station: '五羊邨', lines: new Set(['5号线',  '10号线']) },
];

let _outOfStationBannedEdges = null;

/** 扫描图边，找出所有站外换乘边（同站的「到站 → 站台」且跨线路） */
function getOutOfStationBannedEdges() {
    if (_outOfStationBannedEdges) return _outOfStationBannedEdges;

    const banned = new Set();
    for (const [from, toMap] of ROUTE_GRAPH.edges.entries()) {
        const fp = from.split('|');
        if (fp.length < 4 || fp[3] !== '到站') continue;
        const fromStation = fp[1];
        const fromLine    = fp[0];

        for (const to of toMap.keys()) {
            const tp = to.split('|');
            if (tp.length < 4 || tp[3] !== '站台') continue;
            if (tp[1] !== fromStation) continue;   // 必须同站
            if (tp[0] === fromLine)    continue;   // 必须跨线路

            for (const rule of OUT_OF_STATION_TRANSFER_RULES) {
                if (rule.station !== fromStation) continue;
                if (rule.lines.has(fromLine) && rule.lines.has(tp[0])) {
                    banned.add(routeEdgeKey(from, to));
                    break;
                }
            }
        }
    }

    console.log(`[站外换乘] 已禁用 ${banned.size} 条站外换乘边`);
    _outOfStationBannedEdges = banned;
    return banned;
}

function checkReachability(path, departMin) {
    let t = departMin;
    const boardings = [];
    let tyxArriveTime = null;
    let tyxMargin = null;

    for (let i = 0; i < path.nodes.length - 1; i++) {
        const u = path.nodes[i], v = path.nodes[i + 1];
        let w = routeGetEdgeWeight(u, v);
        if (w === null) return {feasible: false, reason: '路径边缺失'};

        const uParts = u.split('|');
        const vParts = v.split('|');

        // 3号线体育西路特判逻辑（保持不变）
        if (uParts.length >= 4 && uParts[0].includes('3号线') && uParts[1] === '体育西路' && uParts[3] === '到站') {
            let nextLine3Station = null;
            for (let j = i + 1; j < path.nodes.length; j++) {
                const nextParts = path.nodes[j].split('|');
                if (nextParts.length >= 4 && nextParts[0].includes('3号线') && nextParts[1] !== '体育西路' && nextParts[3] === '到站') {
                    nextLine3Station = nextParts[1];
                    break;
                }
            }
            if (nextLine3Station) {
                const arriveTime = t + w / 60;
                let dirStr = '海傍方向';
                if (typeof LINE3_SOUTH_ORDER !== 'undefined' && LINE3_SOUTH_ORDER.includes(nextLine3Station)) dirStr = '海傍方向';
                else if (typeof LINE3_NORTH_ORDER !== 'undefined' && LINE3_NORTH_ORDER.includes(nextLine3Station)) dirStr = '机场北方向';
                else if (['石牌桥', '岗顶', '华师', '五山', '天河客运站'].includes(nextLine3Station)) dirStr = '天河客运站方向';

                let margin = getBoardingMargin('3号线', '体育西路', dirStr, arriveTime, [nextLine3Station]);
                let waitTime = 0;
                if (margin && typeof margin === 'object' && margin.needsWait) {
                    waitTime = margin.waitMin;
                    margin = margin.marginMin;
                }

                if (margin === null) return { feasible: false, reason: `约 ${fmtHM(arriveTime)} 到达体育西路时，往${dirStr.replace('方向', '')}的末班车已发出` };
                tyxArriveTime = arriveTime;
                tyxMargin = margin;
                t += waitTime;
            }
        }

// ====== 在 planner.js 的 checkReachability 函数中找到以下代码 ======

        // 上车判定
        if (vParts.length >= 4 && vParts[3] === PLATFORM) {
            const isBoarding = (uParts[1] === '开始') || (uParts.length >= 4 && uParts[3] === ARRIVED && uParts[0] !== vParts[0]);

            if (isBoarding) {
                const boardTimeMin = t + w / 60;
                const downstream = [];
                for (let j = i + 1; j < path.nodes.length; j++) {
                    const p = path.nodes[j].split('|');
                    if (p.length < 2) continue;
                    if (p[0] !== vParts[0]) break;
                    const st = p[1];
                    if (st === '开始' || st === '结束') continue;
                    if (downstream[downstream.length - 1] !== st) downstream.push(st);
                }

                let margin = getBoardingMargin(vParts[0], vParts[1], vParts[2], boardTimeMin, downstream);
                let waitTime = 0;
                let isWaitFirstTrain = false;
                let isTruncateWait = false;

                if (margin && typeof margin === 'object' && margin.needsWait) {
                    waitTime = margin.waitMin;
                    margin = margin.marginMin;
                    isWaitFirstTrain = true;
                    t += waitTime;  // <--- 新增这一行：将等待首班车的时间计入总用时
                } else if (margin === 'unknown') {
                    margin = null;
                } else if (margin === null) {
                    return { feasible: false, reason: `${vParts[1]} 站 ${vParts[0]} 往${vParts[2]}，到达站台时 ${fmtHM(boardTimeMin)} 已无运营` };
                } else if (typeof margin === 'number') {
                    // 新增：获取理论平均等车时间
                    const headway = typeof getHeadwayAt === 'function' ? getHeadwayAt(vParts[0], boardTimeMin, vParts[2]) : 6;
                    const avgWait = headway / 2;
                    // 核心逻辑：如果剩余时间比平均等车时间还短，按剩余时间计算，并立刻加上
                    if (margin < avgWait) {
                        isTruncateWait = true;
                        waitTime = margin;
                        t += waitTime;
                    }
                }

                boardings.push({
                    line: vParts[0], station: vParts[1], direction: vParts[2],
                    boardTimeMin, waitTime, isWaitFirstTrain, isTruncateWait, marginMin: margin, downstreamStations: downstream,
                });
            }
        }

        // 核心修复：当边是“站台 -> 发动”时，如果是等首班车或赶末班车，剥离掉原本动态注入的平均等待时间
        if (uParts.length >= 4 && vParts.length >= 4 && uParts[3] === PLATFORM && vParts[3] === LAUNCH) {
            const lastBoarding = boardings[boardings.length - 1];
            if (lastBoarding && lastBoarding.station === uParts[1]) {
                if (lastBoarding.isWaitFirstTrain || lastBoarding.isTruncateWait) {
                    const origMap = ROUTE_GRAPH.originalEdges.get(u);
                    if (origMap && origMap.has(v)) {
                        w = origMap.get(v);
                    }
                }
            }
        }

        t += w / 60;
    }

    const boardingMargins = boardings.map(b => b.marginMin);
    return {feasible: true, arriveMin: t, boardingMargins, tyxArriveTime, tyxMargin, boardings};
}

/**
 * 返回 boarding 时刻距离对应方向末班车的余量（分钟）。
 * @param {string} line 线路名
 * @param {string} station 上车站名
 * @param {string} dirStr 运行方向（如 '机场北方向'）
 * @param {number} timeMin 到达站台的时刻（分钟）
 * @param {string[]} [downstreamStations] 该 boarding 之后、同一线路上按顺序出现的站名（可选）
 * @returns {number|string|Object|null}
 *  - null      → 明确停运
 *  - 'unknown' → 数据缺失，无法判定（应放行）
 *  - number    → 剩余分钟
 *  - { needsWait: true, waitMin: number, marginMin: null } → 早于首班车，需等待
 */
function getBoardingMargin(line, station, dirStr, timeMin, downstreamStations) {
    if (!dirStr) return 'unknown';

    const resolved = resolveJavaDirectionToWeb(line, station, dirStr);
    const webLine = resolved.line;
    const webDir = resolved.dir;

    // 11 号线：特殊结构 + 区间车覆盖检查
    if (webLine === '11号线') {
        return getLine11BoardingMargin(station, webDir, timeMin, downstreamStations);
    }

    // 3 号线南段往机场北方向：优先用「贯通车」数据判定
    if (webLine === '3号线' && webDir.includes('机场北')) {
        const through = get3ThroughTrainMargin(station, timeMin, 'southToNorth');
        if (through !== 'unknown') return through;
    }

    if (webLine === '3号线' && webDir.includes('海傍')) {
        const through = get3ThroughTrainMargin(station, timeMin, 'northToSouth');
        if (through !== 'unknown') return through;
    }

    const aliases = getLineAliases(webLine);
    const allRecords = [];
    for (const l of aliases) {
        let d = lineDirectionTime[l]?.[station];

        // ===== 新增：兼容特殊站名别名（如 机场北 / 机场北（T2）） =====
        if (!d && typeof STATION_NAME_ALIASES !== 'undefined' && STATION_NAME_ALIASES[station]) {
            d = lineDirectionTime[l]?.[STATION_NAME_ALIASES[station]];
        }
        if (!d && typeof canonicalStation === 'function') {
            const canon = canonicalStation(station);
            if (canon !== station) {
                d = lineDirectionTime[l]?.[canon];
            }
        }
        if (!d && typeof fareAlias === 'function') {
            const alias = fareAlias(station);
            if (alias !== station) {
                d = lineDirectionTime[l]?.[alias];
            }
        }
        // ==========================================================

        if (!d) continue;
        for (const t of (d.up || [])) allRecords.push(t);
        for (const t of (d.down || [])) allRecords.push(t);
    }
    if (allRecords.length === 0) return 'unknown';

    // =====================================================
    // 第一层：用 downstream 筛选"能覆盖路径后续所有站"的记录
    //  - to 落在 downstream 内 → 覆盖
    //  - to 沿运行方向更远（超过 downstream 最后一站） → 也覆盖
    // 应对多终点线路：Java 图只有一个方向名，Web 数据拆成多个终点
    // =====================================================
    let candidates = [];
    if (downstreamStations && downstreamStations.length > 0) {
        const lineStations = (typeof LINE_STATIONS !== 'undefined' && LINE_STATIONS[webLine]) || [];
        const lastDownstream = downstreamStations[downstreamStations.length - 1];
        const idxStart = lineStations.indexOf(station);
        const idxLast  = lineStations.indexOf(lastDownstream);

        candidates = allRecords.filter(t => {
            const toName = t.to.split(/[（(]/)[0];

            if (idxStart >= 0 && idxLast >= 0) {
                const idxTo = lineStations.indexOf(toName);
                if (idxTo >= 0) {
                    if (idxLast > idxStart) return idxTo >= idxLast;
                    if (idxLast < idxStart) return idxTo <= idxLast;
                }
            }

            return downstreamStations.includes(toName);
        });
    }

    // =====================================================
    // 第二层：downstream 筛选没结果时，退回方向精确匹配
    // =====================================================
    if (candidates.length === 0) {
        const targetName = webDir.replace(/方向$/, '');
        candidates = allRecords.filter(t => {
            const toName = t.to.split(/[（(]/)[0];
            return toName === targetName
                || t.to.includes(targetName)
                || targetName.includes(toName);
        });
    }
    if (candidates.length > 0) {
        const matched = candidates.filter(t => timeMin >= t.first && timeMin <= t.last);
        if (matched.length === 0) {
            // 核心修改：判断是否早于首班车
            const firstTrainMin = Math.min(...candidates.map(t => t.first));
            if (timeMin < firstTrainMin) {
                // 未到首班车：返回等待状态
                return { needsWait: true, waitMin: firstTrainMin - timeMin, marginMin: null };
            }
            // 确实是末班车开走了
            return null;
        }
        matched.sort((a, b) => b.last - a.last);
        return matched[0].last - timeMin;
    }

    // =====================================================
    // 第三层：兜底，用该站该线路最晚末班车
    // =====================================================
    const latestLast = Math.max(...allRecords.map(t => t.last));
    if (timeMin > latestLast) return null;
    return latestLast - timeMin;
}

function get3ThroughTrainMargin(station, timeMin, direction = 'southToNorth') {
    const dirKey = direction === 'southToNorth' ? 'haibangToAirportNorth' : 'airportNorthToHaibang';
    const tt = ROUTE_GRAPH.throughTrains?.['3号线']?.[dirKey];
    if (!tt || !tt.stationMap || !tt.stationMap.has(station)) return 'unknown';
    const throughMin = tt.stationMap.get(station);
    if (timeMin < throughMin) {
        return { needsWait: true, waitMin: throughMin - timeMin, marginMin: null };
    }
    return null;
}

/**
 * 11 号线专用：判断 boarding 是否可以搭乘。
 *  - 全程车与区间车都可行时，取余量更大的那一班
 *  - 区间车需检查下游站是否都在区间覆盖范围内
 */
function getLine11BoardingMargin(station, dirStr, timeMin, downstreamStations) {
    const d = getLineStationData('11号线', station);
    if (!d) return 'unknown';
    const hasAnyData = d.upFull || d.upTerminal || d.downFull || d.downTerminal;
    if (!hasAnyData) return 'unknown';

    const isOuter = dirStr.includes('外环');
    const isInner = dirStr.includes('内环');
    if (!isOuter && !isInner) return 'unknown';

    const full     = isOuter ? d.upFull     : d.downFull;
    const terminal = isOuter ? d.upTerminal : d.downTerminal;
    const terminalEnd = isOuter ? '龙潭' : '赤沙';

    // 收集当前能上的车（存末班车余量），以及还没首发的车（存首班车等待时间）
    const normalOptions = [];
    const waitOptions = [];

    // 1. 全程车
    if (full) {
        if (timeMin >= full.first && timeMin <= full.last) {
            normalOptions.push(full.last - timeMin);
        } else if (timeMin < full.first) {
            waitOptions.push(full.first - timeMin);
        }
    }

    // 2. 区间车：需覆盖下游路径
    if (terminal) {
        let within;
        if (!downstreamStations || downstreamStations.length === 0) {
            within = true;
        } else {
            within = isPathWithinTerminalRange(
                station, dirStr, terminalEnd, downstreamStations
            );
        }

        if (within) {
            if (timeMin >= terminal.first && timeMin <= terminal.last) {
                normalOptions.push(terminal.last - timeMin);
            } else if (timeMin < terminal.first) {
                waitOptions.push(terminal.first - timeMin);
            }
        }
    }

    // === 决策逻辑 ===
    // 1. 如果当前有正在运营的车，优先选择余量最大的（最晚的末班车）
    if (normalOptions.length > 0) {
        return Math.max(...normalOptions);
    }

    // 2. 如果当前没车，但有尚未首发的车，返回等待状态，选择等待时间最短的
    if (waitOptions.length > 0) {
        return {
            needsWait: true,
            waitMin: Math.min(...waitOptions),
            marginMin: null
        };
    }

    // 3. 所有车都错过了末班车
    return null;
}

/**
 * 沿 11 号线某方向从 startStation 走到 terminalEnd，
 * 检查 downstreamStations 是否都在这个区间内。
 */
function isPathWithinTerminalRange(startStation, dirStr, terminalEnd, downstreamStations) {
    if (!terminalEnd) return true;   // 兜底：没有终点名 → 放行

    const isOuter = dirStr.includes('外环');
    const dirName = isOuter ? '外环方向' : '内环方向';

    const covered = new Set([startStation]);
    let cur = startStation;
    let safety = 0;

    while (cur !== terminalEnd) {
        if (++safety > 100) return false;   // 防死循环

        const launchNode = `11号线|${cur}|${dirName}|发动`;
        let next = null;
        for (const s of routeGetSuccessors(launchNode)) {
            const p = s.split('|');
            if (p[0] === '11号线' && p[3] === '到站') {
                next = p[1];
                break;
            }
        }
        if (!next) return false;              // 图结构断了 → 保守判停运
        if (covered.has(next)) return false;  // 绕回起点还没到 terminalEnd → 判停运
        covered.add(next);
        cur = next;
    }

    for (const s of downstreamStations) {
        if (!covered.has(s)) return false;
    }
    return true;
}

function fmtHM(min) {
    const m = ((min % 1440) + 1440) % 1440;
    return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(Math.floor(m % 60)).padStart(2, '0')}`;
}