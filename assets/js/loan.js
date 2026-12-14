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

  const TYPE_ORDER = ['teacher', 'staff', 'student'];
  const TYPE_GROUP = { teacher: 'ครู', staff: 'บุคลากร / เจ้าหน้าที่', student: 'นักศึกษา' };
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

  /** ข้อมูลผู้ยืม + จำนวนของค้าง */
  async function fetchBorrower(code) {
    const b = await q(sb.from('borrowers').select('id, code, full_name, type, department, active' + (A.user ? ', phone' : '')).eq('code', code).maybeSingle());
    if (!b) return null;
    const out = await q(sb.from('v_outstanding').select('overdue_days').eq('borrower_code', code));
    b.outstanding = out.length; b.overdue = out.filter((r) => r.overdue_days > 0).length;
    return b;
  }
  function borrowerHtml(b, showOutstanding) {
    return `<i class="bi bi-person-check-fill text-success me-1"></i><b>${esc(b.full_name)}</b>
      · ${esc(A.BORROWER_TYPE[b.type] || b.type)}${b.department ? ' · ' + esc(b.department) : ''}${b.phone ? ' · <i class="bi bi-telephone"></i> ' + esc(b.phone) : ''}
      ${showOutstanding && b.outstanding ? `<div class="text-danger small mt-1"><i class="bi bi-exclamation-triangle"></i> มีของค้างคืน ${b.outstanding} ชิ้น${b.overdue ? ` (เกินกำหนด ${b.overdue} ชิ้น)` : ''}</div>` : ''}`;
  }

  function setBorrowerCard() {
    const el = $('borrowerCard');
    const b = borrow.borrower;
    if (!b) { el.className = 'borrower-card text-muted'; el.textContent = 'ยังไม่ได้เลือกผู้ยืม'; return; }
    el.className = 'borrower-card ok';
    el.innerHTML = borrowerHtml(b, true);
  }

  async function pickBorrower(code) {
    borrow.checked = false; updateBorrowSave();
    if (!code) { borrow.borrower = null; setBorrowerCard(); return; }
    if (borrow.borrower && borrow.borrower.code === code) return;
    A.loading(true);
    try {
      borrow.borrower = await fetchBorrower(code);
      setBorrowerCard();
      if (borrow.borrower) $('borrowItemInput').focus();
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
      if (ret.borrower) pickReturnBorrower(ret.borrower.code, true);
      Swal.fire({ icon: 'success', titleText: 'บันทึกการยืมแล้ว', html: `เลขที่ใบยืม <b>${esc(r.loan_no)}</b><br>${r.count} ชิ้น · กำหนดคืน ${esc(A.fmtDate(r.due_date + 'T12:00:00'))}` });
    } catch (e) { A.alertError(e); } finally { A.loading(false); }
  }

  function clearBorrow() {
    borrow.borrower = null; borrow.items = []; borrow.checked = false;
    ['borrowItemInput', 'borrowPurpose', 'borrowPlace'].forEach((id) => { $(id).value = ''; });
    jQuery('#borrowerSelect').val('').trigger('change.select2');
    $('borrowDue').value = A.isoToday(C.DEFAULT_LOAN_DAYS);
    setBorrowerCard(); renderBorrowItems(); updateBorrowSave();
  }

  A.pages.borrow = {
    init() {
      $('borrowDue').value = A.isoToday(C.DEFAULT_LOAN_DAYS);
      $('borrowDue').min = A.isoToday();
      initBorrowerSelect('borrowerSelect', pickBorrower);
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
    show() { if (!borrowerOptionsLoaded) loadBorrowerOptions(); if (borrow.borrower) setTimeout(() => $('borrowItemInput').focus(), 50); },
    reloadBorrowers: () => loadBorrowerOptions(),
  };

  // ================= คืน =================
  // เลือกผู้ยืมก่อน แล้วแสดงของที่ยังค้างของคนนั้นให้ติ๊กคืน (สแกนเลขครุภัณฑ์เพื่อติ๊กก็ได้)
  const ret = { borrower: null, items: [] };

  function renderReturnItems() {
    const tb = $('returnItems');
    const picked = ret.items.filter((r) => r.pick).length;
    $('btnReturnSave').disabled = !picked;
    $('btnReturnSave').innerHTML = `<i class="bi bi-save me-1"></i>บันทึกการคืน${picked ? ` (${picked} ชิ้น)` : ''}`;
    $('returnAll').checked = ret.items.length > 0 && picked === ret.items.length;
    if (!ret.borrower) { tb.innerHTML = '<tr class="empty"><td colspan="5" class="text-center text-muted">เลือกผู้ยืมก่อน</td></tr>'; return; }
    if (!ret.items.length) { tb.innerHTML = '<tr class="empty"><td colspan="5" class="text-center text-muted">ผู้ยืมคนนี้ไม่มีของค้างคืน</td></tr>'; return; }
    tb.innerHTML = ret.items.map((r, i) => `<tr class="${r.overdue_days > 0 ? 'overdue' : ''}">
      <td class="text-center"><input type="checkbox" class="form-check-input ret-pick" data-i="${i}" ${r.pick ? 'checked' : ''}></td>
      <td><b>${esc(r.asset_code)}</b> ${esc(r.asset_name)}${r.accessories ? `<div class="small text-muted"><i class="bi bi-box-seam"></i> ${esc(r.accessories)}</div>` : ''}<div class="small text-muted">${esc(r.loan_no)} · ${esc(r.purpose)}</div></td>
      <td class="small">${esc(A.fmtDate(r.borrowed_at))}<br>คืน ${esc(A.fmtDate(r.due_date + 'T12:00:00'))}${r.overdue_days > 0 ? `<div class="text-danger fw-bold">เกิน ${r.overdue_days} วัน</div>` : ''}</td>
      <td><select class="form-select form-select-sm ret-cond" data-i="${i}" ${r.pick ? '' : 'disabled'}>${Object.entries(A.CONDITION).map(([k, v]) => `<option value="${k}" ${r.condition === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></td>
      <td><input class="form-control form-control-sm ret-note" data-i="${i}" value="${esc(r.note)}" maxlength="200" ${r.pick ? '' : 'disabled'} placeholder="${r.condition === 'ok' ? '' : 'ระบุรายละเอียด'}"></td></tr>`).join('');
  }

  function setReturnCard() {
    const el = $('returnBorrowerCard');
    if (!ret.borrower) { el.className = 'borrower-card text-muted'; el.textContent = 'ยังไม่ได้เลือกผู้ยืม'; return; }
    el.className = 'borrower-card ok';
    el.innerHTML = borrowerHtml(ret.borrower, false) + `<div class="small mt-1">ค้างคืน ${ret.items.length} ชิ้น${ret.borrower.overdue ? ` · <span class="text-danger">เกินกำหนด ${ret.borrower.overdue} ชิ้น</span>` : ''}</div>`;
  }

  async function pickReturnBorrower(code, force) {
    if (!code) { ret.borrower = null; ret.items = []; setReturnCard(); renderReturnItems(); return; }
    if (!force && ret.borrower && ret.borrower.code === code) return;
    A.loading(true);
    try {
      const [b, rows] = await Promise.all([fetchBorrower(code), q(sb.from('v_outstanding').select('*').eq('borrower_code', code).order('due_date').order('loan_no'))]);
      const acc = rows.length ? await q(sb.from('assets').select('code, accessories').in('code', rows.map((r) => r.asset_code))) : [];
      const accOf = Object.fromEntries(acc.map((a) => [a.code, a.accessories]));
      ret.borrower = b;
      ret.items = rows.map((r) => ({ ...r, accessories: accOf[r.asset_code], pick: false, condition: 'ok', note: '' }));
      setReturnCard(); renderReturnItems();
      $('returnItemInput').focus();
    } catch (e) { A.alertError(e); } finally { A.loading(false); }
  }

  /** สแกนเลขครุภัณฑ์: ติ๊กคืนชิ้นนั้น (ถ้ายังไม่ได้เลือกผู้ยืม จะเลือกผู้ยืมของชิ้นนั้นให้) */
  async function scanReturnItem() {
    const input = $('returnItemInput');
    const code = A.normalizeCode(input.value);
    input.value = '';
    if (!code) return;
    let it = ret.items.find((x) => x.asset_code === code);
    if (!it) {
      A.loading(true);
      try {
        const r = await q(sb.from('v_outstanding').select('borrower_code, borrower_name').eq('asset_code', code).maybeSingle());
        if (!r) {
          const a = await q(sb.from('assets').select('status').eq('code', code).maybeSingle());
          Swal.fire({ icon: 'warning', text: a ? `${code} ไม่มีรายการยืมค้าง (สถานะ: ${A.STATUS[a.status][0]})` : `ไม่พบเลขครุภัณฑ์ "${code}"` });
          return;
        }
        if (ret.borrower && ret.borrower.code !== r.borrower_code) {
          Swal.fire({ icon: 'warning', titleText: `${code} ไม่ใช่ของผู้ยืมคนนี้`, text: `ชิ้นนี้ยืมโดย ${r.borrower_name} ให้เปลี่ยนผู้ยืมก่อน` });
          return;
        }
        jQuery('#returnBorrower').val(r.borrower_code).trigger('change.select2');
        await pickReturnBorrower(r.borrower_code);
        it = ret.items.find((x) => x.asset_code === code);
      } catch (e) { A.alertError(e); return; } finally { A.loading(false); }
    }
    if (it) { it.pick = true; renderReturnItems(); }
    input.focus();
  }

  async function saveReturn() {
    const items = ret.items.filter((r) => r.pick);
    if (!items.length) return;
    const missing = items.filter((r) => r.condition !== 'ok' && !r.note.trim()).map((r) => r.asset_code);
    if (missing.length) { Swal.fire({ icon: 'warning', text: 'กรุณาระบุหมายเหตุของชิ้นที่ชำรุด/ไม่ครบ: ' + missing.join(', ') }); return; }
    const ok = await Swal.fire({ icon: 'question', titleText: 'ยืนยันการคืน', html: `<b>${esc(ret.borrower.full_name)}</b> คืน ${items.length} ชิ้น`, showCancelButton: true, confirmButtonText: 'บันทึก', cancelButtonText: 'ยกเลิก', confirmButtonColor: '#16a34a' });
    if (!ok.isConfirmed) return;
    A.loading(true);
    try {
      const r = await q(sb.rpc('return_assets', { p_items: items.map((x) => ({ code: x.asset_code, condition: x.condition, note: x.note })) }));
      A.refreshOverdueBadge();
      const extra = [r.damaged ? `ส่งซ่อม ${r.damaged} ชิ้น` : '', r.check ? `รอตรวจสอบ ${r.check} ชิ้น` : ''].filter(Boolean).join(' · ');
      await pickReturnBorrower(ret.borrower.code, true);
      Swal.fire({ icon: 'success', titleText: 'บันทึกการคืนแล้ว', text: `${r.count} ชิ้น${extra ? ' · ' + extra : ''}${ret.items.length ? ` · ยังค้างอีก ${ret.items.length} ชิ้น` : ''}` });
    } catch (e) { A.alertError(e); } finally { A.loading(false); }
  }

  A.pages.return = {
    init() {
      initBorrowerSelect('returnBorrower', (code) => pickReturnBorrower(code));
      onEnter('returnItemInput', scanReturnItem);
      $('returnAll').addEventListener('change', (e) => { ret.items.forEach((r) => { r.pick = e.target.checked; }); renderReturnItems(); });
      $('returnItems').addEventListener('change', (e) => {
        const i = +e.target.dataset.i;
        if (e.target.classList.contains('ret-pick')) { ret.items[i].pick = e.target.checked; renderReturnItems(); }
        if (e.target.classList.contains('ret-cond')) { ret.items[i].condition = e.target.value; renderReturnItems(); }
      });
      $('returnItems').addEventListener('input', (e) => { if (e.target.classList.contains('ret-note')) ret.items[+e.target.dataset.i].note = e.target.value; });
      $('btnReturnSave').addEventListener('click', saveReturn);
      $('btnReturnClear').addEventListener('click', () => { jQuery('#returnBorrower').val('').trigger('change.select2'); pickReturnBorrower(''); });
    },
    show() { if (!borrowerOptionsLoaded) loadBorrowerOptions(); else if (ret.borrower) pickReturnBorrower(ret.borrower.code, true); },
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
