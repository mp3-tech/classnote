const metadataMarker = '\n\n〔課聲紀錄資料 v1〕\n';
let translationJob = null;

function localDate(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0')].join('-');
}

function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    localDate(new Date(value + 'T12:00:00')) === value;
}

function recordDate(lesson) {
  return validDate(lesson.recordDate) ? lesson.recordDate : localDate(lesson.date);
}

function tagsOf(lesson) {
  return Array.isArray(lesson.tags) ? lesson.tags.filter(tag => typeof tag === 'string') : [];
}

function parseTags(value) {
  const tags = value.split(/[,，、\n]/).map(tag => tag.trim().replace(/^#/, '')).filter(Boolean);
  return tags.filter((tag, index) => tags.findIndex(other => other.toLocaleLowerCase() === tag.toLocaleLowerCase()) === index);
}

function courseName(lesson) {
  return typeof lesson.courseName === 'string' ? lesson.courseName.trim() : '';
}

function renderCourseChoices() {
  const names = [...new Set(lessons.map(courseName).filter(Boolean))].sort();
  const selected = $('courseFilter').value;
  $('courseChoices').replaceChildren(...names.map(name => {
    const option = document.createElement('option');
    option.value = name;
    return option;
  }));
  const all = document.createElement('option');
  all.value = '';
  all.textContent = '全部課程與社團';
  const unassigned = document.createElement('option');
  unassigned.value = 'unassigned';
  unassigned.textContent = '未填名稱';
  $('courseFilter').replaceChildren(all, unassigned, ...names.map(name => {
    const option = document.createElement('option');
    option.value = 'name:' + name;
    option.textContent = name;
    return option;
  }));
  $('courseFilter').value = selected === 'unassigned' || names.some(name => 'name:' + name === selected) ? selected : '';
}

function matchesFilters(lesson) {
  const selectedCourse = $('courseFilter').value;
  if (selectedCourse === 'unassigned' && courseName(lesson)) return false;
  if (selectedCourse.startsWith('name:') && courseName(lesson) !== selectedCourse.slice(5)) return false;
  if ($('filter').value !== 'all' && categoryOf(lesson) !== $('filter').value) return false;
  const date = recordDate(lesson);
  if ($('dateFrom').value && date < $('dateFrom').value) return false;
  if ($('dateTo').value && date > $('dateTo').value) return false;
  const tag = $('tagFilter').value.trim().replace(/^#/, '').toLocaleLowerCase();
  return !tag || tagsOf(lesson).some(value => value.toLocaleLowerCase() === tag);
}

function renderRecordList() {
  renderCourseChoices();
  const list = $('list');
  list.replaceChildren();
  for (const lesson of lessons.filter(matchesFilters)) {
    const button = document.createElement('button');
    button.className = 'lesson' + (lesson === current ? ' active' : '');
    const title = document.createElement('strong');
    title.textContent = lesson.title || '未命名紀錄';
    const detail = document.createElement('small');
    detail.textContent = [categoryLabel(lesson), courseName(lesson), recordDate(lesson), lesson.text.length + ' 字'].filter(Boolean).join(' · ');
    button.append(title, detail);
    if (tagsOf(lesson).length) {
      const tags = document.createElement('span');
      tags.className = 'record-tags';
      tags.textContent = tagsOf(lesson).map(tag => '#' + tag).join(' ');
      button.append(tags);
    }
    button.onclick = () => {
      if (recording) return message('請先結束錄音，再切換紀錄。');
      open(lesson);
    };
    list.append(button);
  }
  if (!list.childElementCount) {
    const empty = document.createElement('p');
    empty.textContent = '沒有符合篩選的紀錄。';
    list.append(empty);
  }
  $('filterHint').textContent = $('dateFrom').value && $('dateTo').value && $('dateFrom').value > $('dateTo').value
    ? '起始日期需早於結束日期。' : '';
  const choices = [...new Set(lessons.flatMap(tagsOf))].sort();
  $('tagChoices').replaceChildren(...choices.map(tag => {
    const option = document.createElement('option');
    option.value = tag;
    return option;
  }));
}

function renderMetadata() {
  $('courseName').value = courseName(current);
  $('courseFieldLabel').textContent = categoryOf(current) === 'club' ? '社團／活動名稱' : '課程名稱';
  $('recordDate').value = recordDate(current);
  $('recordTags').value = tagsOf(current).join(', ');
  renderTranslation();
  renderStudyRecord();
}

function changeDate() {
  if (!validDate($('recordDate').value)) {
    $('recordDate').value = recordDate(current);
    return message('請填入有效日期。');
  }
  current.recordDate = $('recordDate').value;
  queueSync();
  renderList();
}

function changeTags() {
  const tags = parseTags($('recordTags').value);
  if (tags.length > 20 || tags.some(tag => tag.length > 40)) {
    $('recordTags').value = tagsOf(current).join(', ');
    return message('每筆最多 20 個標籤，每個標籤最多 40 字。');
  }
  current.tags = tags;
  queueSync();
  renderList();
}

function resetRecordFilters() {
  $('courseFilter').value = '';
  $('filter').value = 'all';
  $('dateFrom').value = '';
  $('dateTo').value = '';
  $('tagFilter').value = '';
  renderList();
}

function readTranscriptFile(contents, filename) {
  const normalized = contents.replace(/\r\n?/g, '\n');
  const at = normalized.lastIndexOf(metadataMarker);
  if (at < 0) return readLegacyTranscriptFile(contents, filename);
  let metadata;
  try {
    metadata = JSON.parse(normalized.slice(at + metadataMarker.length));
  } catch {
    return readLegacyTranscriptFile(contents, filename);
  }
  if (metadata?.version !== 1) return readLegacyTranscriptFile(contents, filename);
  const lesson = readLegacyTranscriptFile(normalized.slice(0, at), filename);
  if (typeof metadata.courseName === 'string') lesson.courseName = metadata.courseName.slice(0, 100);
  if (validDate(metadata.recordDate)) lesson.recordDate = metadata.recordDate;
  if (Array.isArray(metadata.tags)) {
    lesson.tags = metadata.tags.filter(tag => typeof tag === 'string' && tag.length <= 40).slice(0, 20);
  }
  const translation = metadata.translation;
  if (translation && typeof translation.text === 'string' && typeof translation.sourceText === 'string' &&
      typeof translation.sourceLanguage === 'string' && typeof translation.targetLanguage === 'string') {
    lesson.translation = translation;
  }
  return lesson;
}

function exportRecord() {
  const lesson = current;
  const metadata = { version: 1, recordDate: recordDate(lesson), tags: tagsOf(lesson), courseName: courseName(lesson) };
  if (lesson.translation) metadata.translation = lesson.translation;
  const content = lesson.title + '\n' + new Date(lesson.date).toLocaleString('zh-TW') + '\n\n' +
    lesson.text + '\n\n課堂重點\n' + (lesson.notes || []).map(note => '• ' + note).join('\n') +
    exportTasks(lesson) + metadataMarker + JSON.stringify(metadata, null, 2);
  download(new Blob([content], { type: 'text/plain;charset=utf-8' }), (lesson.title || '紀錄') + '.txt');
}

function renderTranslation() {
  const stored = current?.translation;
  const active = translationJob?.lesson === current;
  $('translationResult').textContent = active ? translationJob.preview : stored?.text || '';
  $('translationSaved').hidden = !stored;
  $('exportTranslation').disabled = !stored;
  $('translationSaved').textContent = stored
    ? stored.sourceLanguage + ' → ' + stored.targetLanguage +
      (stored.sourceText === current.text ? ' · 已存於此裝置' : ' · 原文已修改，請重新翻譯') : '';
  $('translate').disabled = !!translationJob || !('Translator' in self);
  $('cancelTranslation').hidden = !active;
  $('sourceLanguage').disabled = !!translationJob;
  $('targetLanguage').disabled = !!translationJob;
}

function cancelTranslation() {
  if (!translationJob) return;
  const job = translationJob;
  translationJob = null;
  job.translator?.destroy();
  $('translationStatus').textContent = '已取消翻譯。';
  renderTranslation();
}

function translationChunks(text) {
  // Bound each request so a long lecture does not exceed the device's input limit.
  const characters = Array.from(text);
  const chunks = [];
  for (let start = 0; start < characters.length; start += 900) {
    chunks.push(characters.slice(start, start + 900).join(''));
  }
  return chunks;
}

async function translateChunk(job, text) {
  if (translationJob !== job) throw new DOMException('Cancelled', 'AbortError');
  try {
    return await job.translator.translate(text);
  } catch (error) {
    if (error.name !== 'QuotaExceededError' || Array.from(text).length < 2) throw error;
    const characters = Array.from(text);
    const middle = Math.floor(characters.length / 2);
    const first = await translateChunk(job, characters.slice(0, middle).join(''));
    const second = await translateChunk(job, characters.slice(middle).join(''));
    return first + '\n' + second;
  }
}

async function translateRecord() {
  if (translationJob || !('Translator' in self)) return;
  if (recording) return message('請先結束錄音，再翻譯逐字稿。');
  if (!current.text.trim()) return message('先錄製、匯入或貼上逐字稿，就能翻譯。');
  const sourceLanguage = $('sourceLanguage').value;
  const targetLanguage = $('targetLanguage').value;
  if (sourceLanguage === targetLanguage) return message('請選擇不同的原文和譯文語言。');
  const job = { lesson: current, sourceText: current.text, translator: null, preview: '' };
  translationJob = job;
  renderTranslation();
  $('translationStatus').textContent = '準備裝置內語言模型…';
  try {
    const availability = await self.Translator.availability({ sourceLanguage, targetLanguage });
    if (translationJob !== job) return;
    if (availability === 'unavailable') throw new DOMException('Unavailable', 'NotSupportedError');
    // Create during the button action so model downloads retain user activation.
    const translator = await self.Translator.create({
      sourceLanguage, targetLanguage,
      monitor(monitor) {
        monitor.addEventListener('downloadprogress', event => {
          if (translationJob === job) {
            $('translationStatus').textContent = '下載語言模型 ' + Math.round(event.loaded * 100) + '%';
          }
        });
      }
    });
    if (translationJob !== job) { translator.destroy(); return; }
    job.translator = translator;
    const chunks = translationChunks(job.sourceText);
    const results = [];
    for (let index = 0; index < chunks.length; index++) {
      $('translationStatus').textContent = '裝置內翻譯中 ' + (index + 1) + ' / ' + chunks.length;
      results.push(await translateChunk(job, chunks[index]));
      if (translationJob !== job) return;
      job.preview = results.join('\n');
      renderTranslation();
    }
    if (!lessons.includes(job.lesson)) return;
    job.lesson.translation = {
      text: results.join('\n'), sourceText: job.sourceText,
      sourceLanguage, targetLanguage, date: Date.now()
    };
    queueSync();
    $('translationStatus').textContent = '翻譯完成。原文保留在上方，譯文存於此裝置。';
  } catch (error) {
    if (translationJob !== job) return;
    const errors = {
      NotSupportedError: '此裝置或語言組合無法使用本機翻譯，請換用支援的 Chrome。',
      NotAllowedError: '瀏覽器未允許下載語言模型，請在獨立分頁開啟課聲後重試。',
      NetworkError: '語言模型下載失敗，請確認網路與儲存空間後重試。'
    };
    $('translationStatus').textContent = errors[error.name] || '翻譯未完成，請稍後重試。';
  } finally {
    job.translator?.destroy();
    if (translationJob === job) {
      translationJob = null;
      renderTranslation();
    }
  }
}

$('courseName').oninput = () => {
  current.courseName = $('courseName').value.trim();
  queueSync();
  renderList();
};
$('courseFilter').onchange = renderList;
$('recordDate').onchange = changeDate;
$('recordTags').oninput = changeTags;
for (const id of ['dateFrom', 'dateTo', 'tagFilter']) $(id).oninput = renderList;
$('clearFilters').onclick = resetRecordFilters;
$('export').onclick = exportRecord;
$('translate').onclick = translateRecord;
$('cancelTranslation').onclick = cancelTranslation;
$('text').addEventListener('input', renderTranslation);
$('exportTranslation').onclick = () => {
  if (!current.translation) return;
  download(new Blob([current.translation.text], { type: 'text/plain;charset=utf-8' }),
    (current.title || '紀錄') + '-翻譯-' + current.translation.targetLanguage + '.txt');
};
if (!('Translator' in self)) {
  $('translationStatus').textContent = '目前瀏覽器未提供裝置內翻譯，請用支援 Translator API 的 Chrome 開啟。';
}


