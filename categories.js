/* 類別資料規則（不碰 DOM，可用 node 測試）。
 * Data = { expense: Cat[], income: Cat[] }，Cat = { name, icon, subs: string[] } */
(function (root) {
  'use strict';

  var DEFAULT_ICON = '🏷️';
  var MAX_CAT = 12;
  var MAX_SUB = 20;
  var TYPES = ['expense', 'income'];

  var DEFAULT_LIST = {
    expense: [['餐費', '🍜'], ['購物', '🛍️'], ['交通', '🚌'], ['日用品', '🧴'], ['娛樂', '🎮'], ['醫療', '💊'], ['居住', '🏠'],
      ['禮物', '🎁'], ['稅', '🧾'], ['孝養金', '🧧'], ['旅遊', '✈️'], ['數位', '📱'], ['借錢', '🤝'], ['股票', '💹', ['價差']],
      ['債券', '📜', ['價差']], ['外幣', '💱'], ['保險', '🛡️'], ['其他', '📦']],
    income: [['薪水', '💼'], ['股息', '📈'], ['獎金', '🎁'], ['股票', '💹', ['價差']], ['債券', '📜', ['價差']], ['外幣', '💱'], ['定存利息', '🏦'], ['其他', '💰']]
  };

  function defaults() {
    var d = {};
    TYPES.forEach(function (t) {
      d[t] = DEFAULT_LIST[t].map(function (c) { return { name: c[0], icon: c[1], subs: (c[2] || []).slice() }; });
    });
    return d;
  }

  function cleanSubs(raw) {
    var out = [];
    if (!Array.isArray(raw)) return out;
    raw.forEach(function (s) {
      if (typeof s !== 'string') return;
      s = s.trim();
      if (s && s.length <= MAX_SUB && out.indexOf(s) < 0) out.push(s);
    });
    return out;
  }

  // emptyMissing：缺項時回傳空清單（還原備份用，避免把使用者刪掉的預設類別補回來）；預設則補內建類別（啟動用）
  function normalize(raw, emptyMissing) {
    var def = emptyMissing ? { expense: [], income: [] } : defaults();
    var out = {};
    TYPES.forEach(function (t) {
      var src = raw && typeof raw === 'object' ? raw[t] : null;
      if (!Array.isArray(src)) { out[t] = def[t]; return; }
      var seen = Object.create(null); // 不用 {}：'constructor' 等名稱會被誤判為重複
      out[t] = [];
      src.forEach(function (c) {
        if (!c || typeof c.name !== 'string') return;
        var name = c.name.trim();
        if (!name || name.length > MAX_CAT || seen[name]) return;
        seen[name] = true;
        var icon = typeof c.icon === 'string' && c.icon.trim() ? c.icon.trim() : DEFAULT_ICON;
        out[t].push({ name: name, icon: icon, subs: cleanSubs(c.subs) });
      });
    });
    return out;
  }

  function find(data, type, name) {
    var list = data[type] || [];
    for (var i = 0; i < list.length; i++) if (list[i].name === name) return list[i];
    return null;
  }

  function checkName(raw, max) {
    var name = String(raw == null ? '' : raw).trim();
    if (!name) return { error: '名稱不可空白' };
    if (name.length > max) return { error: '名稱太長（最多 ' + max + ' 字）' };
    return { name: name };
  }
  function fail(error) { return { ok: false, error: error }; }

  function add(data, type, name, icon) {
    var c = checkName(name, MAX_CAT);
    if (c.error) return fail(c.error);
    if (find(data, type, c.name)) return fail('名稱已存在');
    data[type].push({ name: c.name, icon: String(icon || '').trim() || DEFAULT_ICON, subs: [] });
    return { ok: true };
  }

  function remove(data, type, name) {
    var list = data[type] || [];
    for (var i = 0; i < list.length; i++) if (list[i].name === name) { list.splice(i, 1); return true; }
    return false;
  }

  function rename(data, entries, type, oldName, newName) {
    var cat = find(data, type, oldName);
    if (!cat) return fail('找不到類別');
    var c = checkName(newName, MAX_CAT);
    if (c.error) return fail(c.error);
    if (c.name === oldName) return { ok: true, changed: 0 };
    if (find(data, type, c.name)) return fail('名稱已存在');
    cat.name = c.name;
    var changed = 0;
    entries.forEach(function (e) {
      if (e.type === type && e.category === oldName) { e.category = c.name; changed++; }
    });
    return { ok: true, changed: changed };
  }

  function addSub(data, type, catName, name) {
    var cat = find(data, type, catName);
    if (!cat) return fail('找不到類別');
    var c = checkName(name, MAX_SUB);
    if (c.error) return fail(c.error);
    if (cat.subs.indexOf(c.name) >= 0) return fail('名稱已存在');
    cat.subs.push(c.name);
    return { ok: true };
  }

  function removeSub(data, type, catName, sub) {
    var cat = find(data, type, catName);
    if (!cat) return false;
    var i = cat.subs.indexOf(sub);
    if (i < 0) return false;
    cat.subs.splice(i, 1);
    return true;
  }

  function renameSub(data, entries, type, catName, oldSub, newSub) {
    var cat = find(data, type, catName);
    if (!cat || cat.subs.indexOf(oldSub) < 0) return fail('找不到類別');
    var c = checkName(newSub, MAX_SUB);
    if (c.error) return fail(c.error);
    if (c.name === oldSub) return { ok: true, changed: 0 };
    if (cat.subs.indexOf(c.name) >= 0) return fail('名稱已存在');
    cat.subs[cat.subs.indexOf(oldSub)] = c.name;
    var changed = 0;
    entries.forEach(function (e) {
      if (e.type === type && e.category === catName && e.sub === oldSub) { e.sub = c.name; changed++; }
    });
    return { ok: true, changed: changed };
  }

  function merge(data, incoming) {
    TYPES.forEach(function (t) {
      (incoming[t] || []).forEach(function (ic) {
        var cat = find(data, t, ic.name);
        if (!cat) { cat = { name: ic.name, icon: ic.icon, subs: [] }; data[t].push(cat); }
        (ic.subs || []).forEach(function (s) { if (cat.subs.indexOf(s) < 0) cat.subs.push(s); });
      });
    });
  }

  function ensureUsed(data, entries) {
    entries.forEach(function (e) {
      if (TYPES.indexOf(e.type) < 0 || !e.category) return;
      var cat = find(data, e.type, e.category);
      if (!cat) { cat = { name: e.category, icon: DEFAULT_ICON, subs: [] }; data[e.type].push(cat); }
      if (e.sub && cat.subs.indexOf(e.sub) < 0) cat.subs.push(e.sub);
    });
  }

  function withUsed(data, entries) {
    var copy = {};
    TYPES.forEach(function (t) {
      copy[t] = data[t].map(function (c) { return { name: c.name, icon: c.icon, subs: c.subs.slice() }; });
    });
    ensureUsed(copy, entries);
    return copy;
  }

  // 舊清單升級到目前的投資區設計（只做一次）：收支的「股票」「債券」都要有子類別「價差」（缺類別就補上）；
  // 舊的支出「股票價差」「債券價差」併進去，帳目、子類別、預算一起搬。直接改傳入的物件，回傳是否有變動
  // moveOnly：只搬舊資料、不補預設（還原舊備份用）
  function upgradeInvest(data, entries, budgetCats, moveOnly) {
    var changed = false;
    [['股票', '💹'], ['債券', '📜']].forEach(function (x) {
      var name = x[0], old = name + '價差';
      var hasOld = !!find(data, 'expense', old) || entries.some(function (e) { return e.type === 'expense' && e.category === old; });
      (moveOnly ? (hasOld ? ['expense'] : []) : TYPES).forEach(function (t) {
        if (add(data, t, name, x[1]).ok) changed = true;
        if (addSub(data, t, name, '價差').ok) changed = true;
      });
      entries.forEach(function (e) {
        if (e.type !== 'expense' || e.category !== old) return;
        e.category = name;
        if (!e.sub) e.sub = '價差';
        addSub(data, 'expense', name, e.sub);
        changed = true;
      });
      var cat = find(data, 'expense', old);
      if (cat) {
        cat.subs.forEach(function (s) { addSub(data, 'expense', name, s); });
        remove(data, 'expense', old);
        changed = true;
      }
      if (budgetCats && Object.prototype.hasOwnProperty.call(budgetCats, old)) {
        budgetCats[name] = (budgetCats[name] || 0) + budgetCats[old];
        delete budgetCats[old];
        changed = true;
      }
    });
    return changed;
  }

  // 只能從投資區設定的類別
  var INVEST = { expense: ['股票', '債券'], income: ['股票', '債券', '股息', '定存利息'] };
  function isInvestCategory(type, name) { return (INVEST[type] || []).indexOf(name) >= 0; }
  // 屬於現有投資項目的帳目（在流水帳唯讀）。links = {deposits:[label], bonds:[代號], stocks:[代號]}
  function isLinkedEntry(e, links) {
    if (e.tradeId || e.stockTradeId) return true;
    if (e.type !== 'income' || !e.sub) return false;
    var list = e.category === '定存利息' ? links.deposits : (e.category === '債券' ? links.bonds : (e.category === '股息' ? links.stocks : null));
    return !!list && list.indexOf(e.sub) >= 0;
  }

  // 備份內容在合併前先升級，本機已升級的資料才不會被舊類別帶回、預算也不會重複相加
  function upgradeBackup(parsed) { return upgradeInvest(parsed.categories, parsed.entries, parsed.budgets.cats, true); }

  var api = {
    upgradeBackup: upgradeBackup,
    isInvestCategory: isInvestCategory, isLinkedEntry: isLinkedEntry,
    defaults: defaults, normalize: normalize, add: add, remove: remove, rename: rename,
    addSub: addSub, removeSub: removeSub, renameSub: renameSub,
    merge: merge, ensureUsed: ensureUsed, withUsed: withUsed, upgradeInvest: upgradeInvest
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Categories = api;
})(typeof window !== 'undefined' ? window : this);
