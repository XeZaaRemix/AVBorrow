// แกนกลาง: เชื่อม Supabase, ล็อกอิน, เปลี่ยนหน้า, ตัวช่วย, สแกนเนอร์
(function () {
  'use strict';
  const C = window.APP_CONFIG;
  const sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_KEY);

  // ---------- ตัวช่วย ----------
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const EN_KEYS = '`1234567890-=qwertyuiop[]\\asdfghjkl;\'zxcvbnm,./' +
                  '~!@#$%^&*()_+QWERTYUIOP{}|ASDFGHJKL:"ZXCVBNM<>?';
  const TH_KEYS = '_ๅ/-ภถุึคตจขชๆไำพะัีรนยบลฃฟหกดเ้่าสวงผปแอิืทมใฝ' +
                  '%+๑๒๓๔ู฿๕๖๗๘๙๐"ฎฑธํ๊ณฯญฐ,ฅฤฆฏโฌ็๋ษศซ.()ฉฮฺ์?ฒฬฦ';
  const EN_LIST = Array.from(EN_KEYS);
  const TH_TO_EN = Object.fromEntries(Array.from(TH_KEYS).map((c, i) => [c, EN_LIST[i]]));
  /** แปลงค่าที่สแกนตอนแป้นเป็นภาษาไทยกลับเป็นอังกฤษ แล้วทำเป็นตัวใหญ่ */
  function normalizeCode(raw) {
    let s = String(raw || '').trim();
    if (/[\u0E00-\u0E7F]/.test(s)) s = Array.from(s).map((c) => TH_TO_EN[c] ?? c).join('');
    return s.toUpperCase();
  }

  const TZ = 'Asia/Bangkok';
  const fmtDate = (d) => d ? new Intl.DateTimeFormat('th-TH-u-ca-buddhist', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(d)) : '';
  const fmtDateTime = (d) => d ? new Intl.DateTimeFormat('th-TH-u-ca-buddhist', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(d)) + ' น.' : '';
  /** วันที่แบบ YYYY-MM-DD ตามเวลาไทย (+ เพิ่มวัน) */
  function isoToday(addDays = 0) {
    const d = new Date(Date.now() + addDays * 86400000);
    return new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d);
  }

  const STATUS = {
    available: ['ว่าง', 'bg-success'], borrowed: ['ถูกยืม', 'bg-warning text-dark'], damaged: ['เสีย / ชำรุด', 'bg-danger'], repair: ['ส่งซ่อม', 'bg-orange'],
    check: ['รอตรวจสอบ', 'bg-secondary'], disposed: ['จำหน่ายแล้ว', 'bg-dark'],
  };
  const CONDITION = { ok: 'ปกติ', damaged: 'ชำรุด', incomplete: 'อุปกรณ์เสริมไม่ครบ' };
  const BORROWER_TYPE = { teacher: 'ครู', student: 'นักศึกษา', staff: 'เจ้าหน้าที่' };
  const statusBadge = (s) => { const [t, c] = STATUS[s] || [s, 'bg-light text-dark']; return `<span class="badge ${c}">${esc(t)}</span>`; };

  let loaderCount = 0;
  function loading(on) {
    loaderCount = Math.max(0, loaderCount + (on ? 1 : -1));
    $('loader').style.display = loaderCount ? 'flex' : 'none';
  }
  /** แปลงข้อความผิดพลาดจาก Supabase ให้อ่านง่าย */
  function errText(e) {
    const m = (e && (e.message || e.error_description)) || String(e);
    if (/duplicate key/i.test(m)) return 'รหัสนี้มีอยู่แล้ว';
    if (/violates check constraint.*code/i.test(m)) return 'รหัสต้องเป็นอักษรอังกฤษ ตัวเลข หรือ . _ / - เท่านั้น';
    if (/row-level security|permission denied/i.test(m)) return 'ไม่มีสิทธิ์ทำรายการนี้';
    if (/Failed to fetch|NetworkError/i.test(m)) return 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ ตรวจสอบอินเทอร์เน็ต';
    return m;
  }
  const alertError = (e) => Swal.fire({ icon: 'error', titleText: 'ทำรายการไม่สำเร็จ', text: errText(e) });
  const toast = (title, icon = 'success') => Swal.fire({ toast: true, position: 'top-end', icon, title, showConfirmButton: false, timer: 2200 });

  /** เรียก query แล้วโยน error ถ้ามี */
  async function q(promise) {
    const { data, error, count } = await promise;
    if (error) throw error;
    return count !== undefined && count !== null ? { data, count } : data;
  }

  function downloadCsv(filename, rows) {
    const csv = rows.map((r) => r.map((v) => {
      const s = String(v ?? '');
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }).join(',')).join('\r\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  /** อ่าน CSV (รองรับช่องที่มีเครื่องหมายคำพูด) คืนเป็น array ของ object ตามหัวคอลัมน์ */
  function parseCsv(text) {
    const rows = []; let row = []; let cur = ''; let inQ = false;
    text = text.replace(/^\uFEFF/, '');
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inQ) {
        if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') inQ = false; else cur += c;
      } else if (c === '"') inQ = true;
      else if (c === ',') { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
      else cur += c;
    }
    if (cur || row.length) { row.push(cur); rows.push(row); }
    const clean = rows.filter((r) => r.some((v) => v.trim() !== ''));
    if (!clean.length) return [];
    const head = clean[0].map((h) => h.trim().toLowerCase());
    return clean.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
  }

  // ---------- สถานะผู้ใช้ ----------
  const App = { sb, $, esc, normalizeCode, fmtDate, fmtDateTime, isoToday, STATUS, CONDITION, BORROWER_TYPE, statusBadge,
    loading, errText, alertError, toast, q, downloadCsv, parseCsv, user: null, isAdmin: false, pages: {}, current: null };
  window.App = App;

  const TITLES = {
    borrow: 'ขอยืมครุภัณฑ์', approve: 'อนุมัติคำขอยืม', return: 'คืนครุภัณฑ์', overview: 'ภาพรวม (แดชบอร์ด)', history: 'ประวัติการยืม-คืน',
    search: 'ค้นหาครุภัณฑ์', admin: 'จัดการระบบ (Admin)',
  };
  const ADMIN_TABS = ['assets', 'borrowers', 'staff', 'labels'];
  let adminTab = 'assets';

  function showPage(name) {
    if (!TITLES[name]) name = 'overview';
    if (name === 'admin' && !App.isAdmin) { openAdminLogin(); return; }
    document.querySelectorAll('.page-section').forEach((s) => s.classList.toggle('active', s.id === 'page-' + name));
    document.querySelectorAll('.nav-link-item[data-page]').forEach((b) => b.classList.toggle('active', b.dataset.page === name));
    $('topTitle').textContent = TITLES[name];
    App.current = name;
    if (location.hash !== '#' + name) history.replaceState(null, '', '#' + name);
    if (name === 'admin') { showAdminTab(adminTab); return; }
    const p = App.pages[name];
    if (p && p.show) p.show();
  }

  function showAdminTab(tab) {
    if (!ADMIN_TABS.includes(tab)) tab = 'assets';
    adminTab = tab;
    document.querySelectorAll('#adminTabs .nav-link').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    document.querySelectorAll('.admin-sub-page').forEach((d) => { d.style.display = d.id === 'admin-sub-' + tab ? '' : 'none'; });
    const p = App.pages[tab];
    if (p && p.show) p.show();
  }
  App.showPage = showPage;

  /** กดเมนู Admin: ล็อกอินแล้วเข้าได้เลย ยังไม่ล็อกอินเปิดป๊อปอัป */
  function openAdminLogin() {
    if (App.user && !App.isAdmin) { Swal.fire({ icon: 'warning', text: 'บัญชีนี้ไม่มีสิทธิ์ผู้ดูแลระบบ' }); return; }
    bootstrap.Modal.getOrCreateInstance($('adminLoginModal')).show();
  }

  function setAuthUi() {
    document.body.classList.toggle('is-admin', App.isAdmin);
    $('btnLogoutAdmin').style.display = App.user ? '' : 'none';
  }

  let wantAdmin = false;
  async function enterApp(session) {
    App.user = session.user;
    loading(true);
    try {
      const [{ data: staff }, { data: admin }] = await Promise.all([sb.rpc('av_is_staff'), sb.rpc('av_is_admin')]);
      if (!staff) {
        await sb.auth.signOut();
        Swal.fire({ icon: 'warning', titleText: 'ไม่มีสิทธิ์เข้าใช้งาน', text: 'บัญชีนี้ไม่ใช่ผู้ดูแลระบบหรือยังไม่ได้เปิดใช้งาน' });
        return;
      }
      App.isAdmin = !!admin;
      setAuthUi();
      resetIdle();
      if (wantAdmin || location.hash === '#admin') { wantAdmin = false; showPage(App.isAdmin ? 'admin' : (App.current || 'overview')); }
    } catch (e) { alertError(e); } finally { loading(false); }
  }

  function leaveApp() {
    App.user = null; App.isAdmin = false;
    setAuthUi();
    clearTimeout(idleTimer);
    if (!App.current || App.current === 'admin') showPage(location.hash === '#admin' || !location.hash ? 'overview' : location.hash.slice(1));
  }

  async function refreshOverdueBadge() {
    try {
      const { count } = await q(sb.from('v_outstanding').select('item_id', { count: 'exact', head: true }).gt('overdue_days', 0));
      const b = $('overdueBadge');
      b.textContent = count; b.style.display = count ? '' : 'none';
      const pc = new Set((await q(sb.from('v_pending_requests').select('loan_id').limit(5000))).map((x) => x.loan_id)).size;
      const pb = $('pendingBadge'); pb.textContent = pc; pb.style.display = pc ? '' : 'none';
    } catch (e) { /* ป้ายเตือนไม่สำคัญพอจะเด้งข้อความ */ }
  }
  App.refreshOverdueBadge = refreshOverdueBadge;

  /** ใต้ช่อง date / datetime-local แสดงวันที่แบบ dd/mm/yyyy พ.ศ. */
  function updateBeHint(el) {
    let h = el.nextElementSibling;
    if (!h || !h.classList.contains('be-hint')) { h = document.createElement('div'); h.className = 'be-hint'; el.after(h); }
    const v = el.value;
    h.textContent = !v ? '' : el.type === 'date' ? 'พ.ศ. ' + fmtDate(v + 'T12:00:00+07:00') : 'พ.ศ. ' + fmtDateTime(v + ':00+07:00');
  }
  function initBeHints() {
    document.querySelectorAll('input[type="date"], input[type="datetime-local"]').forEach((el) => {
      updateBeHint(el);
      ['input', 'change'].forEach((ev) => el.addEventListener(ev, () => updateBeHint(el)));
      // ค่าที่โค้ดตั้งให้ (เช่น ล้างฟอร์ม) ไม่ยิง event จึงตรวจซ้ำเป็นระยะ
    });
    setInterval(() => document.querySelectorAll('input[type="date"], input[type="datetime-local"]').forEach(updateBeHint), 1000);
  }
  App.initBeHints = initBeHints;

  // ออกจากระบบเมื่อไม่ได้ใช้งาน
  let idleTimer;
  function resetIdle() {
    if (!App.user) return;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(async () => {
      await sb.auth.signOut();
      Swal.fire({ icon: 'info', titleText: 'ออกจากระบบอัตโนมัติ', text: `ไม่ได้ใช้งานเกิน ${C.IDLE_LOGOUT_MINUTES} นาที` });
    }, C.IDLE_LOGOUT_MINUTES * 60 * 1000);
  }
  ['click', 'keydown', 'pointermove', 'touchstart'].forEach((e) => addEventListener(e, resetIdle, { passive: true }));

  // ---------- สแกนด้วยกล้อง ----------
  let scanner = null; let scanTarget = null;
  const scanModalEl = $('scanModal');
  scanModalEl.addEventListener('shown.bs.modal', () => {
    scanner = new Html5Qrcode('scanReader');
    scanner.start({ facingMode: 'environment' }, { fps: 10, qrbox: { width: 250, height: 250 } }, (text) => {
      const input = $(scanTarget);
      bootstrap.Modal.getInstance(scanModalEl).hide();
      input.value = text;
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    }).catch((e) => {
      bootstrap.Modal.getInstance(scanModalEl).hide();
      Swal.fire({ icon: 'error', titleText: 'เปิดกล้องไม่ได้', text: String(e).includes('NotAllowed') ? 'กรุณาอนุญาตให้เว็บใช้กล้อง' : String(e) });
    });
  });
  scanModalEl.addEventListener('hidden.bs.modal', () => {
    if (scanner) { scanner.stop().catch(() => {}).finally(() => { scanner.clear(); scanner = null; }); }
    if (scanTarget) $(scanTarget).focus();
  });
  document.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-scan]');
    if (!btn) return;
    if (typeof Html5Qrcode === 'undefined') { Swal.fire({ icon: 'error', text: 'โหลดตัวสแกนไม่สำเร็จ' }); return; }
    scanTarget = btn.dataset.scan;
    bootstrap.Modal.getOrCreateInstance(scanModalEl).show();
  });

  // ---------- เริ่มทำงาน ----------
  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('.nav-link-item[data-page]').forEach((b) => b.addEventListener('click', () => showPage(b.dataset.page)));
    $('btnLogoutAdmin').addEventListener('click', async () => { await sb.auth.signOut(); toast('ออกจากระบบ Admin แล้ว'); showPage('overview'); });
    document.querySelectorAll('#adminTabs .nav-link').forEach((b) => b.addEventListener('click', () => showAdminTab(b.dataset.tab)));
    $('adminLoginModal').addEventListener('shown.bs.modal', () => $('adminUser').focus());
    Object.values(App.pages).forEach((p) => p.init && !p._inited && (p.init(), p._inited = true));
    initBeHints();
    setAuthUi();
    refreshOverdueBadge();
    $('formAdminLogin').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      loading(true);
      const { error } = await sb.auth.signInWithPassword({ email: $('adminUser').value.trim(), password: $('adminPass').value });
      loading(false);
      if (error) { Swal.fire({ icon: 'error', titleText: 'เข้าสู่ระบบไม่สำเร็จ', text: /invalid/i.test(error.message) ? 'อีเมลหรือรหัสผ่านไม่ถูกต้อง' : errText(error) }); return; }
      $('adminPass').value = '';
      wantAdmin = true;
      bootstrap.Modal.getInstance($('adminLoginModal')).hide();
    });
    let entered = false;
    sb.auth.onAuthStateChange((event, session) => {
      if (session && !entered) { entered = true; setTimeout(() => enterApp(session), 0); }
      else if (!session) { entered = false; leaveApp(); }
    });
    sb.auth.getSession().then(({ data }) => { if (!data.session) leaveApp(); });
    // เปิดลิงก์ #admin ไว้: รอดูว่าล็อกอินค้างอยู่ไหมก่อนค่อยเข้าหน้า Admin
    if (location.hash === '#admin') { wantAdmin = true; showPage('overview'); } else showPage(location.hash.slice(1) || 'overview');
  });
})();
