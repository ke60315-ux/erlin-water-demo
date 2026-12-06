export function createDemoAgent(core, options = {}) {
    return async function run(data, input, model, selection) {
        const q = input.question, f = { ...input.filters };
        const dates = data.map(r => r.date).sort(), end = dates.at(-1), start = dates[0];
        const list = [...new Map(data.map(r => [r.id, { id: r.id, name: r.name.replace(/^\d+/, '').replace(/小區$/, '').replace(/^二林/, '') }])).values()];
        const selected = list.filter(a => q.includes(a.name) || q.includes(a.id));
        const mean = (a) => a.reduce((s, n) => s + n, 0) / a.length;
        const fmt = (n) => Number.isFinite(n) ? n.toLocaleString('zh-TW', { maximumFractionDigits: 2 }) : '待確認';
        const reply = (title, text, extra = {}) => ({ title, text, kind: 'help', filters: f, notes: [], sources: [], agent: { mode: 'rules', modeNote: '規則式分析；數值由匯入資料計算。', goal: q, steps: [], context: { question: q, filters: f, intent: 'knowledge' } }, ...extra });
        const call = (question, filters = f, previous = undefined) => core(data, { ...input, question, filters, previous }, model);
        if (/下載|匯出|原始|逐筆|逐日明細|全部資料|資料庫|金鑰|密碼/.test(q))
            return core(data, input, model);
        if (/哪些小區|幾個小區/.test(q) && /資料|期間/.test(q))
            return reply('目前可用資料', `共有 ${list.length} 個小區：${list.map(a => a.name).join('、')}。\n匯入資料期間 ${start}～${end}，共 ${data.length.toLocaleString()} 筆日觀測。最近與目前均以資料最後日期為準。`, { headers: ['小區', '起日', '迄日', '有效日'], rows: list.map(a => { const rr = data.filter(r => r.id === a.id).map(r => r.date).sort(); return [a.name, rr[0], rr.at(-1), String(new Set(rr).size)]; }) });
        if (/缺漏|缺值|資料品質/.test(q) && /最多|影響|完整/.test(q)) {
            const a = await call('哪個小區資料缺漏最多？');
            a.text += '\n缺日會減少共同觀測與可用基準，可能使分數不穩定或顯示待判定。缺日不補成零；須補回原監測紀錄並核對儀表，再以相同日期比較。';
            return a;
        }
        if (/每戶/.test(q) && /最高|最多|比較|排名/.test(q) && !/\d+\s*月|[一二三四五六七八九十]月/.test(q)) {
            const months = [...new Set(data.map(r => r.date.slice(0, 7)))].sort().reverse();
            const month = months.find(m => list.every(a => data.filter(r => r.id === a.id && r.date.startsWith(m) && r.users > 0 && r.sales >= 0).length >= 7));
            if (!month)
                return reply('每戶用水資料不足', '尚無所有小區均具至少 7 日有效售水與正戶數的月份，請補資料或指定小區。');
            const items = list.map(a => { const rr = data.filter(r => r.id === a.id && r.date.startsWith(month) && r.users > 0 && r.sales >= 0); return { ...a, value: mean(rr.map(r => r.sales / r.users)), days: rr.length }; }).sort((a, b) => b.value - a.value);
            return reply('每戶日平均售水量比較', `改採最近各小區均有資料的 ${month} 比較。${items[0].name}最高，為 ${fmt(items[0].value)} m³／戶／日。售水為月資料換算的日平均；工業與家庭用戶組成會影響排名。`, { kind: 'usage', headers: ['小區', 'm³／戶／日', '有效日'], rows: items.map(i => [i.name, fmt(i.value), String(i.days)]), notes: ['原查詢跨月可能存在售水月份缺漏；已明示改用最近共同可用月份，不以缺值當零。'] });
        }
        const monthNumber = (s) => /^\d+$/.test(s) ? Number(s) : { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9, '十': 10, '十一': 11, '十二': 12 }[s];
        const months = [...q.matchAll(/(\d{1,2}|十一|十二|十|[一二三四五六七八九])\s*月/g)].map(m => monthNumber(m[1]));
        if (months.length >= 2 && /相比|比較|變化|相較/.test(q)) {
            const year = q.match(/(20\d{2})\s*年/)?.[1] || f.end.slice(0, 4);
            const ms = months.slice(0, 2).map(m => `${year}-${String(m).padStart(2, '0')}`);
            const key = /夜流|夜間/.test(q) ? 'night' : /壓力|水壓/.test(q) ? 'pressure' : /售水/.test(q) ? 'sales' : 'flow';
            const rows = (selected.length ? selected : list).map(a => { const rr = ms.map(m => data.filter(r => r.id === a.id && r.date.startsWith(m) && Number.isFinite(r[key]))); const v = rr.map(r => r.length >= 7 ? mean(r.map(r => r[key])) : null); return { a, rr, v, delta: v.every(x => x !== null) ? v[0] - v[1] : null }; });
            return reply(`${ms[0]} 與 ${ms[1]} 比較`, rows.map(({ a, rr, v, delta }) => delta === null ? `${a.name}其中一月不足 7 日，無法比較。` : `${a.name}平均每日${key === 'flow' ? '供水量' : key === 'night' ? '夜流' : key === 'sales' ? '售水量' : '水壓'}：${ms[1]} ${fmt(v[1])} → ${ms[0]} ${fmt(v[0])}，${delta >= 0 ? '增加' : '減少'} ${fmt(Math.abs(delta))}${v[1] !== 0 ? `（${fmt(delta / v[1] * 100)}%）` : '（零基準不計百分比）'}。有效日分別 ${rr[1].length}、${rr[0].length} 日。`).join('\n'), { kind: 'usage', headers: ['小區', ms[0], ms[1], '變化'], rows: rows.map(({ a, v, delta }) => [a.name, ...v.map(x => x === null ? '資料不足' : fmt(x)), delta === null ? '—' : fmt(delta)]), notes: [key === 'pressure' ? '水壓單位沿用匯入資料。' : '水量單位 m³／日（CMD）。', '兩月按各自有效日計算；月份差異本身不能確認漏水。'] });
        }
        if (/夜間最小流量|夜流/.test(q) && /現場情況|還需要確認|先確認/.test(q))
            return reply('夜流升高的現場查核', '先核對儀表時間、倍率、單位、零負值與流向，再查水池補水、供水調度、閥門操作及跨區支援。接著確認工廠、灌溉、消防與合法夜間用水，並比對同期供水、水壓及持續天數。排除操作與計量原因後，安排分區測試、聽音或相關儀檢漏，記錄結果回填。夜流升高僅是查核線索。');
        if (/香田/.test(q) && /待判定|補.*資料/.test(q)) {
            const a = list.find(a => a.name.includes('香田'));
            if (!a)
                return reply('香田資料範圍確認', `目前這個版本的日觀測沒有香田；可分析的是${list.map(a => a.name).join('、')}。不能沿用其他版本的待判定結論。須先匯入香田的日期、流量、夜流、水壓、戶數與合法夜間用水／操作紀錄，再建立足夠的正值歷史基準及共同有效日。`);
            const r = await call(a.name + '漏水風險', { ...f, area: a.id });
            r.text += '\n請以本次計算的有效日、共同日期及原因為準；待判定不是低風險。補齊歷史夜流與同期供水、水壓，核對零值、逆流、儀表與調度紀錄後重算。';
            return r;
        }
        if (/五種|五個方法|分數怎麼算|哪些指標影響/.test(q) && /方法|分析|分數|指標/.test(q)) {
            const pf = input.previous?.intent === 'risk' ? input.previous.filters : f;
            const r = await call('漏水風險評估', pf);
            const items = r.riskEstimate?.items || [];
            const scored = items.filter((x) => x.score !== null), rank = (m) => scored.filter((x) => x.methods?.some((v) => v.id === m)).sort((a, b) => b.methods.find((v) => v.id === m).score - a.methods.find((v) => v.id === m).score);
            if (/一致/.test(q)) {
                const ids = scored[0]?.methods?.map((m) => m.id) || [], tops = ids.map((id) => { const rr = rank(id); const max = rr[0]?.methods.find((m) => m.id === id); return max ? `${max.name}：${rr.filter((x) => x.methods.find((m) => m.id === id).score === max.score).map((x) => x.name).join('、')}（${fmt(max.score)} 分）` : ''; });
                const levels = scored.map((x) => { const counts = new Set(x.methods.map((m) => m.score >= 60 ? '高' : m.score >= 30 ? '中' : '低')); return `${x.name}：${counts.size === 1 ? '五法分級一致' : '五法分級有分歧'}`; });
                r.text = '五法採相同期間比較。\n' + tops.join('\n') + '\n' + levels.join('；') + '。\n分歧時需核對操作與現場情況，不能以投票確認漏水。\n' + r.text;
            }
            else {
                r.text = '綜合分數＝五種方法分數的等權平均，各占 20%。多指標方法內部權重為夜流 40%、持續性 30%、供水 15%、水壓 15%；這組權重只屬於其中一法。\n' + scored.map((x) => { const cc = [...x.components].sort((a, b) => b.points - a.points); return `${x.name}本次最大方法貢獻：${cc.filter((c) => c.points === cc[0]?.points).map((c) => `${c.name} ${fmt(c.points)} 分`).join('、')}；綜合 ${fmt(x.score)} 分。`; }).join('\n') + '\n原始指標的因果影響須另做敏感度分析，不能將方法貢獻當成漏水原因。\n' + r.text;
            }
            r.kind = 'help';
            r.title = /一致/.test(q) ? '五種方法的一致性比較' : '風險分數與方法貢獻';
            r.riskEstimate = undefined;
            r.riskAreas = undefined;
            r.trend = undefined;
            return r;
        }
        const mapQuestion = /點選.*(位置|破管)|匯入.*閥|建議.*關.*閥|關閉這些閥|接管位置.*疑義/.test(q);
        if (mapQuestion) {
            const pick = selection || options.getSelection?.() || input.mapPoint;
            if (pick?.pipe) {
                const [, , d, m, u] = pick.pipe;
                const closures = pick.closures || [];
                return reply('選點管段、關閥與影響戶數', `選點最近管段：${m || '管材待查'}，口徑 ${d ?? '待查'} ${u || ''}。距管線 ${fmt(pick.distance)} 公尺。\n${pick.ambiguous ? '選點靠近閥栓、交會或平行管，請重新選在管段中央。' : closures.length ? '候選關閥：' + closures.map((v) => `${v.id}（${v.position.map((n) => n.toFixed(6)).join(', ')}）`).join('、') + '。' : '尚未找到可形成隔離邊界的閥栓。'}\n推定影響 ${pick.estimated === null ? '尚無法估算' : pick.estimated + ' 戶'}；另有 ${pick.uncertain} 戶接管歧義，${pick.unlocated ?? 0} 戶缺有效座標。${pick.graphUncertain ? '隔離範圍尚待確認，請核對未封閉管端、跨區進水與現場接管。' : ''}\n地圖已標示候選閥與範圍。接管歧義為幾何配對結果；未有經核對的接管關係與個別水表識別，不能列出確定受影響戶或編造水表清單。`, { headers: ['候選閥栓', '緯度', '經度'], rows: closures.map((v) => [v.id, ...v.position.map((n) => n.toFixed(6))]), notes: ['沿匯入端點推定連通，閥距管線 5 公尺內、水表距管段 30 公尺內、距離差 3 公尺內列歧義。須由現場確認可操作性。'] });
            }
            const prev = input.previous?.outage;
            const loc = pick && Number.isFinite(pick.lat) && Number.isFinite(pick.lng) ? pick : prev?.location;
            if (loc || prev?.chain) {
                const query = loc ? `地圖選點（緯度 ${loc.lat}，經度 ${loc.lng}）突發破管，壓降 ${prev?.reduced ?? 0} 戶${pick?.failed?.length ? '，' + pick.failed.map((v) => v.id).join('、') + ' 關不起來' : ''}` : '突發破管，請依停復水規定處理';
                const r = await call(query, f, input.previous);
                r.text += '\n水表接管疑義：現有推估不等於已核對的接管名冊；尚無可列出的確定疑義水表清單，須以現場接管、缺座標及跨區進水紀錄核對。';
                return r;
            }
            return reply('請先選定破管管段', '請先在旁邊地圖點選管線；設備圖層使用匯入閥栓與水表估算。選點後即可接續詢問管材、口徑、候選關閥及影響戶數。未選點前無法指定真實閥門與戶數。');
        }
        if (/修復|修好|排水/.test(q) && /水質|順序|不合格/.test(q))
            return reply('修復、排水與復水程序', '依停復水作業要點，修復後先確認施工與閥門操作安全，再依現場高程、管網與排水設施選定排水點，辦理受控充水、排氣與沖洗排水，加強採樣檢驗。水質確認合格後才能進入後續復水確認。\n水質不合格：關閉進水，維持尚未完成復水，追查污染或施工影響，依權責處置、再排水清洗及重新採樣；檢驗合格並經人員確認後才繼續。未輸入檢驗結果一律顯示待確認，不能自動宣告合格。\n全部監測點水壓恢復正常值正負三個標準差內、復水率達 99.9% 以上，並通知村里長民代群組後，依規定確認完成復水並結報。\n目前未接實際檢驗或遠端閥控；本系統產生處置建議，不會操作現場設備。缺少高程、排水設施與合法排放資料時，排水點列待現勘。', { notes: ['依提供附件：停復水作業要點六（準備與復水）、八（非計畫性）、九（公告）。採樣項目與合格判定由檢驗及業管人員依適用規定確認。'] });
        if (/延長|展延/.test(q) && /通報|公告/.test(q) && /\d+\s*小時/.test(q)) {
            const hs = [...q.matchAll(/(\d+(?:\.\d+)?)\s*小時/g)].map(m => Number(m[1]));
            if (hs.length >= 2) {
                const planned = /(?:計畫|計劃)性/.test(q) && !/(?:非計畫|非計劃)性/.test(q);
                const prefix = planned ? '' : '突發破管，';
                const first = await call(prefix + q.split(/若延長|如果延長|延長到|展延到/)[0], f, input.previous);
                const second = await call(`${prefix}預計 ${hs.at(-1)} 小時，依停復水規定處理`, f, first.agent?.context);
                const phase = (a) => a.text.split(/\n+/).filter((l) => /目前按|非計畫性程序：|應成立|未達戶數|戶數／時間已達|戶數／時間未達|計畫性報核/.test(l)).join('\n');
                const originalText = phase(first), extendedText = phase(second);
                second.title = '停水原估與展延比較';
                second.kind = 'help';
                second.incident = undefined;
                second.outage = undefined;
                second.text = `${planned ? '依原提問的計畫性條件檢核。' : '沿用破管 DEMO，假設為突發破管、非計畫性停水。'}原估 ${hs[0]} 小時與展延 ${hs.at(-1)} 小時分別檢核如下。\n【原估 ${hs[0]} 小時】\n${originalText}\n【展延 ${hs.at(-1)} 小時】\n${extendedText}\n無法如期復水時立即更新公告、通知用戶及通報總處；初報於接獲事件後 30 分鐘內辦理，查明中資訊後續更新，另檢核人員、水質及複合災情。\n派工草稿：將破管位置、候選閥位置、管材、口徑、施工安全與預計復水時間交付廠商；未知欄位列查明中。公告、通知與派工目前為待確認草稿，未連接外部發送服務。`;
                return second;
            }
        }
        if (/查漏|抓漏|測漏/.test(q)) {
            const r = await call(q.replace(/查漏|抓漏|測漏/g, '檢漏').replace(/現在|目前|今天/g, ''), f, input.previous);
            r.text = `依匯入資料截至 ${end} 的評估結果（歷史資料）：\n` + r.text;
            return r;
        }
        return core(data, input, model);
    };
}
