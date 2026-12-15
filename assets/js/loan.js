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
  let borrowerInfo = {};

  /** ดรอปดาวผู้ยืม (รายชื่อบุคลากรจากระบบหนังสือเรียน + ผู้ยืมที่ผู้ดูแลเพิ่ม) ใช้ทั้งหน้ายืมและหน้าคืน */
  async function loadBorrowerOptions() {
    try {
      const rows = await q(sb.from('borrowers').select('code, full_name, type, department').eq('active', true).order('full_name').limit(5000));
      borrowerInfo = Object.fromEntries(rows.map((r) => [r.code, r]));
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
      const [list, pend] = await Promise.all([
        q(sb.from('assets').select('code, name, model, accessories, unit').eq('status', 'available').order('code').limit(5000)),
        q(sb.from('v_pending_requests').select('asset_code').limit(5000)),
      ]);
      const held = new Set(pend.map((x) => x.asset_code));
      borrow.assets = list.filter((x) => !held.has(x.code));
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
    if (!$('borrowHandedBy').value) p.push('รับอุปกรณ์กับใคร');
    return p;
  }

  async function saveBorrow() {
    const p = borrowProblems();
    if (p.length) { Swal.fire({ icon: 'warning', titleText: 'กรอกข้อมูลไม่ครบ', html: '<ul class="text-start mb-0">' + p.map((x) => `<li>${esc(x)}</li>`).join('') + '</ul>' }); return; }
    const codes = borrow.rows.filter(Boolean);
    const name = (borrowerInfo[borrow.borrower] || {}).full_name || $('borrowerSelect').selectedOptions[0].textContent;
    const ok = await Swal.fire({ icon: 'question', titleText: 'ยืนยันส่งคำขอยืม',
      html: `ผู้ขอยืม <b>${esc(name)}</b><br>อุปกรณ์ <b>${codes.length}</b> ชิ้น · คืนภายใน <b>${esc(A.fmtDate($('borrowDue').value + 'T12:00:00'))}</b><div class="small text-muted mt-2">เจ้าหน้าที่จะตรวจสอบและอนุมัติก่อนรับอุปกรณ์</div>`,
      showCancelButton: true, confirmButtonText: 'ส่งคำขอ', cancelButtonText: 'ยกเลิก', confirmButtonColor: '#16a34a' });
    if (!ok.isConfirmed) return;
    A.loading(true);
    try {
      const r = await q(sb.rpc('request_loan', {
        p_borrower_code: borrow.borrower, p_asset_codes: codes,
        p_purpose: $('borrowPurpose').value.trim(), p_place: $('borrowPlace').value.trim(), p_due_date: $('borrowDue').value,
        p_phone: $('borrowPhone').value.trim(), p_email: $('borrowEmail').value.trim(), p_borrowed_at: $('borrowAt').value + ':00+07:00', p_handed_by: $('borrowHandedBy').value,
      }));
      const slip = {
        loan_no: r.loan_no, borrower_code: borrow.borrower, borrower_name: name, phone: $('borrowPhone').value.trim(), email: $('borrowEmail').value.trim(),
        borrowed_at: $('borrowAt').value + ':00+07:00', due_date: r.due_date, purpose: $('borrowPurpose').value.trim(), place: $('borrowPlace').value.trim(),
        items: codes.map((c) => { const a = assetOf(c) || { code: c, name: '' }; return { asset_code: a.code, asset_name: a.name, accessories: a.accessories, unit: a.unit }; }),
        handed_by: $('borrowHandedBy').value,
      };
      clearBorrow();
      A.refreshOverdueBadge();
      A.loading(false);
      const done = await Swal.fire({ icon: 'success', titleText: 'ส่งคำขอยืมแล้ว',
        html: `เลขที่คำขอ <b>${esc(r.loan_no)}</b> · ${r.count} ชิ้น<br><span class="text-warning-emphasis">รอเจ้าหน้าที่อนุมัติ</span> แล้วติดต่อรับอุปกรณ์ได้ที่งานวิทยบริการฯ`,
        showDenyButton: true, denyButtonText: '<i class="bi bi-printer me-1"></i>พิมพ์บันทึกข้อความ', denyButtonColor: '#ca8a04', confirmButtonText: 'ปิด' });
      if (done.isDenied) printLoanSlip(slip);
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
      loadHandlers();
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

  // ================= เจ้าหน้าที่ส่งมอบ/รับคืน =================
  let handlers = [];
  let signers = {};
  async function loadHandlers() {
    try {
      handlers = await q(sb.from('v_handlers').select('full_name, has_pin').eq('active', true).order('sort').order('full_name'));
      const keep = $('borrowHandedBy').value;
      $('borrowHandedBy').innerHTML = '<option value="">- เลือกเจ้าหน้าที่ -</option>' + handlers.map((h) => `<option value="${esc(h.full_name)}" ${h.full_name === keep ? 'selected' : ''}>${esc(h.full_name)}</option>`).join('');
      if (!signers.loaded) q(sb.from('v_av_signers').select('*').maybeSingle()).then((s) => { signers = { ...(s || {}), loaded: true }; }).catch(() => {});
    } catch (e) { A.alertError(e); }
  }
  const handlerOptions = (sel) => handlers.map((h) => `<option value="${esc(h.full_name)}" ${h.full_name === sel ? 'selected' : ''}>${esc(h.full_name)}${h.has_pin ? '' : ' (ยังไม่ตั้ง PIN)'}</option>`).join('');
  A.reloadHandlers = loadHandlers;

  // ================= บันทึกข้อความขออนุญาตยืม (ตามแบบฟอร์มของวิทยาลัย, A4) =================
  const thDate = (d) => A.fmtDate(d);
  const dots = (s, w) => `<span class="m-fill" style="min-width:${w}">${s ? esc(s) : '&nbsp;'}</span>`;
  function printLoanSlip(l) {
    const info = borrowerInfo[l.borrower_code] || {};
    const position = l.position || A.BORROWER_TYPE[info.type] || '';
    const due = l.due_date + 'T12:00:00+07:00';
    const rows = l.items.map((x, i) => `<tr><td class="c">${i + 1}</td><td>${esc(x.asset_name)}${x.accessories ? `<div class="m-acc">อุปกรณ์เสริม: ${esc(x.accessories)}</div>` : ''}</td><td class="c">${esc(x.asset_code)}</td><td class="c">1</td><td class="c">${esc(x.unit || '')}</td></tr>`).join('')
      + '<tr><td>&nbsp;</td><td></td><td></td><td></td><td></td></tr>'.repeat(Math.max(0, 4 - l.items.length));
    const box = (title, name) => `<div class="m-box"><b>${title}</b><div class="m-line"></div><div class="m-sig">..........................................<br>(${name ? esc(name) : '<span class="m-gap"></span>'})<br>วันที่................................................</div></div>`;
    $('printArea').innerHTML = `<div class="memo">
      <div class="m-ref">เลขที่ใบยืม ${esc(l.loan_no)}</div>
      <div class="m-head"><img src="assets/img/garuda.jpg" alt="ตราครุฑ" class="m-garuda"><div class="m-title">บันทึกข้อความ</div></div>
      <div class="m-row"><b>ส่วนราชการ</b> ${dots(C.COLLEGE_NAME, '0')}</div>
      <div class="m-row m-two"><span><b>ที่</b> ${dots('', '0')}</span><span><b>วันที่</b> ${dots(thDate(l.borrowed_at), '0')}</span></div>
      <div class="m-row"><b>เรื่อง</b> ${dots('ขออนุญาตยืมพัสดุ/อุปกรณ์/ครุภัณฑ์ ในงานวิทยบริการและเทคโนโลยีการศึกษา ฝ่ายวิชาการ', '0')}</div>
      <div class="m-row m-mt"><b>เรียน</b> ผู้อำนวยการ${esc(C.COLLEGE_NAME)}</div>
      <p class="m-p m-indent">ข้าพเจ้า ${dots(l.borrower_name, '70mm')} ตำแหน่ง ${dots(position, '55mm')}</p>
      <p class="m-p">หมายเลขโทรศัพท์ ${dots(l.phone, '32mm')} มีความประสงค์จะขอยืมพัสดุครุภัณฑ์เพื่อ ${dots([l.purpose, l.place ? 'ณ ' + l.place : ''].filter(Boolean).join(' '), '55mm')}</p>
      <p class="m-p">ในวันที่ ${dots(thDate(l.borrowed_at), '60mm')} ถึงวันที่ ${dots(thDate(due), '60mm')}</p>
      <p class="m-p">กำหนดส่งคืนครุภัณฑ์ วันที่ ${dots(thDate(due), '60mm')}</p>
      <p class="m-p m-indent m-just">ทั้งนี้ หากครุภัณฑ์ที่นำส่งคืนเกิดการชำรุด เสียหาย ใช้การไม่ได้ หรือสูญหาย ข้าพเจ้ายินดีรับผิดชอบชดใช้หรือจัดการแก้ไข ซ่อมแซมให้คงสภาพเดิม โดยจะรับผิดชอบค่าใช้จ่ายที่เกิดขึ้น หรือชดใช้เป็นครุภัณฑ์ประเภท ชนิด ขนาด ลักษณะ และคุณภาพเดียวกัน หรือชดใช้เงินตามราคาของครุภัณฑ์รายการดังกล่าว</p>
      <table class="m-items"><thead><tr><th style="width:16mm">ลำดับที่</th><th>รายการครุภัณฑ์</th><th style="width:48mm">เลขครุภัณฑ์</th><th style="width:16mm">จำนวน</th><th style="width:16mm">หน่วย</th></tr></thead><tbody>${rows}</tbody></table>
      <p class="m-p m-indent m-mt">จึงเรียนมาเพื่อโปรดพิจารณาอนุมัติ</p>
      <div class="m-sign">ลงชื่อ.....................................ผู้ขอยืม<br>(${esc(l.borrower_name)})</div>
      <div class="m-grid">
        ${box('๑. ความเห็น หัวหน้างานวิทยบริการและเทคโนโลยีการศึกษา', C.HEAD_AV_NAME)}
        ${box('๒. ความเห็น รองผู้อำนวยการฝ่ายวิชาการ', signers.vice_academic || C.VICE_ACADEMIC_NAME)}
        <div class="m-box m-span"><b>๓. ความเห็น ผู้อำนวยการ${esc(C.COLLEGE_NAME)}</b><div>☐ อนุญาต &nbsp;&nbsp;&nbsp;&nbsp; ☐ ไม่อนุญาต เนื่องจาก ......................................................................................</div>
          <div class="m-sig">..........................................<br>(${esc(signers.director || C.DIRECTOR_NAME)})<br>วันที่................................................</div></div>
        <div class="m-box m-span"><b>● ผู้รับพัสดุครุภัณฑ์ ได้ตรวจสอบแล้ว</b><div>☐ ครบตามรายการ ☐ ไม่ครบ รายการที่ ..... ☐ สภาพสมบูรณ์ ☐ สภาพไม่สมบูรณ์ เนื่องจาก ......................</div>
          <div class="m-two m-small"><span>ผู้ส่งมอบ: ${esc(l.handed_by || '')}</span><span>เลขที่ใบยืมในระบบ: ${esc(l.loan_no)}</span></div></div>
        ${box('● ผู้ส่งคืนครุภัณฑ์', l.borrower_name)}
        ${box('● ผู้รับคืนครุภัณฑ์', l.handed_by)}
      </div></div>`;
    document.body.classList.add('printing');
    const img = $('printArea').querySelector('img');
    const go = () => setTimeout(() => window.print(), 50);
    const done = () => { document.body.classList.remove('printing'); $('printArea').innerHTML = ''; removeEventListener('afterprint', done); };
    addEventListener('afterprint', done);
    if (img.complete) go(); else { img.onload = go; img.onerror = go; }
  }

  // ================= ยกเลิกรายการยืม (ผู้ดูแล) =================
  async function cancelLoan(loan) {
    if (!A.isAdmin) { Swal.fire({ icon: 'info', text: 'ยกเลิกรายการได้เฉพาะผู้ดูแลระบบ (เข้าสู่ระบบที่ จัดการระบบ)' }); return; }
    const res = await Swal.fire({
      icon: 'warning', titleText: `ยกเลิกรายการยืม ${loan.loan_no}`,
      html: `ผู้ยืม <b>${esc(loan.borrower_name)}</b> · ${loan.items.length} ชิ้น<br><span class="small text-muted">อุปกรณ์จะกลับเป็น "ว่าง" และประวัติจะบันทึกว่ายกเลิก</span>`,
      input: 'text', inputLabel: 'เหตุผลที่ยกเลิก', inputAttributes: { maxlength: 300 },
      showCancelButton: true, confirmButtonText: 'ยกเลิกรายการ', cancelButtonText: 'ไม่ยกเลิก', confirmButtonColor: '#dc2626',
      inputValidator: (v) => (!v.trim() ? 'กรุณาระบุเหตุผล' : undefined),
    });
    if (!res.isConfirmed) return;
    A.loading(true);
    try {
      await q(sb.rpc('cancel_loan', { p_loan_id: loan.loan_id, p_reason: res.value.trim() }));
      A.refreshOverdueBadge();
      await loadReturnLoans();
      A.toast('ยกเลิกรายการแล้ว');
    } catch (e) { A.alertError(e); } finally { A.loading(false); }
  }

  // ================= อนุมัติคำขอยืม (เจ้าหน้าที่ใส่ PIN) =================
  const apv = { loans: [], lastHandler: '' };
  async function loadPending() {
    const tb = $('pendingBody');
    A.loading(true);
    try {
      const rows = await q(sb.from('v_pending_requests').select('*').order('requested_at').order('asset_code').limit(2000));
      const by = new Map();
      rows.forEach((r) => { if (!by.has(r.loan_id)) by.set(r.loan_id, { ...r, items: [] }); by.get(r.loan_id).items.push(r); });
      apv.loans = [...by.values()];
      tb.innerHTML = apv.loans.length ? apv.loans.map((l, i) => {
        const busy = l.items.filter((x) => x.asset_status !== 'available');
        return `<tr>
          <td>${esc(l.borrower_name)}<div class="small text-muted">${esc(l.loan_no)} · ยื่น ${esc(A.fmtDateTime(l.requested_at))}</div></td>
          <td>${l.items.map((x) => `<div><b>${esc(x.asset_code)}</b> ${esc(x.asset_name)}${x.asset_status !== 'available' ? ` <span class="badge bg-danger">${esc(A.STATUS[x.asset_status][0])}</span>` : ''}</div>`).join('')}</td>
          <td>${esc(l.purpose)}</td><td>${esc(l.place || '')}</td>
          <td class="text-nowrap">${esc(A.fmtDateTime(l.borrowed_at))}<div class="small text-muted">คืน ${esc(A.fmtDate(l.due_date + 'T12:00:00'))}</div></td>
          <td class="text-center text-nowrap">
            <button class="btn-green btn-sm px-3 py-1" data-approve="${i}" ${busy.length ? 'disabled title="มีอุปกรณ์ไม่ว่าง"' : ''}><i class="bi bi-check2-circle me-1"></i>อนุมัติ</button>
            <div class="mt-1 d-flex gap-1 justify-content-center">
              <button class="btn btn-outline-danger btn-sm py-0" data-reject="${i}"><i class="bi bi-x-lg"></i> ไม่อนุมัติ</button>
              <button class="btn btn-outline-secondary btn-sm py-0" data-pprint="${i}" title="พิมพ์บันทึกข้อความ"><i class="bi bi-printer"></i></button></div></td></tr>`;
      }).join('') : '<tr><td colspan="6" class="text-center text-muted">ไม่มีคำขอที่รออนุมัติ</td></tr>';
    } catch (e) { A.alertError(e); } finally { A.loading(false); }
  }

  const staffBox = (title, sel) => `<div class="staff-confirm text-start mt-3"><div class="fw-bold mb-2"><i class="bi bi-shield-lock me-1"></i>${title}</div>
    <select id="apBy" class="form-select mb-2"><option value="">- เลือกชื่อเจ้าหน้าที่ -</option>${handlerOptions(sel || apv.lastHandler)}</select>
    <input id="apPin" type="password" inputmode="numeric" maxlength="6" class="form-control" autocomplete="off" placeholder="PIN 6 หลัก"></div>`;
  const readStaff = () => {
    const pop = Swal.getPopup(); const by = pop.querySelector('#apBy').value; const pin = pop.querySelector('#apPin').value.trim();
    if (!by) { Swal.showValidationMessage('เลือกชื่อเจ้าหน้าที่'); return null; }
    if (!/^[0-9]{6}$/.test(pin)) { Swal.showValidationMessage('ใส่ PIN 6 หลัก'); return null; }
    return { by, pin };
  };

  async function approveRequest(l) {
    const res = await Swal.fire({ titleText: `อนุมัติคำขอ ${l.loan_no}`, width: 600,
      html: `<div class="text-start small">ผู้ขอยืม <b>${esc(l.borrower_name)}</b> · ${esc(l.purpose)}<br>${l.items.map((x) => `• <b>${esc(x.asset_code)}</b> ${esc(x.asset_name)}`).join('<br>')}</div>${l.handed_by ? `<div class="small text-start mt-2">ผู้ขอเลือกรับอุปกรณ์กับ <b>${esc(l.handed_by)}</b></div>` : ''}${staffBox('เจ้าหน้าที่ผู้อนุมัติและส่งมอบอุปกรณ์', l.handed_by)}`,
      showCancelButton: true, confirmButtonText: 'อนุมัติและส่งมอบ', cancelButtonText: 'ยกเลิก', confirmButtonColor: '#16a34a', focusConfirm: false,
      preConfirm: async () => {
        const s = readStaff(); if (!s) return false;
        try {
          const r = await q(sb.rpc('approve_loan', { p_loan_id: l.loan_id, p_handed_by: s.by, p_pin: s.pin }));
          if (r.error) { Swal.getPopup().querySelector('#apPin').value = ''; Swal.showValidationMessage(r.error); return false; }
          return { r, by: s.by };
        } catch (e) { Swal.showValidationMessage(A.errText(e)); return false; }
      } });
    if (!res.isConfirmed) return;
    apv.lastHandler = res.value.by;
    const r = res.value.r;
    A.refreshOverdueBadge(); loadPending();
    const done = await Swal.fire({ icon: 'success', titleText: 'อนุมัติแล้ว', html: `ส่งมอบอุปกรณ์ ${r.count} ชิ้นให้ <b>${esc(l.borrower_name)}</b><br>กำหนดคืน ${esc(A.fmtDate(r.due_date + 'T12:00:00'))}`,
      showDenyButton: true, denyButtonText: '<i class="bi bi-printer me-1"></i>พิมพ์บันทึกข้อความ', denyButtonColor: '#ca8a04', confirmButtonText: 'ปิด' });
    if (done.isDenied) printLoanSlip({ ...l, phone: r.phone, email: r.email, handed_by: res.value.by });
  }

  async function rejectRequest(l) {
    const res = await Swal.fire({ icon: 'warning', titleText: `ไม่อนุมัติคำขอ ${l.loan_no}`,
      html: `<div class="text-start"><label class="form-label" for="rjReason">เหตุผล <span class="text-danger">*</span></label><input id="rjReason" class="form-control" maxlength="300"></div>${staffBox('เจ้าหน้าที่ผู้พิจารณา', l.handed_by)}`,
      showCancelButton: true, confirmButtonText: 'ไม่อนุมัติ', cancelButtonText: 'ยกเลิก', confirmButtonColor: '#dc2626', focusConfirm: false,
      preConfirm: async () => {
        const reason = Swal.getPopup().querySelector('#rjReason').value.trim();
        if (!reason) { Swal.showValidationMessage('ระบุเหตุผล'); return false; }
        const s = readStaff(); if (!s) return false;
        try {
          const r = await q(sb.rpc('reject_loan', { p_loan_id: l.loan_id, p_reason: reason, p_handed_by: s.by, p_pin: s.pin }));
          if (r.error) { Swal.getPopup().querySelector('#apPin').value = ''; Swal.showValidationMessage(r.error); return false; }
          return s.by;
        } catch (e) { Swal.showValidationMessage(A.errText(e)); return false; }
      } });
    if (!res.isConfirmed) return;
    apv.lastHandler = res.value;
    A.toast('บันทึกไม่อนุมัติแล้ว'); A.refreshOverdueBadge(); loadPending();
  }

  A.pages.approve = {
    init() {
      $('btnPendingRefresh').addEventListener('click', loadPending);
      $('pendingBody').addEventListener('click', (e) => {
        const b = e.target.closest('[data-approve],[data-reject],[data-pprint]'); if (!b) return;
        if (b.dataset.approve) approveRequest(apv.loans[+b.dataset.approve]);
        else if (b.dataset.reject) rejectRequest(apv.loans[+b.dataset.reject]);
        else printLoanSlip(apv.loans[+b.dataset.pprint]);
      });
    },
    show() { if (!handlers.length) loadHandlers(); if (!borrowerOptionsLoaded) loadBorrowerOptions(); loadPending(); },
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
          <td class="text-center text-nowrap"><button class="btn-yellow btn-sm px-3 py-1" data-return="${i}"><i class="bi bi-box-arrow-in-down-left me-1"></i>คืน</button>
            <div class="mt-1 d-flex gap-1 justify-content-center"><button class="btn btn-outline-secondary btn-sm py-0" data-print="${i}" title="พิมพ์ใบยืม"><i class="bi bi-printer"></i></button>
            <button class="btn btn-outline-danger btn-sm py-0 admin-only" data-cancel="${i}" title="ยกเลิกรายการยืม (ผู้ดูแล)"><i class="bi bi-x-circle"></i></button></div></td></tr>`;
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
          <div class="col-md-6"><label class="form-label" for="rtBy">คืนกับใคร <span class="text-danger">*</span></label><select id="rtBy" class="form-select"><option value="">- เลือกผู้รับคืน -</option>${handlerOptions(ret.lastReceiver)}</select></div>
          <div class="col-md-6"><label class="form-label" for="rtPin">PIN เจ้าหน้าที่ผู้รับคืน <span class="text-danger">*</span></label><input id="rtPin" type="password" inputmode="numeric" maxlength="6" class="form-control" autocomplete="off" placeholder="ตัวเลข 6 หลัก"></div>
          <div class="col-12"><label class="form-label" for="rtPlace">สถานที่คืน</label><input id="rtPlace" class="form-control" maxlength="200"></div>
        </div>
        <div class="small text-muted mt-2"><i class="bi bi-clock"></i> วันเวลาคืนบันทึกอัตโนมัติเมื่อกดบันทึก</div></div>`,
      showCancelButton: true, confirmButtonText: 'บันทึกข้อมูล', cancelButtonText: 'ยกเลิก', confirmButtonColor: '#16a34a',
      focusConfirm: false,
      didOpen: (pop) => { pop.querySelector('#rtBy').focus(); },
      preConfirm: async () => {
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
        const pin = pop.querySelector('#rtPin').value.trim();
        if (!/^[0-9]{6}$/.test(pin)) { Swal.showValidationMessage('กรุณาใส่ PIN ผู้รับคืน (ตัวเลข 6 หลัก)'); return false; }
        try {
          const r = await q(sb.rpc('return_assets', { p_items: items.map(({ code, condition, note }) => ({ code, condition, note })), p_received_by: by, p_place: pop.querySelector('#rtPlace').value.trim(), p_pin: pin }));
          if (r.error) { pop.querySelector('#rtPin').value = ''; Swal.showValidationMessage(r.error); return false; }
          return { r, by };
        } catch (e) { Swal.showValidationMessage(A.errText(e)); return false; }
      },
    });
    if (!res.isConfirmed) return;
    A.loading(true);
    try {
      const r = res.value.r;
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
      $('returnLoans').addEventListener('click', (e) => {
        const b = e.target.closest('[data-return],[data-print],[data-cancel]');
        if (!b) return;
        if (b.dataset.return) openReturn(ret.loans[+b.dataset.return]);
        else if (b.dataset.print) printLoanSlip(ret.loans[+b.dataset.print]);
        else cancelLoan(ret.loans[+b.dataset.cancel]);
      });
    },
    show() { if (!handlers.length) loadHandlers(); if (!borrowerOptionsLoaded) loadBorrowerOptions(); else if (ret.borrower) loadReturnLoans(); },
  };

  // ================= ค้างคืน / ภาพรวม =================
  // แดชบอร์ด: ตัวเลขสรุป, ยืมรายวัน 14 วัน, สถานะครุภัณฑ์, อุปกรณ์/ผู้ยืมบ่อย 30 วัน, รายการค้างคืน
  const STATUS_COLOR = { available: '#16a34a', borrowed: '#ca8a04', damaged: '#dc2626', repair: '#ea580c', check: '#6b7280', disposed: '#374151' };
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
        q(sb.from('v_loan_history').select('borrowed_at, returned_at, asset_code, asset_name, borrower_code, borrower_name').is('cancelled_at', null).gte('borrowed_at', since).limit(10000)),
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
        + card('เสีย / ซ่อม / รอตรวจ', (c.damaged || 0) + c.repair + c.check, STATUS_COLOR.check, 'bi-tools')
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
        return `<div class="dash-col" data-tip="${esc(A.fmtDate(dt(d)))}: ${n} ชิ้น">
          <div class="dash-col-num">${n === maxDay && n > 0 ? n : ''}</div>
          <div class="dash-col-bar${d === today ? ' today' : ''}" style="height:${n ? Math.max(3, (n / maxDay) * 100) : 0}%"></div></div>`;
      }).join('')}</div>
        <div class="dash-cols-axis">${days.map((d, i) => `<div>${esc(A.fmtDate(dt(d)).slice(0, 5))}</div>`).join('')}</div>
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
        <td class="small text-nowrap">${r.cancelled_at ? `<span class="badge bg-secondary">ยกเลิก</span><div>${esc(A.fmtDateTime(r.cancelled_at))}</div>` : r.returned_at ? esc(A.fmtDateTime(r.returned_at)) : '<span class="badge bg-warning text-dark">ยังไม่คืน</span>'}</td>
        <td class="small">${r.cancelled_at ? 'ยกเลิก: ' + esc(r.cancel_reason || '') : esc(condText(r))}</td>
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
          A.fmtDate(r.due_date + 'T12:00:00'), r.lent_by, A.fmtDateTime(r.returned_at), r.received_by, r.return_place, r.cancelled_at ? 'ยกเลิกรายการ' : r.return_condition ? A.CONDITION[r.return_condition] : 'ยังไม่คืน', r.cancelled_at ? r.cancel_reason : r.return_note]),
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
