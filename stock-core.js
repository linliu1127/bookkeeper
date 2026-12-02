/* 股票的純運算（不碰 DOM，可用 node 測試）。
 * 資料：{ version:1, settings:{feeDiscount, minFee}, fx?:{rate, date}（美元匯率）,
 *         stocks:[{ id, market:'tw'|'us', code, name?, etf, price?, change?, priceDate?, priceAt?, createdAt }],
 *         trades:[{ id, stockId, date, type:'buy'|'sell'|'grant'|'reduce', shares, price?, amount?, createdAt }] }
 * grant（配股／分割增股）只有股數；reduce（減資）的 shares 是減少的股數、amount 是退還現金（可為 0）。
 *
 * 美股（複委託、台幣扣款）：price／change 是美元，股數可到小數 5 位；amount、成本、損益一律是台幣。
 *
 * 現金股利不存在這裡：某檔股利 = 流水帳中 收入 › 股息 › code 的帳目加總。成本用平均成本法。 */
(function (root) {
  'use strict';

  var node = typeof require === 'function' && typeof module !== 'undefined' && module.exports;
  var IC = node ? require('./invest-core.js') : root.InvestCore;
  var BC = node ? require('./bond-core.js') : root.BondCore;

  var MAX_NAME = 20;
  var MAX_AMOUNT = 1e12;
  var ORDER = { buy: 0, grant: 1, reduce: 2, sell: 3 }; // 同一天的處理順序

  function r2(n) { return Math.round((n + Number.EPSILON) * 100) / 100; }
  function blank(v) { return v === null || v === undefined || String(v).trim() === ''; }

  /* ---------- 欄位驗證（回傳清理後的值，不合法回傳 null） ---------- */
  function numIn(v, min, max) {
    if (blank(v)) return null;
    var n = Number(v);
    return isFinite(n) && n >= min && n <= max ? n : null;
  }
  function refundOf(v) { var n = numIn(v, 0, MAX_AMOUNT); return n === null ? null : r2(n); }
  function discountOf(v) { var n = numIn(v, 0, 1); return n ? n : null; }
  function minFeeOf(v) { return numIn(v, 0, 1000); }
  function rateOf(v) { var n = numIn(v, 0, 1000); return n ? Math.round(n * 10000) / 10000 : null; }
  function r5(n) { return Math.round(n * 1e5) / 1e5; }
  var US_CODE_RE = /^[A-Z]{1,5}(\.[A-Z])?$/;
  function codeFor(market, v) {
    if (market !== 'us') {
      var tw = BC.codeOf(v);
      return tw && /\d/.test(tw) ? tw : null; // 台股代號一定含數字
    }
    var s = String(v === null || v === undefined ? '' : v).trim().toUpperCase();
    return US_CODE_RE.test(s) ? s : null;
  }
  function sharesFor(market, v) {
    if (market !== 'us') return BC.sharesOf(v);
    var n = numIn(v, 0, 1e9);
    if (n === null) return null;
    n = r5(n);
    return n > 0 ? n : null;
  }
  function fxOf(raw) {
    var rate = raw ? rateOf(raw.rate) : null;
    return rate !== null && IC.parseYmd(raw.date) ? { rate: rate, date: raw.date } : null;
  }

  /* ---------- 資料 ---------- */
  function empty() { return { version: 1, settings: { feeDiscount: 1, minFee: 20 }, stocks: [], trades: [] }; }

  function normalize(raw) {
    var out = empty();
    if (!raw || typeof raw !== 'object') return out;
    if (raw.settings) {
      var disc = discountOf(raw.settings.feeDiscount), fee = minFeeOf(raw.settings.minFee);
      if (disc !== null) out.settings.feeDiscount = disc;
      if (fee !== null) out.settings.minFee = fee;
    }
    var fx = fxOf(raw.fx);
    if (fx) out.fx = fx;
    var ids = {}, codes = {};
    (Array.isArray(raw.stocks) ? raw.stocks : []).forEach(function (s) {
      if (!s || typeof s !== 'object') return;
      var market = s.market === 'us' ? 'us' : 'tw';
      var id = typeof s.id === 'string' ? s.id : '', code = codeFor(market, s.code);
      if (!id || ids[id] || !code || codes[code]) return;
      ids[id] = market; codes[code] = true;
      var item = { id: id, market: market, code: code, etf: s.etf === true, createdAt: Number(s.createdAt) || 0 };
      var name = typeof s.name === 'string' ? s.name.trim().slice(0, MAX_NAME) : '';
      if (name) item.name = name;
      var price = BC.priceOf(s.price);
      if (price !== null) {
        item.price = price;
        if (typeof s.change === 'number' && isFinite(s.change)) item.change = s.change;
        if (IC.parseYmd(s.priceDate)) item.priceDate = s.priceDate;
        if (Number(s.priceAt) > 0) item.priceAt = Number(s.priceAt);
      }
      out.stocks.push(item);
    });
    var seen = {};
    (Array.isArray(raw.trades) ? raw.trades : []).forEach(function (t) {
      if (!t || typeof t !== 'object') return;
      var id = typeof t.id === 'string' ? t.id : '';
      if (!id || seen[id] || !ids[t.stockId] || !IC.parseYmd(t.date)) return;
      var shares = sharesFor(ids[t.stockId], t.shares);
      if (shares === null) return;
      if (!Object.prototype.hasOwnProperty.call(ORDER, t.type)) return;
      var item = { id: id, stockId: t.stockId, date: t.date, type: t.type, shares: shares, createdAt: Number(t.createdAt) || 0 };
      if (t.type === 'buy' || t.type === 'sell') {
        item.price = BC.priceOf(t.price); item.amount = BC.amountOf(t.amount);
        if (item.price === null || item.amount === null) return;
      } else if (t.type === 'reduce') {
        item.amount = refundOf(t.amount);
        if (item.amount === null) return;
      }
      seen[id] = true;
      out.trades.push(item);
    });
    return out;
  }

  function isEmpty(data) { return !data.stocks.length && !data.trades.length; }

  // 還原備份：只補本機沒有的（以 id 判斷），本機優先（含費率設定）。代號相同視為同一檔。回傳是否有變動
  function merge(local, incoming) {
    var changed = false, idMap = {}, byCode = {}, byId = {}, have = {};
    local.stocks.forEach(function (s) { byCode[s.code] = s; byId[s.id] = s; });
    incoming.stocks.forEach(function (s) {
      if (byId[s.id]) { idMap[s.id] = s.id; return; }
      if (byCode[s.code]) { idMap[s.id] = byCode[s.code].id; return; }
      var copy = JSON.parse(JSON.stringify(s));
      local.stocks.push(copy); byId[copy.id] = copy; byCode[copy.code] = copy; idMap[s.id] = copy.id;
      changed = true;
    });
    if (!local.fx && incoming.fx) { local.fx = { rate: incoming.fx.rate, date: incoming.fx.date }; changed = true; }
    local.trades.forEach(function (t) { have[t.id] = true; });
    incoming.trades.forEach(function (t) {
      if (have[t.id] || !idMap[t.stockId]) return;
      local.trades.push(Object.assign({}, t, { stockId: idMap[t.stockId] }));
      have[t.id] = true; changed = true;
    });
    return changed;
  }

  function stockById(data, id) { return data.stocks.filter(function (s) { return s.id === id; })[0]; }
  function stockTrades(trades, stockId) { return trades.filter(function (t) { return t.stockId === stockId; }); }

  /* ---------- 持倉（平均成本法） ---------- */
  function sortTrades(list) {
    return list.slice().sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      if (a.type !== b.type) return ORDER[a.type] - ORDER[b.type];
      if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
      return a.id < b.id ? -1 : 1;
    });
  }

  // trades 須為同一檔。pnlByTrade 含每筆賣出、以及退款超過成本的減資
  function position(trades) {
    var shares = 0, cost = 0, realized = 0, bought = 0, sold = 0, refunded = 0, pnl = {};
    var list = sortTrades(trades);
    for (var i = 0; i < list.length; i++) {
      var t = list[i];
      if (t.type === 'buy') {
        shares = r5(shares + t.shares); cost += t.amount; bought += t.amount;
      } else if (t.type === 'grant') {
        shares = r5(shares + t.shares);
      } else if (t.type === 'reduce') {
        if (t.shares >= shares) return { ok: false, error: '減資股數須小於當時持股（' + t.date + '）', date: t.date };
        shares = r5(shares - t.shares); refunded += t.amount; cost -= t.amount;
        if (cost < 0) { pnl[t.id] = r2(-cost); realized += -cost; cost = 0; }
      } else {
        if (t.shares > shares) return { ok: false, error: '賣出股數超過當時持股（' + t.date + '）', date: t.date };
        var removed = (cost / shares) * t.shares;
        pnl[t.id] = r2(t.amount - removed);
        realized += t.amount - removed;
        shares = r5(shares - t.shares); cost -= removed; sold += t.amount;
        if (shares === 0) cost = 0;
      }
    }
    return {
      ok: true, shares: shares, cost: r2(cost), avgCost: shares > 0 ? cost / shares : 0, realized: r2(realized),
      boughtTotal: r2(bought), soldTotal: r2(sold), refunded: r2(refunded), pnlByTrade: pnl
    };
  }

  // 新增／編輯／刪除交易前先檢查整檔是否仍合法（trades 是變更後的完整清單）
  function validate(trades, stockId) { return position(stockTrades(trades, stockId)); }

  /* ---------- 現金股利（由流水帳推導） ---------- */
  var DIV_CATEGORY = '股息';        // 收入 › 股息 › 代號
  function dividendEntries(stock, entries) {
    return entries.filter(function (e) { return e.type === 'income' && e.category === DIV_CATEGORY && e.sub === stock.code; });
  }
  function dividendsOf(stock, entries, today) {
    var list = dividendEntries(stock, entries), total = 0, year = 0, y = today.slice(0, 4);
    list.forEach(function (e) { total += e.amount; if (e.date.slice(0, 4) === y) year += e.amount; });
    return { total: r2(total), thisYear: r2(year), count: list.length };
  }

  /* ---------- 損益兩平價 ---------- */
  // 賣出實收（價×股數 − 手續費 − 證交稅）≥ 持有成本的最低價，進位到 0.01。手續費 = max(最低手續費, 成交金額×0.1425%×折數)
  function breakEven(cost, shares, etf, settings) {
    if (!(shares > 0) || !(cost > 0)) return null;
    var rate = 0.001425 * settings.feeDiscount, tax = etf ? 0.001 : 0.003;
    var p = Math.max((cost + settings.minFee) / (shares * (1 - tax)), cost / (shares * (1 - tax - rate)));
    return Math.ceil(p * 100 - 1e-9) / 100;
  }

  /* ---------- 現金流與統計 ---------- */
  // 換算成台幣的倍率：台股 1；美股用匯率，沒有匯率回傳 null
  function unitOf(stock, fx) { return stock.market === 'us' ? (fx ? fx.rate : null) : 1; }
  function marketValueOf(stock, pos, fx) {
    if (pos.shares === 0) return 0;
    var unit = unitOf(stock, fx);
    return typeof stock.price === 'number' && unit !== null ? r2(pos.shares * stock.price * unit) : null;
  }

  // 回傳 [{date, amount, ref, label, type}]；type: buy / sell / refund / dividend / value。只含日期 ≤ today 的
  function cashflows(stocks, trades, entries, today, fx) {
    var out = [];
    stocks.forEach(function (s) {
      function push(date, amount, type) { out.push({ date: date, amount: r2(amount), ref: s.id, label: s.code, type: type }); }
      var mine = stockTrades(trades, s.id);
      sortTrades(mine).forEach(function (t) {
        if (t.date > today || t.type === 'grant') return;
        if (t.type === 'buy') push(t.date, -t.amount, 'buy');
        else if (t.type === 'sell') push(t.date, t.amount, 'sell');
        else if (t.amount > 0) push(t.date, t.amount, 'refund');
      });
      dividendEntries(s, entries).forEach(function (e) { if (e.date <= today) push(e.date, e.amount, 'dividend'); });
      var pos = position(mine);
      if (pos.ok && pos.shares > 0) {
        var mv = marketValueOf(s, pos, fx);
        if (mv !== null) push(today, mv, 'value');
      }
    });
    return out;
  }

  // 單檔統計。沒有價格且仍有持股時，市值、損益、報酬率、XIRR 都是 null
  function stockStats(stock, trades, entries, today, settings, fx) {
    var mine = stockTrades(trades, stock.id);
    var pos = position(mine);
    if (!pos.ok) return { error: pos.error };
    var price = typeof stock.price === 'number' ? stock.price : null;
    var change = price !== null && typeof stock.change === 'number' ? stock.change : null;
    var unit = unitOf(stock, fx);
    var mv = marketValueOf(stock, pos, fx);
    var div = dividendsOf(stock, entries, today);
    var unrealized = mv === null ? null : r2(mv - pos.cost);
    var totalReturn = unrealized === null ? null : r2(unrealized + pos.realized + div.total);
    return {
      shares: pos.shares, avgCost: pos.avgCost, cost: pos.cost,
      boughtTotal: pos.boughtTotal, soldTotal: pos.soldTotal, refunded: pos.refunded, realized: pos.realized,
      price: price, change: change,
      changePct: change !== null && price - change > 0 ? change / (price - change) : null,
      dayGain: change === null || unit === null ? null : r2(pos.shares * change * unit),
      marketValue: mv, unrealized: unrealized,
      dividends: div.total, dividendsThisYear: div.thisYear, dividendCount: div.count,
      totalReturn: totalReturn,
      roi: totalReturn === null || pos.boughtTotal <= 0 ? null : totalReturn / pos.boughtTotal,
      xirr: mv === null || !mine.length ? null : IC.xirr(cashflows([stock], trades, entries, today, fx)),
      breakEven: stock.market === 'us' ? null : breakEven(pos.cost, pos.shares, stock.etf, settings), // 複委託費率各家不同
      tradeCount: mine.length
    };
  }

  // 全部股票合計。缺價或資料有誤時，總報酬／報酬率／XIRR／占比為 null
  function summary(data, entries, today) {
    var s = {
      stockCount: data.stocks.length, missingPrice: 0, errors: 0,
      cost: 0, boughtTotal: 0, marketValue: 0, unrealized: 0, realized: 0, dividends: 0, dividendsThisYear: 0,
      dayGain: { tw: null, us: null }, totalReturn: null, roi: null, xirr: null, weights: null
    };
    var values = {}, usable = [], day = { tw: { sum: 0, n: 0, bad: false, dates: {} }, us: { sum: 0, n: 0, bad: false, dates: {} } };
    data.stocks.forEach(function (stock) {
      var st = stockStats(stock, data.trades, entries, today, data.settings, data.fx);
      if (st.error) { s.errors++; return; }
      s.cost += st.cost; s.boughtTotal += st.boughtTotal; s.realized += st.realized;
      s.dividends += st.dividends; s.dividendsThisYear += st.dividendsThisYear;
      if (st.marketValue === null) s.missingPrice++;
      else { s.marketValue += st.marketValue; s.unrealized += st.unrealized; values[stock.id] = st.marketValue; }
      if (st.shares > 0) {
        var m = day[stock.market === 'us' ? 'us' : 'tw'];
        m.n++;
        if (st.dayGain === null) m.bad = true; else { m.sum += st.dayGain; m.dates[stock.priceDate || ''] = true; }
      }
      usable.push(stock);
    });
    ['cost', 'boughtTotal', 'realized', 'dividends', 'dividendsThisYear', 'marketValue', 'unrealized'].forEach(function (k) { s[k] = r2(s[k]); });
    // 台股、美股分開加總；缺漲跌或資料日不一致就不顯示
    ['tw', 'us'].forEach(function (k) {
      var m = day[k];
      if (m.n && !m.bad && Object.keys(m.dates).length === 1) s.dayGain[k] = r2(m.sum);
    });
    if (!s.missingPrice && !s.errors && s.stockCount) {
      s.totalReturn = r2(s.unrealized + s.realized + s.dividends);
      s.roi = s.boughtTotal > 0 ? s.totalReturn / s.boughtTotal : null;
      s.xirr = IC.xirr(cashflows(usable, data.trades, entries, today, data.fx));
      if (s.marketValue > 0) {
        s.weights = {};
        Object.keys(values).forEach(function (id) { s.weights[id] = values[id] / s.marketValue; });
      }
    }
    return s;
  }

  /* ---------- 已實現損益 → 流水帳（帶 stockTradeId 的帳目由股票區管理） ---------- */
  var GAIN_CATEGORY = '股票';       // 獲利記 收入 › 股票 › 價差，虧損記 支出 › 股票 › 價差
  var GAIN_SUB = '價差';

  function realizedEntrySpec(stock, trade, pnl) {
    if (!pnl) return null;
    var spec = {
      date: trade.date, type: pnl > 0 ? 'income' : 'expense',
      category: GAIN_CATEGORY, sub: GAIN_SUB,
      amount: Math.abs(pnl),
      note: (trade.type === 'reduce' ? '股票減資超額退款 ' : '股票賣出價差 ') + stock.code,
      stockTradeId: trade.id
    };
    return spec;
  }

  // 比對「應有的價差帳目」與流水帳現況，回傳 {add, update, remove}（純運算）。持倉不合法的股票其帳目不動
  function planRealizedSync(data, entries) {
    var plan = { add: [], update: [], remove: [] };
    var want = {}, frozen = {};
    data.stocks.forEach(function (stock) {
      var mine = stockTrades(data.trades, stock.id);
      var pos = position(mine);
      if (!pos.ok) { mine.forEach(function (t) { frozen[t.id] = true; }); return; }
      mine.forEach(function (t) {
        var spec = realizedEntrySpec(stock, t, pos.pnlByTrade[t.id]);
        if (spec) want[t.id] = spec;
      });
    });
    var seen = {};
    entries.forEach(function (e) {
      if (!e.stockTradeId) return;
      var id = e.stockTradeId, spec = want[id];
      if (!spec || seen[id]) { if (!frozen[id]) plan.remove.push(e.id); return; }
      seen[id] = true;
      var same = e.date === spec.date && e.type === spec.type && e.category === spec.category &&
        e.amount === spec.amount && (e.sub || '') === (spec.sub || '') && e.note === spec.note;
      if (!same) plan.update.push({ id: e.id, spec: spec });
    });
    Object.keys(want).forEach(function (id) { if (!seen[id]) plan.add.push(want[id]); });
    return plan;
  }

  /* ---------- 價格（FinMind） ---------- */
  // 最近一個交易日的收盤價與漲跌（spread）；格式不符、無資料回傳 null
  function parseFinMind(json) {
    var best = BC.parseFinMind(json);
    if (!best) return null;
    var row = json.data.filter(function (r) { return r && r.date === best.date; })[0];
    best.change = typeof row.spread === 'number' && isFinite(row.spread) ? row.spread : null;
    return best;
  }

  /* ---------- 美股價格與美元匯率（FinMind） ---------- */
  function apiUrl(dataset, id, today) {
    return 'https://api.finmindtrade.com/api/v4/data?dataset=' + dataset + '&data_id=' + encodeURIComponent(id) + '&start_date=' + BC.addDays(today, -14);
  }
  function usPriceUrl(code, today) { return apiUrl('USStockPrice', code, today); }
  function fxUrl(today) { return apiUrl('TaiwanExchangeRate', 'USD', today); }
  // 依日期排序後的有效列：[{date, v}]
  function rowsOf(json, key, clean) {
    if (!json || json.status !== 200 || !Array.isArray(json.data)) return [];
    return json.data.filter(function (r) { return r && IC.parseYmd(r.date) && clean(r[key]) !== null; })
      .map(function (r) { return { date: r.date, v: clean(r[key]) }; })
      .sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); });
  }
  // 收盤價（美元）與前一交易日的差
  function parseUsPrice(json) {
    var rows = rowsOf(json, 'Close', BC.priceOf), last = rows[rows.length - 1], prev = rows[rows.length - 2];
    if (!last) return null;
    return { price: last.v, date: last.date, change: prev ? Math.round((last.v - prev.v) * 10000) / 10000 : null };
  }
  // 美元即期買入匯率（把美元換回台幣的價格）
  function parseFx(json) {
    var rows = rowsOf(json, 'spot_buy', rateOf), last = rows[rows.length - 1];
    return last ? { rate: last.v, date: last.date } : null;
  }

  var api = {
    codeFor: codeFor, sharesFor: sharesFor, rateOf: rateOf, usPriceUrl: usPriceUrl, fxUrl: fxUrl, parseUsPrice: parseUsPrice, parseFx: parseFx,
    MAX_NAME: MAX_NAME, DIV_CATEGORY: DIV_CATEGORY, GAIN_CATEGORY: GAIN_CATEGORY, GAIN_SUB: GAIN_SUB,
    dividendEntries: dividendEntries, dividendsOf: dividendsOf, breakEven: breakEven,
    cashflows: cashflows, stockStats: stockStats, summary: summary,
    planRealizedSync: planRealizedSync, finMindUrl: BC.finMindUrl, parseFinMind: parseFinMind,
    empty: empty, normalize: normalize, isEmpty: isEmpty, merge: merge,
    refundOf: refundOf, discountOf: discountOf, minFeeOf: minFeeOf,
    stockById: stockById, stockTrades: stockTrades, sortTrades: sortTrades,
    position: position, validate: validate
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.StockCore = api;
})(typeof window !== 'undefined' ? window : this);
