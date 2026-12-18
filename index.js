// 插件秒更 · SillyTavern / TauriTavern 前端扩展
// 不用退出酒馆：一键检查、更新第三方插件，更新完原地刷新几秒，自动回到刚才的聊天。
(() => {
    /* ================= 热更新：记下每个插件留下的东西，换新代码前清掉 =================
       靠调用栈认出是哪个插件：/scripts/extensions/third-party/<文件夹>/…
       只记：插入页面的元素、window/document/body 上的监听、定时器、MutationObserver、酒馆事件、jQuery 的 document 监听 */
    const TP = /\/scripts\/extensions\/third-party\/([^/?#\s)]+)\//;
    const frames = () => { const L = Error.stackTraceLimit; try { Error.stackTraceLimit = 40; return String(new Error().stack || '').split('\n'); } catch (e) { return []; } finally { Error.stackTraceLimit = L; } };
    const SELF = (() => { for (const f of frames()) { const m = f.match(TP); if (m) return m[1]; } return 'st-quick-update'; })();
    // 第一层不是 jQuery/酒馆库的调用者是谁；不是插件就返回空（酒馆自己干的事不算到插件头上）
    function owner() {
        for (const f of frames().slice(2)) {
            if (/at (Error|owner|frames)\b/.test(f)) continue;
            const m = f.match(TP);
            if (m) { if (m[1] === SELF) continue; return m[1]; }
            if (/jquery|\/lib\.js|\/lib\/|<anonymous>/i.test(f) || !/https?:|\//.test(f)) continue;
            return '';
        }
        return '';
    }
    const reg = new Map();
    const R = d => { let r = reg.get(d); if (!r) reg.set(d, r = { dom: [], lis: [], tim: new Set(), obs: [], ev: [], jq: [] }); return r; };
    let hot = null; // 正在热加载的插件：记它新注册的酒馆事件，加载完补触发一次
    const safe = f => { try { f(); } catch (e) { } };
    safe(() => {
        const W = window, D = document;
        const keep = (node, d) => { if (!d || !node) return; const r = R(d); if (node.nodeType === 11) node.childNodes.forEach(n => r.dom.push(new WeakRef(n))); else r.dom.push(new WeakRef(node)); };
        const chatEl = () => D.getElementById('chat');
        // 只记插进「页面上」且不在聊天区里的东西：酒馆渲染消息时不去算调用栈，手机上不卡
        const worth = el => { try { if (!el || !el.isConnected) return false; const c = chatEl(); return !(c && (el === c || c.contains(el))); } catch (e) { return false; } };
        const wrapIns = (proto, name, pick, host) => { const o = proto[name]; if (typeof o !== 'function') return; proto[name] = function (...a) { try { const h = host ? host(this) : this; if (worth(h)) { const d = owner(); if (d) pick(a).forEach(n => keep(n, d)); } } catch (e) { } return o.apply(this, a); }; };
        wrapIns(Node.prototype, 'appendChild', a => [a[0]]);
        wrapIns(Node.prototype, 'insertBefore', a => [a[0]]);
        ['append', 'prepend'].forEach(n => wrapIns(Element.prototype, n, a => a.filter(x => x && typeof x === 'object')));
        ['before', 'after'].forEach(n => wrapIns(Element.prototype, n, a => a.filter(x => x && typeof x === 'object'), el => el.parentElement));
        wrapIns(Element.prototype, 'insertAdjacentElement', a => [a[1]], el => el.parentElement || el);
        const oAdd = EventTarget.prototype.addEventListener;
        EventTarget.prototype.addEventListener = function (t, f, o) { try { if (this === W || this === D || this === D.body || this === D.documentElement) { const d = owner(); if (d) R(d).lis.push([this, t, f, o]); } } catch (e) { } return oAdd.call(this, t, f, o); };
        const oSI = W.setInterval;
        W.setInterval = function (...a) { const id = oSI.apply(W, a); try { const d = owner(); if (d) R(d).tim.add(id); } catch (e) { } return id; };
        const oObs = MutationObserver.prototype.observe;
        MutationObserver.prototype.observe = function (...a) { try { const d = owner(); if (d) R(d).obs.push(this); } catch (e) { } return oObs.apply(this, a); };
    });
    function patchEvents() {
        safe(() => {
            const es = SillyTavern.getContext().eventSource; if (!es || es.__qu) return; es.__qu = true;
            ['on', 'once', 'makeFirst', 'makeLast'].forEach(k => { const o = es[k]; if (typeof o !== 'function') return; es[k] = function (t, f, ...x) { try { const d = owner(); if (d) { R(d).ev.push([t, f]); if (hot && hot.dir === d) hot.ev.push([t, f]); } } catch (e) { } return o.call(this, t, f, ...x); }; });
        });
        safe(() => {
            const $ = window.jQuery; if (!$ || $.fn.__qu) return; $.fn.__qu = true;
            const o = $.fn.on;
            $.fn.on = function (...a) { try { const els = this.toArray(); if (els.some(e => e === window || e === document || e === document.body)) { const d = owner(); if (d) R(d).jq.push([this, a]); } } catch (e) { } return o.apply(this, a); };
        });
    }
    patchEvents();
    function cleanup(d) {
        const r = reg.get(d); if (!r) return false;
        const es = (() => { try { return SillyTavern.getContext().eventSource; } catch (e) { return null; } })();
        r.ev.forEach(([t, f]) => safe(() => es.removeListener(t, f)));
        r.lis.forEach(([el, t, f, o]) => safe(() => el.removeEventListener(t, f, o)));
        r.tim.forEach(id => safe(() => clearInterval(id)));
        r.obs.forEach(o => safe(() => o.disconnect()));
        r.jq.forEach(([$el, a]) => safe(() => { const h = a.filter(x => typeof x === 'function').pop(); if (typeof a[0] === 'string') { if (typeof a[1] === 'string') $el.off(a[0], a[1], h); else $el.off(a[0], h); } else $el.off(a[0]); }));
        r.dom.forEach(w => safe(() => { const n = w.deref(); if (n && n.isConnected) n.remove(); }));
        reg.delete(d);
        return true;
    }
    // 认不出来时（插件比秒更先加载）：按名字删掉它在扩展面板和魔法棒里的入口
    function removeByName(title) {
        if (!title) return;
        document.querySelectorAll('#extensions_settings .inline-drawer, #extensions_settings2 .inline-drawer').forEach(dr => {
            const h = dr.querySelector('.inline-drawer-header'); if (!h || h.textContent.trim() !== title) return;
            let top = dr; while (top.parentElement && !/^extensions_settings2?$/.test(top.parentElement.id)) top = top.parentElement;
            top.remove();
        });
        document.querySelectorAll('#extensionsMenu > *').forEach(x => { if (x.textContent.trim() === title) x.remove(); });
    }
    async function hotLoad(it, oldTitle) {
        const base = `/scripts/extensions/${it.name}/`;
        const m = await (await fetch(base + `manifest.json?t=${Date.now()}`)).json();
        const js = m.js ? base + m.js : '';
        if (js) {
            const src = await (await fetch(js + `?t=${Date.now()}`)).text();
            if (/(from\s*|import\s*\(\s*|import\s+)['"](\.\/|(\.\.\/){1,2}(?!\.\.\/))/.test(src)) return false; // 多文件插件：换不干净，要刷新
        }
        if (!cleanup(it.dir)) removeByName(oldTitle);
        const v = Date.now();
        document.querySelectorAll('link[rel="stylesheet"]').forEach(l => { const h = l.getAttribute('href') || ''; if (h.includes(`third-party/${it.dir}/`)) l.setAttribute('href', h.split('?')[0] + '?v=' + v); });
        if (m.css && ![...document.querySelectorAll('link[rel="stylesheet"]')].some(l => (l.getAttribute('href') || '').includes(`third-party/${it.dir}/`))) {
            const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = base + m.css + '?v=' + v; document.head.appendChild(l);
        }
        if (js) {
            hot = { dir: it.dir, ev: [] };
            try { await import(js + '?v=' + v); } finally { await new Promise(r => setTimeout(r, 400)); }
            const h = hot; hot = null;
            const c = SillyTavern.getContext(), E = c.eventTypes || {};
            // 酒馆早就启动完了，新代码等的「启动完成」「换聊天」补发给它一次
            for (const [t, f] of h.ev) {
                if (t === E.APP_READY || t === 'app_ready' || t === E.SETTINGS_LOADED || t === E.EXTENSION_SETTINGS_LOADED) safe(() => f());
                else if (t === E.CHAT_CHANGED || t === 'chat_id_changed') safe(() => f(c.getCurrentChatId?.()));
            }
        }
        return true;
    }

    const MODULE = 'quickUpdate';
    const BACK = 'qu-back';
    const ctx = () => { try { return SillyTavern.getContext(); } catch (e) { return {}; } };
    const S = () => { const all = ctx().extensionSettings || {}; if (!all[MODULE] || typeof all[MODULE] !== 'object') all[MODULE] = { auto: true }; return all[MODULE]; };
    const save = () => { try { ctx().saveSettingsDebounced(); } catch (e) { } };
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    const headers = () => { try { return ctx().getRequestHeaders?.() || { 'Content-Type': 'application/json' }; } catch (e) { return { 'Content-Type': 'application/json' }; } };
    const post = (url, body) => fetch(url, { method: 'POST', headers: headers(), body: JSON.stringify(body) });
    function toast(msg, kind = 'info') { try { window.toastr?.[kind]?.(msg, '', { timeOut: 2200, preventDuplicates: true }); } catch (e) { } }

    /* ---------- 插件列表 ---------- */
    let list = []; // { name, dir, global, title, ver, state: 'wait'|'new'|'ok'|'up'|'err'|'busy', hash }
    async function discover() {
        const r = await fetch('/api/extensions/discover', { headers: headers() });
        if (!r.ok) throw new Error('读不到插件列表');
        const all = await r.json();
        const out = [];
        for (const x of all) {
            if (x.type === 'system' || !String(x.name).startsWith('third-party/')) continue;
            const dir = x.name.slice('third-party/'.length);
            let title = dir, ver = '';
            try { const m = await (await fetch(`/scripts/extensions/${x.name}/manifest.json?t=${Date.now()}`)).json(); title = m.display_name || dir; ver = m.version || ''; } catch (e) { }
            out.push({ name: x.name, dir, global: x.type === 'global', title, ver, state: 'wait' });
        }
        out.sort((a, b) => a.title.localeCompare(b.title, 'zh'));
        return out;
    }
    async function check(it) {
        it.state = 'busy'; draw();
        try {
            let r = await post('/api/extensions/version', { extensionName: it.dir, global: it.global });
            if (!r.ok) { await new Promise(k => setTimeout(k, 1500)); r = await post('/api/extensions/version', { extensionName: it.dir, global: it.global }); } // GitHub 偶尔握手失败，隔一下再试一次
            if (!r.ok) throw 0;
            const d = await r.json();
            it.hash = String(d.currentCommitHash || '').slice(0, 7);
            it.state = d.remoteUrl ? (d.isUpToDate ? 'ok' : 'new') : 'local';
        } catch (e) { it.state = 'err'; }
        draw();
    }
    async function checkAll() {
        try { list = await discover(); } catch (e) { toast('读不到插件列表', 'error'); return; }
        draw();
        // 一次查 3 个，快一点
        const q = list.slice(); const run = async () => { while (q.length) await check(q.shift()); };
        await run(); // 一个一个查，太多同时连 GitHub 容易握手失败
        badge();
    }
    async function update(it) {
        it.state = 'busy'; draw();
        try {
            const r = await post('/api/extensions/update', { extensionName: it.dir, global: it.global });
            if (!r.ok) throw 0;
            const d = await r.json();
            it.hash = d.shortCommitHash || it.hash;
            const oldTitle = it.title;
            try { const m = await (await fetch(`/scripts/extensions/${it.name}/manifest.json?t=${Date.now()}`)).json(); it.ver = m.version || it.ver; it.title = m.display_name || it.title; } catch (e) { }
            let ok = false;
            if (it.dir !== SELF) { try { ok = await hotLoad(it, oldTitle); } catch (e) { console.warn('[插件秒更] 热更新失败', it.dir, e); ok = false; } }
            it.state = ok ? 'up' : 'need';
        } catch (e) { it.state = 'err'; }
        draw(); badge();
        if (it.state === 'up') toast(`「${it.title}」已更新，已经生效`, 'success');
        return it.state === 'up';
    }
    async function updateAll() {
        const todo = list.filter(x => x.state === 'new');
        if (!todo.length) { toast('都是最新的'); return; }
        for (const it of todo) await update(it);
    }

    /* ---------- 原地刷新，回到刚才的聊天 ---------- */
    function remember() {
        const c = ctx(); const back = {};
        try {
            if (c.groupId) { back.group = String(c.groupId); back.chat = c.getCurrentChatId?.() || ''; }
            else if (c.characterId !== undefined && c.characterId !== null && c.characterId !== '') { back.avatar = c.characters?.[c.characterId]?.avatar || ''; back.chat = c.getCurrentChatId?.() || ''; }
        } catch (e) { }
        back.t = Date.now();
        localStorage.setItem(BACK, JSON.stringify(back));
    }
    let reloadTimer = 0;
    function reloadSoon() {
        if (reloadTimer) return;
        const bar = root?.querySelector('.qu-foot');
        let n = 2;
        const tick = () => { if (bar) bar.innerHTML = `<button type="button" class="qu-main" data-act="reload">${n > 0 ? `${n} 秒后刷新生效…点这里马上刷新` : '刷新中…'}</button>`; };
        tick();
        reloadTimer = setInterval(() => { n--; tick(); if (n <= 0) { clearInterval(reloadTimer); reload(); } }, 1000);
    }
    function reload() { remember(); location.reload(); }
    async function goBack() {
        let b = null; try { b = JSON.parse(localStorage.getItem(BACK) || 'null'); } catch (e) { }
        localStorage.removeItem(BACK);
        if (!b || Date.now() - (b.t || 0) > 120000) return;
        const c = ctx();
        try {
            if (b.group && c.openGroupChat) { await c.openGroupChat(b.group, b.chat || undefined); }
            else if (b.avatar) {
                const i = (c.characters || []).findIndex(x => x.avatar === b.avatar);
                if (i >= 0) {
                    await c.selectCharacterById?.(i);
                    if (b.chat && c.getCurrentChatId?.() !== b.chat) await c.openCharacterChat?.(b.chat);
                }
            }
            toast('插件已更新，回到刚才的聊天', 'success');
        } catch (e) { console.warn('[插件秒更] 回到聊天失败', e); }
    }

    /* ---------- 页面 ---------- */
    let root = null;
    const STATE = { wait: '等待', busy: '…', ok: '最新', new: '有更新', up: '已生效', need: '刷新后生效', err: '出错', local: '本地' };
    function open() {
        try { const m = document.getElementById('extensionsMenu'); if (m) m.style.display = 'none'; } catch (e) { }
        if (root) return;
        root = document.createElement('div'); root.id = 'qu_root';
        root.innerHTML = `<div class="qu-mask"></div><div class="qu-sheet"><div class="qu-grab"></div>
<div class="qu-hd"><div class="qu-name">插件更新</div><div class="qu-n"></div><button type="button" class="qu-x" data-act="close" aria-label="关闭"><svg viewBox="0 0 24 24" width="18" height="18"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg></button></div>
<div class="qu-list"></div>
<div class="qu-foot"></div></div>`;
        document.body.appendChild(root);
        void root.offsetHeight; root.classList.add('in');
        root.addEventListener('click', e => {
            if (e.target.classList.contains('qu-mask')) return close();
            const b = e.target.closest('[data-act]'); if (!b) return;
            const a = b.dataset.act;
            if (a === 'close') close();
            else if (a === 'check') checkAll();
            else if (a === 'all') updateAll();
            else if (a === 'reload') { clearInterval(reloadTimer); reload(); }
            else if (a === 'one') { const it = list[Number(b.dataset.i)]; if (it) update(it); }
        });
        draw();
        if (!list.length || list.every(x => x.state === 'wait')) checkAll();
    }
    function close() { if (!root) return; const r = root; root = null; r.classList.remove('in'); setTimeout(() => r.remove(), 200); }
    function draw() {
        if (!root) return;
        const nNew = list.filter(x => x.state === 'new').length;
        root.querySelector('.qu-n').textContent = list.length ? (nNew ? `${nNew} 个可更新` : `${list.length} 个插件`) : '';
        root.querySelector('.qu-list').innerHTML = list.length ? list.map((it, i) => `<div class="qu-row s-${it.state}">
  <div class="qu-t"><div class="qu-ti">${esc(it.title)}</div><div class="qu-sub">${esc([it.ver && 'v' + it.ver, it.hash].filter(Boolean).join(' · ') || it.dir)}</div></div>
  ${it.state === 'new' || it.state === 'err' ? `<button type="button" class="qu-b ${it.state === 'err' ? 'ghost' : ''}" data-act="one" data-i="${i}">${it.state === 'err' ? '重试更新' : '更新'}</button>` : `<span class="qu-s">${STATE[it.state] || ''}</span>`}
</div>`).join('') : '<div class="qu-empty">正在读取插件…</div>';
        if (!reloadTimer) {
            const need = list.some(x => x.state === 'need');
            root.querySelector('.qu-foot').innerHTML = need && !nNew
                ? '<button type="button" class="qu-sec" data-act="check">重新检查</button><button type="button" class="qu-main" data-act="reload">有的要刷新才生效（回到当前聊天）</button>'
                : `<button type="button" class="qu-sec" data-act="check">重新检查</button><button type="button" class="qu-main" data-act="all" ${nNew ? '' : 'disabled'}>${nNew ? `全部更新（${nNew}）` : '都是最新的'}</button>`;
        }
    }
    function badge() {
        const n = list.filter(x => x.state === 'new').length;
        const w = document.getElementById('qu-wand'); if (w) { const s = w.querySelector('.qu-dot'); if (s) s.textContent = n ? String(n) : ''; }
    }

    /* ---------- 入口 ---------- */
    function wand() {
        if (document.getElementById('qu-wand')) return;
        const m = document.getElementById('extensionsMenu'); if (!m) return;
        const it = document.createElement('div'); it.id = 'qu-wand'; it.className = 'list-group-item flex-container flexGap5 interactable'; it.tabIndex = 0;
        it.innerHTML = '<div class="fa-fw fa-solid fa-rotate extensionsMenuExtensionButton"></div><span>插件更新</span><span class="qu-dot"></span>';
        it.addEventListener('click', open); m.appendChild(it);
    }
    function panel() {
        if (document.getElementById('qu-settings')) return;
        const host = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings'); if (!host) return;
        const el = document.createElement('div'); el.id = 'qu-settings';
        el.innerHTML = `<div class="inline-drawer"><div class="inline-drawer-toggle inline-drawer-header"><b>插件秒更</b><div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div></div>
<div class="inline-drawer-content"><div class="flex-container"><div class="menu_button" id="qu-open">打开插件更新</div></div>
<label class="checkbox_label"><input type="checkbox" id="qu-auto"><span>打开酒馆时自动检查，有更新在魔法棒里显示数字</span></label>
<small>更新完直接在酒馆里换上新代码，不用退出、不用刷新。</small></div></div>`;
        host.appendChild(el);
        el.querySelector('#qu-open').addEventListener('click', open);
        const cb = el.querySelector('#qu-auto'); cb.checked = S().auto !== false;
        cb.addEventListener('change', () => { S().auto = cb.checked; save(); });
    }

    function init() {
        S();
        const ui = () => { wand(); panel(); };
        ui();
        let n = 0; const t = setInterval(() => { ui(); if ((document.getElementById('qu-wand') && document.getElementById('qu-settings')) || ++n > 30) clearInterval(t); }, 1000);
        let didReady = false;
        const ready = () => { if (didReady) return; didReady = true; patchEvents(); goBack(); if (S().auto !== false) setTimeout(() => { discover().then(l => { list = l; const q = list.slice(); const run = async () => { while (q.length) await check(q.shift()); }; return run(); }).then(badge).catch(() => { }); }, 4000); };
        try { const { eventSource, eventTypes: E } = ctx(); if (eventSource && E?.APP_READY) eventSource.once ? eventSource.once(E.APP_READY, ready) : eventSource.on(E.APP_READY, ready); else setTimeout(ready, 3000); } catch (e) { setTimeout(ready, 3000); }
        setTimeout(ready, 6000); // 万一错过了 APP_READY
        window.QuickUpdate = { open, checkAll };
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
