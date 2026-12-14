// หน้าผู้ดูแล: ทะเบียนครุภัณฑ์, ผู้ยืม, เจ้าหน้าที่, สติกเกอร์ QR
(function () {
  'use strict';
  const A = window.App;
  const { sb, $, esc, q } = A;
  const match = (obj, keys, text) => !text || keys.some((k) => String(obj[k] ?? '').toLowerCase().includes(text));

  // ---------- ฟอร์มแก้ไขแบบใช้ร่วมกัน ----------
  let editSave = null;
  /** fields: [{key,label,type,col,options,required,readonly}] */
  function openEdit(title, fields, values, onSave) {
    $('editTitle').textContent = title;
    $('editFields').innerHTML = fields.map((f) => {
      const v = values[f.key] ?? '';
      const attrs = `id="ef_${f.key}" class="form-${f.type === 'select' ? 'select' : 'control'}" ${f.required ? 'required' : ''} ${f.readonly ? 'readonly' : ''}`;
      const input = f.type === 'select'
        ? `<select ${attrs}>${f.options.map(([k, t]) => `<option value="${esc(k)}" ${String(v) === String(k) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`
        : f.type === 'textarea' ? `<textarea ${attrs} rows="2">${esc(v)}</textarea>`
          : `<input ${attrs} type="${f.type || 'text'}" value="${esc(v)}" ${f.type === 'number' ? 'step="any" min="0"' : ''} ${f.list ? `list="${f.list}"` : ''}>`;
      return `<div class="col-md-${f.col || 6}"><label class="form-label" for="ef_${f.key}">${esc(f.label)}${f.required ? ' <span class="text-danger">*</span>' : ''}</label>${input}</div>`;
    }).join('');
    editSave = async () => {
      const out = {};
      fields.forEach((f) => {
        if (f.readonly) return;
        let v = $('ef_' + f.key).value.trim();
        if (f.code) v = A.normalizeCode(v);
        out[f.key] = v === '' ? null : (f.type === 'number' ? Number(v) : v);
      });
      await onSave(out);
    };
    bootstrap.Modal.getOrCreateInstance($('editModal')).show();
  }
  document.addEventListener('DOMContentLoaded', () => {
    $('editForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!editSave) return;
      A.loading(true);
      try { await editSave(); bootstrap.Modal.getInstance($('editModal')).hide(); A.toast('บันทึกแล้ว'); } catch (err) { A.alertError(err); } finally { A.loading(false); }
    });
  });

  async function readFile(input) {
    const f = input.files[0]; input.value = '';
    if (!f) return null;
    return A.parseCsv(await f.text());
  }

  // ================= ทะเบียนครุภัณฑ์ =================
  let assets = [];
  const ASSET_COLS = ['code', 'name', 'category', 'model', 'serial_no', 'accessories', 'location', 'acquired_year', 'price', 'note'];
  async function loadAssets() {
    A.loading(true);
    try { assets = await q(sb.from('assets').select('*').order('code').limit(10000)); renderAssets(); renderLabels(); } catch (e) { A.alertError(e); } finally { A.loading(false); }
  }
  function renderAssets() {
    const t = $('assetFilter').value.trim().toLowerCase(); const st = $('assetStatusFilter').value;
    const rows = assets.filter((a) => (!st || a.status === st) && match(a, ['code', 'name', 'category', 'model', 'serial_no', 'location'], t));
    $('assetBody').innerHTML = rows.length ? rows.map((a) => `<tr>
      <td class="fw-bold">${esc(a.code)}</td><td>${esc(a.name)}</td><td>${esc(a.category || '')}</td><td>${esc(a.model || '')}</td>
      <td class="small">${esc(a.serial_no || '')}</td><td>${esc(a.location || '')}</td><td class="text-center">${A.statusBadge(a.status)}</td>
      <td class="text-center"><button class="btn btn-sm btn-outline-success" data-edit="${a.id}"><i class="bi bi-pencil"></i></button></td></tr>`).join('')
      : '<tr><td colspan="8" class="text-center text-muted">ไม่มีข้อมูล</td></tr>';
  }
  function editAsset(a) {
    const isNew = !a;
    a = a || { status: 'available' };
    const statusOpts = Object.entries(A.STATUS).filter(([k]) => k !== 'borrowed' || a.status === 'borrowed').map(([k, [t]]) => [k, t]);
    openEdit(isNew ? 'เพิ่มครุภัณฑ์' : 'แก้ไข ' + a.code, [
      { key: 'code', label: 'เลขครุภัณฑ์ (อังกฤษ/ตัวเลข)', required: true, code: true, col: 4, readonly: !isNew },
      { key: 'name', label: 'ชื่อครุภัณฑ์', required: true, col: 8 },
      { key: 'category', label: 'ประเภท', col: 4, list: 'assetCategoryList' }, { key: 'model', label: 'ยี่ห้อ / รุ่น', col: 4 }, { key: 'serial_no', label: 'Serial No.', col: 4 },
      { key: 'accessories', label: 'อุปกรณ์เสริม (ให้ตรวจตอนยืม-คืน)', col: 12 },
      { key: 'location', label: 'ที่เก็บ', col: 4, list: 'locationList' },
      { key: 'status', label: 'สถานะ', type: 'select', options: statusOpts, col: 4, readonly: a.status === 'borrowed' },
      { key: 'acquired_year', label: 'ปีที่ได้มา (พ.ศ.)', type: 'number', col: 2 }, { key: 'price', label: 'ราคา (บาท)', type: 'number', col: 2 },
      { key: 'note', label: 'หมายเหตุ', type: 'textarea', col: 12 },
    ], a, async (v) => {
      if (isNew) await q(sb.from('assets').insert(v));
      else await q(sb.from('assets').update(v).eq('id', a.id));
      await loadAssets();
    });
    if (a.status === 'borrowed') $('ef_status').disabled = true;
  }
  async function importAssets(input) {
    const rows = await readFile(input);
    if (!rows) return;
    const data = rows.map((r) => Object.fromEntries(ASSET_COLS.map((k) => {
      let v = r[k] ?? ''; if (k === 'code') v = A.normalizeCode(v);
      return [k, v === '' ? null : (k === 'acquired_year' || k === 'price' ? Number(v.replace(/,/g, '')) : v)];
    }))).filter((r) => r.code && r.name);
    if (!data.length) { Swal.fire({ icon: 'warning', text: 'ไม่พบข้อมูลในไฟล์ (ต้องมีคอลัมน์ code และ name)' }); return; }
    const ok = await Swal.fire({ icon: 'question', text: `นำเข้า/อัปเดตครุภัณฑ์ ${data.length} รายการ (เลขซ้ำจะถูกแก้ไขข้อมูล ไม่เปลี่ยนสถานะ)`, showCancelButton: true, confirmButtonText: 'นำเข้า', cancelButtonText: 'ยกเลิก' });
    if (!ok.isConfirmed) return;
    A.loading(true);
    try { await q(sb.from('assets').upsert(data, { onConflict: 'code' })); A.toast(`นำเข้า ${data.length} รายการ`); await loadAssets(); } catch (e) { A.alertError(e); } finally { A.loading(false); }
  }
  async function loadShared() {
    // แผนก/ห้องของผู้ยืมใช้ข้อมูลจากระบบหนังสือเรียน · ที่เก็บแนะนำจากที่เคยกรอกในทะเบียน
    try {
      const [rooms, depts] = await Promise.all([
        q(sb.from('rooms').select('name').order('name')).catch(() => []),
        q(sb.from('options').select('value').eq('kind', 'dept').order('sort')).catch(() => []),
      ]);
      const list = (id, vals) => {
        let dl = $(id); if (!dl) { dl = document.createElement('datalist'); dl.id = id; document.body.appendChild(dl); }
        dl.innerHTML = [...new Set(vals)].map((v) => `<option value="${esc(v)}">`).join('');
      };
      list('locationList', assets.map((a) => a.location).filter(Boolean));
      list('deptList', depts.map((r) => r.value).concat(rooms.map((r) => r.name)));
      list('assetCategoryList', assets.map((a) => a.category).filter(Boolean));
    } catch (e) { /* ไม่มีรายการแนะนำก็ยังพิมพ์เองได้ */ }
  }
  A.pages.assets = {
    init() {
      $('assetStatusFilter').innerHTML += Object.entries(A.STATUS).map(([k, [t]]) => `<option value="${k}">${esc(t)}</option>`).join('');
      $('assetFilter').addEventListener('input', renderAssets);
      $('assetStatusFilter').addEventListener('change', renderAssets);
      $('btnAssetAdd').addEventListener('click', () => editAsset(null));
      $('assetBody').addEventListener('click', (e) => { const b = e.target.closest('[data-edit]'); if (b) editAsset(assets.find((a) => a.id === +b.dataset.edit)); });
      $('assetCsv').addEventListener('change', (e) => importAssets(e.target));
      $('btnAssetSample').addEventListener('click', () => A.downloadCsv('ตัวอย่างนำเข้าครุภัณฑ์.csv', [
        ASSET_COLS,
        ['AV-001', 'เครื่องฉายภาพโปรเจกเตอร์', 'ภาพ', 'Epson EB-X51', 'X5K1234567', 'รีโมท, สาย HDMI, สายไฟ', 'ห้องโสตทัศนูปกรณ์', '2567', '18500', ''],
        ['AV-002', 'ไมโครโฟนไร้สาย', 'เสียง', 'Shure BLX24', '', 'ตัวรับสัญญาณ, ถ่าน 2 ก้อน', 'ห้องโสตทัศนูปกรณ์', '2566', '9800', 'ชุดที่ 1'],
      ]));
    },
    async show() { await loadAssets(); loadShared(); },
  };

  // ================= ผู้ยืม =================
  let borrowers = [];
  const TYPE_FROM_TH = { 'ครู': 'teacher', 'นักศึกษา': 'student', 'นักเรียน': 'student', 'เจ้าหน้าที่': 'staff', 'บุคลากร': 'staff' };
  async function loadBorrowers() {
    A.loading(true);
    try { borrowers = await q(sb.from('borrowers').select('*').order('code').limit(10000)); renderBorrowers(); } catch (e) { A.alertError(e); } finally { A.loading(false); }
  }
  function renderBorrowers() {
    const t = $('borrowerFilter').value.trim().toLowerCase(); const ty = $('borrowerTypeFilter').value; const all = $('borrowerShowInactive').checked;
    const rows = borrowers.filter((b) => (all || b.active) && (!ty || b.type === ty) && match(b, ['code', 'full_name', 'department', 'phone'], t));
    $('borrowerBody').innerHTML = rows.length ? rows.map((b) => `<tr class="${b.active ? '' : 'text-muted'}">
      <td class="fw-bold">${esc(b.code)}</td><td>${esc(b.full_name)}</td><td>${esc(A.BORROWER_TYPE[b.type])}</td>
      <td>${esc(b.department || '')}</td><td>${esc(b.phone || '')}</td>
      <td class="text-center">${b.active ? '<i class="bi bi-check-circle-fill text-success"></i>' : '<i class="bi bi-x-circle text-secondary"></i>'}</td>
      <td class="text-center"><button class="btn btn-sm btn-outline-success" data-edit="${b.id}"><i class="bi bi-pencil"></i></button></td></tr>`).join('')
      : '<tr><td colspan="7" class="text-center text-muted">ไม่มีข้อมูล</td></tr>';
  }
  function editBorrower(b) {
    const isNew = !b;
    b = b || { type: 'student', active: 'true' };
    openEdit(isNew ? 'เพิ่มผู้ยืม' : 'แก้ไข ' + b.code, [
      { key: 'code', label: 'รหัส (เช่น รหัสนักศึกษา, T001)', required: true, code: true, col: 4, readonly: !isNew },
      { key: 'full_name', label: 'ชื่อ-สกุล', required: true, col: 8 },
      { key: 'type', label: 'ประเภท', type: 'select', options: Object.entries(A.BORROWER_TYPE), col: 4 },
      { key: 'department', label: 'แผนก / ห้อง', col: 4, list: 'deptList' }, { key: 'phone', label: 'เบอร์โทร', col: 4 },
      { key: 'active', label: 'ใช้งาน', type: 'select', options: [['true', 'ใช้งาน'], ['false', 'ปิดใช้งาน']], col: 4 },
    ], { ...b, active: String(b.active) }, async (v) => {
      v.active = v.active !== 'false';
      if (isNew) await q(sb.from('borrowers').insert(v));
      else await q(sb.from('borrowers').update(v).eq('id', b.id));
      await loadBorrowers(); A.pages.borrow.reloadBorrowers();
    });
  }
  async function importBorrowers(input) {
    const rows = await readFile(input);
    if (!rows) return;
    const data = rows.map((r) => ({
      code: A.normalizeCode(r.code), full_name: r.full_name || r.name || '',
      type: TYPE_FROM_TH[r.type] || (['teacher', 'student', 'staff'].includes(r.type) ? r.type : 'student'),
      department: r.department || null, phone: r.phone || null,
    })).filter((r) => r.code && r.full_name);
    if (!data.length) { Swal.fire({ icon: 'warning', text: 'ไม่พบข้อมูลในไฟล์ (ต้องมีคอลัมน์ code และ full_name)' }); return; }
    const ok = await Swal.fire({ icon: 'question', text: `นำเข้า/อัปเดตผู้ยืม ${data.length} รายการ`, showCancelButton: true, confirmButtonText: 'นำเข้า', cancelButtonText: 'ยกเลิก' });
    if (!ok.isConfirmed) return;
    A.loading(true);
    try { await q(sb.from('borrowers').upsert(data, { onConflict: 'code' })); A.toast(`นำเข้า ${data.length} รายการ`); await loadBorrowers(); A.pages.borrow.reloadBorrowers(); } catch (e) { A.alertError(e); } finally { A.loading(false); }
  }
  async function syncPeople() {
    const ok = await Swal.fire({ icon: 'question', titleText: 'ดึงรายชื่อจากระบบหนังสือเรียน',
      text: 'เพิ่มครูและบุคลากรที่ยังไม่มีในรายชื่อผู้ยืม (ครูได้รหัส T001…, บุคลากรได้ S001…) แก้รหัสภายหลังได้', showCancelButton: true, confirmButtonText: 'ดึงรายชื่อ', cancelButtonText: 'ยกเลิก' });
    if (!ok.isConfirmed) return;
    A.loading(true);
    try { const r = await q(sb.rpc('av_sync_people')); A.toast(`เพิ่มผู้ยืม ${r.added} คน`); await loadBorrowers(); A.pages.borrow.reloadBorrowers(); } catch (e) { A.alertError(e); } finally { A.loading(false); }
  }
  A.pages.borrowers = {
    init() {
      $('borrowerTypeFilter').innerHTML += Object.entries(A.BORROWER_TYPE).map(([k, t]) => `<option value="${k}">${esc(t)}</option>`).join('');
      ['borrowerFilter'].forEach((id) => $(id).addEventListener('input', renderBorrowers));
      ['borrowerTypeFilter', 'borrowerShowInactive'].forEach((id) => $(id).addEventListener('change', renderBorrowers));
      $('btnBorrowerAdd').addEventListener('click', () => editBorrower(null));
      $('borrowerBody').addEventListener('click', (e) => { const b = e.target.closest('[data-edit]'); if (b) editBorrower(borrowers.find((x) => x.id === +b.dataset.edit)); });
      $('borrowerCsv').addEventListener('change', (e) => importBorrowers(e.target));
      $('btnBorrowerSample').addEventListener('click', () => A.downloadCsv('ตัวอย่างนำเข้าผู้ยืม.csv', [
        ['code', 'full_name', 'type', 'department', 'phone'],
        ['6730101001', 'นายตัวอย่าง นักศึกษา', 'นักศึกษา', 'ปวช.1/1 ช่างยนต์', '0800000000'],
        ['S002', 'นางสาวตัวอย่าง เจ้าหน้าที่', 'เจ้าหน้าที่', 'งานวิทยบริการฯ', ''],
      ]));
      $('btnSyncPeople').addEventListener('click', syncPeople);
    },
    async show() { await loadBorrowers(); loadShared(); },
  };

  // ================= เจ้าหน้าที่ =================
  async function loadStaff() {
    A.loading(true);
    try {
      const rows = await q(sb.from('profiles').select('*').order('created_at'));
      $('staffBody').innerHTML = rows.map((p) => {
        const me = p.id === A.user.id;
        return `<tr data-id="${p.id}">
        <td><input class="form-control form-control-sm st-name" value="${esc(p.full_name)}" maxlength="120">${me ? '<span class="small text-success">(บัญชีนี้)</span>' : ''}</td>
        <td><select class="form-select form-select-sm st-role" ${me ? 'disabled' : ''}><option value="staff" ${p.role === 'staff' ? 'selected' : ''}>เจ้าหน้าที่</option><option value="admin" ${p.role === 'admin' ? 'selected' : ''}>ผู้ดูแลระบบ</option></select></td>
        <td class="text-center"><div class="form-check form-switch d-inline-block"><input class="form-check-input st-active" type="checkbox" ${p.active ? 'checked' : ''} ${me ? 'disabled' : ''}></div></td>
        <td class="small">${esc(A.fmtDateTime(p.created_at))}</td></tr>`;
      }).join('') || '<tr><td colspan="4" class="text-center text-muted">ไม่มีข้อมูล</td></tr>';
    } catch (e) { A.alertError(e); } finally { A.loading(false); }
  }
  async function saveStaff(e) {
    const tr = e.target.closest('tr[data-id]');
    if (!tr) return;
    const v = { full_name: tr.querySelector('.st-name').value.trim(), role: tr.querySelector('.st-role').value, active: tr.querySelector('.st-active').checked };
    try { await q(sb.from('profiles').update(v).eq('id', tr.dataset.id)); A.toast('บันทึกแล้ว'); } catch (err) { A.alertError(err); loadStaff(); }
  }
  A.pages.staff = { init() { $('staffBody').addEventListener('change', saveStaff); }, show: loadStaff };

  // ================= สติกเกอร์ QR =================
  const picked = new Set();
  function renderLabels() {
    const t = ($('labelFilter').value || '').trim().toLowerCase();
    const rows = assets.filter((a) => a.status !== 'disposed' && match(a, ['code', 'name'], t));
    $('labelBody').innerHTML = rows.map((a) => `<tr><td class="text-center"><input type="checkbox" class="form-check-input lb-pick" value="${esc(a.code)}" ${picked.has(a.code) ? 'checked' : ''}></td>
      <td class="fw-bold">${esc(a.code)}</td><td>${esc(a.name)}</td><td class="text-center">${A.statusBadge(a.status)}</td></tr>`).join('')
      || '<tr><td colspan="4" class="text-center text-muted">ไม่มีข้อมูล</td></tr>';
    $('labelAll').checked = rows.length > 0 && rows.every((a) => picked.has(a.code));
  }
  function printLabels() {
    const list = assets.filter((a) => picked.has(a.code));
    if (!list.length) { Swal.fire({ icon: 'info', text: 'ยังไม่ได้เลือกครุภัณฑ์' }); return; }
    const cell = (a) => {
      const qr = qrcode(0, 'M'); qr.addData(a.code); qr.make();
      return `<div class="label-cell">${qr.createSvgTag({ cellSize: 3, margin: 0, scalable: true })}<div><div class="lc-code">${esc(a.code)}</div><div class="lc-name">${esc(a.name)}</div></div></div>`;
    };
    const sheets = [];
    for (let i = 0; i < list.length; i += 24) sheets.push(`<div class="label-sheet label-grid">${list.slice(i, i + 24).map(cell).join('')}</div>`);
    $('printArea').innerHTML = sheets.join('');
    document.body.classList.add('printing');
    const done = () => { document.body.classList.remove('printing'); $('printArea').innerHTML = ''; removeEventListener('afterprint', done); };
    addEventListener('afterprint', done);
    setTimeout(() => window.print(), 50);
  }
  A.pages.labels = {
    init() {
      $('labelFilter').addEventListener('input', renderLabels);
      $('labelBody').addEventListener('change', (e) => { if (e.target.classList.contains('lb-pick')) { e.target.checked ? picked.add(e.target.value) : picked.delete(e.target.value); renderLabels(); } });
      $('labelAll').addEventListener('change', (e) => {
        document.querySelectorAll('#labelBody .lb-pick').forEach((c) => { e.target.checked ? picked.add(c.value) : picked.delete(c.value); });
        renderLabels();
      });
      $('btnLabelPrint').addEventListener('click', printLabels);
    },
    show: loadAssets,
  };
})();
