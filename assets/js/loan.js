// หน้างานประจำวัน: ยืม, คืน, ค้างคืน/ภาพรวม, ประวัติ, ค้นหา
(function () {
  'use strict';
  const A = window.App;
  const { sb, $, esc, q } = A;
  const C = window.APP_CONFIG;
  const onEnter = (id, fn) => $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); fn(); } });

  // ================= ข้อมูลใช้ร่วม =================
  const TYPE_ORDER = ['teacher', 'staff', 'student'];
  const TYPE_GROUP = { teacher: 'ครู', staff: 'บุคลากร / เจ้าหน้าที่', student: 'นักศึกษา' };
  let borrowerOptionsLoaded = false;

  /** ดรอปดาวผู้ยืม (รายชื่อบุคลากรจากระบบหนังสือเรียน + ผู้ยืมที่ผู้ดูแลเพิ่ม) ใช้ทั้งหน้ายืมและหน้าคืน */
  async function loadBorrowerOptions() {
    try {
      const rows = await q(sb.from('borrowers').select('code, full_name, type, department').eq('active', true).order('full_name').limit(5000));
      const html = '<option value="">- เลือกผู้ยืม -</option>' + TYPE_ORDER.map((t) => {
        const list = rows.filter((r) => r.type === t);
        return list.length ? `<optgroup label="${esc(TYPE_GROUP[t])}">${list.map((r) => `<option value="${esc(r.code)}">${esc(r.full_name)}${r.department ? ' (' + esc(r.department) + ')' : ''}</option>`).join('')}</optgroup>` : '';
      }).join('');
      ['borrowerSelect', 'returnBorrower'].forEach((id) => {
        const keep = $(id).value;
        $(id).innerHTML = html;
        jQuery('#' + id).val(rows.some((r) => r.code === keep) ? keep : '').trigger('change.select2');
      });
      borrowerOptionsLoaded = true;
    } catch (e) { A.alertError(e); }
  }
  function initBorrowerSelect(id, onPick) {
    jQuery('#' + id).select2({ theme: 'bootstrap-5', width: '100%', placeholder: '- เลือกผู้ยืม -' })
      .on('change', () => onPick($(id).value));
  }
  /** "YYYY-MM-DDTHH:mm" ตามเวลาไทย */
  function nowLocalInput() {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
      .formatToParts(new Date()).map((x) => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}T${p.hour === '24' ? '00' : p.hour}:${p.minute}`;
  }

  // ================= ยืม =================
  const borrow = { borrower: null, rows: [''], assets: [] };

  async function pickBorrower(code) {
    const card = $('borrowerCard');
    borrow.borrower = null; card.innerHTML = '';
    if (!code) return;
    borrow.borrower = code;
    try {
      const out = await q(sb.from('v_outstanding').select('overdue_days').eq('borrower_code', code));
      if (out.length) {
        const over = out.filter((r) => r.overdue_days > 0).length;
        card.innerHTML = `<span class="text-danger"><i class="bi bi-exclamation-triangle"></i> มีอุปกรณ์ค้างคืน ${out.length} ชิ้น${over ? ` (เกินกำหนด ${over} ชิ้น)` : ''}</span>`;
      }
      if (A.user && !$('borrowPhone').value) {
        const b = await q(sb.from('borrowers').select('phone').eq('code', code).maybeSingle());
        if (b && b.phone) $('borrowPhone').value = b.phone;
      }
    } catch (e) { A.alertError(e); }
  }

  async function loadAvailableAssets() {
    try {
      borrow.assets = await q(sb.from('assets').select('code, name, model, accessories').eq('status', 'available').order('code').limit(5000));
      borrow.rows = borrow.rows.map((c) => (borrow.assets.some((a) => a.code === c) ? c : ''));
      renderBorrowItems();
    } catch (e) { A.alertError(e); }
  }
  const assetOf = (code) => borrow.assets.find((a) => a.code === code);

  function renderBorrowItems() {
    jQuery('#borrowItems select').each(function () { if (jQuery(this).data('select2')) jQuery(this).select2('destroy'); });
    $('borrowItems').innerHTML = borrow.rows.map((code, i) => {
      const taken = new Set(borrow.rows.filter((c, j) => c && j !== i));
      const opts = borrow.assets.filter((a) => !taken.has(a.code))
        .map((a) => `<option value="${esc(a.code)}" ${a.code === code ? 'selected' : ''}>${esc(a.code)} — ${esc(a.name)}${a.model ? ' ' + esc(a.model) : ''}</option>`).join('');
      const a = assetOf(code);
      return `<div class="row g-2 align-items-start mb-2">
        <div class="col-auto pt-2 fw-semibold text-success" style="min-width:90px;">อุปกรณ์ที่ ${i + 1}</div>
        <div class="col">
          <select class="form-select item-select" data-i="${i}"><option value="">- เลือกอุปกรณ์ -</option>${opts}</select>
          ${a && a.accessories ? `<div class="small text-muted mt-1"><i class="bi bi-box-seam"></i> อุปกรณ์เสริม: ${esc(a.accessories)}</div>` : ''}
        </div>
        <div class="col-auto"><button class="btn btn-outline-danger" type="button" data-del="${i}" title="ลบ"><i class="bi bi-trash"></i></button></div></div>`;
    }).join('') + (borrow.assets.length ? '' : '<div class="small text-muted">ยังไม่มีอุปกรณ์ที่ว่างให้ยืม (ผู้ดูแลเพิ่มได้ที่ จัดการระบบ › ทะเบียนครุภัณฑ์)</div>');
    jQuery('#borrowItems .item-select').select2({ theme: 'bootstrap-5', width: '100%', placeholder: '- เลือกอุปกรณ์ -' })
      .on('change', function () { borrow.rows[+this.dataset.i] = this.value; renderBorrowItems(); });
  }

  function addItemRow() {
    if (borrow.rows.length >= C.MAX_ITEMS) { Swal.fire({ icon: 'warning', text: `ยืมได้ครั้งละไม่เกิน ${C.MAX_ITEMS} ชิ้น` }); return; }
    borrow.rows.push(''); renderBorrowItems();
    jQuery('#borrowItems .item-select').last().select2('open');
  }

  async function scanBorrowItem() {
    const input = $('borrowItemInput');
    const code = A.normalizeCode(input.value);
    input.value = '';
    if (!code) return;
    if (borrow.rows.includes(code)) { A.toast(`${code} อยู่ในรายการแล้ว`, 'info'); return; }
    if (!assetOf(code)) {
      try {
        const a = await q(sb.from('v_assets_current').select('status, borrower_name, due_date').eq('code', code).maybeSingle());
        Swal.fire({ icon: 'warning', titleText: `${code} ยืมไม่ได้`, text: !a ? 'ไม่พบเลขครุภัณฑ์นี้' : `สถานะ: ${A.STATUS[a.status][0]}${a.status === 'borrowed' ? ` โดย ${a.borrower_name} (กำหนดคืน ${A.fmtDate(a.due_date + 'T12:00:00')})` : ''}` });
      } catch (e) { A.alertError(e); }
      return;
    }
    const empty = borrow.rows.indexOf('');
    if (empty >= 0) borrow.rows[empty] = code;
    else if (borrow.rows.length < C.MAX_ITEMS) borrow.rows.push(code);
    else { Swal.fire({ icon: 'warning', text: `ยืมได้ครั้งละไม่เกิน ${C.MAX_ITEMS} ชิ้น` }); return; }
    renderBorrowItems();
    input.focus();
  }

  function borrowProblems() {
    const p = [];
    const at = $('borrowAt').value; const due = $('borrowDue').value;
    if (!borrow.borrower) p.push('ผู้ยืม');
    const phone = $('borrowPhone').value.trim();
    if (!phone) p.push('หมายเลขโทรศัพท์'); else if (!/^[0-9 +()-]{9,20}$/.test(phone)) p.push('หมายเลขโทรศัพท์ไม่ถูกต้อง');
    const email = $('borrowEmail').value.trim();
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) p.push('อีเมลไม่ถูกต้อง');
    if (!at) p.push('วันเวลายืม');
    if (!due) p.push('กำหนดวันคืน'); else if (at && due < at.slice(0, 10)) p.push('กำหนดวันคืนต้องไม่ก่อนวันยืม');
    if (!$('borrowPurpose').value.trim()) p.push('เพื่อใช้งาน / วัตถุประสงค์');
    if (!borrow.rows.some(Boolean)) p.push('รายการอุปกรณ์ (อย่างน้อย 1 ชิ้น)');
    if (!$('borrowHandedBy').value.trim()) p.push('รับอุปกรณ์กับใคร');
    return p;
  }

  async function saveBorrow() {
    const p = borrowProblems();
    if (p.length) { Swal.fire({ icon: 'warning', titleText: 'กรอกข้อมูลไม่ครบ', html: '<ul class="text-start mb-0">' + p.map((x) => `<li>${esc(x)}</li>`).join('') + '</ul>' }); return; }
    const codes = borrow.rows.filter(Boolean);
    const name = $('borrowerSelect').selectedOptions[0].textContent;
    const ok = await Swal.fire({ icon: 'question', titleText: 'ยืนยันบันทึกการยืม',
      html: `ผู้ยืม <b>${esc(name)}</b><br>อุปกรณ์ <b>${codes.length}</b> ชิ้น · คืนภายใน <b>${esc(A.fmtDate($('borrowDue').value + 'T12:00:00'))}</b>`,
      showCancelButton: true, confirmButtonText: 'บันทึกข้อมูล', cancelButtonText: 'ยกเลิก', confirmButtonColor: '#16a34a' });
    if (!ok.isConfirmed) return;
    A.loading(true);
    try {
      const r = await q(sb.rpc('borrow_assets', {
        p_borrower_code: borrow.borrower, p_asset_codes: codes,
        p_purpose: $('borrowPurpose').value.trim(), p_place: $('borrowPlace').value.trim(), p_due_date: $('borrowDue').value,
        p_phone: $('borrowPhone').value.trim(), p_email: $('borrowEmail').value.trim(),
        p_borrowed_at: $('borrowAt').value + ':00+07:00', p_handed_by: $('borrowHandedBy').value.trim(),
      }));
      const handedBy = $('borrowHandedBy').value;
      clearBorrow();
      $('borrowHandedBy').value = handedBy; // ผู้ส่งมอบมักเป็นคนเดิมทั้งวัน
      A.refreshOverdueBadge();
      Swal.fire({ icon: 'success', titleText: 'บันทึกการยืมแล้ว', html: `เลขที่ใบยืม <b>${esc(r.loan_no)}</b><br>${r.count} ชิ้น · กำหนดคืน ${esc(A.fmtDate(r.due_date + 'T12:00:00'))}` });
    } catch (e) { A.alertError(e); } finally { A.loading(false); }
  }

  function clearBorrow() {
    jQuery('#borrowerSelect').val('').trigger('change.select2');
    borrow.borrower = null; $('borrowerCard').innerHTML = '';
    ['borrowPhone', 'borrowEmail', 'borrowPurpose', 'borrowPlace', 'borrowItemInput', 'borrowHandedBy'].forEach((id) => { $(id).value = ''; });
    $('borrowAt').value = nowLocalInput();
    $('borrowDue').value = A.isoToday(C.DEFAULT_LOAN_DAYS);
    borrow.rows = [''];
    loadAvailableAssets();
  }

  A.pages.borrow = {
    init() {
      initBorrowerSelect('borrowerSelect', pickBorrower);
      $('borrowHandedBy').insertAdjacentHTML('beforeend', (C.HANDOVER_STAFF || []).map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join(''));
      $('borrowAt').value = nowLocalInput();
      $('borrowDue').value = A.isoToday(C.DEFAULT_LOAN_DAYS);
      $('borrowDue').min = A.isoToday();
      $('borrowAt').addEventListener('change', () => { $('borrowDue').min = $('borrowAt').value.slice(0, 10); });
      $('btnAddItem').addEventListener('click', addItemRow);
      onEnter('borrowItemInput', scanBorrowItem);
      $('borrowItems').addEventListener('click', (e) => {
        const d = e.target.closest('[data-del]');
        if (!d) return;
        borrow.rows.splice(+d.dataset.del, 1);
        if (!borrow.rows.length) borrow.rows = [''];
        renderBorrowItems();
      });
      $('btnBorrowSave').addEventListener('click', saveBorrow);
      $('btnBorrowClear').addEventListener('click', async () => {
        const ok = await Swal.fire({ icon: 'question', text: 'ล้างข้อมูลที่กรอกทั้งหมด?', showCancelButton: true, confirmButtonText: 'ล้างข้อมูล', cancelButtonText: 'ยกเลิก' });
        if (ok.isConfirmed) clearBorrow();
      });
    },
    show() { if (!borrowerOptionsLoaded) loadBorrowerOptions(); loadAvailableAssets(); },
    reloadBorrowers: () => loadBorrowerOptions(),
  };

  // ================= คืน =================
  // เลือกผู้ยืม -> แสดงรายการที่ยังค้าง -> กด "คืน" -> ป๊อปอัประบุคืนกับใคร / สถานที่ (วันเวลาคืนบันทึกอัตโนมัติ)
  const ret = { borrower: '', loans: [], lastReceiver: '' };

  async function loadReturnLoans() {
    const tb = $('returnLoans');
    if (!ret.borrower) { ret.loans = []; tb.innerHTML = '<tr><td colspan="6" class="text-center text-muted">เลือกผู้ยืมก่อน</td></tr>'; return; }
    A.loading(true);
    try {
      const rows = await q(sb.from('v_outstanding').select('*').eq('borrower_code', ret.borrower).order('borrowed_at').order('asset_code'));
      const byLoan = new Map();
      rows.forEach((r) => { if (!byLoan.has(r.loan_id)) byLoan.set(r.loan_id, { ...r, items: [] }); byLoan.get(r.loan_id).items.push(r); });
      ret.loans = [...byLoan.values()];
      tb.innerHTML = ret.loans.length ? ret.loans.map((l, i) => {
        const over = Math.max(...l.items.map((x) => x.overdue_days));
        return `<tr class="${over > 0 ? 'overdue' : ''}">
          <td>${esc(l.borrower_name)}${l.phone ? `<div class="small text-muted"><i class="bi bi-telephone"></i> ${esc(l.phone)}</div>` : ''}</td>
          <td>${l.items.map((x) => `<div><b>${esc(x.asset_code)}</b> ${esc(x.asset_name)}</div>`).join('')}</td>
          <td>${esc(l.purpose)}</td>
          <td>${esc(l.place || '')}</td>
          <td class="text-nowrap">${esc(A.fmtDateTime(l.borrowed_at))}<div class="small ${over > 0 ? 'text-danger fw-bold' : 'text-muted'}">กำหนดคืน ${esc(A.fmtDate(l.due_date + 'T12:00:00'))}${over > 0 ? ` (เกิน ${over} วัน)` : ''}</div></td>
          <td class="text-center"><button class="btn-yellow btn-sm px-3 py-1" data-return="${i}"><i class="bi bi-box-arrow-in-down-left me-1"></i>คืน</button></td></tr>`;
      }).join('') : '<tr><td colspan="6" class="text-center text-muted">ผู้ยืมคนนี้ไม่มีอุปกรณ์ค้างคืน</td></tr>';
    } catch (e) { A.alertError(e); } finally { A.loading(false); }
  }

  async function openReturn(loan) {
    const condOpts = Object.entries(A.CONDITION).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
    const res = await Swal.fire({
      titleText: 'คืนอุปกรณ์',
      width: 720,
      html: `<div class="text-start">
        <div class="small mb-2">ผู้ยืม <b>${esc(loan.borrower_name)}</b> · ${esc(loan.purpose)}${loan.place ? ' · ' + esc(loan.place) : ''}</div>
        <table class="table table-sm table-bordered align-middle small mb-3"><thead class="table-success text-center"><tr><th style="width:40px;">คืน</th><th>อุปกรณ์</th><th style="width:150px;">สภาพ</th><th>หมายเหตุ</th></tr></thead><tbody>
        ${loan.items.map((x, i) => `<tr><td class="text-center"><input type="checkbox" class="form-check-input rt-pick" data-i="${i}" checked></td>
          <td><b>${esc(x.asset_code)}</b> ${esc(x.asset_name)}${x.accessories ? `<div class="text-muted"><i class="bi bi-box-seam"></i> ${esc(x.accessories)}</div>` : ''}</td>
          <td><select class="form-select form-select-sm rt-cond" data-i="${i}">${condOpts}</select></td>
          <td><input class="form-control form-control-sm rt-note" data-i="${i}" maxlength="200"></td></tr>`).join('')}
        </tbody></table>
        <div class="row g-2">
          <div class="col-md-6"><label class="form-label" for="rtBy">คืนกับใคร <span class="text-danger">*</span></label><select id="rtBy" class="form-select"><option value="">- เลือกผู้รับคืน -</option>${(C.HANDOVER_STAFF || []).map((n) => `<option value="${esc(n)}" ${n === ret.lastReceiver ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
          <div class="col-md-6"><label class="form-label" for="rtPlace">สถานที่คืน</label><input id="rtPlace" class="form-control" maxlength="200"></div>
        </div>
        <div class="small text-muted mt-2"><i class="bi bi-clock"></i> วันเวลาคืนบันทึกอัตโนมัติเมื่อกดบันทึก</div></div>`,
      showCancelButton: true, confirmButtonText: 'บันทึกข้อมูล', cancelButtonText: 'ยกเลิก', confirmButtonColor: '#16a34a',
      focusConfirm: false,
      didOpen: (pop) => { pop.querySelector('#rtBy').focus(); },
      preConfirm: () => {
        const pop = Swal.getPopup();
        const items = loan.items.map((x, i) => ({
          code: x.asset_code, pick: pop.querySelector(`.rt-pick[data-i="${i}"]`).checked,
          condition: pop.querySelector(`.rt-cond[data-i="${i}"]`).value, note: pop.querySelector(`.rt-note[data-i="${i}"]`).value.trim(),
        })).filter((x) => x.pick);
        const by = pop.querySelector('#rtBy').value.trim();
        if (!items.length) { Swal.showValidationMessage('ติ๊กอุปกรณ์ที่คืนอย่างน้อย 1 ชิ้น'); return false; }
        if (!by) { Swal.showValidationMessage('กรุณาเลือก คืนกับใคร'); return false; }
        const noNote = items.filter((x) => x.condition !== 'ok' && !x.note).map((x) => x.code);
        if (noNote.length) { Swal.showValidationMessage('ระบุหมายเหตุของชิ้นที่ชำรุด/ไม่ครบ: ' + noNote.join(', ')); return false; }
        return { items: items.map(({ code, condition, note }) => ({ code, condition, note })), by, place: pop.querySelector('#rtPlace').value.trim() };
      },
    });
    if (!res.isConfirmed) return;
    A.loading(true);
    try {
      const r = await q(sb.rpc('return_assets', { p_items: res.value.items, p_received_by: res.value.by, p_place: res.value.place }));
      ret.lastReceiver = res.value.by;
      A.refreshOverdueBadge();
      await loadReturnLoans();
      const extra = [r.damaged ? `ส่งซ่อม ${r.damaged} ชิ้น` : '', r.check ? `รอตรวจสอบ ${r.check} ชิ้น` : ''].filter(Boolean).join(' · ');
      Swal.fire({ icon: 'success', titleText: 'บันทึกการคืนแล้ว', text: `${r.count} ชิ้น · ${A.fmtDateTime(new Date())}${extra ? ' · ' + extra : ''}` });
    } catch (e) { A.alertError(e); } finally { A.loading(false); }
  }

  A.pages.return = {
    init() {
      initBorrowerSelect('returnBorrower', (code) => { ret.borrower = code; loadReturnLoans(); });
      $('returnLoans').addEventListener('click', (e) => { const b = e.target.closest('[data-return]'); if (b) openReturn(ret.loans[+b.dataset.return]); });
    },
    show() { if (!borrowerOptionsLoaded) loadBorrowerOptions(); else if (ret.borrower) loadReturnLoans(); },
  };

  // ================= ค้างคืน / ภาพรวม =================
  // แดชบอร์ด: ตัวเลขสรุป, ยืมรายวัน 14 วัน, สถานะครุภัณฑ์, อุปกรณ์/ผู้ยืมบ่อย 30 วัน, รายการค้างคืน
  const STATUS_COLOR = { available: '#16a34a', borrowed: '#ca8a04', repair: '#dc2626', check: '#6b7280', disposed: '#374151' };
  const bkkDate = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date(d));

  function hbars(list, color) {
    if (!list.length) return '<div class="text-muted small text-center py-3">ยังไม่มีข้อมูล</div>';
    const max = Math.max(...list.map((x) => x.n)) || 1;
    return list.map((x) => `<div class="dash-hbar" data-tip="${esc(x.label)}: ${x.n}">
      <div class="dash-hbar-label">${x.icon || ''}${esc(x.label)}</div>
      <div class="dash-hbar-track"><div class="dash-hbar-fill" style="width:${Math.max(2, (x.n / max) * 100)}%;background:${x.color || color}"></div></div>
      <div class="dash-hbar-num">${x.n}</div></div>`).join('');
  }

  async function loadOverview() {
    A.loading(true);
    try {
      const since = new Date(Date.now() - 30 * 864e5).toISOString();
      const [counts, rows, hist] = await Promise.all([
        Promise.all(Object.keys(A.STATUS).map((s) => q(sb.from('assets').select('id', { count: 'exact', head: true }).eq('status', s)).then((r) => [s, r.count || 0]))),
        q(sb.from('v_outstanding').select('*').order('due_date').order('loan_no').limit(2000)),
        q(sb.from('v_loan_history').select('borrowed_at, returned_at, asset_code, asset_name, borrower_code, borrower_name').gte('borrowed_at', since).limit(10000)),
      ]);
      const c = Object.fromEntries(counts);
      const total = counts.reduce((s, [k, n]) => s + (k === 'disposed' ? 0 : n), 0);
      const overdue = rows.filter((r) => r.overdue_days > 0).length;
      const today = bkkDate(Date.now());
      const lentToday = hist.filter((r) => bkkDate(r.borrowed_at) === today).length;
      const backToday = hist.filter((r) => r.returned_at && bkkDate(r.returned_at) === today).length;

      const card = (label, num, color, icon, sub) => `<div class="col-6 col-md-4 col-xl-2"><div class="stat-card h-100" style="border-left-color:${color}"><div class="lbl"><i class="bi ${icon}"></i> ${label}</div><div class="num">${num}</div>${sub ? `<div class="small text-muted">${sub}</div>` : ''}</div></div>`;
      $('statCards').innerHTML = card('ครุภัณฑ์ทั้งหมด', total, '#15803d', 'bi-pc-display')
        + card('ว่างพร้อมให้ยืม', c.available, STATUS_COLOR.available, 'bi-check-circle', total ? Math.round((c.available / total) * 100) + '% ของทั้งหมด' : '')
        + card('กำลังถูกยืม', c.borrowed, STATUS_COLOR.borrowed, 'bi-box-arrow-up-right')
        + card('เกินกำหนดคืน', overdue, '#dc2626', 'bi-alarm', overdue ? 'ต้องติดตาม' : 'ไม่มี')
        + card('ส่งซ่อม / รอตรวจ', c.repair + c.check, STATUS_COLOR.check, 'bi-tools')
        + card('วันนี้', `${lentToday} / ${backToday}`, '#0f766e', 'bi-calendar-day', 'ยืม / คืน (ชิ้น)');

      // ยืมรายวัน 14 วัน
      const days = [...Array(14)].map((_, i) => bkkDate(Date.now() - (13 - i) * 864e5));
      const perDay = Object.fromEntries(days.map((d) => [d, 0]));
      hist.forEach((r) => { const d = bkkDate(r.borrowed_at); if (d in perDay) perDay[d] += 1; });
      const maxDay = Math.max(1, ...Object.values(perDay));
      const sum14 = Object.values(perDay).reduce((a, b) => a + b, 0);
      const dt = (d) => new Date(d + 'T12:00:00+07:00');
      $('chartDaily').innerHTML = `<div class="dash-cols-plot">${days.map((d) => {
        const n = perDay[d];
        return `<div class="dash-col" data-tip="${esc(dt(d).toLocaleDateString('th-TH', { weekday: 'short', day: 'numeric', month: 'short' }))}: ${n} ชิ้น">
          <div class="dash-col-num">${n === maxDay && n > 0 ? n : ''}</div>
          <div class="dash-col-bar${d === today ? ' today' : ''}" style="height:${n ? Math.max(3, (n / maxDay) * 100) : 0}%"></div></div>`;
      }).join('')}</div>
        <div class="dash-cols-axis">${days.map((d, i) => `<div>${dt(d).getDate()}${i === 0 || dt(d).getDate() === 1 ? '<br>' + esc(dt(d).toLocaleDateString('th-TH', { month: 'short' })) : ''}</div>`).join('')}</div>
        <div class="small text-muted mt-2">รวม 14 วัน ${sum14} ชิ้น · แท่งสีเข้ม = วันนี้ · ชี้ที่แท่งเพื่อดูจำนวน</div>`;

      // สถานะครุภัณฑ์
      $('chartStatus').innerHTML = hbars(Object.keys(A.STATUS).filter((s) => s !== 'disposed' || c[s])
        .map((s) => ({ label: A.STATUS[s][0], n: c[s], color: STATUS_COLOR[s] })), '#16a34a');

      // อันดับ 30 วัน
      const top = (key, name) => {
        const m = new Map();
        hist.forEach((r) => { const k = r[key]; const v = m.get(k) || { label: r[name], n: 0 }; v.n += 1; m.set(k, v); });
        return [...m.values()].sort((a, b) => b.n - a.n).slice(0, 5);
      };
      $('chartTopAssets').innerHTML = hbars(top('asset_code', 'asset_name'), '#16a34a');
      $('chartTopBorrowers').innerHTML = hbars(top('borrower_code', 'borrower_name'), '#16a34a');

      $('outstandingBody').innerHTML = rows.length ? rows.map((r) => `<tr class="${r.overdue_days > 0 ? 'overdue' : ''}">
        <td class="text-nowrap">${esc(A.fmtDate(r.due_date + 'T12:00:00'))}${r.overdue_days > 0 ? `<div class="text-danger small fw-bold">เกิน ${r.overdue_days} วัน</div>` : ''}</td>
        <td><b>${esc(r.asset_code)}</b> ${esc(r.asset_name)}</td>
        <td>${esc(r.borrower_name)}</td>
        <td>${r.phone ? `<a href="tel:${esc(r.phone)}">${esc(r.phone)}</a>` : ''}</td>
        <td>${esc(r.purpose)}${r.place ? `<div class="small text-muted">${esc(r.place)}</div>` : ''}</td>
        <td class="small">${esc(r.loan_no)}<div class="text-muted">${esc(A.fmtDate(r.borrowed_at))}</div></td></tr>`).join('')
        : '<tr><td colspan="6" class="text-center text-muted">ไม่มีรายการค้างคืน</td></tr>';
      $('dashUpdated').innerHTML = `<i class="bi bi-clock"></i> ข้อมูล ณ ${esc(A.fmtDateTime(new Date()))}`;
    } catch (e) { A.alertError(e); } finally { A.loading(false); }
  }

  function initDashTip() {
    const tip = document.createElement('div'); tip.className = 'dash-tip'; document.body.appendChild(tip);
    const page = $('page-overview');
    page.addEventListener('mousemove', (e) => {
      const t = e.target.closest('[data-tip]');
      if (!t) { tip.style.display = 'none'; return; }
      tip.textContent = t.dataset.tip; tip.style.display = 'block';
      tip.style.left = Math.min(e.clientX + 12, innerWidth - tip.offsetWidth - 8) + 'px'; tip.style.top = (e.clientY + 14) + 'px';
    });
    page.addEventListener('mouseleave', () => { tip.style.display = 'none'; });
  }

  A.pages.overview = {
    init() {
      $('btnOverviewRefresh').addEventListener('click', loadOverview);
      $('page-overview').querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => A.showPage(b.dataset.goto)));
      initDashTip();
    },
    show: loadOverview,
  };

  // ================= ประวัติ =================
  const PAGE = 50; let hPage = 0; let hTotal = 0;
  function historyQuery(sel, opts) {
    let x = sb.from('v_loan_history').select(sel, opts);
    const from = $('hFrom').value; const to = $('hTo').value;
    if (from) x = x.gte('borrowed_at', from + 'T00:00:00+07:00');
    if (to) x = x.lte('borrowed_at', to + 'T23:59:59+07:00');
    const who = $('hBorrower').value.trim().replace(/[,()%]/g, '');
    if (who) x = x.or(`borrower_code.ilike.%${who}%,borrower_name.ilike.%${who}%`);
    const asset = A.normalizeCode($('hAsset').value).replace(/[,()%]/g, '');
    if (asset) x = x.ilike('asset_code', `%${asset}%`);
    if ($('hOpen').checked) x = x.is('returned_at', null);
    return x.order('borrowed_at', { ascending: false }).order('item_id', { ascending: false });
  }
  const condText = (r) => r.return_condition ? `${A.CONDITION[r.return_condition]}${r.return_note ? ' · ' + r.return_note : ''}${r.return_place ? ' · คืนที่ ' + r.return_place : ''}` : '';
  async function loadHistory() {
    A.loading(true);
    try {
      const { data, count } = await q(historyQuery('*', { count: 'exact' }).range(hPage * PAGE, hPage * PAGE + PAGE - 1));
      hTotal = count;
      $('historyBody').innerHTML = data.length ? data.map((r) => `<tr>
        <td class="small">${esc(r.loan_no)}</td><td class="small text-nowrap">${esc(A.fmtDateTime(r.borrowed_at))}</td>
        <td>${esc(r.borrower_name)} <span class="small text-muted">(${esc(r.borrower_code)})</span></td>
        <td><b>${esc(r.asset_code)}</b> ${esc(r.asset_name)}</td><td>${esc(r.purpose)}</td>
        <td class="small text-nowrap">${esc(A.fmtDate(r.due_date + 'T12:00:00'))}</td>
        <td class="small text-nowrap">${r.returned_at ? esc(A.fmtDateTime(r.returned_at)) : '<span class="badge bg-warning text-dark">ยังไม่คืน</span>'}</td>
        <td class="small">${esc(condText(r))}</td>
        <td class="small">${r.lent_by ? 'ส่งมอบ: ' + esc(r.lent_by) : ''}${r.received_by ? '<br>รับคืน: ' + esc(r.received_by) : ''}</td></tr>`).join('')
        : '<tr><td colspan="9" class="text-center text-muted">ไม่พบรายการ</td></tr>';
      const start = count ? hPage * PAGE + 1 : 0;
      $('historyInfo').textContent = `แสดง ${start}–${Math.min(count, (hPage + 1) * PAGE)} จาก ${count} รายการ`;
      $('hPrev').disabled = hPage === 0; $('hNext').disabled = (hPage + 1) * PAGE >= count;
    } catch (e) { A.alertError(e); } finally { A.loading(false); }
  }
  async function exportHistory() {
    A.loading(true);
    try {
      const rows = [];
      for (let from = 0; ; from += 1000) {
        const part = await q(historyQuery('*').range(from, from + 999));
        rows.push(...part);
        if (part.length < 1000) break;
      }
      A.downloadCsv(`ประวัติยืมคืน_${A.isoToday()}.csv`, [
        ['เลขที่ใบยืม', 'วันเวลายืม', 'รหัสผู้ยืม', 'ผู้ยืม', 'โทรศัพท์', 'อีเมล', 'เลขครุภัณฑ์', 'ครุภัณฑ์', 'เพื่อใช้งาน', 'สถานที่ใช้งาน', 'กำหนดคืน', 'รับอุปกรณ์กับ', 'วันเวลาคืน', 'คืนกับ', 'สถานที่คืน', 'สภาพ', 'หมายเหตุ'],
        ...rows.map((r) => [r.loan_no, A.fmtDateTime(r.borrowed_at), r.borrower_code, r.borrower_name, r.phone, r.email, r.asset_code, r.asset_name, r.purpose, r.place,
          A.fmtDate(r.due_date + 'T12:00:00'), r.lent_by, A.fmtDateTime(r.returned_at), r.received_by, r.return_place, r.return_condition ? A.CONDITION[r.return_condition] : 'ยังไม่คืน', r.return_note]),
      ]);
    } catch (e) { A.alertError(e); } finally { A.loading(false); }
  }
  A.pages.history = {
    init() {
      $('hFrom').value = A.isoToday(-30);
      $('btnHistorySearch').addEventListener('click', () => { hPage = 0; loadHistory(); });
      ['hBorrower', 'hAsset'].forEach((id) => onEnter(id, () => { hPage = 0; loadHistory(); }));
      $('hPrev').addEventListener('click', () => { if (hPage > 0) { hPage--; loadHistory(); } });
      $('hNext').addEventListener('click', () => { if ((hPage + 1) * PAGE < hTotal) { hPage++; loadHistory(); } });
      $('btnHistoryCsv').addEventListener('click', exportHistory);
    },
    show: loadHistory,
  };

  // ================= ค้นหา =================
  async function doSearch() {
    const raw = $('searchInput').value.trim();
    if (!raw) return;
    const code = A.normalizeCode(raw).replace(/[,()%]/g, '');
    const text = raw.replace(/[,()%]/g, '');
    A.loading(true);
    try {
      const rows = await q(sb.from('v_assets_current').select('*').or(`code.ilike.%${code}%,name.ilike.%${text}%,serial_no.ilike.%${text}%`).order('code').limit(200));
      $('searchBody').innerHTML = rows.length ? rows.map((a) => `<tr>
        <td class="fw-bold">${esc(a.code)}</td><td>${esc(a.name)}${a.model ? `<div class="small text-muted">${esc(a.model)}</div>` : ''}</td>
        <td>${esc(a.category || '')}</td><td>${esc(a.location || '')}</td><td class="text-center">${A.statusBadge(a.status)}</td>
        <td>${a.borrower_name ? `${esc(a.borrower_name)}<div class="small ${a.overdue_days > 0 ? 'text-danger fw-bold' : 'text-muted'}">คืน ${esc(A.fmtDate(a.due_date + 'T12:00:00'))}${a.overdue_days > 0 ? ` (เกิน ${a.overdue_days} วัน)` : ''}</div>` : ''}</td></tr>`).join('')
        : '<tr><td colspan="6" class="text-center text-muted">ไม่พบครุภัณฑ์</td></tr>';
    } catch (e) { A.alertError(e); } finally { A.loading(false); }
  }
  A.pages.search = {
    init() { onEnter('searchInput', doSearch); $('btnSearch').addEventListener('click', doSearch); },
    show() { setTimeout(() => $('searchInput').focus(), 50); },
  };
})();
