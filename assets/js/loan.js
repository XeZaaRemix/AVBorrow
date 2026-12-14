// หน้างานประจำวัน: ยืม, คืน, ค้างคืน/ภาพรวม, ประวัติ, ค้นหา
(function () {
  'use strict';
  const A = window.App;
  const { sb, $, esc, q } = A;
  const C = window.APP_CONFIG;
  const onEnter = (id, fn) => $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); fn(); } });

  // ================= ยืม =================
  const borrow = { borrower: null, items: [], checked: false };
  let borrowerOptionsLoaded = false;

  async function loadBorrowerOptions() {
    try {
      const rows = await q(sb.from('borrowers').select('code, full_name').eq('active', true).order('code').limit(5000));
      $('borrowerList').innerHTML = rows.map((r) => `<option value="${esc(r.code)}">${esc(r.full_name)}</option>`).join('');
      borrowerOptionsLoaded = true;
    } catch (e) { /* ไม่มีรายการแนะนำก็ยังพิมพ์รหัสได้ */ }
  }

  function setBorrowerCard() {
    const el = $('borrowerCard');
    const b = borrow.borrower;
    if (!b) { el.className = 'borrower-card text-muted'; el.textContent = 'ยังไม่ได้เลือกผู้ยืม'; return; }
    el.className = 'borrower-card ok';
    el.innerHTML = `<i class="bi bi-person-check-fill text-success me-1"></i><b>${esc(b.full_name)}</b> <span class="text-muted">(${esc(b.code)})</span>
      · ${esc(A.BORROWER_TYPE[b.type] || b.type)}${b.department ? ' · ' + esc(b.department) : ''}${b.phone ? ' · <i class="bi bi-telephone"></i> ' + esc(b.phone) : ''}
      ${b.outstanding ? `<div class="text-danger small mt-1"><i class="bi bi-exclamation-triangle"></i> มีของค้างคืน ${b.outstanding} ชิ้น${b.overdue ? ` (เกินกำหนด ${b.overdue} ชิ้น)` : ''}</div>` : ''}`;
  }

  async function findBorrower() {
    // รับได้ทั้งรหัส หรือข้อความจาก datalist
    const input = $('borrowerCode');
    const code = A.normalizeCode(input.value);
    if (!code) return;
    input.value = code;
    A.loading(true);
    try {
      const b = await q(sb.from('borrowers').select('id, code, full_name, type, department, active' + (A.user ? ', phone' : '')).eq('code', code).maybeSingle());
      if (!b) { borrow.borrower = null; setBorrowerCard(); Swal.fire({ icon: 'warning', text: `ไม่พบรหัสผู้ยืม "${code}"` }); return; }
      if (!b.active) { borrow.borrower = null; setBorrowerCard(); Swal.fire({ icon: 'warning', text: `ผู้ยืม ${b.full_name} ถูกปิดใช้งาน` }); return; }
      const out = await q(sb.from('v_outstanding').select('overdue_days').eq('borrower_code', code));
      b.outstanding = out.length; b.overdue = out.filter((r) => r.overdue_days > 0).length;
      borrow.borrower = b; borrow.checked = false; updateBorrowSave();
      setBorrowerCard();
      $('borrowItemInput').focus();
    } catch (e) { A.alertError(e); } finally { A.loading(false); }
  }

  function renderBorrowItems() {
    const tb = $('borrowItems');
    if (!borrow.items.length) { tb.innerHTML = '<tr class="empty"><td colspan="5" class="text-center text-muted">ยังไม่มีรายการ</td></tr>'; return; }
    tb.innerHTML = borrow.items.map((a, i) => `<tr>
      <td class="fw-bold">${esc(a.code)}</td>
      <td>${esc(a.name)}${a.model ? `<div class="small text-muted">${esc(a.model)}</div>` : ''}</td>
      <td>${a.accessories ? `<label class="form-check mb-0"><input type="checkbox" class="form-check-input acc-check" data-i="${i}" ${a.accOk ? 'checked' : ''}> ${esc(a.accessories)}</label>` : '<span class="text-muted">-</span>'}</td>
      <td class="text-center">${A.statusBadge(a.status)}</td>
      <td class="text-center"><button class="btn btn-sm btn-outline-danger" data-del="${i}" title="ลบ"><i class="bi bi-trash"></i></button></td></tr>`).join('');
  }

  async function addBorrowItem() {
    const input = $('borrowItemInput');
    const code = A.normalizeCode(input.value);
    input.value = '';
    if (!code) return;
    if (borrow.items.some((x) => x.code === code)) { A.toast(`${code} อยู่ในรายการแล้ว`, 'info'); return; }
    if (borrow.items.length >= C.MAX_ITEMS) { Swal.fire({ icon: 'warning', text: `ยืมได้ครั้งละไม่เกิน ${C.MAX_ITEMS} ชิ้น` }); return; }
    A.loading(true);
    try {
      const a = await q(sb.from('v_assets_current').select('code, name, model, accessories, status, borrower_name, due_date').eq('code', code).maybeSingle());
      if (!a) { Swal.fire({ icon: 'warning', text: `ไม่พบเลขครุภัณฑ์ "${code}"` }); return; }
      if (a.status !== 'available') {
        const extra = a.status === 'borrowed' ? ` โดย ${a.borrower_name} (กำหนดคืน ${A.fmtDate(a.due_date)})` : '';
        Swal.fire({ icon: 'warning', titleText: `${code} ยืมไม่ได้`, text: `สถานะ: ${A.STATUS[a.status][0]}${extra}` });
        return;
      }
      a.accOk = !a.accessories;
      borrow.items.push(a); borrow.checked = false; updateBorrowSave();
      renderBorrowItems();
    } catch (e) { A.alertError(e); } finally { A.loading(false); input.focus(); }
  }

  function borrowProblems() {
    const p = [];
    if (!borrow.borrower) p.push('ยังไม่ได้เลือกผู้ยืม');
    if (!borrow.items.length) p.push('ยังไม่มีครุภัณฑ์ที่ยืม');
    const noAcc = borrow.items.filter((a) => !a.accOk).map((a) => a.code);
    if (noAcc.length) p.push('ยังไม่ได้ติ๊กตรวจอุปกรณ์เสริม: ' + noAcc.join(', '));
    if (!$('borrowPurpose').value.trim()) p.push('ยังไม่ได้ระบุงาน / วัตถุประสงค์');
    const due = $('borrowDue').value;
    if (!due) p.push('ยังไม่ได้ระบุกำหนดคืน');
    else if (due < A.isoToday()) p.push('กำหนดคืนต้องไม่ก่อนวันนี้');
    return p;
  }
  function updateBorrowSave() { $('btnBorrowSave').disabled = !borrow.checked; }

  function checkBorrow() {
    const p = borrowProblems();
    if (p.length) { borrow.checked = false; updateBorrowSave(); Swal.fire({ icon: 'warning', titleText: 'ข้อมูลยังไม่ครบ', html: '<ul class="text-start mb-0">' + p.map((x) => `<li>${esc(x)}</li>`).join('') + '</ul>' }); return; }
    borrow.checked = true; updateBorrowSave();
    A.toast('ข้อมูลครบ กดบันทึกการยืมได้');
  }

  async function saveBorrow() {
    const p = borrowProblems();
    if (p.length) { borrow.checked = false; updateBorrowSave(); return checkBorrow(); }
    const b = borrow.borrower;
    const ok = await Swal.fire({ icon: 'question', titleText: 'ยืนยันการยืม',
      html: `ผู้ยืม <b>${esc(b.full_name)}</b><br>จำนวน <b>${borrow.items.length}</b> ชิ้น · คืนภายใน <b>${esc(A.fmtDate($('borrowDue').value + 'T12:00:00'))}</b>`,
      showCancelButton: true, confirmButtonText: 'บันทึก', cancelButtonText: 'ยกเลิก', confirmButtonColor: '#16a34a' });
    if (!ok.isConfirmed) return;
    A.loading(true);
    try {
      const r = await q(sb.rpc('borrow_assets', {
        p_borrower_code: b.code, p_asset_codes: borrow.items.map((a) => a.code),
        p_purpose: $('borrowPurpose').value.trim(), p_place: $('borrowPlace').value.trim(), p_due_date: $('borrowDue').value,
      }));
      clearBorrow();
      A.refreshOverdueBadge();
      Swal.fire({ icon: 'success', titleText: 'บันทึกการยืมแล้ว', html: `เลขที่ใบยืม <b>${esc(r.loan_no)}</b><br>${r.count} ชิ้น · กำหนดคืน ${esc(A.fmtDate(r.due_date + 'T12:00:00'))}` });
    } catch (e) { A.alertError(e); } finally { A.loading(false); }
  }

  function clearBorrow() {
    borrow.borrower = null; borrow.items = []; borrow.checked = false;
    ['borrowerCode', 'borrowItemInput', 'borrowPurpose', 'borrowPlace'].forEach((id) => { $(id).value = ''; });
    $('borrowDue').value = A.isoToday(C.DEFAULT_LOAN_DAYS);
    setBorrowerCard(); renderBorrowItems(); updateBorrowSave();
    $('borrowerCode').focus();
  }

  A.pages.borrow = {
    init() {
      $('borrowDue').value = A.isoToday(C.DEFAULT_LOAN_DAYS);
      $('borrowDue').min = A.isoToday();
      onEnter('borrowerCode', findBorrower);
      $('borrowerCode').addEventListener('change', () => { if ($('borrowerCode').value && (!borrow.borrower || borrow.borrower.code !== A.normalizeCode($('borrowerCode').value))) findBorrower(); });
      onEnter('borrowItemInput', addBorrowItem);
      $('borrowItems').addEventListener('click', (e) => {
        const d = e.target.closest('[data-del]');
        if (d) { borrow.items.splice(+d.dataset.del, 1); borrow.checked = false; updateBorrowSave(); renderBorrowItems(); }
      });
      $('borrowItems').addEventListener('change', (e) => {
        if (e.target.classList.contains('acc-check')) { borrow.items[+e.target.dataset.i].accOk = e.target.checked; borrow.checked = false; updateBorrowSave(); }
      });
      ['borrowPurpose', 'borrowPlace', 'borrowDue'].forEach((id) => $(id).addEventListener('input', () => { borrow.checked = false; updateBorrowSave(); }));
      $('btnBorrowCheck').addEventListener('click', checkBorrow);
      $('btnBorrowSave').addEventListener('click', saveBorrow);
      $('btnBorrowClear').addEventListener('click', clearBorrow);
    },
    show() { if (!borrowerOptionsLoaded) loadBorrowerOptions(); setTimeout(() => $(borrow.borrower ? 'borrowItemInput' : 'borrowerCode').focus(), 50); },
    reloadBorrowers: () => loadBorrowerOptions(),
  };

  // ================= คืน =================
  const ret = { items: [] };

  function renderReturnItems() {
    const tb = $('returnItems');
    $('btnReturnSave').disabled = !ret.items.length;
    if (!ret.items.length) { tb.innerHTML = '<tr class="empty"><td colspan="6" class="text-center text-muted">ยังไม่มีรายการ</td></tr>'; return; }
    tb.innerHTML = ret.items.map((r, i) => `<tr class="${r.overdue_days > 0 ? 'overdue' : ''}">
      <td><b>${esc(r.asset_code)}</b> ${esc(r.asset_name)}${r.accessories ? `<div class="small text-muted"><i class="bi bi-box-seam"></i> ${esc(r.accessories)}</div>` : ''}</td>
      <td>${esc(r.borrower_name)}<div class="small text-muted">${esc(r.borrower_code)}</div></td>
      <td class="small">${esc(A.fmtDate(r.borrowed_at))}<br>คืน ${esc(A.fmtDate(r.due_date + 'T12:00:00'))}${r.overdue_days > 0 ? `<div class="text-danger fw-bold">เกิน ${r.overdue_days} วัน</div>` : ''}</td>
      <td><select class="form-select form-select-sm ret-cond" data-i="${i}">${Object.entries(A.CONDITION).map(([k, v]) => `<option value="${k}" ${r.condition === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></td>
      <td><input class="form-control form-control-sm ret-note" data-i="${i}" value="${esc(r.note)}" maxlength="200" placeholder="${r.condition === 'ok' ? '' : 'ระบุรายละเอียด'}"></td>
      <td class="text-center"><button class="btn btn-sm btn-outline-danger" data-del="${i}"><i class="bi bi-trash"></i></button></td></tr>`).join('');
  }

  async function addReturnItem() {
    const input = $('returnItemInput');
    const code = A.normalizeCode(input.value);
    input.value = '';
    if (!code) return;
    if (ret.items.some((x) => x.asset_code === code)) { A.toast(`${code} อยู่ในรายการแล้ว`, 'info'); return; }
    A.loading(true);
    try {
      const r = await q(sb.from('v_outstanding').select('*').eq('asset_code', code).maybeSingle());
      if (!r) {
        const a = await q(sb.from('assets').select('status').eq('code', code).maybeSingle());
        Swal.fire({ icon: 'warning', text: a ? `${code} ไม่มีรายการยืมค้าง (สถานะ: ${A.STATUS[a.status][0]})` : `ไม่พบเลขครุภัณฑ์ "${code}"` });
        return;
      }
      const acc = await q(sb.from('assets').select('accessories').eq('code', code).maybeSingle());
      r.accessories = acc && acc.accessories; r.condition = 'ok'; r.note = '';
      ret.items.push(r);
      renderReturnItems();
    } catch (e) { A.alertError(e); } finally { A.loading(false); input.focus(); }
  }

  async function saveReturn() {
    if (!ret.items.length) return;
    const missing = ret.items.filter((r) => r.condition !== 'ok' && !r.note.trim()).map((r) => r.asset_code);
    if (missing.length) { Swal.fire({ icon: 'warning', text: 'กรุณาระบุหมายเหตุของชิ้นที่ชำรุด/ไม่ครบ: ' + missing.join(', ') }); return; }
    const ok = await Swal.fire({ icon: 'question', titleText: 'ยืนยันการคืน', text: `รับคืน ${ret.items.length} ชิ้น`, showCancelButton: true, confirmButtonText: 'บันทึก', cancelButtonText: 'ยกเลิก', confirmButtonColor: '#16a34a' });
    if (!ok.isConfirmed) return;
    A.loading(true);
    try {
      const r = await q(sb.rpc('return_assets', { p_items: ret.items.map((x) => ({ code: x.asset_code, condition: x.condition, note: x.note })) }));
      ret.items = []; renderReturnItems();
      A.refreshOverdueBadge();
      const extra = [r.damaged ? `ส่งซ่อม ${r.damaged} ชิ้น` : '', r.check ? `รอตรวจสอบ ${r.check} ชิ้น` : ''].filter(Boolean).join(' · ');
      Swal.fire({ icon: 'success', titleText: 'บันทึกการคืนแล้ว', text: `${r.count} ชิ้น${extra ? ' · ' + extra : ''}` });
    } catch (e) { A.alertError(e); } finally { A.loading(false); $('returnItemInput').focus(); }
  }

  A.pages.return = {
    init() {
      onEnter('returnItemInput', addReturnItem);
      $('returnItems').addEventListener('click', (e) => { const d = e.target.closest('[data-del]'); if (d) { ret.items.splice(+d.dataset.del, 1); renderReturnItems(); } });
      $('returnItems').addEventListener('change', (e) => {
        if (e.target.classList.contains('ret-cond')) { ret.items[+e.target.dataset.i].condition = e.target.value; renderReturnItems(); }
      });
      $('returnItems').addEventListener('input', (e) => { if (e.target.classList.contains('ret-note')) ret.items[+e.target.dataset.i].note = e.target.value; });
      $('btnReturnSave').addEventListener('click', saveReturn);
      $('btnReturnClear').addEventListener('click', () => { ret.items = []; renderReturnItems(); $('returnItemInput').focus(); });
    },
    show() { setTimeout(() => $('returnItemInput').focus(), 50); },
  };

  // ================= ค้างคืน / ภาพรวม =================
  async function loadOverview() {
    A.loading(true);
    try {
      const counts = await Promise.all(Object.keys(A.STATUS).map((s) => q(sb.from('assets').select('id', { count: 'exact', head: true }).eq('status', s)).then((r) => [s, r.count])));
      const rows = await q(sb.from('v_outstanding').select('*').order('due_date').order('loan_no').limit(2000));
      const overdue = rows.filter((r) => r.overdue_days > 0).length;
      const total = counts.reduce((s, [, c]) => s + c, 0);
      const card = (label, num, color, icon) => `<div class="col-6 col-lg"><div class="stat-card" style="border-left-color:${color}"><div class="lbl"><i class="bi ${icon}"></i> ${label}</div><div class="num" style="color:${color}">${num}</div></div></div>`;
      const c = Object.fromEntries(counts);
      $('statCards').innerHTML = card('ครุภัณฑ์ทั้งหมด', total, '#15803d', 'bi-pc-display') + card('ว่าง', c.available, '#22c55e', 'bi-check-circle')
        + card('ถูกยืม', c.borrowed, '#eab308', 'bi-box-arrow-up-right') + card('เกินกำหนด', overdue, '#dc2626', 'bi-alarm')
        + card('ส่งซ่อม / รอตรวจ', c.repair + c.check, '#6b7280', 'bi-tools');
      $('outstandingBody').innerHTML = rows.length ? rows.map((r) => `<tr class="${r.overdue_days > 0 ? 'overdue' : ''}">
        <td class="text-nowrap">${esc(A.fmtDate(r.due_date + 'T12:00:00'))}${r.overdue_days > 0 ? `<div class="text-danger small fw-bold">เกิน ${r.overdue_days} วัน</div>` : ''}</td>
        <td><b>${esc(r.asset_code)}</b> ${esc(r.asset_name)}</td>
        <td>${esc(r.borrower_name)} <span class="text-muted small">(${esc(r.borrower_code)})</span></td>
        <td>${r.phone ? `<a href="tel:${esc(r.phone)}">${esc(r.phone)}</a>` : ''}</td>
        <td>${esc(r.purpose)}${r.place ? `<div class="small text-muted">${esc(r.place)}</div>` : ''}</td>
        <td class="small">${esc(r.loan_no)}<div class="text-muted">${esc(A.fmtDate(r.borrowed_at))}</div></td></tr>`).join('')
        : '<tr><td colspan="6" class="text-center text-muted">ไม่มีรายการค้างคืน</td></tr>';
    } catch (e) { A.alertError(e); } finally { A.loading(false); }
  }
  A.pages.overview = { init() { $('btnOverviewRefresh').addEventListener('click', loadOverview); }, show: loadOverview };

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
  const condText = (r) => r.return_condition ? `${A.CONDITION[r.return_condition]}${r.return_note ? ' · ' + r.return_note : ''}` : '';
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
        <td class="small">${esc(r.lent_by || '')}${r.received_by ? ' / ' + esc(r.received_by) : ''}</td></tr>`).join('')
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
        ['เลขที่ใบยืม', 'วันที่ยืม', 'รหัสผู้ยืม', 'ผู้ยืม', 'เลขครุภัณฑ์', 'ครุภัณฑ์', 'งาน', 'สถานที่', 'กำหนดคืน', 'คืนเมื่อ', 'สภาพ', 'หมายเหตุ', 'ผู้ให้ยืม', 'ผู้รับคืน'],
        ...rows.map((r) => [r.loan_no, A.fmtDateTime(r.borrowed_at), r.borrower_code, r.borrower_name, r.asset_code, r.asset_name, r.purpose, r.place,
          A.fmtDate(r.due_date + 'T12:00:00'), A.fmtDateTime(r.returned_at), r.return_condition ? A.CONDITION[r.return_condition] : 'ยังไม่คืน', r.return_note, r.lent_by, r.received_by]),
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
