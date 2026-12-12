const backupLimit = 300 * 1024 * 1024;

function materialKey(lessonId, materialId) {
  return 'material/' + lessonId + '/' + materialId;
}

async function exportLibrary() {
  if (recording || restoreBusy) return message('請先結束錄音或等還原完成，再備份。');
  $('backupExport').disabled = true;
  try {
    await Promise.all(Array.from(storageJobs));
    const snapshot = JSON.parse(JSON.stringify(lessons));
    const manifest = { app: 'classnote-device', version: 2, createdAt: new Date().toISOString(), lessons: snapshot, files: [] };
    const files = {};
    let total = 0;
    for (const lesson of snapshot) {
      const references = [];
      if (lesson.audio) references.push({ kind: 'audio', key: lesson.id });
      for (const material of lesson.materials || []) references.push({ kind: 'material', materialId: material.id, key: materialKey(lesson.id, material.id) });
      for (const reference of references) {
        const blob = await audioStore('readonly', store => store.get(reference.key));
        if (!(blob instanceof Blob)) throw Error('「' + lesson.title + '」有檔案遺失。請重新匯入該檔再備份。');
        total += blob.size;
        if (total > backupLimit) throw Error('本次備份超過 300 MiB，請先下載大型錄音並移除不需要的紀錄後再試。');
        const path = 'files/' + manifest.files.length;
        files[path] = new Uint8Array(await blob.arrayBuffer());
        manifest.files.push({ path, kind: reference.kind, materialId: reference.materialId,
          lessonId: lesson.id, type: blob.type, size: blob.size });
      }
    }
    files['library.json'] = fflate.strToU8(JSON.stringify(manifest));
    if (files['library.json'].length + total > backupLimit) throw Error('本次備份超過 300 MiB。');
    const archive = await new Promise((resolve, reject) => fflate.zip(files, { level: 0 }, (error, data) => error ? reject(error) : resolve(data)));
    download(new Blob([archive], { type: 'application/zip' }), '課聲完整備份-' + localDate(Date.now()) + '.zip');
    message('完整備份已建立，包含逐字稿、錄音、講義、重點和待辦。');
  } catch (error) { message('備份失敗：' + error.message); }
  finally { $('backupExport').disabled = false; }
}

function validateBackupRecord(record) {
  if (!record || typeof record.id !== 'string' || typeof record.title !== 'string' ||
      typeof record.text !== 'string' || !Number.isFinite(record.date) ||
      !Array.isArray(record.notes) || record.notes.some(note => typeof note !== 'string')) throw Error('備份紀錄格式不正確。');
  if (record.tasks && (!Array.isArray(record.tasks) || record.tasks.some(task => !task || typeof task.id !== 'string' || typeof task.title !== 'string'))) throw Error('備份待辦格式不正確。');
  if (record.cues && (!Array.isArray(record.cues) || record.cues.some(cue => !Number.isFinite(cue.start) || cue.start < 0 || !Number.isFinite(cue.end) || cue.end < cue.start || typeof cue.text !== 'string'))) throw Error('字幕時間格式不正確。');
  if (record.bookmarks && (!Array.isArray(record.bookmarks) || record.bookmarks.some(mark => typeof mark.id !== 'string' || !Number.isFinite(mark.time) || mark.time < 0 || typeof mark.text !== 'string'))) throw Error('時間標記格式不正確。');
  if (record.materials && (!Array.isArray(record.materials) || record.materials.some(material => !material || typeof material.id !== 'string' || typeof material.name !== 'string' ||
      !Array.isArray(material.pages) || material.pages.some(page => typeof page.text !== 'string' || !Number.isInteger(page.number) || page.number < 1)))) throw Error('講義格式不正確。');
  return record;
}

function readBackup(bytes) {
  let total = 0;
  const files = fflate.unzipSync(bytes, { filter(info) {
    total += info.originalSize;
    if (info.originalSize > backupLimit || total > backupLimit) throw Error('解開後的備份超過 300 MiB。');
    return info.name === 'library.json' || /^files\/\d+$/.test(info.name);
  } });
  if (!files['library.json'] || files['library.json'].length > 20 * 1024 * 1024) throw Error('找不到有效的課聲備份資訊。');
  const manifest = JSON.parse(fflate.strFromU8(files['library.json']));
  if (manifest.app !== 'classnote-device' || manifest.version !== 2 || !Array.isArray(manifest.lessons) || !Array.isArray(manifest.files)) throw Error('這不是支援的課聲完整備份。');
  const recordIds = new Set();
  for (const lesson of manifest.lessons) {
    validateBackupRecord(lesson);
    if (recordIds.has(lesson.id)) throw Error('備份包含重複紀錄。');
    recordIds.add(lesson.id);
  }
  const lookup = new Map();
  for (const file of manifest.files) {
    const data = files[file.path];
    if (!data || data.length !== file.size || !recordIds.has(file.lessonId) || !['audio', 'material'].includes(file.kind)) throw Error('備份內的檔案不完整。');
    const key = file.kind + '/' + file.lessonId + '/' + (file.materialId || '');
    if (lookup.has(key)) throw Error('備份有重複檔案。');
    lookup.set(key, file);
  }
  for (const lesson of manifest.lessons) {
    if (lesson.audio && !lookup.has('audio/' + lesson.id + '/')) throw Error('備份缺少錄音。');
    for (const material of lesson.materials || []) {
      if (!lookup.has('material/' + lesson.id + '/' + material.id)) throw Error('備份缺少講義。');
    }
  }
  return { manifest, files, lookup };
}

async function restoreLibrary(file) {
  if (recording || restoreBusy || storageJobs.size) return message('請先結束錄音，並等檔案存完再還原。');
  restoreBusy = true;
  let committed = false;
  const stagedKeys = [];
  document.querySelector('main').inert = true;
  document.querySelector('aside').inert = true;
  try {
    if (file.size > backupLimit + 2 * 1024 * 1024) throw Error('備份檔需小於 302 MiB。');
    const { manifest, files, lookup } = readBackup(new Uint8Array(await file.arrayBuffer()));
    const imported = [];
    for (const original of manifest.lessons) {
      const lesson = JSON.parse(JSON.stringify(original));
      lesson.id = crypto.randomUUID();
      const references = [];
      if (lesson.audio) references.push({ file: lookup.get('audio/' + original.id + '/'), key: lesson.id });
      for (const material of lesson.materials || []) references.push({ file: lookup.get('material/' + original.id + '/' + material.id), key: materialKey(lesson.id, material.id) });
      for (const { file: entry, key } of references) {
        await audioStore('readwrite', store => store.put(new Blob([files[entry.path]], { type: entry.type || 'application/octet-stream' }), key));
        stagedKeys.push(key);
      }
      imported.push(lesson);
    }
    persistRecords([...imported, ...lessons]);
    committed = true;
    resetRecordFilters();
    if (imported.length) open(imported[0]);
    message('已新增還原 ' + imported.length + ' 筆紀錄，錄音與講義也已還原。');
  } catch (error) {
    if (!committed) {
      await Promise.allSettled(stagedKeys.map(key => audioStore('readwrite', store => store.delete(key))));
      message('還原失敗：' + error.message + '。原有紀錄保留。');
    } else message('資料已還原，請重新整理頁面載入。');
  } finally {
    restoreBusy = false;
    document.querySelector('main').inert = false;
    document.querySelector('aside').inert = false;
  }
}

$('backupExport').onclick = exportLibrary;
$('backupImport').onclick = () => $('backupFile').click();
$('backupFile').onchange = event => {
  const file = event.target.files[0]; event.target.value = '';
  if (file) restoreLibrary(file);
};
