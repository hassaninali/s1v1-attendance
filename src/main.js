import "./style.css";
import "./register.css";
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
let editingTarget = null;
let currentLogId = null;
let addNameType = 'absent';
let pdfExportBusy = false;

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

function setupNativeBottomNav() {
  if (!isNativeApp()) return;
  document.documentElement.classList.add('native-app');

  if (document.getElementById('nativeBottomNav')) return;

  const headerNav = document.querySelector('header nav');
  if (headerNav) headerNav.style.display = 'none';

  const origSettingsBtn = document.getElementById('settingsBtn');
  if (origSettingsBtn) origSettingsBtn.style.display = 'none';

  const icons = {
    grid: '<rect x="3" y="3" width="7" height="7"></rect><rect x="14" y="3" width="7" height="7"></rect><rect x="14" y="14" width="7" height="7"></rect><rect x="3" y="14" width="7" height="7"></rect>',
    checkSquare: '<polyline points="9 11 12 14 22 4"></polyline><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path>',
    fileText: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline>',
    settings: '<circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path>'
  };

  const items = [
    { view: 'classes', label: 'الصفوف', icon: icons.grid },
    { view: 'attendance', label: 'الغياب', icon: icons.checkSquare },
    { view: 'logs', label: 'السجل', icon: icons.fileText },
    { settings: true, label: 'الإعدادات', icon: icons.settings }
  ];

  const bar = document.createElement('div');
  bar.className = 'native-bottom-nav';
  bar.id = 'nativeBottomNav';
  bar.innerHTML = items.map(item => `
    <button type="button"
            ${item.view ? `data-view="${item.view}"` : ''}
            ${item.settings ? 'data-native-settings="true"' : ''}
            aria-label="${item.label}">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
           stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${item.icon}</svg>
      <span>${item.label}</span>
    </button>`).join('');

  document.body.appendChild(bar);

  bar.querySelectorAll('button[data-view]').forEach(btn => {
    btn.addEventListener('click', () => showView(btn.dataset.view));
  });
  bar.querySelector('button[data-native-settings]')?.addEventListener('click', () => {
    origSettingsBtn?.click();
  });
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
   1b) الإعدادات + سجل الغيابات الدوار
   ============================================================ */
const LOGO_STORAGE_KEY = 'school_logo_dataurl';
const ACADEMIC_YEAR_KEY = 'school_academic_year';
const DEFAULT_ACADEMIC_YEAR = '٢٠٢٦-٢٠٢٧';
const ARABIC_WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const ARABIC_INDIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];

const DEFAULT_EMBLEM_SVG = `
  <svg viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg" width="100%" height="100%">
    <defs>
      <path id="regTextCircleTop" d="M 30,100 A 70,70 0 1,1 170,100" />
      <path id="regTextCircleBottom" d="M 170,100 A 70,70 0 1,1 30,100" />
      <linearGradient id="regGoldGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#fde047"/>
        <stop offset="50%" stop-color="#eab308"/>
        <stop offset="100%" stop-color="#a16207"/>
      </linearGradient>
      <linearGradient id="regBlueGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#38bdf8"/>
        <stop offset="100%" stop-color="#0369a1"/>
      </linearGradient>
      <linearGradient id="regGreenGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#4ade80"/>
        <stop offset="100%" stop-color="#15803d"/>
      </linearGradient>
    </defs>
    <circle cx="100" cy="100" r="96" fill="url(#regGoldGrad)" stroke="#78350f" stroke-width="2"/>
    <circle cx="100" cy="100" r="88" fill="url(#regBlueGrad)" stroke="#fff" stroke-width="2"/>
    <circle cx="100" cy="100" r="82" fill="#f8fafc" stroke="#1e3a8a" stroke-width="1.5"/>
    <circle cx="100" cy="100" r="76" fill="url(#regGreenGrad)" stroke="url(#regGoldGrad)" stroke-width="4"/>
    <text font-family="Cairo, sans-serif" font-size="11.5" font-weight="800" fill="#ffffff" letter-spacing="0.5">
      <textPath href="#regTextCircleTop" startOffset="50%" text-anchor="middle">وزارة التربية - سجل الغيابات الدوار</textPath>
    </text>
    <text font-family="Cairo, sans-serif" font-size="10.5" font-weight="700" fill="#fef08a" letter-spacing="0.4">
      <textPath href="#regTextCircleBottom" startOffset="50%" text-anchor="middle">العام الدراسي ٢٠٢٦ - ٢٠٢٧</textPath>
    </text>
    <circle cx="100" cy="100" r="52" fill="#ffffff" stroke="#eab308" stroke-width="3"/>
    <circle cx="100" cy="100" r="45" fill="#eff6ff" stroke="#15803d" stroke-width="2" stroke-dasharray="4 2"/>
    <path d="M 72,108 Q 85,98 100,106 Q 115,98 128,108 L 128,122 Q 115,112 100,120 Q 85,112 72,122 Z"
          fill="#fef3c7" stroke="#92400e" stroke-width="2" stroke-linejoin="round"/>
    <line x1="100" y1="106" x2="100" y2="120" stroke="#92400e" stroke-width="2"/>
    <circle cx="100" cy="78" r="12" fill="url(#regGoldGrad)" stroke="#92400e" stroke-width="1.5"/>
    <g stroke="#eab308" stroke-width="2.2" stroke-linecap="round">
      <line x1="100" y1="60" x2="100" y2="65"/>
      <line x1="86" y1="66" x2="90" y2="70"/>
      <line x1="114" y1="66" x2="110" y2="70"/>
      <line x1="78" y1="78" x2="83" y2="78"/>
      <line x1="122" y1="78" x2="117" y2="78"/>
    </g>
    <path d="M100 72 L102.2 76.8 L107.5 77.4 L103.5 81.1 L104.6 86.2 L100 83.6 L95.4 86.2 L96.5 81.1 L92.5 77.4 L97.8 76.8 Z"
          fill="#b91c1c"/>
    <g fill="none" stroke="#15803d" stroke-width="2" stroke-linecap="round">
      <path d="M 58,118 Q 54,100 66,84"/>
      <path d="M 142,118 Q 146,100 134,84"/>
    </g>
    <g fill="#16a34a">
      <ellipse cx="60" cy="108" rx="4" ry="1.8" transform="rotate(-30 60 108)"/>
      <ellipse cx="59" cy="98" rx="4" ry="1.8" transform="rotate(-45 59 98)"/>
      <ellipse cx="62" cy="88" rx="4" ry="1.8" transform="rotate(-60 62 88)"/>
      <ellipse cx="140" cy="108" rx="4" ry="1.8" transform="rotate(30 140 108)"/>
      <ellipse cx="141" cy="98" rx="4" ry="1.8" transform="rotate(45 141 98)"/>
      <ellipse cx="138" cy="88" rx="4" ry="1.8" transform="rotate(60 138 88)"/>
    </g>
  </svg>`;

function toArabicIndicDigits(value) {
  return String(value ?? '').replace(/\d/g, d => ARABIC_INDIC_DIGITS[Number(d)]);
}

function getAcademicYear() {
  try {
    const value = localStorage.getItem(ACADEMIC_YEAR_KEY);
    const trimmed = String(value ?? '').trim();
    return trimmed || DEFAULT_ACADEMIC_YEAR;
  } catch {
    return DEFAULT_ACADEMIC_YEAR;
  }
}

function setAcademicYear(value) {
  const trimmed = String(value ?? '').trim();
  try {
    if (trimmed) localStorage.setItem(ACADEMIC_YEAR_KEY, trimmed);
    else localStorage.removeItem(ACADEMIC_YEAR_KEY);
  } catch (e) {
    console.warn('تعذر حفظ العام الدراسي', e);
  }
}

function getSchoolLogo() {
  try {
    const value = localStorage.getItem(LOGO_STORAGE_KEY);
    return value && value.startsWith('data:image/') ? value : null;
  } catch {
    return null;
  }
}

function setSchoolLogo(dataUrl) {
  try {
    localStorage.setItem(LOGO_STORAGE_KEY, dataUrl);
  } catch (e) {
    console.warn('تعذر حفظ الشعار', e);
    alert('تعذر حفظ الشعار');
  }
}

function removeSchoolLogo() {
  try {
    localStorage.removeItem(LOGO_STORAGE_KEY);
  } catch (e) {
    console.warn('تعذر حذف الشعار', e);
  }
}

function updateLogoPreview() {
  const img = document.getElementById('logoPreviewImg');
  const empty = document.getElementById('logoPreviewEmpty');
  const removeBtn = document.getElementById('removeLogoBtn');
  if (!img || !empty) return;

  const logo = getSchoolLogo();
  if (logo) {
    img.src = logo;
    img.classList.remove('hidden');
    empty.classList.add('hidden');
    removeBtn?.classList.remove('hidden');
  } else {
    img.removeAttribute('src');
    img.classList.add('hidden');
    empty.classList.remove('hidden');
    removeBtn?.classList.add('hidden');
  }
}

function openSettingsModal() {
  const modal = document.getElementById('settingsModal');
  const yearInput = document.getElementById('academicYearInput');
  if (!modal) return;
  if (yearInput) yearInput.value = getAcademicYear();
  updateLogoPreview();
  modal.classList.remove('hidden');
}

function closeSettingsModal() {
  document.getElementById('settingsModal')?.classList.add('hidden');
}

function setupSettingsUI() {
  const btn = document.getElementById('settingsBtn');
  const modal = document.getElementById('settingsModal');
  const overlay = document.getElementById('settingsOverlay');
  const closeBtn = document.getElementById('closeSettingsBtn');
  const yearInput = document.getElementById('academicYearInput');
  const logoInput = document.getElementById('logoInput');
  const removeLogoBtn = document.getElementById('removeLogoBtn');

  btn?.addEventListener('click', openSettingsModal);
  overlay?.addEventListener('click', closeSettingsModal);
  closeBtn?.addEventListener('click', closeSettingsModal);

  yearInput?.addEventListener('input', (e) => setAcademicYear(e.target.value));
  yearInput?.addEventListener('blur', (e) => {
    setAcademicYear(e.target.value);
    e.target.value = getAcademicYear();
  });

  logoInput?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      alert('الرجاء اختيار صورة صالحة');
      return;
    }
    if (file.size > 1000000) {
      alert('حجم الصورة كبير جداً (الحد الأقصى 1MB)');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (!dataUrl.startsWith('data:image/')) {
        alert('الرجاء اختيار صورة صالحة');
        return;
      }
      setSchoolLogo(dataUrl);
      updateLogoPreview();
    };
    reader.onerror = () => alert('الرجاء اختيار صورة صالحة');
    reader.readAsDataURL(file);
  });

  removeLogoBtn?.addEventListener('click', () => {
    removeSchoolLogo();
    updateLogoPreview();
  });
}

function closeEditModal() {
  editingTarget = null;
  document.getElementById('editModal').classList.add('hidden');
}

function openEditModal({ type, classId, studentId, title, value }) {
  editingTarget = { type, classId, studentId };
  document.getElementById('editModalTitle').textContent = title;
  const input = document.getElementById('editInput');
  input.value = value ?? '';
  document.getElementById('editModal').classList.remove('hidden');
  input.focus();
  input.select();
}

function refreshAttendanceIfActive() {
  if (document.getElementById('view-attendance')?.classList.contains('hidden')) return;
  renderAttendanceClassSelect();
  renderAttendanceStudents();
}

async function saveEdit() {
  if (!editingTarget) return;
  const name = document.getElementById('editInput').value.trim();

  if (editingTarget.type === 'class') {
    if (!name) return alert('الرجاء إدخال اسم الصف');
    const cls = state.classes.find(c => c.id === editingTarget.classId);
    if (!cls) return closeEditModal();

    cls.name = name;
    state.logs.forEach(log => {
      if (log.classId === cls.id) log.className = name;
    });
    saveLogs();
    renderClasses();
    renderLogs();
    refreshAttendanceIfActive();
    await saveClassToCloud(cls);
    closeEditModal();
    return;
  }

  if (editingTarget.type === 'student') {
    if (!name) return alert('الرجاء إدخال اسم الطالب');
    const cls = state.classes.find(c => c.id === editingTarget.classId);
    const student = cls?.students.find(s => s.id === editingTarget.studentId);
    if (!cls || !student) return closeEditModal();
    if (cls.students.some(s => s.id !== student.id && s.name === name)) return alert('هذا الاسم موجود مسبقاً');

    student.name = name;
    await saveClassToCloud(cls);
    renderClasses();
    refreshAttendanceIfActive();
    document.getElementById('students-' + cls.id)?.classList.remove('hidden');
    closeEditModal();
  }
}

/* --- سجلات الغياب: توحيد/إصلاح بدون تغيير تنسيق PDF --- */
function dedupeNames(names) {
  const out = [];
  const seen = new Set();
  (Array.isArray(names) ? names : []).forEach(value => {
    const name = String(value ?? '').trim();
    if (!name || seen.has(name)) return;
    seen.add(name);
    out.push(name);
  });
  return out;
}

function mergeAbsentees(...arrays) {
  return dedupeNames(arrays.flatMap(arr => Array.isArray(arr) ? arr : []));
}

function mergeLeaves(...arrays) {
  return dedupeNames(arrays.flatMap(arr => Array.isArray(arr) ? arr : []));
}

function getLogLeaves(log) {
  return dedupeNames(log?.leaves);
}

function hasLogEntries(log) {
  return (Array.isArray(log?.absentees) && log.absentees.length > 0) ||
         (Array.isArray(log?.leaves) && log.leaves.length > 0);
}

function isNoAbsenceLog(log) {
  return log?.noAbsence === true;
}

function isExportableLog(log) {
  return hasLogEntries(log) || isNoAbsenceLog(log);
}

function mergedNoAbsence(sorted) {
  if (sorted.some(l => hasLogEntries(l))) return false;
  return sorted.some(l => isNoAbsenceLog(l));
}

function resolveLogConflicts(absentees, leaves, precedence = 'leave-wins') {
  const a = dedupeNames(absentees);
  const l = dedupeNames(leaves);
  if (precedence === 'leave-wins') {
    const leaveSet = new Set(l);
    return { absentees: a.filter(n => !leaveSet.has(n)), leaves: l };
  }
  const absentSet = new Set(a);
  return { absentees: a, leaves: l.filter(n => !absentSet.has(n)) };
}

function sameNames(a, b) {
  const x = Array.isArray(a) ? a : [];
  const y = Array.isArray(b) ? b : [];
  return x.length === y.length && x.every((v, i) => String(v ?? '') === String(y[i] ?? ''));
}

function compareLogsByCreatedAt(a, b) {
  const ca = String(a?.createdAt || '');
  const cb = String(b?.createdAt || '');
  if (ca !== cb) return ca.localeCompare(cb);
  return String(a?.id || '').localeCompare(String(b?.id || ''));
}

function findClassForLog(log) {
  if (!log) return null;
  const byId = log.classId ? state.classes.find(c => c.id === log.classId) : null;
  if (byId) return byId;
  const name = String(log.className || '').trim();
  return name ? state.classes.find(c => c.name === name) || null : null;
}

function logIdentity(log, cls) {
  const id = cls?.id || '';
  const name = id ? '' : String(log?.className || '').trim();
  return `${id || name}|${String(log?.date || '').trim()}`;
}

function findLogForClassDate(classId, className, date) {
  const targetDate = String(date || '').trim();
  const byId = classId ? state.logs.find(l => l.date === targetDate && l.classId === classId) : null;
  if (byId) return byId;
  const name = String(className || '').trim();
  return name
    ? state.logs.find(l => l.date === targetDate && String(l.className || '').trim() === name) || null
    : null;
}

function getLogRoster(log) {
  if (!log) return null;
  const byId = log.classId ? state.classes.find(c => c.id === log.classId) : null;
  if (byId) return byId.students.map(s => String(s.name ?? ''));
  const name = String(log.className || '').trim();
  const byName = name ? state.classes.find(c => c.name === name) : null;
  if (byName) return byName.students.map(s => String(s.name ?? ''));
  if (Array.isArray(log.studentsSnapshot)) {
    return log.studentsSnapshot.map(n => String(n ?? '').trim()).filter(Boolean);
  }
  return null;
}

function mergeLogsForExport(logs) {
  const groups = new Map();
  (Array.isArray(logs) ? logs : []).forEach(log => {
    if (!log || !isExportableLog(log)) return;
    const date = String(log.date || '').trim();
    if (!date) return;
    const cls = findClassForLog(log);
    const key = logIdentity(log, cls);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(log);
  });

  return [...groups.values()].map(group => {
    const sorted = [...group].sort(compareLogsByCreatedAt);
    const base = { ...sorted[0] };
    const resolved = resolveLogConflicts(
      mergeAbsentees(...sorted.map(l => l.absentees)),
      mergeLeaves(...sorted.map(l => getLogLeaves(l))),
      'leave-wins'
    );
    base.absentees = resolved.absentees;
    base.leaves = resolved.leaves;
    base.noAbsence = mergedNoAbsence(sorted);
    base.studentsSnapshot = Array.isArray(base.studentsSnapshot) ? [...base.studentsSnapshot] : base.studentsSnapshot;
    if (!String(base.className || '').trim()) {
      const withName = sorted.find(l => String(l.className || '').trim());
      if (withName) base.className = withName.className;
    }
    if (!Array.isArray(base.studentsSnapshot) || !base.studentsSnapshot.length) {
      const withSnapshot = sorted.find(l => Array.isArray(l.studentsSnapshot) && l.studentsSnapshot.length);
      if (withSnapshot) base.studentsSnapshot = [...withSnapshot.studentsSnapshot];
    }
    return base;
  });
}

function repairAndMergeLogs() {
  if (!Array.isArray(state.logs)) {
    state.logs = [];
    saveLogs();
    return;
  }

  let changed = false;

  state.logs.forEach(log => {
    if (!log || typeof log !== 'object') return;

    const cls = findClassForLog(log);
    if (cls) {
      if (log.classId !== cls.id) {
        log.classId = cls.id;
        changed = true;
      }
      if (!String(log.className || '').trim()) {
        log.className = cls.name;
        changed = true;
      }
      const roster = cls.students.map(s => String(s.name ?? ''));
      if (!sameNames(log.studentsSnapshot, roster)) {
        log.studentsSnapshot = roster;
        changed = true;
      }
    }

    const original = Array.isArray(log.absentees) ? log.absentees : null;
    const cleaned = dedupeNames(original);
    if (!original || !sameNames(original, cleaned)) {
      log.absentees = cleaned;
      changed = true;
    }

    const originalLeaves = Array.isArray(log.leaves) ? log.leaves : null;
    const cleanedLeaves = dedupeNames(originalLeaves);
    if (!originalLeaves || !sameNames(originalLeaves, cleanedLeaves)) {
      log.leaves = cleanedLeaves;
      changed = true;
    }

    const resolved = resolveLogConflicts(log.absentees, log.leaves, 'leave-wins');
    if (!sameNames(log.absentees, resolved.absentees) || !sameNames(log.leaves, resolved.leaves)) {
      log.absentees = resolved.absentees;
      log.leaves = resolved.leaves;
      changed = true;
    }

    const wantNoAbsence = log.noAbsence === true;
    if (log.noAbsence !== wantNoAbsence) {
      log.noAbsence = wantNoAbsence;
      changed = true;
    }
    if (wantNoAbsence && hasLogEntries(log)) {
      log.noAbsence = false;
      changed = true;
    }
  });

  const groups = new Map();
  state.logs.forEach(log => {
    const cls = findClassForLog(log);
    const key = logIdentity(log, cls);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(log);
  });

  const merged = [];
  groups.forEach(group => {
    if (group.length === 1) {
      merged.push(group[0]);
      return;
    }

    const sorted = [...group].sort(compareLogsByCreatedAt);
    const base = sorted[0];
    const resolved = resolveLogConflicts(
      mergeAbsentees(...sorted.map(l => l.absentees)),
      mergeLeaves(...sorted.map(l => getLogLeaves(l))),
      'leave-wins'
    );
    if (!sameNames(base.absentees, resolved.absentees)) {
      base.absentees = resolved.absentees;
      changed = true;
    }
    if (!sameNames(base.leaves, resolved.leaves)) {
      base.leaves = resolved.leaves;
      changed = true;
    }
    const wantNoAbsence = mergedNoAbsence(sorted);
    if (base.noAbsence !== wantNoAbsence) {
      base.noAbsence = wantNoAbsence;
      changed = true;
    }
    if (!String(base.className || '').trim()) {
      const withName = sorted.find(l => String(l.className || '').trim());
      if (withName) {
        base.className = withName.className;
        changed = true;
      }
    }
    if (!Array.isArray(base.studentsSnapshot) || !base.studentsSnapshot.length) {
      const withSnapshot = sorted.find(l => Array.isArray(l.studentsSnapshot) && l.studentsSnapshot.length);
      if (withSnapshot) {
        base.studentsSnapshot = [...withSnapshot.studentsSnapshot];
        changed = true;
      }
    }
    merged.push(base);
  });

  if (merged.length !== state.logs.length) changed = true;
  state.logs = merged;
  if (changed) saveLogs();
}

function currentLog() {
  return state.logs.find(l => l.id === currentLogId) || null;
}

function renderAddNameList() {
  const log = currentLog();
  document.getElementById('addNameTitle').textContent = `إضافة اسم - ${log?.className || ''}`;

  const list = document.getElementById('addNameList');
  if (!log) {
    list.innerHTML = '';
    return;
  }

  const toggle = `
    <div class="flex gap-2 mb-3 sticky top-0 bg-white pb-1">
      <button type="button" data-action="set-add-type" data-type="absent"
              class="flex-1 text-xs font-bold px-3 py-1.5 rounded-lg transition ${addNameType === 'absent' ? 'bg-red-600 text-white' : 'bg-gray-100 text-gray-600'}">غائب</button>
      <button type="button" data-action="set-add-type" data-type="leave"
              class="flex-1 text-xs font-bold px-3 py-1.5 rounded-lg transition ${addNameType === 'leave' ? 'bg-amber-500 text-white' : 'bg-gray-100 text-gray-600'}">إجازة</button>
    </div>`;

  const roster = getLogRoster(log);
  if (roster === null) {
    list.innerHTML = toggle + '<p class="text-sm text-gray-400 text-center py-4">لا توجد قائمة طلاب متاحة لهذا السجل — يمكنك إضافة الاسم يدوياً</p>';
    return;
  }
  if (!roster.length) {
    list.innerHTML = toggle + '<p class="text-sm text-gray-400 text-center py-4">لا يوجد طلاب في هذا الصف</p>';
    return;
  }

  const leaves = getLogLeaves(log);
  list.innerHTML = toggle + roster.map((name, i) => {
    const added = log.absentees.includes(name) || leaves.includes(name);
    return `
      <div class="flex items-center justify-between bg-gray-50 rounded-lg px-3 py-2 text-sm">
        <span class="font-semibold text-gray-700">${escapeHtml(name)}</span>
        <button data-action="add-roster-student" data-index="${i}"
                class="${added ? 'bg-gray-200 text-gray-400 cursor-not-allowed' : 'bg-indigo-600 hover:bg-indigo-700 text-white'} text-xs font-bold px-3 py-1.5 rounded-lg transition"
                ${added ? 'disabled' : ''}>${added ? 'مضاف' : 'إضافة'}</button>
      </div>`;
  }).join('');
}

function openAddNameModal(logId) {
  currentLogId = logId;
  addNameType = 'absent';
  document.getElementById('addNameInput').value = '';
  renderAddNameList();
  document.getElementById('addNameModal').classList.remove('hidden');
}

function closeAddNameModal() {
  document.getElementById('addNameModal').classList.add('hidden');
  currentLogId = null;
}

function addManualName() {
  const log = currentLog();
  if (!log) return;
  const input = document.getElementById('addNameInput');
  const names = dedupeNames([input.value]);
  if (!names.length) return alert('الرجاء إدخال اسم');
  const name = names[0];
  if (log.absentees.includes(name) || getLogLeaves(log).includes(name)) {
    return alert('الاسم موجود بالفعل');
  }

  log.noAbsence = false;
  if (addNameType === 'leave') {
    if (!Array.isArray(log.leaves)) log.leaves = [];
    log.leaves.push(name);
  } else {
    log.absentees.push(name);
  }
  input.value = '';
  saveLogs();
  renderLogs();
  renderAddNameList();
}

document.getElementById('saveEditBtn').addEventListener('click', saveEdit);
document.getElementById('cancelEditBtn').addEventListener('click', closeEditModal);
document.getElementById('closeEditBtn').addEventListener('click', closeEditModal);
document.getElementById('editOverlay').addEventListener('click', closeEditModal);
document.getElementById('closeAddNameBtn').addEventListener('click', closeAddNameModal);
document.getElementById('addNameOverlay').addEventListener('click', closeAddNameModal);
document.getElementById('addManualNameBtn').addEventListener('click', addManualName);


function parseDateParts(dateStr) {
  const m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

function formatArabicDate(dateStr) {
  const parts = parseDateParts(dateStr);
  if (!parts) return { dayName: '', day: '', month: '', year: '' };
  const localDate = new Date(parts.year, parts.month - 1, parts.day);
  const dayName = ARABIC_WEEKDAYS[localDate.getDay()] || '';
  return {
    dayName,
    day: toArabicIndicDigits(String(parts.day).padStart(2, '0')),
    month: toArabicIndicDigits(String(parts.month).padStart(2, '0')),
    year: toArabicIndicDigits(String(parts.year))
  };
}

const STAGE_KEYWORDS = [
  'الابتدائي', 'الابتدائيه', 'الابتدائية',
  'المتوسط', 'المتوسطه', 'المتوسطة',
  'الاعدادي', 'الاعداديه', 'الاعدادية',
  'الثانوي', 'الثانويه', 'الثانوية'
];
const STAGE_KEYWORDS_NORMALIZED = new Set(STAGE_KEYWORDS.map(normalizeArabicForMatch));

function normalizeArabicForMatch(value) {
  return String(value ?? '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي');
}

function parseClassSection(name) {
  const raw = String(name ?? '').trim().replace(/\s+/gu, ' ');
  const remaining = raw === 'الصف' ? '' : raw.replace(/^الصف\s+/u, '').trim();

  const dashIdx = remaining.indexOf(' - ');
  const slashIdx = remaining.indexOf(' / ');
  const separators = [];
  if (dashIdx >= 0) separators.push({ idx: dashIdx, sep: ' - ' });
  if (slashIdx >= 0) separators.push({ idx: slashIdx, sep: ' / ' });

  if (separators.length) {
    separators.sort((a, b) => a.idx - b.idx);
    const first = separators[0];
    return {
      className: remaining.slice(0, first.idx).trim(),
      section: remaining.slice(first.idx + first.sep.length).trim()
    };
  }

  const tokens = remaining ? remaining.split(' ') : [];
  if (!tokens.length) return { className: '', section: '' };
  if (tokens.length === 1) return { className: tokens[0], section: '' };

  const last = tokens[tokens.length - 1];
  if (STAGE_KEYWORDS_NORMALIZED.has(normalizeArabicForMatch(last))) {
    return { className: tokens.join(' '), section: '' };
  }
  return { className: tokens.slice(0, -1).join(' ').trim(), section: last };
}

function buildBlockHeaderInfo(className, section) {
  const classDisplay = String(className ?? '').trim().replace(/\s+/gu, ' ');
  const sectionDisplay = String(section ?? '').trim().replace(/\s+/gu, ' ');
  return `الصف ( ${classDisplay} ) الشعبة ( ${sectionDisplay} )`;
}

function chunkArray(items, size) {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out.length ? out : [[]];
}

function allocateBlocks(dateLogs) {
  const sorted = [...dateLogs].sort((a, b) => {
    const ca = a?.createdAt || '';
    const cb = b?.createdAt || '';
    if (ca !== cb) return ca.localeCompare(cb);
    return String(a?.id || '').localeCompare(String(b?.id || ''));
  });

  const blocks = [];
  sorted.forEach((log) => {
    const names = [
      ...dedupeNames(log?.absentees),
      ...getLogLeaves(log).map(n => `${n} (م)`)
    ];
    const { className, section } = parseClassSection(log?.className || '');
    if (!names.length) {
      if (isNoAbsenceLog(log)) blocks.push({ className, section, names: [], noAbsence: true });
      return;
    }
    chunkArray(names, 11).forEach((chunk) => {
      blocks.push({ className, section, names: chunk });
    });
  });
  return blocks;
}

function buildRegisterBlockHTML(block, index) {
  const headerInfo = escapeHtml(buildBlockHeaderInfo(block?.className || '', block?.section || ''));
  const names = Array.isArray(block?.names) ? block.names : [];
  const rows = Array.from({ length: 11 }).map((_, i) => {
    const name = names[i] || '';
    const number = name ? toArabicIndicDigits(i + 1) : '';
    return `
      <div class="reg-s-row">
        <div class="reg-num-col">${number}</div>
        <div class="reg-name-cell" ${name.endsWith(' (م)') ? 'data-leave="true"' : ''}>${escapeHtml(name)}</div>
      </div>`;
  }).join('');

  return `
    <div class="reg-block" data-block-index="${index}" ${block?.noAbsence ? 'data-no-absence="true"' : ''}>
      <div class="reg-block-header">
        <div class="reg-num-col">ت</div>
        <div class="reg-info">${headerInfo}</div>
      </div>
      <div class="reg-block-rows">${rows}
      </div>
      <div class="reg-block-footer">
        <span class="teacher-label">اسم المعلم وتوقيعه /</span>
        <span class="reg-dots-line"></span>
      </div>
    </div>`;
}

function buildRegisterPageHTML({ dateStr, blocks }) {
  const date = formatArabicDate(dateStr);
  const logo = getSchoolLogo();
  const emblem = logo
    ? `<img src="${logo}" alt="شعار المدرسة">`
    : DEFAULT_EMBLEM_SVG;
  const academicYear = escapeHtml(getAcademicYear());
  const pageBlocks = Array.from({ length: 12 }).map((_, i) => buildRegisterBlockHTML(blocks[i] || null, i)).join('');

  return `
  <div class="reg-top-bar"></div>
  <div class="reg-header">
    <div class="reg-emblem">${emblem}</div>

    <div class="reg-ribbon">
      <h1>سجل الغيابات الدوار</h1>
      <h2>للعام الدراسي ${academicYear}</h2>
    </div>

    <div class="reg-date-fields">
      <div>اليوم / <span class="reg-dots">${escapeHtml(date.dayName)}</span></div>
      <div>
        التاريخ /
        <span class="reg-dots-sm">${escapeHtml(date.day)}</span> /
        <span class="reg-dots-sm">${escapeHtml(date.month)}</span> /
        <span class="reg-dots-sm">${escapeHtml(date.year)}</span>
      </div>
    </div>
  </div>
  <div class="reg-grid">${pageBlocks}
  </div>`;
}

function hideRegisterTextForCapture(pageEl) {
  const targets = [
    ...pageEl.querySelectorAll('.reg-s-row .reg-name-cell'),
    ...pageEl.querySelectorAll('.reg-s-row .reg-num-col'),
    ...pageEl.querySelectorAll('.reg-block-header .reg-num-col'),
    ...pageEl.querySelectorAll('.reg-block-header .reg-info'),
    ...pageEl.querySelectorAll('.reg-block-footer .teacher-label')
  ];
  targets.forEach((el) => el.style.setProperty('color', 'transparent', 'important'));
}

function fitTextToWidth(ctx, text, maxWidthCss, baseFontCssPx, weight, minFontCssPx, preserveSuffix = '') {
  const value = String(text ?? '').trim();
  if (!value || maxWidthCss <= 0) {
    return { text: value, fontCssPx: baseFontCssPx, shrunk: false, truncated: false };
  }

  let fontCssPx = baseFontCssPx;
  const setFont = () => { ctx.font = `${weight} ${fontCssPx}px Cairo, sans-serif`; };
  setFont();
  let width = ctx.measureText(value).width;
  if (width <= maxWidthCss) {
    return { text: value, fontCssPx, shrunk: false, truncated: false };
  }

  let shrunk = false;
  while (fontCssPx > minFontCssPx + 0.001) {
    fontCssPx = Math.max(minFontCssPx, fontCssPx - 0.5);
    setFont();
    width = ctx.measureText(value).width;
    shrunk = true;
    if (width <= maxWidthCss) {
      return { text: value, fontCssPx, shrunk, truncated: false };
    }
  }

  const ellipsis = '…';
  setFont();
  if (preserveSuffix && value.endsWith(preserveSuffix)) {
    const basePart = value.slice(0, -preserveSuffix.length).trimEnd();
    let shortened = '';
    for (const ch of Array.from(basePart)) {
      const candidate = shortened + ch;
      if (ctx.measureText(candidate + ellipsis + preserveSuffix).width > maxWidthCss) break;
      shortened = candidate;
    }
    return { text: shortened + ellipsis + preserveSuffix, fontCssPx, shrunk, truncated: true };
  }

  let shortened = '';
  for (const ch of Array.from(value)) {
    const candidate = shortened + ch;
    if (ctx.measureText(candidate + ellipsis).width > maxWidthCss) break;
    shortened = candidate;
  }
  return { text: shortened + ellipsis, fontCssPx, shrunk, truncated: true };
}

function ensureFooterDotsClear(pageEl) {
  const ctx = document.createElement('canvas').getContext('2d');
  if (!ctx) return 0;

  let adjusted = 0;
  pageEl.querySelectorAll('.reg-block-footer').forEach((footer) => {
    const label = footer.querySelector('.teacher-label');
    const dots = footer.querySelector('.reg-dots-line');
    if (!label || !dots) return;

    const base = parseFloat(getComputedStyle(label).fontSize) || 9.33;
    ctx.font = `800 ${base}px Cairo, sans-serif`;
    const needed = ctx.measureText(label.textContent.trim()).width + 2;

    const footerStyle = getComputedStyle(footer);
    const pad = (parseFloat(footerStyle.paddingLeft) || 0) + (parseFloat(footerStyle.paddingRight) || 0);
    const footerRect = footer.getBoundingClientRect();
    const labelRect = label.getBoundingClientRect();
    const dotsRect = dots.getBoundingClientRect();
    const overlap = Math.min(labelRect.right, dotsRect.right) - Math.max(labelRect.left, dotsRect.left);

    if (overlap > 0 || labelRect.width < needed) {
      const available = footerRect.width - pad - needed - 2;
      if (available > 0) {
        dots.style.flex = '0 0 auto';
        dots.style.width = `${available}px`;
        adjusted += 1;
      }
    }
  });
  return adjusted;
}

function drawCenteredRegisterText(ctx, value, el, boxEl, pageRect, scale, fontWeight, color) {
  const text = String(value ?? '').trim();
  if (!text) return;

  const cellRect = el.getBoundingClientRect();
  const boxRect = (boxEl || el).getBoundingClientRect();
  const x = (cellRect.left - pageRect.left) * scale;
  const y = (boxRect.top - pageRect.top) * scale;
  const w = cellRect.width * scale;
  const h = boxRect.height * scale;
  if (!w || !h) return;

  ctx.fillStyle = color;
  const baseFontCss = parseFloat(getComputedStyle(el).fontSize) || 8;
  const floorCss = Math.max(0.85 * baseFontCss, 7);
  const maxGlyphHeightCanvas = Math.max(1, h - 2 * scale);

  let fontCss = baseFontCss;
  const setScaledFont = () => { ctx.font = `${fontWeight} ${fontCss * scale}px Cairo, sans-serif`; };
  setScaledFont();
  let measure = ctx.measureText(text);
  let glyphHeight = measure.actualBoundingBoxAscent + measure.actualBoundingBoxDescent;

  if (glyphHeight > maxGlyphHeightCanvas) {
    while (fontCss > floorCss + 0.001) {
      fontCss = Math.max(floorCss, fontCss - 0.5);
      setScaledFont();
      measure = ctx.measureText(text);
      glyphHeight = measure.actualBoundingBoxAscent + measure.actualBoundingBoxDescent;
      if (glyphHeight <= maxGlyphHeightCanvas) break;
    }
  }

  const cellStyle = getComputedStyle(el);
  const padL = parseFloat(cellStyle.paddingLeft) || 0;
  const padR = parseFloat(cellStyle.paddingRight) || 0;
  const maxWidthCss = Math.max(1, cellRect.width - padL - padR + 1);
  const suffix = el.dataset.leave === 'true' ? ' (م)' : '';
  const fitted = fitTextToWidth(ctx, text, maxWidthCss, fontCss, fontWeight, floorCss, suffix);

  ctx.font = `${fontWeight} ${fitted.fontCssPx * scale}px Cairo, sans-serif`;
  const finalMeasure = ctx.measureText(fitted.text);
  const centerX = x + w / 2;
  const baselineY = (y + h / 2) +
    (finalMeasure.actualBoundingBoxAscent - finalMeasure.actualBoundingBoxDescent) / 2;

  ctx.fillText(fitted.text, centerX, baselineY);
}

function drawNoAbsenceStamp(ctx, rowsEl, pageRect, scale) {
  const rect = rowsEl.getBoundingClientRect();
  const x = (rect.left - pageRect.left) * scale;
  const y = (rect.top - pageRect.top) * scale;
  const w = rect.width * scale;
  const h = rect.height * scale;
  if (!w || !h) return;

  const angle = -25 * Math.PI / 180;
  const pad = 8 * scale;
  const span = Math.max(1, Math.min(
    (w - 2 * pad) / Math.cos(angle),
    (h - 2 * pad) / Math.abs(Math.sin(angle)),
    w * 0.85
  ));

  ctx.save();
  ctx.globalAlpha = 0.9;
  ctx.strokeStyle = '#dc2626';
  ctx.fillStyle = '#dc2626';
  ctx.lineWidth = 2 * scale;
  ctx.translate(x + w / 2, y + h / 2);
  ctx.rotate(angle);

  ctx.beginPath();
  ctx.moveTo(-span / 2, 0);
  ctx.lineTo(span / 2, 0);
  ctx.stroke();

  const stamp = fitTextToWidth(ctx, '(لا يوجد غياب)', span * 0.92, 10.5 * scale, 800, 8.5 * scale);
  ctx.direction = 'rtl';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `800 ${stamp.fontCssPx}px Cairo, sans-serif`;
  ctx.fillText(stamp.text, 0, -3 * scale);
  ctx.restore();
}

function drawRegisterTextOnCanvas(canvas, pageEl) {
  const pageRect = pageEl.getBoundingClientRect();
  if (!pageRect.width || !pageRect.height) return;

  const scaleX = canvas.width / pageRect.width;
  const scaleY = canvas.height / pageRect.height;
  if (!Number.isFinite(scaleX) || scaleX <= 0) return;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.direction = 'rtl';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  pageEl.querySelectorAll('.reg-s-row').forEach((row) => {
    const nameCell = row.querySelector('.reg-name-cell');
    const numCell = row.querySelector('.reg-num-col');
    if (nameCell) drawCenteredRegisterText(ctx, nameCell.textContent, nameCell, row, pageRect, scaleX, 700, '#111827');
    if (numCell) drawCenteredRegisterText(ctx, numCell.textContent, numCell, row, pageRect, scaleX, 800, '#111827');
  });

  pageEl.querySelectorAll('.reg-block').forEach((block) => {
    const header = block.querySelector('.reg-block-header');
    const footer = block.querySelector('.reg-block-footer');
    const headerNum = header?.querySelector('.reg-num-col');
    const headerInfo = header?.querySelector('.reg-info');
    const footerLabel = footer?.querySelector('.teacher-label');
    if (headerNum) drawCenteredRegisterText(ctx, headerNum.textContent, headerNum, header, pageRect, scaleX, 800, '#0f172a');
    if (headerInfo) drawCenteredRegisterText(ctx, headerInfo.textContent, headerInfo, header, pageRect, scaleX, 800, '#0f172a');
    if (footerLabel) drawCenteredRegisterText(ctx, footerLabel.textContent, footerLabel, footer, pageRect, scaleX, 800, '#0f172a');
  });

  pageEl.querySelectorAll('.reg-block[data-no-absence="true"] .reg-block-rows').forEach((rowsEl) => {
    drawNoAbsenceStamp(ctx, rowsEl, pageRect, scaleX);
  });

  ctx.restore();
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
          <div class="flex gap-1">
            <button data-action="edit-student" data-class="${c.id}" data-id="${s.id}"
                    class="text-indigo-400 hover:text-indigo-600 font-bold px-1" title="تعديل الاسم">✏️</button>
            <button data-action="delete-student" data-class="${c.id}" data-id="${s.id}"
                    class="text-red-400 hover:text-red-600 font-bold px-1">✕</button>
          </div>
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
        <div class="flex gap-1">
          <button data-action="edit-class" data-id="${c.id}"
                  class="text-indigo-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg p-2 transition" title="تعديل اسم الصف">✏️</button>
          <button data-action="delete-class" data-id="${c.id}"
                  class="text-red-400 hover:text-red-600 hover:bg-red-50 rounded-lg p-2 transition" title="حذف الصف">🗑️</button>
        </div>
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
    const row = t.closest('.absent-item');
    if (!row) return;
    const badge = row.querySelector('.absent-badge');
    if (t.checked) {
      const name = t.dataset.name;
      row.querySelectorAll('input[type=checkbox][data-name]').forEach(other => {
        if (other !== t && other.dataset.name === name && other.checked) {
          other.checked = false;
          other.dispatchEvent(new Event('change', { bubbles: true }));
        }
      });

      row.classList.remove('border-gray-200', 'border-red-400', 'border-amber-400', 'bg-red-50', 'bg-amber-50');
      if (t.dataset.kind === 'leave') {
        row.classList.add('border-amber-400', 'bg-amber-50');
        badge.textContent = 'مجاز';
        badge.className = 'absent-badge mr-auto text-xs font-extrabold text-amber-700 bg-amber-100 px-2.5 py-1 rounded-full';
      } else {
        row.classList.add('border-red-400', 'bg-red-50');
        badge.textContent = 'غائب';
        badge.className = 'absent-badge mr-auto text-xs font-extrabold text-red-600 bg-red-50 px-2.5 py-1 rounded-full';
      }
      badge.classList.remove('hidden');
    } else {
      const anyChecked = [...row.querySelectorAll('input[type=checkbox][data-name]')].some(cb => cb.checked);
      if (!anyChecked) {
        row.classList.remove('border-red-400', 'border-amber-400', 'bg-red-50', 'bg-amber-50');
        row.classList.add('border-gray-200');
        badge.classList.add('hidden');
      }
    }
    return;
  }
});

document.addEventListener('click', async e => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const action = btn.dataset.action;


  if (action === 'edit-class') {
    const cls = state.classes.find(c => c.id === btn.dataset.id);
    if (!cls) return;
    openEditModal({ type: 'class', classId: cls.id, title: 'تعديل اسم الصف', value: cls.name });
    return;
  }

  if (action === 'edit-student') {
    const cls = state.classes.find(c => c.id === btn.dataset.class);
    const student = cls?.students.find(s => s.id === btn.dataset.id);
    if (!cls || !student) return;
    openEditModal({ type: 'student', classId: cls.id, studentId: student.id, title: 'تعديل اسم الطالب', value: student.name });
    return;
  }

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

  if (action === 'add-name') {
    openAddNameModal(btn.dataset.id);
    return;
  }

  if (action === 'set-add-type') {
    addNameType = btn.dataset.type === 'leave' ? 'leave' : 'absent';
    renderAddNameList();
    return;
  }

  if (action === 'add-roster-student') {
    const log = currentLog();
    const roster = getLogRoster(log);
    const name = roster?.[Number(btn.dataset.index)];
    if (!log || name === undefined) return;
    if (log.absentees.includes(name) || getLogLeaves(log).includes(name)) {
      return alert('الاسم موجود بالفعل');
    }

    log.noAbsence = false;
    if (addNameType === 'leave') {
      if (!Array.isArray(log.leaves)) log.leaves = [];
      log.leaves.push(name);
    } else {
      log.absentees.push(name);
    }
    saveLogs();
    renderLogs();
    renderAddNameList();
    return;
  }

  if (action === 'delete-absentee') {
    const log = state.logs.find(l => l.id === btn.dataset.id);
    if (!log) return;
    const type = btn.dataset.type === 'leave' ? 'leave' : 'absent';
    if (type === 'leave' && !Array.isArray(log.leaves)) log.leaves = [];
    const list = type === 'leave' ? log.leaves : log.absentees;
    const index = Number(btn.dataset.index);
    if (!Number.isInteger(index) || index < 0 || index >= list.length) return;

    list.splice(index, 1);
    saveLogs();
    renderLogs();
    return;
  }


  if (action === 'export-log') {
    const log = state.logs.find(l => l.id === btn.dataset.id);
    if (!log) return;
    if (!isExportableLog(log)) return alert('لا يوجد غائبون أو إجازات في هذا السجل');
    exportLogsPDF(state.logs.filter(l => l.date === log.date));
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
    <div class="absent-item flex items-center gap-3 p-3 rounded-xl border-2 border-gray-200 cursor-pointer transition hover:border-indigo-300 select-none">
      <span class="font-semibold text-gray-800">${escapeHtml(s.name)}</span>
      <label class="flex items-center gap-1 text-xs font-bold text-red-600 cursor-pointer">
        <input type="checkbox" class="w-4 h-4 accent-red-600 cursor-pointer" data-kind="absent" data-name="${escapeHtml(s.name)}"> غائب
      </label>
      <label class="flex items-center gap-1 text-xs font-bold text-amber-700 cursor-pointer">
        <input type="checkbox" class="w-4 h-4 accent-amber-500 cursor-pointer" data-kind="leave" data-name="${escapeHtml(s.name)}"> إجازة
      </label>
      <span class="absent-badge mr-auto text-xs font-extrabold text-red-600 bg-red-50 px-2.5 py-1 rounded-full hidden">غائب</span>
    </div>`).join('');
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

  const absentChecked = [...document.querySelectorAll('#attStudentsBox input[type=checkbox][data-kind="absent"]:checked')];
  const leaveChecked = [...document.querySelectorAll('#attStudentsBox input[type=checkbox][data-kind="leave"]:checked')];
  if (!absentChecked.length && !leaveChecked.length) {
    return alert('لم تحدد أي طالب غائب أو إجازة');
  }

  const absentNames = dedupeNames(absentChecked.map(cb => cb.dataset.name));
  const leaveNames = dedupeNames(leaveChecked.map(cb => cb.dataset.name));
  const roster = cls.students.map(s => String(s.name ?? ''));
  const existing = findLogForClassDate(cls.id, cls.name, date);

  if (existing) {
    const baseAbs = (existing.absentees || []).filter(n => !leaveNames.includes(n));
    const baseLeaves = getLogLeaves(existing).filter(n => !absentNames.includes(n));
    existing.absentees = mergeAbsentees(baseAbs, absentNames);
    existing.leaves = mergeLeaves(baseLeaves, leaveNames);
    existing.noAbsence = false;
    existing.className = cls.name;
    existing.studentsSnapshot = roster;
    saveLogs(); // حفظ محلي فقط
    renderAttendanceStudents(); // تصفير التحديد
    showView('logs');
    return;
  }

  state.logs.unshift({
    id: uid(),
    classId,
    className: cls.name,
    date,
    createdAt: new Date().toISOString(),
    absentees: absentNames,
    leaves: leaveNames,
    studentsSnapshot: roster,
    noAbsence: false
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
  const absentees = dedupeNames(log.absentees);
  const leaves = getLogLeaves(log);
  const noAbsence = isNoAbsenceLog(log);
  return `
  <div class="bg-white rounded-2xl shadow-sm border border-gray-200 p-5">
    <div class="flex items-start justify-between gap-3 flex-wrap">
      <div>
        <div class="font-extrabold text-lg text-gray-800">${escapeHtml(log.className)}</div>
        <div class="text-sm text-gray-500 mt-1">📅 التاريخ: ${escapeHtml(log.date)}</div>
      </div>
      <div class="flex items-center gap-2 flex-wrap">
        ${noAbsence
          ? '<span class="bg-emerald-50 text-emerald-700 font-bold text-sm px-3 py-1.5 rounded-full">لا يوجد غياب</span>'
          : `${absentees.length ? `<span class="bg-red-50 text-red-700 font-bold text-sm px-3 py-1.5 rounded-full">${absentees.length} غائب</span>` : ''}
             ${leaves.length ? `<span class="bg-amber-100 text-amber-800 font-bold text-sm px-3 py-1.5 rounded-full">${leaves.length} إجازة</span>` : ''}`}
        <button data-action="add-name" data-id="${log.id}"
                class="bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold px-3 py-1.5 rounded-lg transition">➕ إضافة اسم</button>
        <button data-action="export-log" data-id="${log.id}"
                class="bg-red-600 hover:bg-red-700 text-white text-sm font-bold px-3 py-1.5 rounded-lg transition">📄 PDF</button>
        <button data-action="delete-log" data-id="${log.id}"
                class="bg-gray-100 hover:bg-gray-200 text-gray-600 text-sm font-bold px-3 py-1.5 rounded-lg transition">حذف</button>
      </div>
    </div>

    ${noAbsence
      ? '<p class="text-sm text-emerald-700 font-semibold mt-4">لا يوجد غياب</p>'
      : (absentees.length || leaves.length
        ? `${absentees.length ? `
            <div class="text-xs font-extrabold text-red-600 mt-3">غائبون</div>
            <div class="mt-1 space-y-2">
              ${absentees.map((n, i) => `
                <div class="flex items-center justify-between bg-gray-50 rounded-lg px-3 py-2 text-sm">
                  <span class="font-semibold text-gray-700">${escapeHtml(n)}</span>
                  <button data-action="delete-absentee" data-id="${log.id}" data-type="absent" data-index="${i}"
                          class="text-red-400 hover:text-red-600 font-bold px-1" title="حذف الاسم">✕</button>
                </div>`).join('')}
            </div>` : ''}
          ${leaves.length ? `
            <div class="text-xs font-extrabold text-amber-700 mt-3">مجازون</div>
            <div class="mt-1 space-y-2">
              ${leaves.map((n, i) => `
                <div class="flex items-center justify-between bg-amber-50 rounded-lg px-3 py-2 text-sm">
                  <span class="font-semibold text-gray-700">${escapeHtml(n)} <span class="text-xs font-extrabold text-amber-700">مجاز</span></span>
                  <button data-action="delete-absentee" data-id="${log.id}" data-type="leave" data-index="${i}"
                          class="text-amber-600 hover:text-amber-800 font-bold px-1" title="حذف الإجازة">✕</button>
                </div>`).join('')}
            </div>` : ''}`
        : '<p class="text-sm text-gray-400 mt-4">لا يوجد غائبون ولا إجازات</p>')}
  </div>`;
}

document.getElementById('exportAllBtn').addEventListener('click', () => exportLogsPDF(state.logs));

/* ============================================================
   6) تصدير PDF (سجل الغيابات الدوار)
   ============================================================ */
function ensurePdfExportToast() {
  if (document.getElementById('pdfExportToast')) return;
  const toast = document.createElement('div');
  toast.id = 'pdfExportToast';
  toast.className = 'hidden fixed bottom-24 inset-x-0 mx-auto w-max max-w-[90vw] z-[200] bg-gray-900/90 text-white text-sm font-bold px-4 py-2.5 rounded-xl shadow-lg flex items-center gap-2 pointer-events-none';
  toast.innerHTML = '<span class="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin"></span><span>جاري التصدير إلى PDF...</span>';
  document.body.appendChild(toast);
}

function showPdfToast() {
  ensurePdfExportToast();
  document.getElementById('pdfExportToast')?.classList.remove('hidden');
}

function hidePdfToast() {
  document.getElementById('pdfExportToast')?.classList.add('hidden');
}

function openNoAbsenceModal() {
  if (!state.classes.length) return alert('لا توجد صفوف');
  const sel = document.getElementById('noAbsenceClassSelect');
  sel.innerHTML = state.classes.map(c => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('');
  document.getElementById('noAbsenceDate').value = todayISO();
  document.getElementById('noAbsenceModal').classList.remove('hidden');
}

function closeNoAbsenceModal() {
  document.getElementById('noAbsenceModal')?.classList.add('hidden');
}

function saveNoAbsence() {
  const classId = document.getElementById('noAbsenceClassSelect').value;
  const date = document.getElementById('noAbsenceDate').value;
  if (!classId) return alert('اختر الصف أولاً');
  if (!date) return alert('اختر التاريخ أولاً');

  const cls = state.classes.find(c => c.id === classId);
  if (!cls) return;

  const existing = findLogForClassDate(cls.id, cls.name, date);
  const roster = cls.students.map(s => String(s.name ?? ''));

  if (existing) {
    if (isNoAbsenceLog(existing)) return alert('لا يوجد غياب مسجل بالفعل لهذا الصف والتاريخ');
    if (hasLogEntries(existing)) return alert('يوجد سجل غياب لهذا الصف والتاريخ');
    existing.noAbsence = true;
    existing.className = cls.name;
    existing.studentsSnapshot = roster;
  } else {
    state.logs.unshift({
      id: uid(),
      classId: cls.id,
      className: cls.name,
      date,
      createdAt: new Date().toISOString(),
      absentees: [],
      leaves: [],
      studentsSnapshot: roster,
      noAbsence: true
    });
  }

  saveLogs();
  renderLogs();
  closeNoAbsenceModal();
}

function setupNoAbsenceUI() {
  const header = document.querySelector('#view-logs .flex.items-center.justify-between');
  if (!header || document.getElementById('noAbsenceBtn')) return;

  const btn = document.createElement('button');
  btn.id = 'noAbsenceBtn';
  btn.type = 'button';
  btn.className = 'bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-5 py-2.5 rounded-xl transition';
  btn.textContent = '✅ لا يوجد غياب';
  header.insertBefore(btn, document.getElementById('exportAllBtn'));

  const modal = document.createElement('div');
  modal.id = 'noAbsenceModal';
  modal.className = 'hidden fixed inset-0 z-[130]';
  modal.innerHTML = `
    <div id="noAbsenceOverlay" class="absolute inset-0 bg-black/50"></div>
    <div class="relative min-h-full flex items-center justify-center p-4">
      <div class="w-full max-w-md bg-white rounded-2xl shadow-xl border border-gray-200 p-6">
        <div class="flex items-center justify-between mb-5">
          <h2 class="text-xl font-extrabold text-gray-800">تسجيل لا يوجد غياب</h2>
          <button id="closeNoAbsenceBtn" type="button" class="w-9 h-9 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-600 font-bold">✕</button>
        </div>
        <div class="space-y-4">
          <div>
            <label for="noAbsenceClassSelect" class="block text-sm font-bold text-gray-700 mb-2">الصف والشعبة</label>
            <select id="noAbsenceClassSelect" class="w-full border-2 border-gray-200 rounded-xl px-4 py-3 outline-none focus:border-emerald-500 transition"></select>
          </div>
          <div>
            <label for="noAbsenceDate" class="block text-sm font-bold text-gray-700 mb-2">التاريخ</label>
            <input id="noAbsenceDate" type="date" class="w-full border-2 border-gray-200 rounded-xl px-4 py-3 outline-none focus:border-emerald-500 transition">
          </div>
        </div>
        <div class="flex gap-2 justify-end mt-5">
          <button id="cancelNoAbsenceBtn" type="button" class="bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold px-4 py-2.5 rounded-xl transition">إلغاء</button>
          <button id="saveNoAbsenceBtn" type="button" class="bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-5 py-2.5 rounded-xl transition">حفظ</button>
        </div>
      </div>
    </div>`;
  document.body.appendChild(modal);

  btn.addEventListener('click', openNoAbsenceModal);
  document.getElementById('noAbsenceOverlay').addEventListener('click', closeNoAbsenceModal);
  document.getElementById('closeNoAbsenceBtn').addEventListener('click', closeNoAbsenceModal);
  document.getElementById('cancelNoAbsenceBtn').addEventListener('click', closeNoAbsenceModal);
  document.getElementById('saveNoAbsenceBtn').addEventListener('click', saveNoAbsence);
}

async function exportLogsPDF(logs) {
  if (pdfExportBusy) return;
  pdfExportBusy = true;
  showPdfToast();
  try {
    if (!logs || !logs.length) return alert('لا يوجد سجل للتصدير');

  logs = mergeLogsForExport(logs);
  if (!logs.length) return alert('لا يوجد سجل للتصدير');

  const groups = new Map();
  logs.forEach((log) => {
    if (!log || !isExportableLog(log)) return;
    const date = String(log?.date || '').trim();
    if (!date) return;
    if (!groups.has(date)) groups.set(date, []);
    groups.get(date).push(log);
  });

  const dates = [...groups.keys()].sort();
  if (!dates.length) return alert('لا يوجد سجل للتصدير');

    if (document.fonts?.ready) await document.fonts.ready;

    const { jsPDF } = window.jspdf;
    const pdf = new jsPDF('p', 'mm', 'a4');
    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();

    let pageIndex = 0;

    for (const date of dates) {
      const blocks = allocateBlocks(groups.get(date));
      if (!blocks.length) continue;

      for (let i = 0; i < blocks.length; i += 12) {
        const pageBlocks = blocks.slice(i, i + 12);
        const wrapper = document.createElement('div');
        wrapper.className = 'reg-page';
        wrapper.style.cssText = 'position:fixed;left:-10000px;top:0;margin:0;box-shadow:none;z-index:-1;';
        wrapper.innerHTML = buildRegisterPageHTML({ dateStr: date, blocks: pageBlocks });
        document.body.appendChild(wrapper);
        hideRegisterTextForCapture(wrapper);
        window.__regFooterDotsAdjusted = ensureFooterDotsClear(wrapper);

        try {
          const canvas = await html2canvas(wrapper, {
            scale: 2,
            backgroundColor: '#ffffff',
            useCORS: true
          });
          drawRegisterTextOnCanvas(canvas, wrapper);
          const imgData = canvas.toDataURL('image/png');
          const imgW = pageW;
          const imgH = canvas.height * imgW / canvas.width;

          if (pageIndex > 0) pdf.addPage();
          pdf.addImage(imgData, 'PNG', 0, 0, imgW, imgH);
          pageIndex += 1;
        } finally {
          wrapper.remove();
        }
      }
    }

    if (pageIndex === 0) return alert('لا يوجد سجل للتصدير');

    const fileName = dates.length === 1
      ? `سجل-الغيابات-الدوار-${dates[0]}.pdf`
      : `سجل-الغيابات-الدوار-${todayISO()}.pdf`;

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
    pdfExportBusy = false;
    hidePdfToast();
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
    repairAndMergeLogs(); // توحيد السجلات قبل أي عرض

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

    setupSettingsUI();
    setupNoAbsenceUI();
    ensurePdfExportToast();
    if (isNativeApp()) {
      document.documentElement.classList.add('native-app');
      setupNativeBottomNav();
    }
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
