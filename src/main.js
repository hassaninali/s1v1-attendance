import "./style.css";
import { signInAnonymously } from "firebase/auth";
import { collection, doc, setDoc, deleteDoc, getDocs } from "firebase/firestore";
import { auth, db } from "./firebase.js";

/* ============================================================
   0) أخطاء بدء التشغيل
   ============================================================ */
function showStartupError(error) {
  const loading = document.getElementById('loading-screen');
  const appContent = document.getElementById('app-content');
  loading.classList.remove('hidden');
  loading.style.display = 'flex';
  appContent.style.display = 'none';
  loading.innerHTML = '';

  const box = document.createElement('div');
  box.className = 'text-center p-6 bg-red-50 rounded-2xl border border-red-200 max-w-lg';

  const title = document.createElement('p');
  title.className = 'text-red-600 font-bold text-lg mb-2';
  title.textContent = 'تعذر تحميل التطبيق';

  const message = document.createElement('p');
  message.className = 'text-gray-600 text-sm mb-4';
  message.textContent = error?.message || 'خطأ غير معروف';

  const retry = document.createElement('button');
  retry.className = 'bg-indigo-600 hover:bg-indigo-700 text-white font-bold px-5 py-2.5 rounded-xl';
  retry.textContent = 'إعادة المحاولة';
  retry.onclick = () => location.reload();

  box.append(title, message, retry);
  loading.appendChild(box);
}

/* ============================================================
   1) إدارة البيانات
   ============================================================ */
const LOGS_STORAGE_KEY = 'school_attendance_logs_v1'; // السجلات تبقى محلية
let state = { classes: [], logs: [] };
let appStarted = false;

// تحميل البيانات
async function loadData() {
  // 1. تحميل السجلات من LocalStorage
  try {
    const rawLogs = localStorage.getItem(LOGS_STORAGE_KEY);
    if (rawLogs) state.logs = JSON.parse(rawLogs);
  } catch (e) { console.warn('خطأ في تحميل السجلات المحلية', e); }

  // 2. تحميل الصفوف من Firestore
  let querySnapshot;
  let timeoutId;
  try {
    console.log("[diag] getDocs start");
    const timeoutPromise = new Promise((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error('getDocs timeout')), 10000);
    });
    querySnapshot = await Promise.race([
      getDocs(collection(db, "classes")),
      timeoutPromise
    ]);
    console.log("[diag] getDocs resolved", querySnapshot.size);

    state.classes = [];
    querySnapshot.forEach((docSnap) => {
      state.classes.push(docSnap.data());
    });
  } catch (e) {
    console.error("فشل تحميل الصفوف من السحابة أو انتهت المهلة", e);
    throw e;
  } finally {
    clearTimeout(timeoutId);
  }
}

// حفظ السجلات محلياً
function saveLogs() {
  localStorage.setItem(LOGS_STORAGE_KEY, JSON.stringify(state.logs));
}

// حفظ صف واحد إلى Firestore
async function saveClassToCloud(cls) {
  try {
    await setDoc(doc(db, "classes", cls.id), cls);
  } catch (e) {
    console.error("فشل حفظ الصف في السحابة", e);
  }
}

// حذف صف من Firestore
async function deleteClassFromCloud(clsId) {
  try {
    await deleteDoc(doc(db, "classes", clsId));
  } catch (e) {
    console.error("فشل حذف الصف من السحابة", e);
  }
}

function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c =>
    ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
}
function todayISO() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0');
}

function isNativeApp() {
  return Boolean(window.Capacitor?.isNativePlatform?.());
}

async function savePdfNatively(pdf, fileName) {
  const plugins = window.Capacitor?.Plugins || {};
  const Filesystem = plugins.Filesystem;
  const Share = plugins.Share;
  const FileSharer = plugins.FileSharer;

  if (!Filesystem) throw new Error('Filesystem plugin unavailable');

  const dataUri = pdf.output('datauristring');
  const base64 = dataUri.split(',')[1];
  const path = `s1v1/${fileName}`;

  let result;
  try {
    result = await Filesystem.writeFile({
      path,
      data: base64,
      directory: 'DOCUMENTS',
      recursive: true
    });
  } catch (_) {
    result = await Filesystem.writeFile({
      path: fileName,
      data: base64,
      directory: 'CACHE',
      recursive: true
    });
  }

  if (FileSharer?.share) {
    await FileSharer.share({
      filename: fileName,
      contentType: 'application/pdf',
      base64Data: base64,
      base64: base64
    });
    return { uri: result?.uri, shared: true };
  }

  if (Share?.share && result?.uri) {
    await Share.share({
      title: fileName,
      url: result.uri,
      dialogTitle: 'حفظ/مشاركة ملف PDF'
    });
    return { uri: result?.uri, shared: true };
  }

  return { uri: result?.uri, shared: false };
}

function setupNativeBackButton() {
  if (!isNativeApp()) return;
  const App = window.Capacitor?.Plugins?.App;
  if (!App?.addListener) return;

  App.addListener('backButton', () => {
    const classesView = document.getElementById('view-classes');
    const onClasses = classesView && !classesView.classList.contains('hidden');

    if (!onClasses) {
      showView('classes');
      return;
    }

    App.exitApp?.();
  });
}

/* ============================================================
   2) التنقل بين الصفحات
   ============================================================ */
function showView(view) {
  document.querySelectorAll('[data-view]').forEach(b =>
    b.classList.toggle('nav-active', b.dataset.view === view));

  ['classes', 'attendance', 'logs'].forEach(v =>
    document.getElementById('view-' + v).classList.toggle('hidden', v !== view));

  if (view === 'classes')    renderClasses();
  if (view === 'attendance') { renderAttendanceClassSelect(); renderAttendanceStudents(); }
  if (view === 'logs')       renderLogs();
}
document.querySelectorAll('[data-view]').forEach(b =>
  b.addEventListener('click', () => showView(b.dataset.view)));

/* ============================================================
   3) صفحة الصفوف
   ============================================================ */
function renderClasses() {
  const grid  = document.getElementById('classesGrid');
  const empty = document.getElementById('classesEmpty');

  if (!state.classes.length) {
    grid.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');
  grid.innerHTML = state.classes.map(classCardHTML).join('');
}

function classCardHTML(c) {
  const studentsHtml = c.students.length
    ? c.students.map((s, i) => `
        <div class="flex items-center justify-between bg-gray-50 hover:bg-gray-100 rounded-lg px-3 py-2 text-sm transition">
          <span><span class="text-gray-400 ml-2">${i + 1}.</span>${escapeHtml(s.name)}</span>
          <button data-action="delete-student" data-class="${c.id}" data-id="${s.id}"
                  class="text-red-400 hover:text-red-600 font-bold px-1">✕</button>
        </div>`).join('')
    : '<p class="text-sm text-gray-400 text-center py-3">لا يوجد طلاب بعد — استخدم زر استيراد إكسل أو أضف يدوياً</p>';

  return `
  <div class="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden">
    <div class="bg-gradient-to-l from-indigo-50 to-purple-50 p-4 border-b border-gray-200">
      <div class="flex items-start justify-between gap-2">
        <div>
          <h3 class="font-extrabold text-lg text-gray-800">${escapeHtml(c.name)}</h3>
          <p class="text-sm text-gray-500 mt-1">
            عدد الطلاب: <span class="font-bold text-indigo-600">${c.students.length}</span>
          </p>
        </div>
        <button data-action="delete-class" data-id="${c.id}"
                class="text-red-400 hover:text-red-600 hover:bg-red-50 rounded-lg p-2 transition" title="حذف الصف">🗑️</button>
      </div>
    </div>

    <div class="p-4">
      <div class="flex flex-wrap gap-2">
        <label class="cursor-pointer bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold px-3 py-2 rounded-lg transition">
          📥 استيراد إكسل
          <input type="file" accept=".xlsx,.xls,.csv" class="hidden"
                 data-action="import" data-id="${c.id}">
        </label>
        <button data-action="toggle-students" data-id="${c.id}"
                class="bg-gray-100 hover:bg-gray-200 text-gray-700 text-sm font-bold px-3 py-2 rounded-lg transition">
          👥 عرض الطلاب
        </button>
      </div>

      <div id="students-${c.id}" class="hidden mt-4 space-y-2">
        ${studentsHtml}
        <div class="flex gap-2 pt-2">
          <input type="text" placeholder="إضافة طالب يدوياً..." data-manual="${c.id}"
                 class="flex-1 border border-gray-200 rounded-lg px-3 py-2 text-sm outline-none focus:border-indigo-400">
          <button data-action="add-student" data-id="${c.id}"
                  class="bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold px-3 py-2 rounded-lg transition">إضافة</button>
        </div>
      </div>
    </div>
  </div>`;
}

/* --- إنشاء صف --- */
document.getElementById('addClassBtn').addEventListener('click', async () => {
  const input = document.getElementById('classNameInput');
  const name = input.value.trim();
  if (!name) return alert('الرجاء إدخال اسم الصف');

  const newClass = { id: uid(), name, students: [] };
  state.classes.push(newClass);
  renderClasses(); // تحديث فوري للواجهة

  await saveClassToCloud(newClass); // حفظ في السحابة
  input.value = '';
});
document.getElementById('classNameInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') document.getElementById('addClassBtn').click();
});

/* --- استيراد إكسل --- */
function importExcel(classId, file) {
  const cls = state.classes.find(c => c.id === classId);
  if (!cls) return;

  const reader = new FileReader();
  reader.onload = async e => {
    try {
      const wb = XLSX.read(new Uint8Array(e.target.result), { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(ws, { header: 1, blankrows: false, defval: '' });

      const names = extractNames(rows);
      if (!names.length) return alert('لم يتم العثور على أسماء في الملف');

      let added = 0;
      names.forEach(n => {
        const exists = cls.students.some(s => s.name === n);
        if (!exists) { cls.students.push({ id: uid(), name: n }); added++; }
      });

      renderClasses();
      await saveClassToCloud(cls); // حفظ في السحابة

      // فتح قائمة الطلاب تلقائياً
      const panel = document.getElementById('students-' + classId);
      if (panel) panel.classList.remove('hidden');

      alert(`تم استيراد ${added} طالباً بنجاح ✅` + (added < names.length ? `\n(تم تجاهل ${names.length - added} اسم مكرر)` : ''));
    } catch (err) {
      console.error(err);
      alert('تعذّر قراءة الملف. تأكد أنه ملف Excel صالح.');
    }
  };
  reader.readAsArrayBuffer(file);
}

/* استخراج الأسماء بذكاء */
function extractNames(rows) {
  if (!rows.length) return [];
  let nameCol = 0;
  let startRow = 0;
  const header = rows[0] || [];
  const headerIdx = header.findIndex(c =>
    typeof c === 'string' && /اسم|الأسم|الاسم|name|student/i.test(c));

  if (headerIdx >= 0) { nameCol = headerIdx; startRow = 1; }

  const names = [];
  for (let i = startRow; i < rows.length; i++) {
    const row = rows[i] || [];
    let v = row[nameCol];
    if (v == null || String(v).trim() === '') {
      v = row.find(c => c != null && String(c).trim() !== '');
    }
    if (v != null && String(v).trim() !== '') {
      const clean = String(v).trim().replace(/\s+/g, ' ');
      if (!/^\d+$/.test(clean)) names.push(clean);
    }
  }
  return names;
}

/* --- الأحداث (تفويض) --- */
document.addEventListener('change', e => {
  const t = e.target;
  if (t.matches('input[type=file][data-action="import"]')) {
    if (t.files && t.files[0]) importExcel(t.dataset.id, t.files[0]);
    t.value = '';
    return;
  }

  if (t.matches('input[type=checkbox][data-name]')) {
    const label = t.closest('.absent-item');
    const badge = label.querySelector('.absent-badge');
    if (t.checked) {
      label.classList.add('border-red-400', 'bg-red-50');
      label.classList.remove('border-gray-200');
      badge.classList.remove('hidden');
    } else {
      label.classList.remove('border-red-400', 'bg-red-50');
      label.classList.add('border-gray-200');
      badge.classList.add('hidden');
    }
  }
});

document.addEventListener('click', async e => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const action = btn.dataset.action;

  if (action === 'delete-class') {
    const cls = state.classes.find(c => c.id === btn.dataset.id);
    if (!cls) return;
    if (!confirm(`هل تريد حذف بطاقة "${cls.name}" وجميع طلابها؟`)) return;

    state.classes = state.classes.filter(c => c.id !== cls.id);
    renderClasses();
    await deleteClassFromCloud(cls.id); // حذف من السحابة
  }

  if (action === 'toggle-students') {
    const panel = document.getElementById('students-' + btn.dataset.id);
    if (panel) panel.classList.toggle('hidden');
  }

  if (action === 'delete-student') {
    const cls = state.classes.find(c => c.id === btn.dataset.class);
    if (!cls) return;
    cls.students = cls.students.filter(s => s.id !== btn.dataset.id);
    renderClasses();
    await saveClassToCloud(cls); // تحديث السحابة
    const panel = document.getElementById('students-' + cls.id);
    if (panel) panel.classList.remove('hidden');
  }

  if (action === 'add-student') {
    const cls = state.classes.find(c => c.id === btn.dataset.id);
    const input = document.querySelector(`input[data-manual="${btn.dataset.id}"]`);
    if (!cls || !input) return;
    const name = input.value.trim();
    if (!name) return;
    if (cls.students.some(s => s.name === name)) return alert('هذا الاسم موجود مسبقاً');

    cls.students.push({ id: uid(), name });
    renderClasses();
    await saveClassToCloud(cls); // تحديث السحابة
    document.getElementById('students-' + cls.id)?.classList.remove('hidden');
  }

  if (action === 'export-log') {
    const log = state.logs.find(l => l.id === btn.dataset.id);
    if (log) exportLogsPDF([log]);
  }

  if (action === 'export-all') {
    exportLogsPDF(state.logs);
  }

  if (action === 'delete-log') {
    if (!confirm('هل تريد حذف هذا السجل؟')) return;
    state.logs = state.logs.filter(l => l.id !== btn.dataset.id);
    saveLogs(); // حفظ محلي
    renderLogs();
  }
});

/* ============================================================
   4) صفحة تسجيل الغياب
   ============================================================ */
function renderAttendanceClassSelect() {
  const sel = document.getElementById('attClassSelect');
  const current = sel.value;
  sel.innerHTML = '<option value="">— اختر الصف —</option>' +
    state.classes.map(c => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join('');
  if (state.classes.some(c => c.id === current)) sel.value = current;
}

function renderAttendanceStudents() {
  const classId = document.getElementById('attClassSelect').value;
  const box     = document.getElementById('attStudentsBox');
  const empty   = document.getElementById('attEmpty');
  const actions = document.getElementById('attActions');

  if (!classId) {
    box.innerHTML = '';
    actions.classList.add('hidden');
    empty.textContent = 'اختر صفاً لعرض قائمة الطلاب';
    empty.classList.remove('hidden');
    return;
  }

  const cls = state.classes.find(c => c.id === classId);
  if (!cls || !cls.students.length) {
    box.innerHTML = '';
    actions.classList.add('hidden');
    empty.textContent = 'لا يوجد طلاب في هذا الصف — أضفهم من صفحة الصفوف.';
    empty.classList.remove('hidden');
    return;
  }

  empty.classList.add('hidden');
  actions.classList.remove('hidden');

  box.innerHTML = cls.students.map(s => `
    <label class="absent-item flex items-center gap-3 p-3 rounded-xl border-2 border-gray-200 cursor-pointer transition hover:border-indigo-300 select-none">
      <input type="checkbox" class="w-5 h-5 accent-red-600 cursor-pointer" data-name="${escapeHtml(s.name)}">
      <span class="font-semibold text-gray-800">${escapeHtml(s.name)}</span>
      <span class="absent-badge mr-auto text-xs font-extrabold text-red-600 bg-red-50 px-2.5 py-1 rounded-full hidden">غائب</span>
    </label>`).join('');
}

document.getElementById('attClassSelect').addEventListener('change', renderAttendanceStudents);

document.getElementById('clearAttBtn').addEventListener('click', () => {
  document.querySelectorAll('#attStudentsBox input[type=checkbox]').forEach(cb => {
    cb.checked = false;
    cb.dispatchEvent(new Event('change', { bubbles: true }));
  });
});

document.getElementById('saveAttBtn').addEventListener('click', () => {
  const classId = document.getElementById('attClassSelect').value;
  if (!classId) return alert('اختر الصف أولاً');

  const cls = state.classes.find(c => c.id === classId);
  const date = document.getElementById('attDate').value || todayISO();

  const checked = [...document.querySelectorAll('#attStudentsBox input[type=checkbox]:checked')];
  if (!checked.length) return alert('لم تحدد أي طالب غائب');

  state.logs.unshift({
    id: uid(),
    classId,
    className: cls.name,
    date,
    createdAt: new Date().toISOString(),
    absentees: checked.map(cb => cb.dataset.name)
  });

  saveLogs(); // حفظ محلي فقط
  renderAttendanceStudents(); // تصفير التحديد
  showView('logs');
});

/* ============================================================
   5) صفحة السجل
   ============================================================ */
function renderLogs() {
  const list  = document.getElementById('logsList');
  const empty = document.getElementById('logsEmpty');

  if (!state.logs.length) {
    list.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');
  list.innerHTML = state.logs.map(renderLogEntry).join('');
}

function renderLogEntry(log) {
  return `
  <div class="bg-white rounded-2xl shadow-sm border border-gray-200 p-5">
    <div class="flex items-start justify-between gap-3 flex-wrap">
      <div>
        <div class="font-extrabold text-lg text-gray-800">${escapeHtml(log.className)}</div>
        <div class="text-sm text-gray-500 mt-1">📅 التاريخ: ${escapeHtml(log.date)}</div>
      </div>
      <div class="flex items-center gap-2 flex-wrap">
        <span class="bg-red-50 text-red-700 font-bold text-sm px-3 py-1.5 rounded-full">
          ${log.absentees.length} غائب
        </span>
        <button data-action="export-log" data-id="${log.id}"
                class="bg-red-600 hover:bg-red-700 text-white text-sm font-bold px-3 py-1.5 rounded-lg transition">📄 PDF</button>
        <button data-action="delete-log" data-id="${log.id}"
                class="bg-gray-100 hover:bg-gray-200 text-gray-600 text-sm font-bold px-3 py-1.5 rounded-lg transition">حذف</button>
      </div>
    </div>

    <div class="mt-4 flex flex-wrap gap-2">
      ${log.absentees.map(n =>
        `<span class="bg-gray-100 text-gray-700 text-sm px-3 py-1 rounded-lg">${escapeHtml(n)}</span>`
      ).join('')}
    </div>
  </div>`;
}

document.getElementById('exportAllBtn').addEventListener('click', () => exportLogsPDF(state.logs));

/* ============================================================
   6) تصدير PDF
   ============================================================ */
function buildPDFHtml(logs) {
  const total = logs.reduce((s, l) => s + l.absentees.length, 0);

  return `
  <div style="text-align:center;border-bottom:3px solid #4f46e5;padding-bottom:14px;margin-bottom:22px;">
    <h1 style="font-size:26px;font-weight:800;margin:0;color:#1e1b4b;">سجل غياب الطلاب</h1>
    <p style="color:#666;margin:8px 0 0;font-size:13px;">تاريخ التصدير: ${new Date().toLocaleString('ar-EG')}</p>
  </div>

  ${logs.map(log => `
    <div style="border:1px solid #ddd;border-radius:12px;padding:16px;margin-bottom:16px;">
      <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #eee;padding-bottom:10px;margin-bottom:12px;">
        <strong style="font-size:18px;color:#1e1b4b;">${escapeHtml(log.className)}</strong>
        <span style="color:#555;font-size:14px;">التاريخ: ${escapeHtml(log.date)}</span>
      </div>
      <div style="color:#b91c1c;font-weight:800;margin-bottom:10px;font-size:14px;">
        عدد الغائبين: ${log.absentees.length}
      </div>
      <ol style="margin:0;padding-right:22px;line-height:2;font-size:15px;">
        ${log.absentees.map(n => `<li>${escapeHtml(n)}</li>`).join('')}
      </ol>
    </div>`).join('')}

  <div style="text-align:center;color:#555;margin-top:22px;font-size:13px;border-top:1px solid #eee;padding-top:12px;">
    إجمالي السجلات: ${logs.length} &nbsp;|&nbsp; إجمالي الغيابات: ${total}
  </div>`;
}

async function exportLogsPDF(logs) {
  if (!logs || !logs.length) return alert('لا يوجد سجل للتصدير');

  const wrapper = document.createElement('div');
  wrapper.style.cssText =
    'position:fixed;left:-10000px;top:0;width:794px;background:#fff;padding:34px;' +
    'direction:rtl;font-family:Cairo,sans-serif;color:#111;';
  wrapper.innerHTML = buildPDFHtml(logs);
  document.body.appendChild(wrapper);

  try {
    const canvas = await html2canvas(wrapper, { scale: 2, backgroundColor: '#ffffff', useCORS: true });
    const imgData = canvas.toDataURL('image/png');

    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF('p', 'mm', 'a4');

    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();

    const imgW = pageW;
    const imgH = canvas.height * imgW / canvas.width;

    let heightLeft = imgH;
    let position = 0;

    pdf.addImage(imgData, 'PNG', 0, position, imgW, imgH);
    heightLeft -= pageH;

    while (heightLeft > 0) {
      position = heightLeft - imgH;
      pdf.addPage();
      pdf.addImage(imgData, 'PNG', 0, position, imgW, imgH);
      heightLeft -= pageH;
    }

    const fileName = logs.length === 1
      ? `غياب-${logs[0].className}-${logs[0].date}.pdf`
      : `سجل-الغياب-${todayISO()}.pdf`;

    if (isNativeApp()) {
      const saved = await savePdfNatively(pdf, fileName);
      if (!saved?.shared) {
        alert(`تم حفظ الملف:\n${saved?.uri || fileName}`);
      }
    } else {
      pdf.save(fileName);
    }
  } catch (err) {
    console.error(err);
    alert('حدث خطأ أثناء إنشاء ملف PDF');
  } finally {
    document.body.removeChild(wrapper);
  }
}

/* ============================================================
   7) التشغيل و Firebase Auth
   ============================================================ */
async function startApp() {
  if (appStarted) return;
  appStarted = true;

  try {
    document.getElementById('attDate').value = todayISO();
    await loadData(); // تحميل السجلات المحلية وبيانات Firestore

    const loading = document.getElementById('loading-screen');
    const appContent = document.getElementById('app-content');

    console.log('[diag] before hide', {
      loadingClass: loading.className,
      loadingDisplay: getComputedStyle(loading).display,
      appClass: appContent.className,
      appDisplay: getComputedStyle(appContent).display
    });

    loading.classList.add('hidden');
    loading.style.display = 'none';
    appContent.classList.remove('hidden');
    appContent.style.display = 'block';

    console.log('[diag] after hide', {
      loadingClass: loading.className,
      loadingDisplay: getComputedStyle(loading).display,
      appClass: appContent.className,
      appDisplay: getComputedStyle(appContent).display
    });

    showView('classes');
    setupNativeBackButton();
  } catch (e) {
    showStartupError(e);
  } finally {
    document.querySelector('#loading-screen .spinner')?.remove();
  }
}

async function bootstrap() {
  try {
    console.log("[diag] auth ready start");
    await auth.authStateReady();
    console.log("[diag] auth ready", auth.currentUser?.uid ?? null);

    let user = auth.currentUser;

    if (!user) {
      console.log("[diag] signInAnonymously start");
      const credential = await signInAnonymously(auth);
      user = credential.user;
      console.log("[diag] signInAnonymously success", user.uid);
    } else {
      console.log("[diag] using existing user", user.uid);
    }

    console.log("[diag] token start");
    await user.getIdToken();
    console.log("[diag] token ready");

    await startApp();
  } catch (error) {
    console.error("[diag] bootstrap failed", error);
    showStartupError(error);
  }
}

bootstrap();
