/* 股票區：持倉、買賣／配股／減資記錄、現金股利、價格刷新。運算全在 stock-core.js，這裡只管畫面與網路。
 * 由 invest.js 在「股票」分頁呼叫 Stock.render(body, rerender)。
 * 唯一會連網的地方是「刷新價格」：只把股票代號與日期送到 FinMind，不送任何持股數量或金額；失敗只提示，保留舊價。 */
var Stock = (function () {
  'use strict';

  var TYPES = [['buy', '買入'], ['sell', '賣出'], ['grant', '配股'], ['reduce', '減資']];
  var view = fresh(); // mode: list | add | stock
  var redo = function () {};
  var busy = false;

  function fresh() { return { mode: 'list', id: null, editTrade: null, type: 'buy', market: 'tw' }; }
  function BK() { return window.BK; }
  function today() { return BK().ymd(new Date()); }
  function money(n) { return '$' + BK().fmt(n); }
  function sign(n) { return (n > 0 ? '+' : (n < 0 ? '−' : '')) + money(Math.abs(n)); }
  function pct(x) { return x === null || x === undefined || !isFinite(x) ? '無法計算' : (Math.round(x * 10000) / 100) + '%'; }
  function cls(n) { return n > 0 ? 'inc' : (n < 0 ? 'exp' : ''); }
  function p2(n) { return String(Math.round(n * 100) / 100); }
  function p4(n) { return String(Math.round(n * 10000) / 10000); }
  function qty(n) { return n.toLocaleString('zh-TW', { maximumFractionDigits: 5 }); } // 美股可有小數股
  function isUs(s) { return s.market === 'us'; }
  function priceText(s, st) {
    if (st.price === null) return '未刷新';
    var fx = data().fx;
    return (isUs(s) ? 'US$' + p4(st.price) + (fx ? ' × 匯率 ' + p4(fx.rate) : '（缺匯率）') : p4(st.price)) + arrow(st);
  }
  function arrow(st) {
    if (st.change === null) return '';
    var mark = st.change > 0 ? '▲' : (st.change < 0 ? '▼' : '－');
    return ' ' + mark + p4(Math.abs(st.change)) + (st.changePct === null ? '' : '（' + pct(Math.abs(st.changePct)) + '）');
  }
  function stamp(ms) {
    var d = new Date(ms), p = function (n) { return n < 10 ? '0' + n : '' + n; };
    return BK().ymd(d) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function data() { return BK().stocks(); }
  function typeName(t) { return TYPES.filter(function (x) { return x[0] === t; })[0][1]; }
  function go(v) { view = Object.assign(fresh(), v); redo(); }

  function row(k, v, c) {
    var h = BK().h;
    return h('div', { class: 'iv-row' }, h('span', { class: 'k', text: k }), h('span', { class: 'v' + (c ? ' ' + c : ''), text: v }));
  }
  function field(label, input, hint) {
    var h = BK().h;
    return h('label', { class: 'iv-field' }, h('span', { class: 'iv-label', text: label }), input, hint ? h('span', { class: 'iv-hint', text: hint }) : null);
  }
  function textInput(value, ph, mode) {
    var el = BK().h('input', { type: 'text', inputmode: mode || 'decimal', placeholder: ph || '', autocomplete: 'off' });
    el.value = value === null || value === undefined ? '' : String(value);
    return el;
  }
  function etfCheck(checked) {
    var h = BK().h, box = h('input', { type: 'checkbox' });
    box.checked = !!checked;
    return { box: box, el: h('label', { class: 'iv-check' }, box, h('span', { text: '這是 ETF（證交稅 0.1%）' })) };
  }
  function button(text, c, onClick) {
    var b = BK().h('button', { type: 'button', class: c, text: text });
    b.addEventListener('click', onClick);
    return b;
  }

  /* ---------- 價格刷新（唯一連網處） ---------- */
  async function query(url, parse) {
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, 15000) : null;
    try {
      var res = await fetch(url, ctl ? { signal: ctl.signal, cache: 'no-store' } : { cache: 'no-store' });
      if (!res.ok) return { error: '查詢失敗（HTTP ' + res.status + '）' };
      var got = parse(await res.json());
      return got ? { ok: got } : { error: '查無近期資料' };
    } catch (e) {
      return { error: navigator.onLine === false ? '目前沒有網路' : '無法連線', offline: true };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function refresh(list) {
    if (busy || !list.length) return;
    busy = true; redo();
    var okCount = 0, fails = [], fx = null;
    if (list.some(isUs)) fx = await query(StockCore.fxUrl(today()), StockCore.parseFx);
    for (var i = 0; i < list.length; i++) {
      var s = list[i];
      // 美股的價格與匯率要一起成功才更新，否則兩個都保留舊值
      if (isUs(s) && !fx.ok) { fails.push(s.code + '：匯率' + fx.error); continue; }
      var r = isUs(s) ? await query(StockCore.usPriceUrl(s.code, today()), StockCore.parseUsPrice)
        : await query(StockCore.finMindUrl(s.code, today()), StockCore.parseFinMind);
      if (r.ok) {
        s.price = r.ok.price; s.priceDate = r.ok.date; s.priceAt = Date.now();
        if (r.ok.change === null) delete s.change; else s.change = r.ok.change;
        if (isUs(s)) data().fx = fx.ok;
        okCount++;
      } else {
        fails.push(s.code + '：' + r.error);
        if (r.offline) break; // 連線問題不必每檔都試
      }
    }
    try {
      if (okCount) await BK().saveStocks(true);
      BK().toast(fails.length ? (okCount ? '已更新 ' + okCount + ' 檔；' : '') + fails[0] + '，保留上次價格' : '已更新 ' + okCount + ' 檔價格');
    } catch (e) {
      BK().toast('價格已抓到但儲存失敗，請再試一次');
    } finally {
      busy = false; // 存檔失敗也要放開按鈕
      redo();
    }
  }

  /* ---------- 列表 ---------- */
  function summaryCard(s) {
    var h = BK().h, card = h('div', { class: 'card iv-card' });
    card.appendChild(h('div', { class: 'iv-sum-title', text: '整體（股票）' }));
    if (s.totalReturn !== null) {
      card.appendChild(row('總報酬', sign(s.totalReturn), cls(s.totalReturn)));
      card.appendChild(row('總報酬率', pct(s.roi), cls(s.roi)));
      card.appendChild(row('年化報酬率（XIRR）', pct(s.xirr), cls(s.xirr)));
      card.appendChild(h('div', { class: 'iv-sep' }));
    }
    if (s.missingPrice) {
      card.appendChild(row('市值與損益', '請先刷新價格'));
    } else {
      card.appendChild(row('總市值', money(s.marketValue)));
      [['tw', '今日漲跌（台股）'], ['us', '今日漲跌（美股）']].forEach(function (x) {
        var g = s.dayGain[x[0]];
        if (g !== null) card.appendChild(row(x[1], sign(g), cls(g)));
      });
    }
    card.appendChild(row('目前持有成本', money(s.cost)));
    card.appendChild(row('累計投入', money(s.boughtTotal)));
    if (!s.missingPrice) card.appendChild(row('未實現損益', sign(s.unrealized), cls(s.unrealized)));
    card.appendChild(row('已實現損益', sign(s.realized), cls(s.realized)));
    card.appendChild(row('累計股利', money(s.dividends)));
    card.appendChild(row('今年股利', money(s.dividendsThisYear)));
    if (s.errors) card.appendChild(h('p', { class: 'note iv-warn', text: s.errors + ' 檔資料有誤，未計入合計。' }));
    return card;
  }

  function stockCard(s, st, weight) {
    var h = BK().h;
    var card = h('button', { type: 'button', class: 'card iv-dep', 'aria-label': '查看股票：' + s.code });
    var head = h('div', { class: 'iv-dep-head' }, h('span', { class: 'iv-dep-name', text: s.code + (s.name ? '　' + s.name : '') }));
    if (weight !== null && weight > 0) head.appendChild(h('span', { class: 'iv-badge', text: '占比 ' + Math.round(weight * 1000) / 10 + '%' }));
    card.appendChild(head);
    if (st.error) {
      card.appendChild(h('div', { class: 'iv-dep-sub', text: '資料有誤：' + st.error }));
    } else {
      card.appendChild(h('div', { class: 'iv-dep-sub', text: '持股 ' + qty(st.shares) + ' 股・均價 ' + (st.shares ? p2(st.avgCost) : '—') +
        '・現價 ' + priceText(s, st) + (st.change !== null && s.priceDate ? '・' + s.priceDate : '') }));
      if (st.shares === 0) {
        card.appendChild(h('div', { class: 'iv-dep-sub', text: '目前沒有持股・已實現 ' + sign(st.realized) }));
      } else if (st.unrealized === null) {
        card.appendChild(h('div', { class: 'iv-dep-sub', text: '請先刷新價格' }));
      } else {
        card.appendChild(h('div', { class: 'iv-dep-sub ' + cls(st.unrealized), text: '市值 ' + money(st.marketValue) + '・未實現 ' + sign(st.unrealized) +
          (st.cost > 0 ? '（' + pct(st.unrealized / st.cost) + '）' : '') }));
      }
    }
    card.addEventListener('click', function () { go({ mode: 'stock', id: s.id }); });
    return card;
  }

  function settingsCard() {
    var h = BK().h, st = data().settings, card = h('div', { class: 'card iv-form' });
    card.appendChild(h('div', { class: 'iv-sum-title', text: '費率設定（算損益兩平價用）' }));
    var disc = textInput(st.feeDiscount, '例如：0.6');
    var fee = textInput(st.minFee, '例如：20', 'numeric');
    card.appendChild(field('手續費折數', disc, '1＝不打折，6 折填 0.6'));
    card.appendChild(field('最低手續費（元）', fee));
    card.appendChild(button('儲存費率', 'btn', async function () {
      var d = StockCore.discountOf(disc.value), f = StockCore.minFeeOf(fee.value);
      if (d === null) { BK().toast('折數請填大於 0、不超過 1 的數字'); return; }
      if (f === null) { BK().toast('最低手續費請填 0～1000'); return; }
      st.feeDiscount = d; st.minFee = f;
      await BK().saveStocks();
      BK().toast('已儲存費率');
      redo();
    }));
    return card;
  }

  function renderList(body) {
    var h = BK().h, d = data(), entries = BK().entries;
    body.appendChild(h('p', { class: 'note', text: '台股與美股（複委託、台幣扣款）。股利與賣出損益在這裡設定，會同步記進流水帳。價格要按「刷新價格」才會更新，其餘功能離線可用。' }));
    var bar = h('div', { class: 'iv-btnrow' });
    var rb = button(busy ? '刷新中…' : '刷新價格', 'btn', function () { refresh(d.stocks); });
    if (busy || !d.stocks.length) rb.disabled = true;
    bar.appendChild(rb);
    bar.appendChild(button('＋ 新增股票', 'btn primary', function () { go({ mode: 'add' }); }));
    body.appendChild(bar);
    if (!d.stocks.length) { body.appendChild(h('p', { class: 'ce-empty', text: '還沒有任何股票。' })); return; }
    var latest = 0, latestDate = '';
    d.stocks.forEach(function (s) { if (s.priceAt && s.priceAt > latest) { latest = s.priceAt; latestDate = s.priceDate || ''; } });
    body.appendChild(h('p', { class: 'note', text: latest ? '價格更新於 ' + stamp(latest) + '（資料日 ' + latestDate + '）' : '尚未刷新過價格' }));
    var sum = StockCore.summary(d, entries, today());
    body.appendChild(summaryCard(sum));
    body.appendChild(h('h3', { class: 'ce-title', text: '持股明細' }));
    d.stocks.forEach(function (s) {
      var weight = sum.weights && sum.weights[s.id] !== undefined ? sum.weights[s.id] : null;
      body.appendChild(stockCard(s, StockCore.stockStats(s, d.trades, entries, today(), d.settings, d.fx), weight));
    });
    body.appendChild(settingsCard());
  }

  /* ---------- 新增股票 ---------- */
  function renderAdd(body) {
    var h = BK().h;
    body.appendChild(button('← 返回列表', 'txt-btn', function () { go({}); }));
    body.appendChild(h('h3', { class: 'ce-title', text: '新增股票' }));
    var us = view.market === 'us';
    var seg = h('div', { class: 'seg', role: 'group', 'aria-label': '市場' });
    [['tw', '台股'], ['us', '美股']].forEach(function (x) {
      var b = h('button', { type: 'button', 'aria-pressed': String(view.market === x[0]), text: x[1] });
      b.addEventListener('click', function () { view.market = x[0]; redo(); });
      seg.appendChild(b);
    });
    var code = textInput('', us ? '例如：VT' : '例如：2330', 'text');
    code.setAttribute('maxlength', '10');
    var name = textInput('', us ? '例如：全世界股票' : '例如：台積電', 'text');
    name.setAttribute('maxlength', String(StockCore.MAX_NAME));
    var etf = etfCheck(false);
    body.appendChild(h('div', { class: 'card iv-form' },
      seg,
      field('代號', code, (us ? '美股代號。' : '台股代號。') + '會當作流水帳「收入 › 股息」底下的子類別名稱。'),
      field('名稱（選填）', name),
      us ? null : etf.el));
    body.appendChild(button('新增', 'btn primary', async function () {
      var c = StockCore.codeFor(view.market, code.value);
      if (!c) { BK().toast(us ? '請輸入正確的美股代號（1～5 個字母）' : '請輸入正確的台股代號'); return; }
      if (data().stocks.some(function (s) { return s.code === c; })) { BK().toast('這檔股票已經存在'); return; }
      var s = { id: BK().uid(), market: view.market, code: c, etf: !us && etf.box.checked, createdAt: Date.now() };
      var nm = name.value.trim().slice(0, StockCore.MAX_NAME);
      if (nm) s.name = nm;
      data().stocks.push(s);
      await BK().saveStocks();
      BK().toast('已新增 ' + c);
      go({ mode: 'stock', id: s.id });
    }));
  }

  /* ---------- 單檔內頁 ---------- */
  function statsCard(s, st, weight) {
    var h = BK().h, card = h('div', { class: 'card iv-card' });
    card.appendChild(h('div', { class: 'iv-sum-title', text: '統計' }));
    if (st.error) { card.appendChild(h('div', { class: 'iv-dep-sub', text: '資料有誤：' + st.error })); return card; }
    if (st.totalReturn !== null) {
      card.appendChild(row('總報酬', sign(st.totalReturn), cls(st.totalReturn)));
      card.appendChild(row('總報酬率', pct(st.roi), cls(st.roi)));
      card.appendChild(row('年化報酬率（XIRR）', pct(st.xirr), cls(st.xirr)));
      card.appendChild(h('div', { class: 'iv-sep' }));
    }
    card.appendChild(row('持股', qty(st.shares) + ' 股'));
    card.appendChild(row(isUs(s) ? '平均成本（台幣）' : '平均成本', st.shares ? p2(st.avgCost) : '—'));
    card.appendChild(row('持有成本', money(st.cost)));
    card.appendChild(row('累計投入', money(st.boughtTotal)));
    if (st.marketValue !== null) {
      card.appendChild(row('市值', money(st.marketValue)));
      if (st.dayGain !== null && st.shares > 0) card.appendChild(row('今日漲跌', sign(st.dayGain), cls(st.dayGain)));
      card.appendChild(row('未實現損益', sign(st.unrealized), cls(st.unrealized)));
    } else {
      card.appendChild(row('市值與損益', '請先刷新價格'));
    }
    card.appendChild(row('已實現損益', sign(st.realized), cls(st.realized)));
    card.appendChild(row('累計股利', money(st.dividends) + (st.dividendCount ? '（' + st.dividendCount + ' 筆）' : '')));
    card.appendChild(row('今年股利', money(st.dividendsThisYear)));
    if (weight !== null) card.appendChild(row('持股占比', Math.round(weight * 1000) / 10 + '%'));
    if (st.breakEven !== null) {
      card.appendChild(row('損益兩平價', p2(st.breakEven)));
      card.appendChild(h('div', { class: 'iv-hint', text: '含賣出手續費與證交稅，不含過去股利，未套用升降單位。' }));
    }
    return card;
  }

  function priceCard(s, st) {
    var h = BK().h, us = isUs(s), fx = data().fx, card = h('div', { class: 'card iv-form' });
    card.appendChild(h('div', { class: 'iv-sum-title', text: '價格' }));
    if (!st.error && st.price !== null) card.appendChild(row('現價' + (s.priceDate ? '（' + s.priceDate + '）' : ''), priceText(s, st), st.change === null ? '' : cls(st.change)));
    var price = textInput(typeof s.price === 'number' ? s.price : '', us ? '每股美元價格' : '每股價格');
    card.appendChild(field(us ? '手動輸入現價（美元）' : '手動輸入現價', price, '「刷新價格」會連網更新；也可以自己輸入。' + (s.priceAt ? '上次更新 ' + stamp(s.priceAt) : '')));
    var rate = us ? textInput(fx ? fx.rate : '', '1 美元換多少台幣') : null;
    if (rate) card.appendChild(field('美元匯率', rate, '所有美股共用' + (fx ? '・資料日 ' + fx.date : '')));
    if (!us) {
      var etf = etfCheck(s.etf);
      etf.box.addEventListener('change', async function () {
        s.etf = etf.box.checked;
        await BK().saveStocks();
        redo();
      });
      card.appendChild(etf.el);
    }
    var bar = h('div', { class: 'iv-btnrow' });
    bar.appendChild(button('儲存價格', 'btn', async function () {
      var p = BondCore.priceOf(price.value);
      if (p === null) { BK().toast('請輸入大於 0 的價格'); return; }
      if (us) {
        var r = StockCore.rateOf(rate.value);
        if (r === null) { BK().toast('請輸入大於 0 的匯率'); return; }
        if (!fx || fx.rate !== r) data().fx = { rate: r, date: today() };
      }
      if (s.price !== p) { s.price = p; s.priceDate = today(); s.priceAt = Date.now(); delete s.change; } // 手動價格沒有漲跌資料
      await BK().saveStocks(true);
      BK().toast('已儲存價格');
      redo();
    }));
    var rb = button(busy ? '刷新中…' : '刷新此檔', 'btn', function () { refresh([s]); });
    if (busy) rb.disabled = true;
    bar.appendChild(rb);
    card.appendChild(bar);
    return card;
  }

  function tradeForm(s) {
    var h = BK().h;
    var editing = view.editTrade ? data().trades.filter(function (t) { return t.id === view.editTrade; })[0] : null;
    var type = editing ? editing.type : view.type;
    var priced = type === 'buy' || type === 'sell';
    var card = h('div', { class: 'card iv-form' });
    card.appendChild(h('div', { class: 'iv-sum-title', text: editing ? '編輯交易' : '新增交易' }));
    var seg = h('div', { class: 'seg four', role: 'group', 'aria-label': '交易類型' });
    TYPES.forEach(function (x) {
      var b = h('button', { type: 'button', 'aria-pressed': String(type === x[0]), text: x[1] });
      b.addEventListener('click', function () { if (editing) return; view.type = x[0]; redo(); });
      seg.appendChild(b);
    });
    card.appendChild(seg);
    var date = h('input', { type: 'date' });
    date.value = editing ? editing.date : today();
    var us = isUs(s);
    var price = priced ? textInput(editing ? editing.price : '', us ? '每股美元成交價' : '每股成交價') : null;
    var shares = textInput(editing ? editing.shares : '', us ? '股數（可有小數）' : '股數', us ? 'decimal' : 'numeric');
    var amount = type === 'grant' ? null : textInput(editing ? editing.amount : '',
      type === 'buy' ? '實際付出的總金額' : (type === 'sell' ? '實際收到的總金額' : '沒退填 0'));
    card.appendChild(field(type === 'grant' ? '入帳日' : '日期', date));
    if (price) card.appendChild(field(us ? '成交價（美元）' : '成交價', price));
    if (type === 'grant') card.appendChild(field('增加的股數', shares, '照券商入帳數字填；股票分割請填「多出來的股數」。'));
    else if (type === 'reduce') card.appendChild(field('減少的股數', shares));
    else card.appendChild(field('股數', shares));
    if (amount) card.appendChild(field(type === 'buy' ? '實際總金額（實付' + (us ? '台幣' : '') + '）' : (type === 'sell' ? '實際總金額（實收' + (us ? '台幣' : '') + '）' : '退還金額（沒退填 0）'), amount));
    if (priced) {
      var fee = h('div', { class: 'note iv-preview' });
      var paintFee = function () {
        var p = BondCore.priceOf(price.value), n = StockCore.sharesFor(s.market, shares.value), a = BondCore.amountOf(amount.value);
        if (p === null || n === null || a === null) { fee.textContent = '填好成交價、股數、實際總金額後，這裡會顯示推算的' + (us ? '每美元台幣金額。' : '手續費。'); return; }
        if (us) { fee.textContent = '推算每 1 美元' + (type === 'buy' ? '成本' : '收回') + ' NT$' + p4(a / (n * p)) + '（含匯率與費用），請確認金額是台幣'; return; }
        var diff = Math.round((type === 'buy' ? a - n * p : n * p - a) * 100) / 100;
        fee.textContent = diff >= 0 ? '推算手續費／稅 ' + money(diff) : '實際金額' + (type === 'buy' ? '低於' : '高於') + '成交金額 ' + money(-diff) + '，請確認是否填錯';
      };
      [price, shares, amount].forEach(function (el) { el.addEventListener('input', paintFee); });
      paintFee();
      card.appendChild(fee);
    }
    var bar = h('div', { class: 'iv-btnrow' });
    bar.appendChild(button(editing ? '儲存修改' : '新增交易', 'btn primary', async function () {
      if (!InvestCore.parseYmd(date.value)) { BK().toast('請選擇日期'); return; }
      if (date.value > today()) { BK().toast('日期不可晚於今天'); return; }
      var n = StockCore.sharesFor(s.market, shares.value);
      if (n === null) { BK().toast(us ? '股數請輸入大於 0 的數字' : '股數請輸入正整數'); return; }
      var next = { id: editing ? editing.id : BK().uid(), stockId: s.id, date: date.value, type: type, shares: n, createdAt: editing ? editing.createdAt : Date.now() };
      if (priced) {
        next.price = BondCore.priceOf(price.value); next.amount = BondCore.amountOf(amount.value);
        if (next.price === null) { BK().toast('請輸入大於 0 的成交價'); return; }
        if (next.amount === null) { BK().toast('請輸入大於 0 的實際總金額'); return; }
      } else if (type === 'reduce') {
        next.amount = StockCore.refundOf(amount.value);
        if (next.amount === null) { BK().toast('請輸入退還金額（沒退填 0）'); return; }
      }
      var d = data();
      var list = d.trades.filter(function (t) { return !editing || t.id !== editing.id; }).concat([next]);
      var chk = StockCore.validate(list, s.id);
      if (!chk.ok) { BK().toast(chk.error); return; }
      d.trades = list;
      await BK().saveStocks();
      BK().toast(editing ? '已儲存修改' : '已新增交易');
      go({ mode: 'stock', id: s.id });
    }));
    if (editing) bar.appendChild(button('取消', 'btn', function () { go({ mode: 'stock', id: s.id }); }));
    card.appendChild(bar);
    return card;
  }

  function tradeList(s) {
    var h = BK().h;
    var mine = StockCore.sortTrades(StockCore.stockTrades(data().trades, s.id)).reverse();
    var wrap = h('div', { class: 'iv-list' });
    if (!mine.length) { wrap.appendChild(h('p', { class: 'ce-empty', text: '還沒有交易記錄。' })); return wrap; }
    mine.forEach(function (t) {
      var line = h('div', { class: 'card iv-dep' });
      line.appendChild(h('div', { class: 'iv-dep-head' },
        h('span', { class: 'iv-dep-name', text: t.date + '　' + typeName(t.type) }),
        h('span', { class: 'iv-dep-sub', text: t.type === 'grant' ? '' : (t.type === 'reduce' ? '退還 ' : '') + money(t.amount) })));
      line.appendChild(h('div', { class: 'iv-dep-sub', text: t.type === 'grant' ? '增加 ' + qty(t.shares) + ' 股'
        : (t.type === 'reduce' ? '減少 ' + qty(t.shares) + ' 股' : qty(t.shares) + ' 股 @ ' + (isUs(s) ? 'US$' : '') + p4(t.price)) }));
      var bar = h('div', { class: 'iv-btnrow' });
      bar.appendChild(button('編輯', 'ce-btn', function () { go({ mode: 'stock', id: s.id, editTrade: t.id }); }));
      bar.appendChild(button('刪除', 'ce-btn danger', async function () {
        if (!confirm('刪除這筆' + typeName(t.type) + '記錄（' + t.date + '，' + qty(t.shares) + ' 股）？')) return;
        var d = data();
        var list = d.trades.filter(function (x) { return x.id !== t.id; });
        var chk = StockCore.validate(list, s.id);
        if (!chk.ok) { BK().toast('不能刪除：刪掉後' + chk.error); return; }
        d.trades = list;
        await BK().saveStocks();
        BK().toast('已刪除');
        redo();
      }));
      line.appendChild(bar);
      wrap.appendChild(line);
    });
    return wrap;
  }

  function dividendCard(s) {
    var h = BK().h, card = h('div', { class: 'card iv-form' });
    card.appendChild(h('div', { class: 'iv-sum-title', text: '登記股利' }));
    var date = h('input', { type: 'date' });
    date.value = today();
    var amount = textInput('', isUs(s) ? '實收台幣淨額（已扣預扣稅）' : '實際入帳的現金股利');
    card.appendChild(field('入帳日', date));
    card.appendChild(field('股利金額', amount, '登記後會同時在流水帳記一筆收入（股息 › ' + s.code + '）。股票股利請用上面的「配股」。'));
    card.appendChild(button('登記股利', 'btn', async function () {
      var a = BondCore.amountOf(amount.value);
      if (a === null) { BK().toast('請輸入大於 0 的股利金額'); return; }
      if (!InvestCore.parseYmd(date.value)) { BK().toast('請選擇入帳日'); return; }
      await BK().addEntry({ date: date.value, amount: a, category: StockCore.DIV_CATEGORY, sub: s.code, note: '股票現金股利' });
      BK().toast('已登記股利 ' + money(a));
      redo();
    }));
    return card;
  }

  async function deleteStock(s) {
    var entries = BK().entries, divs = StockCore.dividendEntries(s, entries);
    var total = StockCore.dividendsOf(s, entries, today()).total;
    var count = StockCore.stockTrades(data().trades, s.id).length;
    var msg = '刪除 ' + s.code + '？會一併刪除它的 ' + count + ' 筆交易記錄與自動產生的價差帳目，且不再計入報酬率與 XIRR。';
    if (divs.length) msg += '\n\n流水帳中已記的 ' + divs.length + ' 筆股利（共 ' + money(total) + '）會保留。';
    if (!confirm(msg)) return;
    var alsoEntries = false;
    if (divs.length) alsoEntries = confirm('要同時刪除這 ' + divs.length + ' 筆股利帳目嗎？\n\n按「確定」＝一併刪除（可在流水帳逐筆復原）\n按「取消」＝保留成一般收入');
    var ids = alsoEntries ? divs.map(function (e) { return e.id; }) : [];
    var d = data();
    d.stocks = d.stocks.filter(function (x) { return x.id !== s.id; });
    d.trades = d.trades.filter(function (x) { return x.stockId !== s.id; });
    window.Categories.removeSub(BK().catData(), 'income', StockCore.DIV_CATEGORY, s.code);
    await BK().saveStocks();
    if (ids.length) await BK().removeEntries(ids);
    BK().toast('已刪除 ' + s.code);
    go({});
  }

  function renderStock(body) {
    var h = BK().h, d = data(), s = StockCore.stockById(d, view.id);
    if (!s) { go({}); return; }
    var st = StockCore.stockStats(s, d.trades, BK().entries, today(), d.settings, d.fx);
    var sum = StockCore.summary(d, BK().entries, today());
    var weight = sum.weights && sum.weights[s.id] > 0 ? sum.weights[s.id] : null;
    body.appendChild(button('← 返回列表', 'txt-btn', function () { go({}); }));
    body.appendChild(h('h3', { class: 'ce-title', text: s.code + (s.name ? '　' + s.name : '') }));
    body.appendChild(statsCard(s, st, weight));
    body.appendChild(priceCard(s, st));
    body.appendChild(tradeForm(s));
    body.appendChild(dividendCard(s));
    body.appendChild(h('h3', { class: 'ce-title', text: '交易記錄' }));
    body.appendChild(tradeList(s));
    body.appendChild(h('h3', { class: 'ce-title', text: '股利記錄' }));
    body.appendChild(Invest.payoutList(StockCore.dividendEntries(s, BK().entries), '股利', redo));
    body.appendChild(button('刪除這檔股票', 'btn danger', function () { deleteStock(s); }));
  }

  /* ---------- 對外 ---------- */
  function render(body, rerender) {
    redo = rerender;
    if (view.mode === 'add') renderAdd(body);
    else if (view.mode === 'stock') renderStock(body);
    else renderList(body);
  }
  function reset() { view = fresh(); }

  return { render: render, reset: reset };
})();
