import { useEffect, useMemo, useRef, useState } from 'react';
import { supabase, isSupabaseConfigured } from './lib/supabase';
import {
  Activity, ArrowRight, ArrowUpRight, Bell, BookOpen, CalendarDays, Check, CheckCircle2,
  ChevronDown, ChevronRight, CircleHelp, Download, Eye, EyeOff, LayoutDashboard,
  Lock, LogOut, Menu, MoreHorizontal, Plus, Search, Settings2, ShieldCheck, Sparkles, Trash2,
  Users, X
} from 'lucide-react';

const SESSIONS = ['English class', 'Daily class', 'Afternoon session'];

const demoRows = [
  { id: 'demo-1', name: 'Aarav Sharma', is_active: true, initials: 'AS', color: 'blue' },
  { id: 'demo-4', name: 'Anaya Verma', is_active: true, initials: 'AV', color: 'green' },
  { id: 'demo-2', name: 'Diya Patel', is_active: true, initials: 'DP', color: 'rose' },
  { id: 'demo-3', name: 'Kabir Singh', is_active: true, initials: 'KS', color: 'amber' },
  { id: 'demo-5', name: 'Vivaan Gupta', is_active: true, initials: 'VG', color: 'violet' },
];

const demoTodayAttendance = [
  { student_id: 'demo-1', session_type: 'Daily class', status: 'Present' },
  { student_id: 'demo-2', session_type: 'Daily class', status: 'Present' },
  { student_id: 'demo-3', session_type: 'Daily class', status: 'Absent' },
  { student_id: 'demo-4', session_type: 'Daily class', status: 'Present' },
  { student_id: 'demo-5', session_type: 'Daily class', status: 'Present' },
];

const initials = (name = 'Trainee') =>
  name.split(' ').filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase();

const localDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const formatTodayLabel = (d) =>
  new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(d);

const formatLiveTime = (d) =>
  new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true }).format(d);

/**
 * Single source of truth for CSA attendance windows:
 * - Saturday & Sunday: default weekend leave (not changeable)
 * - Mon & Wed: English 9:00-9:30 AM, Daily 10:00-11:00 AM, Afternoon 1:00-2:45 PM
 * - Tue, Thu, Fri: Daily 9:00-10:00 AM, Afternoon 1:00-2:45 PM (no English)
 */
function getSessionSchedule(d, isHoliday = false) {
  const day = d.getDay();
  const mins = d.getHours() * 60 + d.getMinutes();
  const isMonWed = day === 1 || day === 3;
  const isWeekend = day === 0 || day === 6;

  const build = (name, enabledToday, startMins, endMins, label, note) => {
    if (isHoliday) {
      return { name, enabledToday: false, isOpen: false, state: 'holiday', label, reason: 'Centre holiday' };
    }
    if (isWeekend) {
      return { name, enabledToday: false, isOpen: false, state: 'weekend', label, reason: 'Sat & Sun · Weekend leave' };
    }
    if (!enabledToday) {
      return { name, enabledToday: false, isOpen: false, state: 'off-day', label, reason: note };
    }
    if (mins < startMins) {
      return { name, enabledToday: true, isOpen: false, state: 'upcoming', label, reason: `Opens at ${label.split('–')[0].trim()}` };
    }
    if (mins > endMins) {
      return { name, enabledToday: true, isOpen: false, state: 'closed', label, reason: `Closed (${label})` };
    }
    return { name, enabledToday: true, isOpen: true, state: 'open', label, reason: `Open now · closes ${label.split('–')[1].trim()}` };
  };

  return {
    'English class': build('English class', isMonWed, 9 * 60, 9 * 60 + 30, '9:00 AM – 9:30 AM', 'Mon & Wed only'),
    'Daily class': isMonWed
      ? build('Daily class', true, 10 * 60, 11 * 60, '10:00 AM – 11:00 AM', '')
      : build('Daily class', true, 9 * 60, 10 * 60, '9:00 AM – 10:00 AM', ''),
    'Afternoon session': build('Afternoon session', true, 13 * 60, 14 * 60 + 45, '1:00 PM – 2:45 PM', ''),
  };
}

function getDefaultSession(d) {
  const sched = getSessionSchedule(d, false);
  const openOne = SESSIONS.find((s) => sched[s].isOpen);
  if (openOne) return openOne;
  const upcomingOne = SESSIONS.find((s) => sched[s].state === 'upcoming');
  if (upcomingOne) return upcomingOne;
  return [1, 3].includes(d.getDay()) ? 'English class' : 'Daily class';
}

function downloadCsv(filename, headers, rows) {
  const esc = (v) => {
    const s = String(v ?? '');
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  const lines = [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function App() {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [page, setPage] = useState('dashboard');
  const [authView, setAuthView] = useState('staff');
  const [loading, setLoading] = useState(true);
  const [authBusy, setAuthBusy] = useState(false);
  const [authCooldownUntil, setAuthCooldownUntil] = useState(0);
  const [lockSeconds, setLockSeconds] = useState(0);
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [notice, setNotice] = useState('');
  const [mobileMenu, setMobileMenu] = useState(false);
  const [rows, setRows] = useState(() => (isSupabaseConfigured ? [] : demoRows));
  const [todayAttendance, setTodayAttendance] = useState(() => (isSupabaseConfigured ? [] : demoTodayAttendance));
  const [allAttendance, setAllAttendance] = useState(() => (isSupabaseConfigured ? [] : demoTodayAttendance));
  const [leaveDates, setLeaveDates] = useState([]);
  const [modal, setModal] = useState('');
  const [selectedTrainee, setSelectedTrainee] = useState(null);
  const [query, setQuery] = useState('');
  const [selectedDate, setSelectedDate] = useState(() => localDate());
  const [now, setNow] = useState(() => new Date());
  const toastTimerRef = useRef(null);
  const profileRef = useRef(null);

  const isAdmin = profile?.role === 'admin';
  const isAttendant = profile?.role === 'attendant';
  const isStaff = isAdmin || isAttendant;
  const roleLabel = isAdmin ? 'Administrator' : 'Attendant';

  useEffect(() => {
    const id = window.setInterval(() => {
      setNow(new Date());
      const lockUntil = Number(localStorage.getItem('csa_staff_lock_until') || 0);
      setLockSeconds(lockUntil > Date.now() ? Math.ceil((lockUntil - Date.now()) / 1000) : 0);
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // Auto-logout after 15 minutes of inactivity so unattended staff desks cannot be misused
  useEffect(() => {
    if (!session || !supabase) return;
    let timer;
    const resetIdle = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(async () => {
        await supabase.auth.signOut();
        profileRef.current = null;
        setSession(null);
        setProfile(null);
        setPage('dashboard');
        setAuthView('staff');
        toast('Logged out due to 15 minutes of inactivity.');
      }, 15 * 60 * 1000);
    };
    const events = ['mousedown', 'keydown', 'touchstart', 'scroll'];
    events.forEach((ev) => window.addEventListener(ev, resetIdle, { passive: true }));
    resetIdle();
    return () => {
      window.clearTimeout(timer);
      events.forEach((ev) => window.removeEventListener(ev, resetIdle));
    };
  }, [session]);

  useEffect(() => {
    if (!supabase) {
      setLoading(false);
      return;
    }
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      if (data.session) loadProfile(data.session.user.id);
      else setLoading(false);
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, next) => {
      if (event === 'PASSWORD_RECOVERY') setRecoveryMode(true);
      setSession(next);
      if (next) loadProfile(next.user.id);
      else {
        setProfile(null);
        setLoading(false);
      }
    });
    return () => subscription.unsubscribe();
  }, []);

  async function loadProfile(id) {
    const { data, error } = await supabase.from('profiles').select('*').eq('id', id).maybeSingle();
    if (error || !data || !['admin', 'attendant'].includes(data.role)) {
      await supabase.auth.signOut();
      profileRef.current = null;
      setSession(null);
      setProfile(null);
      setLoading(false);
      toast('Super user access only: Admin or Attendant account required.');
      return;
    }
    const isInitialLoad = !profileRef.current || profileRef.current.id !== data.id;
    profileRef.current = data;
    setProfile(data);
    if (isInitialLoad) {
      setPage(data.role === 'attendant' ? 'attendance' : 'dashboard');
    }
    setLoading(false);
  }

  const toast = (s) => {
    setNotice(s);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setNotice(''), 3800);
  };

  async function staffSignIn(e) {
    e.preventDefault();
    const lockUntil = Number(localStorage.getItem('csa_staff_lock_until') || 0);
    if (lockUntil > Date.now()) {
      const secs = Math.ceil((lockUntil - Date.now()) / 1000);
      toast(`Login locked for security. Try again in ${secs}s.`);
      return;
    }
    if (Date.now() < authCooldownUntil) {
      toast('Please wait a moment before trying again.');
      return;
    }
    setAuthCooldownUntil(Date.now() + 2000);
    const f = new FormData(e.currentTarget);
    if (!supabase) {
      toast('Add your Supabase keys to .env to enable sign in.');
      return;
    }
    setAuthBusy(true);
    const { error } = await supabase.auth.signInWithPassword({
      email: String(f.get('email') || '').trim().toLowerCase(),
      password: String(f.get('password') || ''),
    });
    setAuthBusy(false);
    if (error) {
      const fails = Number(localStorage.getItem('csa_staff_fails') || 0) + 1;
      if (fails >= 3) {
        localStorage.setItem('csa_staff_fails', '0');
        localStorage.setItem('csa_staff_lock_until', String(Date.now() + 120 * 1000));
        setLockSeconds(120);
        toast('Too many failed login attempts. Locked for 2 minutes.');
      } else {
        localStorage.setItem('csa_staff_fails', String(fails));
        const left = 3 - fails;
        toast(`${error.message} (${left} attempt${left === 1 ? '' : 's'} left)`);
      }
      return;
    }
    localStorage.removeItem('csa_staff_fails');
    localStorage.removeItem('csa_staff_lock_until');
    setLockSeconds(0);
  }

  async function addTrainee(e) {
    e.preventDefault();
    if (!supabase || !isStaff) return;
    const f = new FormData(e.currentTarget);
    const fullName = String(f.get('full_name') || '').trim();
    if (fullName.length < 2) {
      toast('Please enter a valid trainee name.');
      return;
    }
    const { error } = await supabase.from('profiles').insert({
      full_name: fullName,
      role: 'student',
      session: '2026-27',
      is_active: true,
    });
    if (error) {
      toast(error.message);
      return;
    }
    toast(`Trainee ${fullName} added`);
    setModal('');
    loadRoster(selectedDate);
  }

  async function signOut() {
    if (supabase && session) await supabase.auth.signOut();
    profileRef.current = null;
    setSession(null);
    setProfile(null);
    setQuery('');
    setModal('');
    setSelectedTrainee(null);
    setSelectedDate(localDate());
    setRows(isSupabaseConfigured ? [] : demoRows);
    setTodayAttendance(isSupabaseConfigured ? [] : demoTodayAttendance);
    setAllAttendance(isSupabaseConfigured ? [] : demoTodayAttendance);
    setPage('dashboard');
    setAuthView('staff');
  }

  async function fetchAllAttendanceRows(startDate = null, endDate = null) {
    const all = [];
    let from = 0;
    const step = 1000;
    while (true) {
      let q = supabase
        .from('attendance')
        .select('student_id, session_type, status, attendance_date')
        .order('attendance_date', { ascending: true })
        .range(from, from + step - 1);
      if (startDate) q = q.gte('attendance_date', startDate);
      if (endDate) q = q.lte('attendance_date', endDate);
      const { data, error } = await q;
      if (error) return { data: null, error };
      if (data?.length) all.push(...data);
      if (!data || data.length < step) break;
      from += step;
    }
    return { data: all, error: null };
  }

  async function loadRoster(targetDate = selectedDate) {
    if (!supabase) return;
    await supabase.rpc('sync_auto_absent');
    const queries = [
      supabase.from('profiles').select('*').eq('session', '2026-27').eq('role', 'student').order('full_name'),
      supabase.from('attendance').select('*').eq('attendance_date', targetDate),
      supabase.from('holidays').select('*').order('holiday_date'),
    ];
    if (isAdmin) {
      queries.push(fetchAllAttendanceRows());
    }
    const [{ data: p }, { data: a }, { data: l }, allRes] = await Promise.all(queries);
    if (p) {
      const sorted = [...p].sort((x, y) =>
        (x.full_name || '').localeCompare(y.full_name || '', 'en', { sensitivity: 'base' })
      );
      setRows(
        sorted.map((s, i) => ({
          id: s.id,
          student_id: s.id,
          name: s.full_name,
          is_active: s.is_active !== false,
          initials: initials(s.full_name),
          color: ['blue', 'rose', 'green', 'amber', 'violet'][i % 5],
        }))
      );
    }
    if (a) setTodayAttendance(a);
    if (l) setLeaveDates(l);
    if (allRes?.data) setAllAttendance(allRes.data);
  }

  useEffect(() => {
    if (isStaff && ['dashboard', 'attendance', 'trainees', 'leave'].includes(page)) {
      const target = isAdmin && page === 'attendance' ? selectedDate : localDate();
      loadRoster(target);
    }
  }, [isStaff, isAdmin, page, selectedDate]);

  async function markStudent(student, status, sessionType = 'Daily class') {
    if (!supabase) {
      toast('Connect Supabase to save attendance.');
      return;
    }
    const liveNow = new Date();
    const targetDate = isAdmin ? selectedDate : localDate(liveNow);
    const targetDay = new Date(targetDate + 'T12:00:00').getDay();
    if (targetDay === 0 || targetDay === 6) {
      toast('Saturday and Sunday are default weekend leave days.');
      return;
    }
    const holiday = leaveDates.find((l) => l.holiday_date === targetDate);
    if (holiday) {
      toast(`Centre holiday: ${holiday.reason}`);
      return;
    }
    if (!isAdmin) {
      const sched = getSessionSchedule(liveNow, false);
      if (!sched[sessionType]?.isOpen) {
        toast(`Attendance window closed: ${sched[sessionType]?.reason || 'Outside class hours'}`);
        return;
      }
    }
    const { error } = await supabase
      .from('attendance')
      .upsert(
        {
          student_id: student,
          attendance_date: targetDate,
          session_type: sessionType,
          status,
          marked_by: session.user.id,
          marked_at: liveNow.toISOString(),
        },
        { onConflict: 'student_id,attendance_date,session_type' }
      );
    if (error) toast(error.message);
    else {
      toast(`Marked ${status} (${sessionType})`);
      loadRoster(targetDate);
    }
  }

  async function markAllPresent(students, sessionType) {
    if (!supabase) {
      toast('Connect Supabase to save attendance.');
      return;
    }
    if (!students.length) return;
    const liveNow = new Date();
    const targetDate = isAdmin ? selectedDate : localDate(liveNow);
    const targetDay = new Date(targetDate + 'T12:00:00').getDay();
    if (targetDay === 0 || targetDay === 6) {
      toast('Saturday and Sunday are default weekend leave days.');
      return;
    }
    const holiday = leaveDates.find((l) => l.holiday_date === targetDate);
    if (holiday) {
      toast(`Centre holiday: ${holiday.reason}`);
      return;
    }
    if (!isAdmin) {
      const sched = getSessionSchedule(liveNow, false);
      if (!sched[sessionType]?.isOpen) {
        toast(`Attendance window closed: ${sched[sessionType]?.reason || 'Outside class hours'}`);
        return;
      }
    }
    const marked_at = liveNow.toISOString();
    const payload = students.map((s) => ({
      student_id: s.student_id || s.id,
      attendance_date: targetDate,
      session_type: sessionType,
      status: 'Present',
      marked_by: session.user.id,
      marked_at,
    }));
    const { error } = await supabase
      .from('attendance')
      .upsert(payload, { onConflict: 'student_id,attendance_date,session_type' });
    if (error) toast(error.message);
    else {
      toast(`Marked ${students.length} trainees Present for ${sessionType}`);
      loadRoster(targetDate);
    }
  }

  async function updateTrainee(id, updates) {
    if (!supabase || !isAdmin) return;
    const { error } = await supabase.from('profiles').update(updates).eq('id', id);
    if (error) {
      toast(error.message);
      return false;
    }
    toast('Trainee updated');
    setSelectedTrainee(null);
    loadRoster(selectedDate);
    return true;
  }

  async function deleteTrainee(id, traineeName) {
    if (!supabase || !isAdmin) return;
    if (!window.confirm(`Delete trainee "${traineeName}" permanently? This will also remove their attendance history.`)) {
      return;
    }
    const { error } = await supabase.from('profiles').delete().eq('id', id);
    if (error) {
      toast(error.message);
      return;
    }
    toast(`Trainee "${traineeName}" deleted`);
    setSelectedTrainee(null);
    loadRoster(selectedDate);
  }

  async function saveHoliday(e) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const holidayDate = String(f.get('date') || '').trim();
    const reason = String(f.get('reason') || '').trim();
    if (!holidayDate || !reason) {
      toast('Please provide both date and reason.');
      return;
    }
    const day = new Date(holidayDate + 'T12:00:00').getDay();
    if (day === 0 || day === 6) {
      toast('Saturday and Sunday are already default weekend leave days.');
      return;
    }
    const obj = { holiday_date: holidayDate, reason };
    if (!supabase) {
      toast('Connect Supabase to save holidays.');
      return;
    }
    const { error } = await supabase
      .from('holidays')
      .upsert({ ...obj, created_by: session.user.id }, { onConflict: 'holiday_date' });
    if (error) toast(error.message);
    else {
      toast('Leave day added');
      setModal('');
      loadRoster();
    }
  }

  async function deleteHoliday(holidayDate) {
    if (!supabase) {
      toast('Connect Supabase to remove holidays.');
      return;
    }
    const { error } = await supabase.from('holidays').delete().eq('holiday_date', holidayDate);
    if (error) toast(error.message);
    else {
      toast('Leave day removed');
      loadRoster();
    }
  }

  async function exportRangeRegister(startDate, endDate) {
    if (!supabase) {
      toast('Connect Supabase to export registers.');
      return;
    }
    if (!rows.length) {
      toast('No trainees to export.');
      return;
    }
    const { data, error } = await fetchAllAttendanceRows(startDate, endDate);
    if (error) {
      toast(error.message);
      return;
    }
    const colsMap = new Map();
    const lookup = new Map();
    for (const r of data || []) {
      const key = `${r.attendance_date} (${r.session_type})`;
      colsMap.set(key, true);
      lookup.set(`${r.student_id}::${key}`, r.status === 'Present' ? 'P' : 'A');
    }
    const cols = Array.from(colsMap.keys());
    const headers = ['Trainee Name', 'Status', ...cols, 'Present', 'Absent', 'Avg %'];
    const csvRows = rows.map((t) => {
      let p = 0;
      let a = 0;
      const cells = cols.map((c) => {
        const val = lookup.get(`${t.student_id || t.id}::${c}`) || '—';
        if (val === 'P') p += 1;
        else if (val === 'A') a += 1;
        return val;
      });
      const tot = p + a;
      const pct = tot ? `${Math.round((p / tot) * 100)}%` : '—';
      return [t.name, t.is_active !== false ? 'Active' : 'Inactive', ...cells, p, a, pct];
    });
    downloadCsv(`csa-register-${startDate}-to-${endDate}.csv`, headers, csvRows);
    toast(`Exported register (${cols.length} sessions)`);
  }

  if (loading) {
    return (
      <div className="loading-screen">
        <div className="brand-mark"><span>c</span></div>
        <div className="loader" />
        <p>Getting your workspace ready</p>
      </div>
    );
  }

  if (!session || !profile) {
    return (
      <AuthScreen
        view={authView}
        setView={(v) => { setNotice(''); setAuthView(v); }}
        staffSignIn={staffSignIn}
        busy={authBusy}
        lockSeconds={lockSeconds}
        notice={notice}
        configured={isSupabaseConfigured}
      />
    );
  }

  const name = profile?.full_name || session?.user?.email?.split('@')[0] || 'Staff';
  const todayLabel = formatTodayLabel(now);
  const liveTime = formatLiveTime(now);

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileMenu ? 'sidebar-open' : ''}`}>
        <div className="brand">
          <div className="brand-mark"><span>c</span></div>
          <div>
            <b>CSA<span className="brand-light">.</span></b>
            <small>ATTENDANCE PORTAL</small>
          </div>
          <button className="icon-btn sidebar-close" onClick={() => setMobileMenu(false)} aria-label="Close menu"><X size={19} /></button>
        </div>

        <div className="workspace">
          <span className="workspace-icon"><BookOpen size={16} /></span>
          <span>
            <b>CSA Programme</b>
            <small>Session 2026–27</small>
          </span>
          <ChevronDown size={15} />
        </div>

        <p className="nav-label">MANAGEMENT</p>
        <nav className="nav-list">
          {isAdmin && (
            <NavButton icon={<LayoutDashboard />} label="Admin overview" active={page === 'dashboard'} onClick={() => { setPage('dashboard'); setMobileMenu(false); }} />
          )}
          <NavButton icon={<Users />} label="Attendance desk" active={page === 'attendance'} onClick={() => { setPage('attendance'); setMobileMenu(false); }} />
          <NavButton icon={<ShieldCheck />} label="Trainees" active={page === 'trainees'} onClick={() => { setPage('trainees'); setMobileMenu(false); }} />
          <NavButton icon={<CalendarDays />} label="Leave calendar" active={page === 'leave'} onClick={() => { setPage('leave'); setMobileMenu(false); }} />
        </nav>

        <div className="sidebar-bottom">
          <div className="help-card">
            <div className="help-icon"><CircleHelp size={17} /></div>
            <b>Need a hand?</b>
            <p>Contact your CSA programme administrator for help.</p>
            <button onClick={() => toast('Please contact your CSA programme administrator.')}>
              Get support <ArrowRight size={14} />
            </button>
          </div>
          <button className="sidebar-profile" onClick={() => { setPage('profile'); setMobileMenu(false); }}>
            <Avatar name={name} size="sm" />
            <span>
              <b>{name}</b>
              <small>{roleLabel}</small>
            </span>
            <MoreHorizontal size={18} />
          </button>
        </div>
      </aside>

      {mobileMenu && <div className="scrim" onClick={() => setMobileMenu(false)} />}

      <main className="main">
        <header className="topbar">
          <div className="topbar-left">
            <button className="icon-btn mobile-menu-btn" onClick={() => setMobileMenu(true)} aria-label="Open menu"><Menu size={20} /></button>
            <div className="crumb">
              <span>Workspace</span>
              <ChevronRight size={14} />
              <b>{pageTitle(page)}</b>
            </div>
          </div>
          <div className="top-actions">
            <span className="today-pill">
              <span className="live-dot" />
              {todayLabel} · <b>{liveTime}</b>
            </span>
            <button className="icon-btn notification-btn" onClick={() => toast('You’re all caught up.')} aria-label="Notifications">
              <Bell size={18} />
              <i />
            </button>
            <span className="top-divider" />
            <button className="top-user" onClick={() => setPage('profile')}>
              <Avatar name={name} />
              <span>
                <b>{name}</b>
                <small>{roleLabel}</small>
              </span>
              <ChevronDown size={15} />
            </button>
          </div>
        </header>

        <div className="page-content">
          {page === 'dashboard' && isAdmin && (
            <AdminDashboard
              now={now}
              todayLabel={todayLabel}
              setPage={setPage}
              rows={rows}
              todayAttendance={todayAttendance}
              allAttendance={allAttendance}
              leaveDates={leaveDates}
              onExportRange={exportRangeRegister}
              onSelect={setSelectedTrainee}
            />
          )}
          {page === 'attendance' && (
            <AttendanceDesk
              now={now}
              liveTime={liveTime}
              selectedDate={isAdmin ? selectedDate : localDate(now)}
              setSelectedDate={setSelectedDate}
              rows={rows.filter((r) => r.is_active !== false)}
              todayAttendance={todayAttendance}
              markStudent={markStudent}
              markAllPresent={markAllPresent}
              query={query}
              setQuery={setQuery}
              leaveDates={leaveDates}
              isAdmin={isAdmin}
              onLeave={() => setModal('holiday')}
            />
          )}
          {page === 'trainees' && (
            <Trainees
              rows={rows}
              todayAttendance={todayAttendance}
              query={query}
              setQuery={setQuery}
              onRefresh={loadRoster}
              onAdd={() => setModal('addTrainee')}
              onSelect={setSelectedTrainee}
            />
          )}
          {page === 'leave' && (
            <LeaveCalendar
              leaveDates={leaveDates}
              isAdmin={isAdmin}
              onAdd={() => setModal('holiday')}
              onDelete={deleteHoliday}
              onRefresh={loadRoster}
            />
          )}
          {page === 'profile' && <Profile name={name} profile={profile} email={session?.user?.email || ''} signOut={signOut} onNotice={toast} />}
        </div>
      </main>

      {modal === 'holiday' && <HolidayModal onClose={() => setModal('')} onSave={saveHoliday} />}
      {modal === 'addTrainee' && <AddTraineeModal onClose={() => setModal('')} onSave={addTrainee} />}
      {selectedTrainee && (
        <TraineeModal
          trainee={selectedTrainee}
          todayAttendance={todayAttendance}
          allAttendance={allAttendance}
          isAdmin={isAdmin}
          onSave={updateTrainee}
          onDelete={deleteTrainee}
          onClose={() => setSelectedTrainee(null)}
        />
      )}
      {recoveryMode && (
        <RecoveryModal
          onDone={() => {
            setRecoveryMode(false);
            toast('Password updated successfully');
          }}
          onClose={() => setRecoveryMode(false)}
        />
      )}
      {notice && (
        <div className="toast">
          <CheckCircle2 size={18} />
          {notice}
          <button onClick={() => setNotice('')} aria-label="Dismiss"><X size={16} /></button>
        </div>
      )}
    </div>
  );
}

function pageTitle(page) {
  return (
    {
      dashboard: 'Admin overview',
      attendance: 'Attendance desk',
      trainees: 'Trainees',
      leave: 'Leave calendar',
      profile: 'My profile',
    }[page] || 'Attendance desk'
  );
}

function NavButton({ icon, label, active, onClick }) {
  return (
    <button className={`nav-item ${active ? 'active' : ''}`} onClick={onClick}>
      {icon}
      <span>{label}</span>
      {active && <span className="active-bar" />}
    </button>
  );
}

function Avatar({ name, size }) {
  return <span className={`avatar ${size === 'sm' ? 'avatar-sm' : ''}`}>{initials(name)}</span>;
}

function PasswordInput({ name = 'password', placeholder, minLength, autoComplete }) {
  const [show, setShow] = useState(false);
  return (
    <div className="password-wrap">
      <input
        name={name}
        type={show ? 'text' : 'password'}
        placeholder={placeholder}
        minLength={minLength}
        autoComplete={autoComplete}
        required
      />
      <button
        type="button"
        className="eye-btn"
        onClick={() => setShow((v) => !v)}
        aria-label={show ? 'Hide password' : 'Show password'}
      >
        {show ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );
}

function AuthScreen({ view, setView, staffSignIn, busy, lockSeconds, notice, configured }) {
  return (
    <div className="auth-shell">
      <aside className="auth-aside">
        <div className="brand auth-brand">
          <div className="brand-mark"><span>c</span></div>
          <div>
            <b>CSA<span className="brand-light">.</span></b>
            <small>ATTENDANCE PORTAL</small>
          </div>
        </div>
        <div className="auth-art">
          <div className="art-orbit orbit-one" />
          <div className="art-orbit orbit-two" />
          <div className="art-card art-card-main">
            <div className="art-check"><Check size={22} /></div>
            <b>CSA Attendance Desk</b>
            <span>Live register &amp; reports.</span>
            <div className="art-bars"><i /><i /><i /><i /><i /><i /><i /></div>
            <div className="art-row">
              <span><i className="live-dot" /> Session 2026–27</span>
              <b>Active</b>
            </div>
          </div>
          <div className="art-note">
            <Sparkles size={17} />
            <span>Authorized super user access only.</span>
          </div>
          <div className="auth-aside-copy">
            <span className="eyebrow">CSA PROGRAMME · 2026–27</span>
            <h2>Simple, accurate<br /><em>attendance.</em></h2>
            <p>Manage trainee registers, class schedules, and centre leave days in one secure portal.</p>
            <div className="aside-points">
              <span><CheckCircle2 /> Live IST session time windows</span>
              <span><CheckCircle2 /> Class-wise trainee performance</span>
            </div>
          </div>
        </div>
        <div className="auth-foot">
          <span>© 2026 CSA Attendance</span>
          <span>NSTI CSA Portal</span>
        </div>
      </aside>

      <main className="auth-main">
        <div className="auth-mobile-brand">
          <div className="brand-mark"><span>c</span></div>
          <b>CSA<span className="brand-light">.</span></b>
        </div>

        <div className="auth-card form-card">
          <span className="eyebrow">
            {view === 'reset' ? 'PASSWORD RESET' : 'SUPER USER · AUTHORIZED ACCESS'}
          </span>
          <h1>
            {view === 'reset' ? <>Reset<br /><em>password.</em></> : <>Super User<br /><em>login.</em></>}
          </h1>
          <p className="auth-subtitle">
            {view === 'reset'
              ? 'Enter your account email to receive a reset link.'
              : 'Sign in with your authorized super user credentials.'}
          </p>
          {notice && <div className="inline-notice">{notice}</div>}

          {view === 'reset' ? (
            <ResetForm onBack={() => setView('staff')} />
          ) : (
            <form onSubmit={staffSignIn} className="auth-form">
              <label>Email address<input name="email" type="email" placeholder="superuser@nsti.com" required autoComplete="email" /></label>
              <label>Password<PasswordInput placeholder="Enter your password" autoComplete="current-password" /></label>
              <button className="btn btn-primary btn-wide" type="submit" disabled={busy || lockSeconds > 0}>
                {lockSeconds > 0 ? `Locked (${lockSeconds}s)` : busy ? 'Signing in…' : 'Log in'} <ArrowRight size={17} />
              </button>
              <button type="button" className="text-btn reset-link" onClick={() => setView('reset')}>Forgot password?</button>
            </form>
          )}

          {!configured && (
            <div className="setup-hint">
              <Settings2 size={15} />
              <span>Demo preview — add Supabase keys to enable account actions.</span>
            </div>
          )}
        </div>

        <div className="auth-mobile-foot">© 2026 CSA Attendance</div>
      </main>
    </div>
  );
}

function ResetForm({ onBack }) {
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function submit(e) {
    e.preventDefault();
    if (!supabase) return;
    setErr('');
    const email = String(new FormData(e.currentTarget).get('email') || '').trim();
    setBusy(true);
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin });
    setBusy(false);
    if (error) setErr(error.message);
    else setDone(true);
  }
  return (
    <form className="auth-form" onSubmit={submit}>
      <p className="auth-subtitle">
        {done ? 'If there’s an account for that email, you’ll receive a reset link shortly.' : 'Enter your account email and we’ll send a password reset link.'}
      </p>
      {!done && (
        <>
          <label>Email address<input name="email" type="email" placeholder="you@example.com" required /></label>
          <button className="btn btn-primary btn-wide" disabled={busy}>
            {busy ? 'Sending…' : 'Send reset link'} <ArrowRight size={17} />
          </button>
        </>
      )}
      {err && <div className="inline-notice">{err}</div>}
      <button type="button" className="text-btn" onClick={onBack}>Back to log in</button>
    </form>
  );
}

function calcSessionStat(list) {
  const total = list.length;
  const attended = list.filter((a) => a.status === 'Present').length;
  const pct = total ? Math.round((attended / total) * 100) : null;
  return { total, attended, pct };
}

// Day-wise attendance: each calendar date counts as 1 day regardless of 2 or 3 sessions on that day.
function calcDayStat(list) {
  if (!list.length) return { total: 0, attended: 0, pct: null };
  const byDate = new Map();
  for (const r of list) {
    if (!byDate.has(r.attendance_date)) byDate.set(r.attendance_date, []);
    byDate.get(r.attendance_date).push(r);
  }
  let attended = 0;
  for (const recs of byDate.values()) {
    const p = recs.filter((a) => a.status === 'Present').length;
    attended += p / recs.length;
  }
  const total = byDate.size;
  const pct = Math.round((attended / total) * 100);
  const attendedLabel = Number.isInteger(attended) ? String(attended) : attended.toFixed(1);
  return { total, attended, attendedLabel, pct };
}

function AdminDashboard({ now, todayLabel, setPage, rows, todayAttendance, allAttendance, leaveDates, onExportRange, onSelect }) {
  const [perfQuery, setPerfQuery] = useState('');
  const [perfFilter, setPerfFilter] = useState('all');
  const todayStr = localDate(now);
  const [rangeStart, setRangeStart] = useState(() => `${todayStr.slice(0, 7)}-01`);
  const [rangeEnd, setRangeEnd] = useState(() => todayStr);
  const todayHoliday = leaveDates.find((l) => l.holiday_date === todayStr);
  const isWeekend = [0, 6].includes(now.getDay());
  const isMonWed = [1, 3].includes(now.getDay());

  const activeRows = useMemo(() => rows.filter((r) => r.is_active !== false), [rows]);
  const activeIds = useMemo(() => new Set(activeRows.map((r) => r.student_id || r.id)), [activeRows]);

  const sessionStats = SESSIONS.map((s) => {
    const todayList = todayAttendance.filter((a) => a.session_type === s && activeIds.has(a.student_id));
    const todayPresent = todayList.filter((a) => a.status === 'Present').length;
    const todayAbsent = todayList.filter((a) => a.status === 'Absent').length;
    const overall = calcSessionStat(allAttendance.filter((a) => a.session_type === s));
    return {
      name: s,
      todayPresent,
      todayAbsent,
      overallPct: overall.pct,
      disabled: isWeekend || Boolean(todayHoliday) || (s === 'English class' && !isMonWed),
    };
  });

  const traineePerf = useMemo(() => {
    const byStudent = new Map();
    for (const rec of allAttendance) {
      if (!byStudent.has(rec.student_id)) byStudent.set(rec.student_id, []);
      byStudent.get(rec.student_id).push(rec);
    }
    return activeRows.map((r) => {
      const recs = byStudent.get(r.student_id || r.id) || [];
      const eng = calcSessionStat(recs.filter((a) => a.session_type === 'English class'));
      const daily = calcSessionStat(recs.filter((a) => a.session_type === 'Daily class'));
      const aft = calcSessionStat(recs.filter((a) => a.session_type === 'Afternoon session'));
      const overall = calcDayStat(recs);
      return { ...r, eng, daily, aft, overall };
    });
  }, [activeRows, allAttendance]);

  const recordedTrainees = traineePerf.filter((t) => t.overall.pct !== null);
  const avgCentrePct = recordedTrainees.length
    ? Math.round(recordedTrainees.reduce((sum, t) => sum + t.overall.pct, 0) / recordedTrainees.length)
    : null;
  const lowCount = recordedTrainees.filter((t) => t.overall.pct < 75).length;

  const filteredPerf = traineePerf.filter((t) => {
    const matchesText = t.name.toLowerCase().includes(perfQuery.toLowerCase());
    if (!matchesText) return false;
    if (perfFilter === 'good') return t.overall.pct !== null && t.overall.pct >= 75;
    if (perfFilter === 'low') return t.overall.pct !== null && t.overall.pct < 75;
    return true;
  });

  const exportPerfCsv = () => {
    const fmt = (s) => (s.pct === null ? '—' : `${s.pct}% (${s.attended}/${s.total})`);
    const fmtDay = (s) => (s.pct === null ? '—' : `${s.pct}% (${s.attendedLabel}/${s.total} days)`);
    downloadCsv(
      `csa-trainee-performance-${todayStr}.csv`,
      ['Trainee Name', 'English Class', 'Daily Class', 'Afternoon Session', 'Student Average (Days)'],
      filteredPerf.map((t) => [t.name, fmt(t.eng), fmt(t.daily), fmt(t.aft), fmtDay(t.overall)])
    );
  };

  const visibleTodaySessions = sessionStats.filter((s) => s.name !== 'English class' || isMonWed);

  return (
    <>
      {isWeekend || todayHoliday ? (
        <div className="holiday-banner" style={{ marginTop: 0, marginBottom: 20 }}>
          <span className="holiday-icon">✳</span>
          <div>
            <b>{isWeekend ? 'Weekend leave (Saturday & Sunday).' : `Centre holiday · ${todayHoliday.reason}`}</b>
            <p>{isWeekend ? 'No classes scheduled today. Default weekend leave.' : 'All attendance sessions are closed for this date.'}</p>
          </div>
        </div>
      ) : (
        <section className={`today-hero-grid cols-${visibleTodaySessions.length}`}>
          {visibleTodaySessions.map((s) => {
            const totalActive = activeRows.length;
            const todayPct = totalActive ? Math.round((s.todayPresent / totalActive) * 100) : 0;
            return (
              <div className="today-hero-card" key={s.name} onClick={() => setPage('attendance')}>
                <div className="today-hero-top">
                  <span className="eyebrow">TODAY · {s.name.toUpperCase()}</span>
                  <span className="today-hero-pill">{todayPct}%</span>
                </div>
                <div className="today-hero-count">
                  <b>{String(s.todayPresent).padStart(2, '0')}</b>
                  <span>/ {totalActive} Present</span>
                </div>
                <div className="mini-track" style={{ width: '100%', height: '6px' }}>
                  <i style={{ width: `${todayPct}%` }} />
                </div>
                <div className="today-hero-foot">
                  <span>{s.todayAbsent} Absent today</span>
                  <span>{s.overallPct !== null ? `Session avg ${s.overallPct}%` : 'Open register →'}</span>
                </div>
              </div>
            );
          })}
        </section>
      )}

      <div className="section-heading">
        <div><span className="eyebrow">CENTRE SNAPSHOT</span><h2>Attendance overview</h2></div>
        <button className="btn btn-primary" onClick={() => setPage('attendance')}>
          Open attendance desk <ArrowRight size={16} />
        </button>
      </div>

      <section className="stats-grid">
        <StatCard
          title="Registered trainees"
          value={String(activeRows.length).padStart(2, '0')}
          caption="Active in 2026–27 session"
          icon={<Users />}
          trend="Manage in Trainees"
          tone="lavender"
        />
        <StatCard
          title="Centre avg attendance"
          value={avgCentrePct !== null ? `${avgCentrePct}%` : '—'}
          caption={`Across ${allAttendance.length} recorded entries`}
          icon={<Activity />}
          trend={lowCount ? `${lowCount} trainee(s) below 75%` : 'All trainees on track'}
          tone="mint"
          progress={avgCentrePct ?? 0}
        />
        <StatCard
          title="Scheduled leave days"
          value={String(leaveDates.length).padStart(2, '0')}
          caption={isWeekend ? 'Weekend leave today' : todayHoliday ? `Closed: ${todayHoliday.reason}` : 'Centre open today'}
          icon={<CalendarDays />}
          trend="Sat & Sun default leave"
          tone="peach"
        />
      </section>

      <div className="panel table-panel">
        <div className="print-only-header">
          <h2>NSTI · CSA Attendance Register (Session 2026–27)</h2>
          <p>Printed on {todayLabel} · {filteredPerf.length} trainees</p>
        </div>
        <div className="panel-heading perf-head">
          <div>
            <span className="eyebrow">CLASS-WISE PERFORMANCE</span>
            <h3>Trainee attendance by class</h3>
          </div>
          <div className="roster-controls">
            <div className="perf-filter-pills">
              <button type="button" className={perfFilter === 'all' ? 'active' : ''} onClick={() => setPerfFilter('all')}>
                All ({traineePerf.length})
              </button>
              <button type="button" className={perfFilter === 'good' ? 'active' : ''} onClick={() => setPerfFilter('good')}>
                ≥ 75%
              </button>
              <button type="button" className={perfFilter === 'low' ? 'active' : ''} onClick={() => setPerfFilter('low')}>
                Low ({lowCount})
              </button>
            </div>
            <label className="search-box">
              <Search size={16} />
              <input value={perfQuery} onChange={(e) => setPerfQuery(e.target.value)} placeholder="Search trainee" />
            </label>
            <button className="btn btn-outline btn-small" onClick={exportPerfCsv}>
              <Download size={14} /> Export CSV
            </button>
          </div>
        </div>

        {filteredPerf.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>TRAINEE</th>
                  <th>ENGLISH CLASS</th>
                  <th>DAILY CLASS</th>
                  <th>AFTERNOON</th>
                  <th>STUDENT AVG</th>
                </tr>
              </thead>
              <tbody>
                {filteredPerf.map((t) => (
                  <tr key={t.id} className="clickable-row" onClick={() => onSelect(t)}>
                    <td>
                      <div className="table-person">
                        <Avatar name={t.name} size="sm" />
                        <b>{t.name}</b>
                      </div>
                    </td>
                    <td><ClassMetric stat={t.eng} /></td>
                    <td><ClassMetric stat={t.daily} /></td>
                    <td><ClassMetric stat={t.aft} /></td>
                    <td>
                      {t.overall.pct === null ? (
                        <span className="muted-text">No records</span>
                      ) : (
                        <div className="overall-cell">
                          <div className="mini-track"><i style={{ width: `${t.overall.pct}%` }} className={t.overall.pct < 75 ? 'low' : ''} /></div>
                          <span className={`status-pill ${t.overall.pct >= 75 ? 'present' : 'absent'}`}>
                            <i />{t.overall.pct}%
                          </span>
                          <small className="muted-text">{t.overall.attendedLabel}/{t.overall.total} days</small>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState text="No trainees match your filter or no attendance has been recorded yet." />
        )}
        <div className="panel-footnote">
          <span className="info-dot">i</span> Only conducted &amp; marked sessions (Present / Absent) are counted in averages.
        </div>
        <div className="print-only-signatures">
          <div><span>Attendant Signature</span></div>
          <div><span>Administrator / Principal Signature</span></div>
        </div>
      </div>

      <div className="panel table-panel range-export-panel">
        <div className="panel-heading perf-head">
          <div>
            <span className="eyebrow">MONTHLY / DATE-RANGE REGISTER</span>
            <h3>Download or print attendance register</h3>
          </div>
          <div className="roster-controls">
            <label className="date-picker-pill">
              <span>From</span>
              <input type="date" value={rangeStart} onChange={(e) => setRangeStart(e.target.value)} />
            </label>
            <label className="date-picker-pill">
              <span>To</span>
              <input type="date" value={rangeEnd} onChange={(e) => setRangeEnd(e.target.value)} />
            </label>
            <button
              className="btn btn-primary btn-small"
              onClick={() => onExportRange(rangeStart, rangeEnd)}
              disabled={!rangeStart || !rangeEnd || rangeStart > rangeEnd}
            >
              <Download size={14} /> Download CSV
            </button>
            <button className="btn btn-outline btn-small" onClick={() => window.print()}>
              <Download size={14} /> Print Sheet
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

function ClassMetric({ stat }) {
  if (stat.pct === null) return <span className="muted-text">—</span>;
  return (
    <div className="class-metric">
      <b>{stat.pct}%</b>
      <small>{stat.attended}/{stat.total}</small>
    </div>
  );
}

function StatCard({ title, value, caption, icon, trend, tone, progress }) {
  return (
    <article className="stat-card">
      <div className="stat-top"><span>{title}</span><span className={`stat-icon ${tone}`}>{icon}</span></div>
      <div className="stat-value">{value}</div>
      <div className="stat-caption">{caption}</div>
      {progress !== undefined && <div className="progress-track"><i style={{ width: `${progress}%` }} /></div>}
      <div className="stat-trend">
        <span className="trend-icon">{progress > 0 ? <ArrowUpRight size={14} /> : <Sparkles size={13} />}</span>
        {trend}
      </div>
    </article>
  );
}

function StatusPill({ status }) {
  const key = (status || 'not marked').toLowerCase();
  return <span className={`status-pill ${key.replaceAll(' ', '-')}`}><i />{status}</span>;
}

function EmptyState({ text }) {
  return <div className="empty-state"><span><CalendarDays size={21} /></span><p>{text}</p></div>;
}

function PageIntro({ eyebrow, title, subtitle, actions }) {
  return (
    <div className="page-intro">
      <div><span className="eyebrow">{eyebrow}</span><h1>{title}</h1><p>{subtitle}</p></div>
      {actions}
    </div>
  );
}

function AttendanceDesk({
  now, liveTime, selectedDate, setSelectedDate, rows, todayAttendance, markStudent, markAllPresent, query, setQuery, leaveDates, isAdmin, onLeave
}) {
  const [type, setType] = useState(() => getDefaultSession(now));
  const [statusFilter, setStatusFilter] = useState('all');
  const activeDateObj = new Date(selectedDate + 'T12:00:00');
  const isMonWed = [1, 3].includes(activeDateObj.getDay());
  const isWeekend = [0, 6].includes(activeDateObj.getDay());
  useEffect(() => {
    if (type === 'English class' && !isMonWed) setType('Daily class');
  }, [type, isMonWed]);

  const holiday = leaveDates.find((l) => l.holiday_date === selectedDate);
  const sched = getSessionSchedule(now, Boolean(holiday));
  const activeSched = sched[type];
  const isClosedDay = Boolean(holiday) || isWeekend;
  const canMark = isAdmin
    ? !isClosedDay && (type !== 'English class' || isMonWed)
    : !isWeekend && Boolean(activeSched?.isOpen);

  const sessionMap = useMemo(() => {
    const map = new Map();
    for (const rec of todayAttendance) {
      if (rec.session_type === type) map.set(rec.student_id, rec.status);
    }
    return map;
  }, [todayAttendance, type]);

  const enriched = useMemo(
    () => rows.map((r) => ({ ...r, status: sessionMap.get(r.student_id || r.id) || 'Not marked' })),
    [rows, sessionMap]
  );

  const presentCount = enriched.filter((r) => r.status === 'Present').length;
  const absentCount = enriched.filter((r) => r.status === 'Absent').length;
  const unmarkedCount = enriched.filter((r) => r.status === 'Not marked').length;

  const filtered = enriched.filter((r) => {
    if (!r.name.toLowerCase().includes(query.toLowerCase())) return false;
    if (statusFilter === 'present') return r.status === 'Present';
    if (statusFilter === 'absent') return r.status === 'Absent';
    if (statusFilter === 'unmarked') return r.status === 'Not marked';
    return true;
  });

  const unmarkedFiltered = filtered.filter((r) => r.status === 'Not marked');

  const exportSessionCsv = () => {
    downloadCsv(
      `csa-attendance-${selectedDate}-${type.toLowerCase().replaceAll(' ', '-')}.csv`,
      ['Trainee Name', 'Date', 'Session', 'Status'],
      filtered.map((r) => [r.name, selectedDate, type, r.status])
    );
  };

  return (
    <>
      <PageIntro
        eyebrow="MANAGEMENT · ATTENDANCE"
        title="Attendance desk"
        subtitle={isAdmin
          ? 'Administrator mode — full access to mark or update attendance for any session or date.'
          : 'Attendance is controlled by live date, weekday, and class time windows.'}
        actions={
          <div className="intro-actions">
            {isAdmin && (
              <label className="date-picker-pill">
                <CalendarDays size={15} />
                <input
                  type="date"
                  value={selectedDate}
                  max={localDate(now)}
                  onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
                />
              </label>
            )}
            <button className="btn btn-outline" onClick={exportSessionCsv}>
              <Download size={16} /> Export CSV
            </button>
            {isAdmin && (
              <button className="btn btn-outline" onClick={onLeave}>
                <CalendarDays size={16} /> Mark a leave day
              </button>
            )}
          </div>
        }
      />

      <div className="desk-date-card">
        <div className="desk-date-icon"><CalendarDays size={21} /></div>
        <div>
          <span className="eyebrow">{isAdmin ? 'SELECTED REGISTER DATE' : 'TODAY’S LIVE REGISTER'}</span>
          <b>{formatTodayLabel(activeDateObj)} · {liveTime}</b>
          <small>
            {isWeekend
              ? 'Weekend leave · Saturday and Sunday are default non-working days'
              : holiday
                ? `Centre closed · ${holiday.reason}`
                : isAdmin
                  ? 'Administrator full access enabled (no time-window lock).'
                  : activeSched.reason}
          </small>
        </div>
        <span className={`desk-open-pill ${canMark ? '' : 'closed'}`}>
          <i />{isWeekend ? 'Weekend leave' : holiday ? 'Centre closed' : canMark ? (isAdmin ? 'Admin access' : 'Window open') : 'Window closed'}
        </span>
      </div>

      {isClosedDay ? (
        <div className="holiday-banner">
          <span className="holiday-icon">✳</span>
          <div>
            <b>{isWeekend ? 'Weekend leave (Saturday & Sunday).' : 'No attendance required today.'}</b>
            <p>
              {isWeekend
                ? 'Saturday and Sunday are default weekend leave days and cannot be changed.'
                : `This day has been marked as a centre holiday: ${holiday.reason}`}
            </p>
          </div>
        </div>
      ) : (
        <>
          <div className="session-selector">
            <span className="eyebrow">SELECT CLASS SESSION</span>
            <div className="session-tabs">
              {SESSIONS.map((x) => {
                const s = sched[x];
                const enabledForRole = isAdmin ? (x !== 'English class' || isMonWed) : s.enabledToday;
                const badgeText = isAdmin
                  ? (x === 'English class' && !isMonWed ? 'Mon & Wed only' : 'Admin open')
                  : (s.isOpen ? 'OPEN NOW' : s.enabledToday ? s.label : s.reason);
                return (
                  <button
                    key={x}
                    className={type === x ? 'selected' : ''}
                    onClick={() => setType(x)}
                    disabled={!enabledForRole}
                  >
                    <BookOpen size={15} />
                    <span>{x}</span>
                    <small className={isAdmin || s.isOpen ? 'tab-live' : ''}>{badgeText}</small>
                  </button>
                );
              })}
            </div>
            {!canMark && !isAdmin && (
              <div className="window-lock-banner">
                <Lock size={15} />
                <span>
                  <b>Marking locked for {type}.</b> {activeSched.reason}. Allowed window: <b>{activeSched.label}</b>.
                </span>
              </div>
            )}
          </div>

          <div className="panel roster-panel">
            <div className="panel-heading perf-head">
              <div>
                <span className="eyebrow">
                  {rows.length} TRAINEES · {presentCount} PRESENT · {absentCount} ABSENT · {unmarkedCount} NOT MARKED
                </span>
                <h3>Class register — {type}</h3>
              </div>
              <div className="roster-controls">
                <div className="perf-filter-pills">
                  <button type="button" className={statusFilter === 'all' ? 'active' : ''} onClick={() => setStatusFilter('all')}>
                    All ({rows.length})
                  </button>
                  <button type="button" className={statusFilter === 'present' ? 'active' : ''} onClick={() => setStatusFilter('present')}>
                    Present ({presentCount})
                  </button>
                  <button type="button" className={statusFilter === 'absent' ? 'active' : ''} onClick={() => setStatusFilter('absent')}>
                    Absent ({absentCount})
                  </button>
                  <button type="button" className={statusFilter === 'unmarked' ? 'active' : ''} onClick={() => setStatusFilter('unmarked')}>
                    Not marked ({unmarkedCount})
                  </button>
                </div>
                {unmarkedFiltered.length > 0 && (
                  <button
                    className="btn btn-outline btn-small"
                    disabled={!canMark}
                    onClick={() => markAllPresent(unmarkedFiltered, type)}
                  >
                    <Check size={14} /> Mark unmarked present ({unmarkedFiltered.length})
                  </button>
                )}
                <label className="search-box">
                  <Search size={16} />
                  <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a trainee" />
                </label>
              </div>
            </div>

            {filtered.length ? (
              <div className="roster-list">
                {filtered.map((r) => (
                  <div className="roster-row" key={r.id}>
                    <Avatar name={r.name} size="sm" />
                    <div className="roster-name">
                      <b>{r.name}</b>
                      <small>CSA · 2026–27</small>
                    </div>
                    <span className="roster-status"><StatusPill status={r.status} /></span>
                    <div className="mark-actions">
                      <button
                        className={`mark-present ${r.status === 'Present' ? 'is-active' : ''}`}
                        disabled={!canMark}
                        onClick={() => markStudent(r.student_id || r.id, 'Present', type)}
                      >
                        <Check size={15} /><span>Present</span>
                      </button>
                      <button
                        className={`mark-absent ${r.status === 'Absent' ? 'is-active' : ''}`}
                        disabled={!canMark}
                        onClick={() => markStudent(r.student_id || r.id, 'Absent', type)}
                      >
                        <X size={15} /><span>Absent</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState text="No trainees found. Add trainees in the Trainees tab." />
            )}

            <div className="roster-foot">
              <span><ShieldCheck size={16} /> Attendance is saved with your staff account.</span>
              <span>One record per trainee · session · day</span>
            </div>
          </div>
        </>
      )}
    </>
  );
}

function Trainees({ rows, todayAttendance, query, setQuery, onRefresh, onAdd, onSelect }) {
  const [statusFilter, setStatusFilter] = useState('active');
  const list = rows.filter((r) => {
    const matchesText = r.name.toLowerCase().includes(query.toLowerCase());
    if (!matchesText) return false;
    if (statusFilter === 'active') return r.is_active !== false;
    if (statusFilter === 'inactive') return r.is_active === false;
    return true;
  });

  const exportTrainees = () => {
    downloadCsv(
      'csa-trainees-2026-27.csv',
      ['Trainee Name', 'Session', 'Status'],
      list.map((r) => [r.name, '2026-27', r.is_active !== false ? 'Active' : 'Inactive'])
    );
  };

  return (
    <>
      <PageIntro
        eyebrow="MANAGEMENT · PEOPLE"
        title="Trainees"
        subtitle="Trainees registered for the 2026–27 CSA session."
        actions={
          <div className="intro-actions">
            <button className="btn btn-primary" onClick={onAdd}><Plus size={16} /> Add trainee</button>
            <button className="btn btn-outline" onClick={exportTrainees}><Download size={16} /> Export CSV</button>
            <button className="btn btn-outline" onClick={onRefresh}><Activity size={16} /> Refresh</button>
          </div>
        }
      />
      <div className="panel table-panel">
        <div className="panel-heading perf-head">
          <div><span className="eyebrow">ACTIVE SESSION</span><h3>{list.length} trainees shown ({rows.length} total)</h3></div>
          <div className="roster-controls">
            <div className="perf-filter-pills">
              <button type="button" className={statusFilter === 'active' ? 'active' : ''} onClick={() => setStatusFilter('active')}>
                Active
              </button>
              <button type="button" className={statusFilter === 'inactive' ? 'active' : ''} onClick={() => setStatusFilter('inactive')}>
                Inactive
              </button>
              <button type="button" className={statusFilter === 'all' ? 'active' : ''} onClick={() => setStatusFilter('all')}>
                All
              </button>
            </div>
            <label className="search-box">
              <Search size={16} />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search trainees" />
            </label>
          </div>
        </div>
        {list.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr><th>TRAINEE NAME</th><th>STATUS</th><th>TODAY (DAILY)</th><th>DETAILS</th></tr>
              </thead>
              <tbody>
                {list.map((r) => {
                  const rec = todayAttendance.find((a) => a.student_id === (r.student_id || r.id) && a.session_type === 'Daily class');
                  return (
                    <tr key={r.id}>
                      <td><div className="table-person"><Avatar name={r.name} size="sm" /><b>{r.name}</b></div></td>
                      <td>
                        <span className={`status-pill ${r.is_active !== false ? 'present' : 'not-marked'}`}>
                          <i />{r.is_active !== false ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td><StatusPill status={rec?.status || 'Not marked'} /></td>
                      <td>
                        <button className="link-btn" onClick={() => onSelect(r)}>
                          View <ArrowRight size={13} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState text="No trainees match this filter yet." />
        )}
      </div>
    </>
  );
}

function LeaveCalendar({ leaveDates, isAdmin, onAdd, onDelete, onRefresh }) {
  return (
    <>
      <PageIntro
        eyebrow="MANAGEMENT · CENTRE CALENDAR"
        title="Leave calendar"
        subtitle="Centre-wide holidays prevent attendance from being taken on those dates."
        actions={isAdmin && <button className="btn btn-primary" onClick={onAdd}><Plus size={17} /> Add leave day</button>}
      />
      <div className="leave-info">
        <span className="leave-info-icon"><CalendarDays size={19} /></span>
        <div>
          <b>How centre leave works</b>
          <p>Saturday and Sunday are automatic weekend leave days (cannot be changed). Add extra dates here for government holidays or centre closures.</p>
        </div>
      </div>
      <div className="panel table-panel">
        <div className="panel-heading">
          <div><span className="eyebrow">CENTRE SCHEDULE</span><h3>Upcoming leave days</h3></div>
          <button className="icon-btn" onClick={onRefresh} aria-label="Refresh"><Activity size={17} /></button>
        </div>
        {leaveDates.length ? (
          <div className="table-scroll">
            <table>
              <thead><tr><th>DATE</th><th>REASON</th><th>STATUS</th><th>ACTION</th></tr></thead>
              <tbody>
                {leaveDates.map((l) => (
                  <tr key={l.holiday_date}>
                    <td>
                      <b>
                        {new Date(l.holiday_date + 'T12:00:00').toLocaleDateString('en-IN', {
                          weekday: 'short',
                          day: '2-digit',
                          month: 'long',
                          year: 'numeric',
                        })}
                      </b>
                    </td>
                    <td>{l.reason}</td>
                    <td className="muted-text">Centre-wide closure</td>
                    <td>
                      {isAdmin ? (
                        <button className="icon-btn danger-icon" title="Remove leave day" onClick={() => onDelete(l.holiday_date)}>
                          <Trash2 size={15} />
                        </button>
                      ) : (
                        <span className="muted-text">View only</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState text="No leave days scheduled. Add a government holiday or centre closure when needed." />
        )}
      </div>
    </>
  );
}

function AddTraineeModal({ onClose, onSave }) {
  const [saving, setSaving] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    await onSave(e);
    setSaving(false);
  }
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal-card" onSubmit={submit}>
        <div className="modal-icon"><Users size={21} /></div>
        <button type="button" className="icon-btn modal-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
        <span className="eyebrow">TRAINEE REGISTRATION · 2026–27</span>
        <h2>Add new trainee</h2>
        <p>Register a CSA trainee by name only.</p>
        <label>Trainee full name<input name="full_name" placeholder="Enter trainee name" autoFocus required /></label>
        <div className="modal-actions">
          <button className="btn btn-outline" type="button" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" type="submit" disabled={saving}>
            {saving ? 'Adding…' : 'Add trainee'} <ArrowRight size={16} />
          </button>
        </div>
      </form>
    </div>
  );
}

function HolidayModal({ onClose, onSave }) {
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="modal-card" onSubmit={onSave}>
        <div className="modal-icon"><CalendarDays size={21} /></div>
        <button type="button" className="icon-btn modal-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
        <span className="eyebrow">CENTRE CALENDAR</span>
        <h2>Mark a leave day</h2>
        <p>All attendance sessions will be closed for this date.</p>
        <label>Date<input name="date" type="date" min={localDate()} required /></label>
        <label>Reason<input name="reason" placeholder="e.g. Public holiday" required /></label>
        <div className="modal-actions">
          <button className="btn btn-outline" type="button" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" type="submit">Save leave day <ArrowRight size={16} /></button>
        </div>
      </form>
    </div>
  );
}

function TraineeModal({ trainee, todayAttendance, allAttendance = [], isAdmin, onSave, onDelete, onClose }) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const studentId = trainee.student_id || trainee.id;
  const studentRecs = allAttendance.filter((a) => a.student_id === studentId);
  const overallStat = calcDayStat(studentRecs);
  const missed = Number((overallStat.total - overallStat.attended).toFixed(1));
  const isGood = overallStat.pct === null || overallStat.pct >= 75;
  const perClassStats = SESSIONS.map((s) => ({
    session: s,
    ...calcSessionStat(studentRecs.filter((a) => a.session_type === s)),
    todayStatus: todayAttendance.find((a) => a.student_id === studentId && a.session_type === s)?.status || 'Not marked',
  }));

  async function handleSave(e) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const fullName = String(f.get('full_name') || '').trim();
    if (fullName.length < 2) return;
    setSaving(true);
    await onSave(studentId, {
      full_name: fullName,
      is_active: f.get('is_active') === 'true',
    });
    setSaving(false);
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal-card modal-wide trainee-modal">
        <div className="trainee-modal-top">
          <div className="trainee-modal-id">
            <Avatar name={trainee.name} />
            <div>
              <div className="trainee-modal-badges">
                <span className="eyebrow">CSA · 2026–27</span>
                <span className={`status-pill ${trainee.is_active !== false ? 'present' : 'not-marked'}`}>
                  <i />{trainee.is_active !== false ? 'Active' : 'Inactive'}
                </span>
              </div>
              <h2>{trainee.name}</h2>
            </div>
          </div>
          <div className="trainee-modal-actions">
            {isAdmin && (
              <button type="button" className="btn btn-outline btn-small" onClick={() => setEditing((v) => !v)}>
                {editing ? 'Back' : 'Edit'}
              </button>
            )}
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><X size={18} /></button>
          </div>
        </div>

        {editing ? (
          <form onSubmit={handleSave} className="auth-form register-form">
            <div className="form-grid">
              <label className="full-field">Trainee full name<input name="full_name" defaultValue={trainee.name} required /></label>
              <label className="full-field">
                Status
                <select name="is_active" defaultValue={trainee.is_active !== false ? 'true' : 'false'}>
                  <option value="true">Active (in attendance register)</option>
                  <option value="false">Inactive (hidden from register)</option>
                </select>
              </label>
            </div>
            <div className="modal-actions modal-actions-split">
              <button
                className="btn btn-danger"
                type="button"
                onClick={() => onDelete(studentId, trainee.name)}
              >
                <Trash2 size={15} /> Delete trainee
              </button>
              <div className="modal-actions-right">
                <button className="btn btn-outline" type="button" onClick={() => setEditing(false)}>Cancel</button>
                <button className="btn btn-primary" type="submit" disabled={saving}>
                  {saving ? 'Saving…' : 'Save changes'} <ArrowRight size={16} />
                </button>
              </div>
            </div>
          </form>
        ) : (
          <>
            <div className={`trainee-overall-hero ${isGood ? '' : 'is-low'}`}>
              <div>
                <span className="eyebrow">OVERALL ATTENDANCE</span>
                <div className="trainee-overall-num">
                  <b>{overallStat.pct !== null ? `${overallStat.pct}%` : '—'}</b>
                  <small>
                    {overallStat.total
                      ? `${overallStat.attendedLabel} Present · ${missed} Absent (${overallStat.total} days)`
                      : 'No attendance recorded yet'}
                  </small>
                </div>
                <div className="mini-track trainee-overall-bar">
                  <i style={{ width: `${overallStat.pct ?? 0}%` }} className={isGood ? '' : 'low'} />
                </div>
              </div>
            </div>

            <div className="trainee-class-grid">
              {perClassStats.map((c) => (
                <div className="trainee-class-card" key={c.session}>
                  <span className="eyebrow">{c.session.toUpperCase()}</span>
                  <div className="trainee-class-score">
                    <b>{c.pct !== null ? `${c.pct}%` : '—'}</b>
                    <small>{c.total ? `${c.attended}/${c.total}` : 'No data'}</small>
                  </div>
                  <div className="mini-track" style={{ width: '100%' }}>
                    <i style={{ width: `${c.pct ?? 0}%` }} className={c.pct !== null && c.pct < 75 ? 'low' : ''} />
                  </div>
                  <div className="trainee-class-today">
                    <span>Today</span>
                    <StatusPill status={c.todayStatus} />
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function RecoveryModal({ onDone, onClose }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function submit(e) {
    e.preventDefault();
    if (!supabase) return;
    setErr('');
    const pass = String(new FormData(e.currentTarget).get('password') || '');
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pass });
    setBusy(false);
    if (error) setErr(error.message);
    else onDone();
  }
  return (
    <div className="modal-backdrop">
      <form className="modal-card" onSubmit={submit}>
        <div className="modal-icon"><Lock size={21} /></div>
        <button type="button" className="icon-btn modal-close" onClick={onClose} aria-label="Close"><X size={18} /></button>
        <span className="eyebrow">ACCOUNT RECOVERY</span>
        <h2>Set a new password</h2>
        <p>Enter a new password for your CSA Attendance account.</p>
        {err && <div className="inline-notice">{err}</div>}
        <label>New password<PasswordInput minLength="8" placeholder="At least 8 characters" autoComplete="new-password" /></label>
        <div className="modal-actions">
          <button className="btn btn-outline" type="button" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" type="submit" disabled={busy}>
            {busy ? 'Updating…' : 'Update password'} <ArrowRight size={16} />
          </button>
        </div>
      </form>
    </div>
  );
}

const DEFAULT_LOGIN_EMAIL = 'lp573198@gmail.com';

function LoginCredentialsForm({ currentEmail, onNotice }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');

  async function submit(e) {
    e.preventDefault();
    if (!supabase) return;
    setErr('');
    setInfo('');
    const form = new FormData(e.currentTarget);
    const nextEmail = String(form.get('email') || '').trim().toLowerCase();
    const nextPassword = String(form.get('password') || '');
    const confirmPassword = String(form.get('confirmPassword') || '');

    const updates = {};
    if (nextEmail && nextEmail !== currentEmail.toLowerCase()) updates.email = nextEmail;
    if (nextPassword) {
      if (nextPassword.length < 8) return setErr('Password must be at least 8 characters.');
      if (nextPassword !== confirmPassword) return setErr('Passwords do not match.');
      updates.password = nextPassword;
    }
    if (!Object.keys(updates).length) return setErr('Nothing to update.');

    setBusy(true);
    const { error } = await supabase.auth.updateUser(updates);
    setBusy(false);
    if (error) return setErr(error.message);

    e.currentTarget.reset?.();
    const message = updates.email
      ? `Confirmation link sent to ${updates.email}. Click it to finish changing your login email.`
      : 'Password updated successfully';
    setInfo(message);
    onNotice?.(updates.email ? 'Check your email to confirm the new login' : 'Password updated successfully');
  }

  return (
    <div className="panel profile-panel">
      <div className="panel-heading">
        <div><span className="eyebrow">LOGIN CREDENTIALS</span><h3>Change login ID &amp; password</h3></div>
        <span className="read-only-tag"><Lock size={15} /> Secure</span>
      </div>
      <form className="auth-form" onSubmit={submit}>
        {err && <div className="inline-notice" role="alert">{err}</div>}
        {info && <div className="inline-notice" role="status">{info}</div>}
        <label>
          Login email (ID)
          <input name="email" type="email" defaultValue={DEFAULT_LOGIN_EMAIL} required autoComplete="email" />
        </label>
        <label>New password (leave blank to keep current)<PasswordInput minLength="8" placeholder="At least 8 characters" autoComplete="new-password" /></label>
        <label>Confirm new password<PasswordInput name="confirmPassword" minLength="8" placeholder="Repeat new password" autoComplete="new-password" /></label>
        <button className="btn btn-primary btn-wide" type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save login details'} <ArrowRight size={16} />
        </button>
      </form>
    </div>
  );
}

function Profile({ name, profile, email, signOut, onNotice }) {
  const fields = [
    ['Full name', profile?.full_name || name],
    ['Role', profile?.role === 'admin' ? 'Administrator' : 'Attendant'],
    ['Email address', email || '—'],
    ['Session', profile?.session || '2026-27'],
  ];
  return (
    <>
      <PageIntro eyebrow="YOUR ACCOUNT" title="My profile" subtitle="Your CSA super user account details." />
      <div className="profile-hero">
        <Avatar name={name} />
        <div>
          <span className="eyebrow">CSA STAFF · SESSION 2026–27</span>
          <h2>{name}</h2>
          <p>{email}</p>
        </div>
        <span className="profile-verified"><CheckCircle2 size={15} /> Verified account</span>
      </div>
      <div className="panel profile-panel">
        <div className="panel-heading">
          <div><span className="eyebrow">ACCOUNT DETAILS</span><h3>Your information</h3></div>
          <span className="read-only-tag"><ShieldCheck size={15} /> Read only</span>
        </div>
        <div className="profile-fields">
          {fields.map(([a, b]) => <div key={a}><small>{a}</small><b>{b}</b></div>)}
        </div>
      </div>
      <LoginCredentialsForm currentEmail={email} onNotice={onNotice} />
      <button className="btn btn-outline signout-btn" onClick={signOut}>
        <LogOut size={16} /> Log out of this account
      </button>
    </>
  );
}
