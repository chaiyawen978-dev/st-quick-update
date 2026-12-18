// 插件秒更 · SillyTavern / TauriTavern 前端扩展
// 不用退出酒馆：一键检查、更新第三方插件，更新完原地刷新几秒，自动回到刚才的聊天。
(() => {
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
            const r = await post('/api/extensions/version', { extensionName: it.dir, global: it.global });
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
        await Promise.all([run(), run(), run()]);
        badge();
    }
    async function update(it) {
        it.state = 'busy'; draw();
        try {
            const r = await post('/api/extensions/update', { extensionName: it.dir, global: it.global });
            if (!r.ok) throw 0;
            const d = await r.json();
            it.hash = d.shortCommitHash || it.hash;
            it.state = 'up';
            try { const m = await (await fetch(`/scripts/extensions/${it.name}/manifest.json?t=${Date.now()}`)).json(); it.ver = m.version || it.ver; } catch (e) { }
        } catch (e) { it.state = 'err'; }
        draw(); badge();
        return it.state === 'up';
    }
    async function updateAll() {
        const todo = list.filter(x => x.state === 'new');
        if (!todo.length) { toast('都是最新的'); return; }
        for (const it of todo) await update(it);
        if (list.some(x => x.state === 'up')) reloadSoon();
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
    const STATE = { wait: '等待', busy: '…', ok: '最新', new: '有更新', up: '已更新', err: '出错', local: '本地' };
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
            else if (a === 'one') { const it = list[Number(b.dataset.i)]; if (it) update(it).then(ok => { if (ok) reloadSoon(); }); }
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
  ${it.state === 'new' ? `<button type="button" class="qu-b" data-act="one" data-i="${i}">更新</button>` : `<span class="qu-s">${STATE[it.state] || ''}</span>`}
</div>`).join('') : '<div class="qu-empty">正在读取插件…</div>';
        if (!reloadTimer) {
            const anyUp = list.some(x => x.state === 'up');
            root.querySelector('.qu-foot').innerHTML = anyUp
                ? '<button type="button" class="qu-main" data-act="reload">刷新生效（回到当前聊天）</button>'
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
<small>更新完原地刷新几秒，自动回到刚才的聊天，不用退出酒馆。</small></div></div>`;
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
        const ready = () => { if (didReady) return; didReady = true; goBack(); if (S().auto !== false) setTimeout(() => { discover().then(l => { list = l; const q = list.slice(); const run = async () => { while (q.length) await check(q.shift()); }; return Promise.all([run(), run()]); }).then(badge).catch(() => { }); }, 4000); };
        try { const { eventSource, eventTypes: E } = ctx(); if (eventSource && E?.APP_READY) eventSource.once ? eventSource.once(E.APP_READY, ready) : eventSource.on(E.APP_READY, ready); else setTimeout(ready, 3000); } catch (e) { setTimeout(ready, 3000); }
        setTimeout(ready, 6000); // 万一错过了 APP_READY
        window.QuickUpdate = { open, checkAll };
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
