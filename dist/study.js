let storageJobs = new Set();
let restoreBusy = false;
let bookmarkDraft;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function persistRecords(next = lessons) {
  localStorage.setItem('device-lessons-v1', JSON.stringify(next));
  lessons = next;
  $('saved').textContent = '已儲存於此裝置';
  if ($('globalSearch').value.trim()) renderGlobalSearch();
}

function queueSync() {
  try { persistRecords(); }
  catch { $('saved').textContent = '空間不足，請立即匯出備份，保持頁面開啟。'; }
}

function trackStorage(promise) {
  storageJobs.add(promise);
  promise.finally(() => storageJobs.delete(promise)).catch(() => {});
  return promise;
}

async function uploadAudio(blob, lesson) {
  return trackStorage((async () => {
    try {
      await audioStore('readwrite', store => store.put(blob, lesson.id));
      if (!lessons.includes(lesson)) return;
      lesson.audio = true;
      queueSync();
      if (current === lesson) {
        $('downloadAudio').disabled = false;
        $('downloadAudio').onclick = () => download(blob, blob.name || lesson.title + (blob.type.includes('mp4') ? '.m4a' : '.webm'));
      }
      message('錄音已儲存在此裝置，可以加入時間標記。');
    } catch { message('音檔儲存失敗，請立即下載音檔備份。'); }
  })());
}

function timestamp(seconds) {
  const value = Math.max(0, Math.floor(Number(seconds) || 0));
  return [Math.floor(value / 3600), Math.floor(value / 60) % 60, value % 60]
    .map(part => String(part).padStart(2, '0')).join(':');
}

function parseTimestamp(text) {
  const parts = text.replace(',', '.').split(':').map(Number);
  if (parts.length < 2 || parts.length > 3 || parts.some(value => !Number.isFinite(value) || value < 0)) return NaN;
  if (parts.at(-1) >= 60 || parts.at(-2) >= 60) return NaN;
  return parts.reduce((total, value) => total * 60 + value, 0);
}

function parseSubtitles(text) {
  const blocks = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n\s*\n/);
  const cues = [];
  for (const block of blocks) {
    if (/^(NOTE|STYLE|REGION)(\s|$)/.test(block.trim())) continue;
    const lines = block.split('\n');
    const index = lines.findIndex(line => line.includes('-->'));
    if (index < 0) continue;
    const times = lines[index].match(/((?:\d+:)?\d{2}:\d{2}[.,]\d{3})\s*-->\s*((?:\d+:)?\d{2}:\d{2}[.,]\d{3})/);
    if (!times) continue;
    const start = parseTimestamp(times[1]), end = parseTimestamp(times[2]);
    const content = lines.slice(index + 1).join('\n').replace(/<[^>]*>/g, '')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim();
    if (Number.isFinite(start) && end >= start && content) cues.push({ start, end, text: content });
  }
  return cues.sort((a, b) => a.start - b.start);
}

function seekAudio(time) {
  const audio = $('audio');
  if (!audio.getAttribute('src')) return message('請先為這筆紀錄匯入對應音檔。');
  audio.currentTime = Math.max(0, time);
  audio.play().catch(() => message('已跳到標記位置，請按播放。'));
}

function renderTimeline() {
  const list = $('bookmarkList');
  list.replaceChildren();
  for (const mark of current.bookmarks || []) {
    const row = element('div', undefined, 'line-row');
    const button = element('button', timestamp(mark.time) + '　' + mark.text);
    button.onclick = () => seekAudio(mark.time);
    const remove = element('button', '移除');
    remove.onclick = () => { current.bookmarks = current.bookmarks.filter(item => item.id !== mark.id); queueSync(); renderTimeline(); };
    row.append(button, remove); list.append(row);
  }
  if (!list.childElementCount) list.textContent = '錄音或播放時，可以在重要段落加上時間標記。';
  const cues = current.cues || [];
  const pageSize = 60;
  const offset = Number($('cuePage').value) || 0;
  $('cueList').replaceChildren();
  for (const cue of cues.slice(offset, offset + pageSize)) {
    const button = element('button', timestamp(cue.start) + '　' + cue.text, 'cue');
    button.onclick = () => seekAudio(cue.start);
    $('cueList').append(button);
  }
  $('cueLabel').textContent = cues.length ? `${offset + 1}–${Math.min(offset + pageSize, cues.length)} / ${cues.length} 段字幕` : '可匯入 Whisper 匯出的 SRT 或 VTT。';
  $('cuePrevious').disabled = offset === 0;
  $('cueNext').disabled = offset + pageSize >= cues.length;
}

function meetingOf(lesson) {
  return lesson.meeting || { attendees: '', decisions: '' };
}

function renderStudyRecord() {
  $('cuePage').value = '0';
  renderTimeline();
  $('attendees').value = meetingOf(current).attendees || '';
  $('decisions').value = meetingOf(current).decisions || '';
  $('meetingFields').hidden = categoryOf(current) !== 'club';
  renderMaterials();
  renderAISummary();
}

function updateMeeting() {
  current.meeting = { attendees: $('attendees').value, decisions: $('decisions').value };
  queueSync();
}

function taskMatchesPeriod(task, period, today = localDate(Date.now())) {
  if (period === 'all') return true;
  if (period === 'done') return !!task.done;
  if (task.done) return false;
  if (period === 'unfinished') return true;
  if (!validDate(task.due)) return false;
  if (period === 'today') return task.due === today;
  if (period === 'overdue') return task.due < today;
  const end = new Date(today + 'T12:00:00');
  end.setDate(end.getDate() + ((7 - end.getDay()) % 7));
  return task.due >= today && task.due <= localDate(end);
}

function renderTasks() {
  const list = $('taskList');
  list.replaceChildren();
  const rows = taskRows().filter(({ task }) => taskMatchesPeriod(task, $('taskPeriod').value || 'all'));
  for (const { lesson, task } of rows) {
    const row = element('div', undefined, 'taskRow');
    const check = element('input');
    check.type = 'checkbox'; check.checked = task.done;
    check.setAttribute('aria-label', '完成 ' + task.title);
    check.onchange = () => { task.done = check.checked; queueSync(); renderTasks(); };
    const edit = element('button', task.title, 'taskLink');
    edit.onclick = () => {
      if (current !== lesson) {
        if (recording) return message('請先結束錄音，再切換紀錄。');
        open(lesson);
      }
      beginTask(task);
    };
    const info = element('small', [courseName(lesson), lesson.title, task.owner, task.due,
      !task.done && task.due && task.due < localDate(Date.now()) ? '已逾期' : ''].filter(Boolean).join(' · '));
    row.append(check, edit, info); list.append(row);
  }
  if (!rows.length) list.textContent = '這個範圍沒有待辦。';
}

function escapeICS(text) {
  return String(text || '').replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
}

function foldICS(line) {
  const encoder = new TextEncoder();
  const lines = [];
  let currentLine = '';
  for (const character of line) {
    if (encoder.encode(currentLine + character).length > 73) { lines.push(currentLine); currentLine = ' '; }
    currentLine += character;
  }
  lines.push(currentLine);
  return lines.join('\r\n');
}

function calendarText(rows) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Classnote//Tasks//ZH', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const { lesson, task } of rows.filter(row => !row.task.done && validDate(row.task.due))) {
    const end = new Date(task.due + 'T12:00:00'); end.setDate(end.getDate() + 1);
    lines.push('BEGIN:VEVENT', 'UID:' + escapeICS(lesson.id + '-' + task.id + '@classnote.local'),
      'DTSTAMP:' + new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z'),
      'DTSTART;VALUE=DATE:' + task.due.replace(/-/g, ''),
      'DTEND;VALUE=DATE:' + localDate(end).replace(/-/g, ''),
      'SUMMARY:' + escapeICS(task.title),
      'DESCRIPTION:' + escapeICS([courseName(lesson), lesson.title, task.owner && '負責人：' + task.owner].filter(Boolean).join('\n')),
      'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldICS).join('\r\n') + '\r\n';
}

function renderGlobalSearch() {
  const query = $('globalSearch').value.trim().toLocaleLowerCase();
  const list = $('globalResults'); list.replaceChildren();
  if (!query) return;
  let found = 0;
  for (const lesson of lessons) {
    const fields = [lesson.title, courseName(lesson), ...tagsOf(lesson), lesson.text,
      ...(lesson.notes || []), ...tasksOf(lesson).map(task => task.title + ' ' + task.owner),
      meetingOf(lesson).attendees, meetingOf(lesson).decisions,
      ...(lesson.materials || []).flatMap(material => material.pages.map(page => page.text)),
      ...(lesson.summary?.sections || []).map(section => section.text)];
    const hit = fields.find(text => typeof text === 'string' && text.toLocaleLowerCase().includes(query));
    if (!hit) continue;
    const at = hit.toLocaleLowerCase().indexOf(query);
    const row = element('button', lesson.title + ' · ' + courseName(lesson) + '\n' + hit.slice(Math.max(0, at - 40), at + query.length + 100), 'search-result');
    row.onclick = () => {
      if (recording && current !== lesson) return message('請先結束錄音。');
      open(lesson);
      const index = lesson.text.toLocaleLowerCase().indexOf(query);
      if (index >= 0) { $('text').focus(); $('text').setSelectionRange(index, index + query.length); }
      else message('已開啟符合的紀錄，內容可能位於重點、待辦或講義。');
    };
    list.append(row); found++;
    if (found === 200) break;
  }
  if (!found) list.textContent = '找不到符合的內容。';
}

$('globalSearch').oninput = renderGlobalSearch;
$('addBookmark').onclick = () => {
  const time = recording ? (Date.now() - started) / 1000 : $('audio').currentTime;
  if (!recording && !$('audio').getAttribute('src')) return message('先錄音或匯入音檔，就能加入時間標記。');
  const selection = $('text').value.slice($('text').selectionStart, $('text').selectionEnd).trim();
  bookmarkDraft = { lesson: current, time };
  $('bookmarkText').value = selection || '課堂重點';
  $('bookmarkTime').textContent = timestamp(time);
  $('bookmarkModal').showModal();
  $('bookmarkText').focus();
};
$('bookmarkCancel').onclick = () => $('bookmarkModal').close();
$('bookmarkForm').onsubmit = event => {
  event.preventDefault();
  const text = $('bookmarkText').value.trim();
  if (!text || !bookmarkDraft || !lessons.includes(bookmarkDraft.lesson)) return;
  (bookmarkDraft.lesson.bookmarks ??= []).push({ id: crypto.randomUUID(), time: bookmarkDraft.time, text });
  queueSync(); renderTimeline(); $('bookmarkModal').close();
};
$('cuePrevious').onclick = () => { $('cuePage').value = Math.max(0, Number($('cuePage').value) - 60); renderTimeline(); };
$('cueNext').onclick = () => { $('cuePage').value = Number($('cuePage').value) + 60; renderTimeline(); };
$('importSubtitles').onclick = () => $('subtitleFile').click();
$('subtitleFile').onchange = async event => {
  const file = event.target.files[0]; event.target.value = '';
  if (!file) return;
  if (recording) return message('請先結束錄音再匯入字幕。');
  try {
    if (file.size > 20 * 1024 * 1024) throw Error('字幕檔需小於 20 MiB。');
    const cues = parseSubtitles(await file.text());
    if (!cues.length) throw Error('讀不到字幕，請確認是有效的 SRT 或 VTT。');
    const lesson = { id: crypto.randomUUID(), title: file.name.replace(/\.(srt|vtt)$/i, ''),
      date: Date.now(), category: 'course', text: cues.map(cue => '[' + timestamp(cue.start) + '] ' + cue.text).join('\n'),
      cues, notes: [], tasks: [] };
    persistRecords([lesson, ...lessons]); resetRecordFilters(); open(lesson);
    message('已新增字幕紀錄。可為這筆紀錄匯入音檔，再點時間跳轉。');
  } catch (error) { message(error.message); }
};
$('attendees').oninput = updateMeeting;
$('decisions').oninput = updateMeeting;
$('taskPeriod').onchange = renderTasks;
$('scope').onchange = renderTasks;
$('calendarExport').onclick = () => {
  const rows = taskRows().filter(({ task }) => taskMatchesPeriod(task, $('taskPeriod').value || 'all'));
  if (!rows.some(({ task }) => !task.done && validDate(task.due))) return message('目前範圍沒有設定期限的未完成事項。');
  download(new Blob([calendarText(rows)], { type: 'text/calendar;charset=utf-8' }), '課聲待辦.ics');
};
$('meetingExport').onclick = () => {
  const text = [current.title, courseName(current), recordDate(current), '\n出席者', meetingOf(current).attendees,
    '\n決議', meetingOf(current).decisions, exportTasks(current), '\n課堂重點', ...(current.notes || [])].join('\n');
  download(new Blob([text], { type: 'text/plain;charset=utf-8' }), current.title + '-會議紀錄.txt');
};
window.addEventListener('beforeunload', event => { if (storageJobs.size || restoreBusy) { event.preventDefault(); event.returnValue = ''; } });
