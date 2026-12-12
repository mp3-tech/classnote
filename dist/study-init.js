// All modules are loaded before opening a persisted record.
$('delete').onclick = async () => {
  if (recording || storageJobs.size || restoreBusy) return message('請先等錄音或檔案儲存完成。');
  if (!confirm('刪除這筆紀錄與它的錄音、講義、重點和待辦？')) return;
  const lesson = current;
  cancelSummary();
  try {
    persistRecords(lessons.filter(item => item !== lesson));
    const keys = [lesson.id, ...(lesson.materials || []).map(material => materialKey(lesson.id, material.id))];
    await Promise.allSettled(keys.map(key => audioStore('readwrite', store => store.delete(key))));
    if (lessons.length) open(lessons[0]); else create();
  } catch { message('紀錄刪除失敗，請重新整理後再試。'); }
};

$('export').onclick = () => {
  const metadata = { version: 1, recordDate: recordDate(current), tags: tagsOf(current), courseName: courseName(current),
    translation: current.translation, meeting: current.meeting, bookmarks: current.bookmarks, cues: current.cues, summary: current.summary };
  const text = current.title + '\n' + new Date(current.date).toLocaleString('zh-TW') + '\n\n' + current.text +
    '\n\n課堂重點\n' + (current.notes || []).map(note => '• ' + note).join('\n') + exportTasks(current) + metadataMarker + JSON.stringify(metadata, null, 2);
  download(new Blob([text], { type: 'text/plain;charset=utf-8' }), (current.title || '紀錄') + '.txt');
};

const parseOriginalTranscript = readTranscriptFile;
readTranscriptFile = (contents, filename) => {
  const lesson = parseOriginalTranscript(contents, filename);
  const normalized = contents.replace(/\r\n?/g, '\n');
  const index = normalized.lastIndexOf(metadataMarker);
  if (index < 0) return lesson;
  try {
    const metadata = JSON.parse(normalized.slice(index + metadataMarker.length));
    if (metadata.version !== 1) return lesson;
    for (const key of ['meeting', 'bookmarks', 'cues', 'summary']) if (metadata[key]) lesson[key] = metadata[key];
    validateBackupRecord(lesson);
  } catch { delete lesson.meeting; delete lesson.bookmarks; delete lesson.cues; delete lesson.summary; }
  return lesson;
};

if (lessons.length) open(lessons[0]); else create();
