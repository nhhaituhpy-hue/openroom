import './style.css';
import './agenda.css';
import { lang } from './i18n';
import { icon } from './icons';
import { dayKey, endOf, inMonth, monthDays, onDay, parseDay, shiftDay, shiftMonth, statusAt, weekDays,
  type CalendarRoom, type Session } from './agenda-model';

const labels = {
  calendar: ['Room calendar', 'Lịch phòng'], schedule: ['Public schedule', 'Lịch công khai'],
  local: ['Local time', 'Giờ địa phương'], today: ['Today', 'Hôm nay'],
  selected: ['Selected', 'Đã chọn'], day: ['Day', 'Ngày'], month: ['Month', 'Tháng'], back: ['Back to month', 'Trở về tháng'],
  prevMonth: ['Previous month', 'Tháng trước'], nextMonth: ['Next month', 'Tháng sau'],
  prevWeek: ['Previous week', 'Tuần trước'], nextWeek: ['Next week', 'Tuần sau'],
  create: ['Schedule a session', 'Lên lịch'], edit: ['Edit', 'Chỉnh sửa'],
  ics: ['Add to calendar (.ics)', 'Thêm vào lịch (.ics)'],
  occurrence: ['This occurrence', 'Chỉ buổi này'],
  live: ['Live now', 'Đang diễn ra'], upcoming: ['Upcoming', 'Sắp tới'], ended: ['Ended', 'Đã kết thúc'],
  important: ['Important', 'Quan trọng'], public: ['Public', 'Công khai'], private: ['Private', 'Riêng tư'],
  audience: ['Audience', 'Đối tượng'], minutes: ['min', 'phút'],
  pending: ['Loading schedule…', 'Đang tải lịch…'], retry: ['Try again', 'Thử lại'],
  error: ['Could not load the schedule.', 'Không tải được lịch.'],
  emptyDay: ['No sessions scheduled for this day.', 'Ngày này chưa có lịch.'],
  emptyMonth: ['No sessions scheduled for this month.', 'Tháng này chưa có lịch.'],
  timing: ['Status follows scheduled times.', 'Trạng thái tính theo giờ đã lên lịch.'],
} as const;
const tr = (key: keyof typeof labels) => labels[key][lang() === 'vi' ? 1 : 0];
const locale = () => lang() === 'vi' ? 'vi-VN' : 'en-GB';
const get = (selector: string) => document.querySelector<HTMLElement>(selector)!;

function node<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') {
  const el = document.createElement(tag);
  el.className = cls;
  el.textContent = text;
  return el;
}

function link(href: string, text: string, cls = 'ghost', symbol?: string) {
  const a = node('a', cls, text);
  a.href = href;
  if (symbol) a.insertAdjacentHTML('afterbegin', icon(symbol, 17));
  return a;
}

function arrow(href: string, label: string, id: 'previous' | 'next') {
  const a = link(href, '', 'ghost arrow');
  a.id = id;
  a.title = label;
  a.setAttribute('aria-label', label);
  a.innerHTML = '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 6-6 6 6 6"/></svg>';
  return a;
}

export type Page = 'calendar' | 'schedule';
export type State = 'pending' | 'error' | 'ready';
export function selection(page: Page, now: number) {
  const params = new URLSearchParams(location.search);
  const day = parseDay(params.get('day'));
  const month = parseDay(`${params.get('month')}-01`);
  const today = shiftDay(new Date(now), 0);
  const date = day ?? month ?? today;
  const isMonth = !day && (!!month || page === 'calendar');
  const days = isMonth ? monthDays(date) : weekDays(date);
  return { date, today, isMonth, page, days };
}
type View = ReturnType<typeof selection>;
const dayUrl = (page: Page, date: Date) => `/${page}?day=${dayKey(date)}`;
const monthUrl = (page: Page, date: Date) => `/${page}?month=${dayKey(date).slice(0, 7)}`;

export function heading(view: View) {
  const { page, isMonth, date, today } = view;
  const admin = page === 'calendar';
  const period = isMonth ? date.toLocaleDateString(locale(), { month: 'long', year: 'numeric' })
    : date.toLocaleDateString(locale(), { dateStyle: 'full' });
  document.title = `${period} · ${tr(page)} · OpenRoom`;
  get('h1').textContent = tr(page);
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  get('#zone').textContent = `${tr('local')}: ${zone}${admin ? '' : ` · ${tr('timing')}`}`;
  get('#period').textContent = period;
  const tools = get('#tools');
  tools.replaceChildren();
  if (admin) {
    if (!isMonth) {
      const back = link(monthUrl(page, date), tr('back'), 'ghost', 'calendar');
      back.id = 'month-view';
      tools.append(back);
    }
    const target = isMonth && monthUrl(page, date) === monthUrl(page, today) ? today : date;
    tools.append(link(`/home?schedule=${dayKey(target)}`, tr('create'), 'primary', 'edit'));
  } else {
    const active = monthUrl(page, date) === monthUrl(page, today) ? today : date;
    const day = link(isMonth ? dayUrl(page, active) : dayUrl(page, date), tr('day'), 'ghost', 'clock');
    const month = link(monthUrl(page, date), tr('month'), 'ghost', 'calendar');
    day.id = 'day-view';
    month.id = 'month-view';
    (isMonth ? month : day).setAttribute('aria-current', 'page');
    tools.append(day, month);
  }
  const step = (n: number) => isMonth ? monthUrl(page, shiftMonth(date, n)) : dayUrl(page, shiftDay(date, n * 7));
  const current = link(isMonth ? monthUrl(page, today) : admin ? dayUrl(page, today) : '/schedule', tr('today'));
  current.id = 'today';
  get('nav').replaceChildren(arrow(step(-1), tr(isMonth ? 'prevMonth' : 'prevWeek'), 'previous'),
    current, arrow(step(1), tr(isMonth ? 'nextMonth' : 'nextWeek'), 'next'));
  get('#retry').textContent = tr('retry');
}

function dayCount(count: number) {
  return lang() === 'vi' ? `${count} buổi` : `${count} session${count === 1 ? '' : 's'}`;
}

// Calendar links are kept in place on refresh, including the currently focused date.
function dates(view: View, events: Session[], ready: boolean, now: number) {
  const { date, page, isMonth, today } = view;
  const root = get('#dates');
  const { days } = view;
  const first = days[0];
  const crossesMonth = !isMonth && first.getMonth() !== days[6].getMonth();
  const key = `${lang()}-${isMonth}-${dayKey(first)}`;
  if (root.dataset.key !== key) {
    root.dataset.key = key;
    root.className = isMonth ? 'month-grid' : 'week-strip';
    const offset = isMonth ? (first.getDay() + 6) % 7 : 0;
    const cells: HTMLElement[] = [];
    for (let i = 0; i < 7; i++) {
      const weekday = lang() === 'vi' ? ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'][i]
        : shiftDay(first, i - offset).toLocaleDateString(locale(), { weekday: 'short' });
      cells.push(node('span', 'weekday', weekday));
    }
    for (let i = 0; i < offset; i++) cells.push(node('span', 'pad'));
    for (const day of days) {
      const a = link(dayUrl(page, day), '', 'date-cell');
      a.dataset.day = dayKey(day);
      cells.push(a);
    }
    while (cells.length % 7) cells.push(node('span', 'pad'));
    root.replaceChildren(...cells);
  }
  const links = root.querySelectorAll<HTMLAnchorElement>('[data-day]');
  days.forEach((day, index) => {
    const cell = links[index];
    const items = onDay(events, day);
    const current = dayKey(day) === dayKey(today);
    const selected = !isMonth && dayKey(day) === dayKey(date);
    const live = page === 'schedule' && items.find(item => statusAt(item, now) === 'live');
    const preview = live ? [live, ...items.filter(item => item !== live).slice(0, 1)] : items.slice(0, 2);
    const label = [day.toLocaleDateString(locale(), { dateStyle: 'full' }), current && tr('today'), selected && tr('selected'),
      ready && dayCount(items.length), ...preview.map(item => page === 'schedule'
        ? `${item.name}: ${tr(statusAt(item, now))}` : item.name)].filter(Boolean).join(' · ');
    if (cell.title === label && cell.classList.contains('selected') === selected) return;
    cell.title = label;
    cell.setAttribute('aria-label', label);
    if (current) cell.setAttribute('aria-current', 'date');
    else cell.removeAttribute('aria-current');
    cell.classList.toggle('selected', selected);
    cell.classList.toggle('live-day', !!live && page === 'schedule');
    const line = node('span', 'date-line');
    const number = node('span', 'date-number', String(day.getDate()));
    if (crossesMonth) {
      const month = day.toLocaleDateString(locale(), { month: 'short' });
      number.append(node('small', 'week-month', lang() === 'vi' ? `/${day.getMonth() + 1}` : ` ${month}`));
    }
    line.append(number);
    if (items.length) line.append(node('span', 'day-count', String(items.length)));
    cell.replaceChildren(line);
    if (isMonth) for (const item of preview) {
      const title = node('span', 'day-title', item.name);
      if (page === 'schedule') title.dataset.state = statusAt(item, now);
      cell.append(title);
    }
  });
}

function eventRow(event: Session | CalendarRoom, view: View, now: number) {
  const row = node('li', 'agenda-event');
  const status = statusAt(event, now);
  row.dataset.status = status;
  const times = node('div', 'times');
  for (const stamp of [event.scheduledAt, endOf(event)]) {
    const point = new Date(stamp);
    const time = node('time', '', point.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit', hour12: false }));
    time.dateTime = point.toISOString();
    if (view.isMonth || dayKey(point) !== dayKey(view.date)) {
      time.append(node('small', '', point.toLocaleDateString(locale(), { day: 'numeric', month: 'short' })));
    }
    times.append(time);
  }
  const info = node('div', 'event-info');
  const tags = node('div', 'event-tags');
  const badge = node('span', 'event-status', tr(status));
  if (status === 'live') badge.insertAdjacentHTML('afterbegin', icon('radio', 16));
  tags.append(badge);
  if (event.important) {
    const pin = node('span', 'important', tr('important'));
    pin.insertAdjacentHTML('afterbegin', icon('pin', 14));
    tags.append(pin);
  }
  tags.append(node('span', '', `${event.durationMinutes} ${tr('minutes')}`));
  info.append(tags, node('h3', '', event.name));
  if (event.audience) info.append(node('p', 'audience', `${tr('audience')}: ${event.audience}`));
  row.append(times, info);
  if (view.page === 'calendar' && 'roomId' in event) {
    tags.append(node('span', '', tr(event.publicSchedule ? 'public' : 'private')));
    if (event.description) info.append(node('p', 'description', event.description));
    const edit = link(`/home?edit=${encodeURIComponent(event.roomId)}`, tr('edit'), 'ghost', 'edit');
    edit.setAttribute('aria-label', `${tr('edit')}: ${event.name}`);
    row.append(edit);
    if (event.seriesId && event.seriesDay) {
      const one = node('button', 'ghost compact', tr('occurrence'));
      one.type = 'button';
      one.dataset.occurrence = event.roomId;
      one.dataset.seriesId = event.seriesId;
      one.dataset.seriesDay = event.seriesDay;
      one.dataset.occurrenceName = event.name;
      one.dataset.scheduledAt = String(event.scheduledAt);
      one.dataset.duration = String(event.durationMinutes);
      one.setAttribute('aria-label', `${tr('occurrence')}: ${event.name}`);
      row.append(one);
    }
    const ics = link(`/api/rooms/${encodeURIComponent(event.roomId)}/calendar.ics`, tr('ics'), 'ghost', 'calendar');
    ics.setAttribute('aria-label', `${tr('ics')}: ${event.name}`);
    ics.setAttribute('download', '');
    row.append(ics);
  }
  return row;
}

const rowKeys = new WeakMap<Element, string>();

export function results(view: View, events: Session[], state: State, now: number) {
  const ready = state === 'ready';
  dates(view, events, ready, now);
  const list = get('#sessions');
  const monthly = view.isMonth ? inMonth(events, view.date) : [];
  // The public grid is a preview. The guide below it includes every concurrent listing.
  const items = !view.isMonth ? onDay(events, view.date) : view.page === 'schedule' ? monthly : [];
  const empty = view.isMonth ? !monthly.length : !items.length;
  const notice = get('#notice');
  const message = !ready ? tr(state) : empty ? tr(view.isMonth ? 'emptyMonth' : 'emptyDay') : '';
  if (notice.textContent !== message) notice.textContent = message;
  get('#retry').hidden = state !== 'error';
  items.forEach((item, index) => {
    const key = JSON.stringify([dayKey(view.date), lang(), item, statusAt(item, now)]);
    const old = list.children[index] as HTMLElement | undefined;
    if (old && rowKeys.get(old) === key) return;
    const row = eventRow(item, view, now);
    rowKeys.set(row, key);
    if (old) old.replaceWith(row);
    else list.append(row);
  });
  while (list.children.length > items.length) list.lastElementChild!.remove();
}
