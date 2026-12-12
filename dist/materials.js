let pdfLibraryPromise;
let activePDF;
let pdfRenderTask;
let materialViewToken = 0;
let canvasTask = null;
const pdfLoadingTasks = new WeakMap();

function getPDFLibrary() {
  pdfLibraryPromise ??= import('./vendor/pdf.mjs').then(library => {
    library.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdf.worker.mjs', location.href).href;
    return library;
  });
  return pdfLibraryPromise;
}

async function loadPDF(blob) {
  const library = await getPDFLibrary();
  const task = library.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false,
    cMapUrl: new URL('./vendor/cmaps/', location.href).href, cMapPacked: true,
    standardFontDataUrl: new URL('./vendor/standard_fonts/', location.href).href,
    wasmUrl: new URL('./vendor/wasm/', location.href).href });
  const pdf = await task.promise;
  pdfLoadingTasks.set(pdf, task);
  return pdf;
}

async function disposePDF(pdf) {
  const task = pdfLoadingTasks.get(pdf);
  if (task) { pdfLoadingTasks.delete(pdf); await task.destroy(); }
}

function textPages(text, width = 3500) {
  const characters = Array.from(text);
  const pages = [];
  for (let offset = 0; offset < characters.length; offset += width) pages.push({ number: pages.length + 1, text: characters.slice(offset, offset + width).join('') });
  return pages.length ? pages : [{ number: 1, text: '' }];
}

async function extractMaterial(file) {
  if (file.size > 40 * 1024 * 1024) throw Error('單份講義上限為 40 MiB。');
  const material = { id: crypto.randomUUID(), name: file.name, type: file.type, included: true, pages: [], pageLabel: '頁' };
  const extension = file.name.split('.').pop().toLowerCase();
  if (extension === 'pdf') {
    material.format = 'pdf';
    const pdf = await loadPDF(file);
    try {
      if (pdf.numPages > 500) throw Error('單份 PDF 上限為 500 頁，請拆成幾份再匯入。');
      for (let number = 1; number <= pdf.numPages; number++) {
        const page = await pdf.getPage(number);
        const content = await page.getTextContent();
        material.pages.push({ number, text: content.items.map(item => (item.str || '') + (item.hasEOL ? '\n' : ' ')).join('').trim() });
        page.cleanup();
      }
    } finally { await disposePDF(pdf); }
  } else if (extension === 'txt') {
    material.format = 'text'; material.pageLabel = '段';
    material.pages = textPages(await file.text());
  } else if (extension === 'docx' || extension === 'pptx') {
    let unpackedSize = 0;
    const files = fflate.unzipSync(new Uint8Array(await file.arrayBuffer()), { filter(entry) {
      const needed = extension === 'docx' ? entry.name === 'word/document.xml' : /^ppt\/slides\/slide\d+\.xml$/.test(entry.name);
      if (needed) {
        unpackedSize += entry.originalSize;
        if (unpackedSize > 10 * 1024 * 1024) throw Error('講義文字資料過大，請先另存成 PDF。');
      }
      return needed;
    } });
    const names = Object.keys(files).sort((a, b) => Number(a.match(/\d+/)?.[0] || 0) - Number(b.match(/\d+/)?.[0] || 0));
    if (!names.length) throw Error('找不到文件文字，請另存成 PDF 或 TXT。');
    for (const name of names) {
      const xml = new DOMParser().parseFromString(fflate.strFromU8(files[name]), 'application/xml');
      if (xml.querySelector('parsererror')) throw Error('文件格式損壞。');
      const paragraphs = Array.from(xml.getElementsByTagNameNS('*', 'p')).map(paragraph =>
        Array.from(paragraph.getElementsByTagNameNS('*', 't')).map(node => node.textContent).join('')).filter(Boolean);
      const text = paragraphs.join('\n');
      if (extension === 'docx') material.pages.push(...textPages(text));
      else material.pages.push({ number: Number(name.match(/slide(\d+)/)[1]), text });
    }
    material.format = 'text'; material.pageLabel = extension === 'pptx' ? '投影片' : '段';
  } else throw Error('請選 PDF、DOCX、PPTX 或 TXT 講義。');
  if (material.pages.reduce((size, page) => size + page.text.length, 0) > 2 * 1024 * 1024) throw Error('講義文字超過 2 百萬字，請拆成幾份再匯入。');
  return material;
}

function selectedMaterial() {
  return (current.materials || []).find(material => material.id === $('materialSelect').value);
}

function selectedMaterialPage() {
  return selectedMaterial()?.pages[Number($('materialPage').value) || 0];
}

function renderMaterials() {
  const previous = $('materialSelect').value;
  $('materialSelect').replaceChildren(...(current.materials || []).map(material => {
    const option = element('option', material.name);
    option.value = material.id; return option;
  }));
  if (current.materials?.some(material => material.id === previous)) $('materialSelect').value = previous;
  $('materialPage').value = '0';
  showMaterial();
}

async function showMaterial() {
  const token = ++materialViewToken;
  canvasTask?.cancel();
  if (pdfRenderTask) await pdfRenderTask.catch(() => {});
  if (activePDF) { const old = activePDF; activePDF = null; await disposePDF(old); }
  if (token !== materialViewToken) return;
  const material = selectedMaterial();
  const index = Number($('materialPage').value) || 0;
  const page = material?.pages[index];
  $('materialCanvas').hidden = true;
  $('materialText').value = page?.text || '';
  $('materialText').disabled = !page;
  $('materialIncluded').disabled = !material;
  $('materialIncluded').checked = !!material && material.included !== false;
  $('removeMaterial').disabled = !material;
  $('downloadMaterial').disabled = !material;
  $('materialPrevious').disabled = !material || index === 0;
  $('materialNext').disabled = !material || index + 1 >= material.pages.length;
  $('materialPosition').textContent = page ? `${material.pageLabel || '頁'} ${page.number} / ${material.pages.length}` : '尚未加入講義';
  $('materialHint').textContent = page && !page.text.trim() ? '此頁沒有可讀取的文字，可能是掃描圖片。可看原頁，並在下方補上文字供 AI 使用。' : '';
  if (material?.format !== 'pdf') return;
  try {
    const blob = await audioStore('readonly', store => store.get(materialKey(current.id, material.id)));
    if (token !== materialViewToken) return;
    if (!blob) throw Error();
    const pdf = await loadPDF(blob);
    if (token !== materialViewToken) { await disposePDF(pdf); return; }
    activePDF = pdf;
    const pdfPage = await pdf.getPage(page.number);
    if (token !== materialViewToken) return;
    const viewport = pdfPage.getViewport({ scale: 1.2 });
    const canvas = $('materialCanvas');
    canvas.width = viewport.width; canvas.height = viewport.height; canvas.hidden = false;
    canvasTask = pdfPage.render({ canvasContext: canvas.getContext('2d'), viewport });
    pdfRenderTask = canvasTask.promise;
    await pdfRenderTask;
  } catch (error) {
    if (token === materialViewToken && error.name !== 'RenderingCancelledException') $('materialHint').textContent = '原始 PDF 無法顯示，已保留讀取出的文字。';
  }
}

$('addMaterial').onclick = () => $('materialFile').click();
$('materialFile').onchange = async event => {
  const files = Array.from(event.target.files); event.target.value = '';
  const lesson = current;
  const failures = [];
  $('addMaterial').disabled = true;
  await trackStorage((async () => {
    for (const file of files) {
      let key;
      try {
        message('正在讀取講義：' + file.name);
        const material = await extractMaterial(file);
        if (!lessons.includes(lesson)) throw Error('原紀錄已移除。');
        key = materialKey(lesson.id, material.id);
        await audioStore('readwrite', store => store.put(file, key));
        (lesson.materials ??= []).push(material);
        try { persistRecords(); }
        catch (error) { lesson.materials.pop(); throw error; }
        message('講義已儲存。可以對照原文，並勾選是否納入 AI 重點。');
      } catch (error) {
        if (key) await audioStore('readwrite', store => store.delete(key)).catch(() => {});
        message(file.name + '：' + error.message);
        failures.push(file.name + '：' + error.message);
      }
    }
  })());
  if (current === lesson) renderMaterials();
  if (failures.length) message('部分講義未匯入：' + failures.join('；'));
  $('addMaterial').disabled = false;
};
$('materialSelect').onchange = () => { $('materialPage').value = '0'; showMaterial(); };
$('materialPrevious').onclick = () => { $('materialPage').value = Number($('materialPage').value) - 1; showMaterial(); };
$('materialNext').onclick = () => { $('materialPage').value = Number($('materialPage').value) + 1; showMaterial(); };
$('materialIncluded').onchange = () => { const material = selectedMaterial(); if (material) { material.included = $('materialIncluded').checked; queueSync(); renderAISummary(); } };
$('materialText').oninput = () => { const page = selectedMaterialPage(); if (page) { page.text = $('materialText').value; queueSync(); renderAISummary(); } };
$('downloadMaterial').onclick = async () => {
  const lesson = current, material = selectedMaterial();
  if (!material) return;
  const file = await audioStore('readonly', store => store.get(materialKey(lesson.id, material.id)));
  if (file) download(file, material.name); else message('找不到原始講義檔案。');
};
$('removeMaterial').onclick = async () => {
  const lesson = current, material = selectedMaterial();
  if (!material || !confirm('移除這份講義？')) return;
  const nextMaterials = lesson.materials.filter(item => item !== material);
  try {
    persistRecords(lessons.map(item => item === lesson ? { ...item, materials: nextMaterials } : item));
    current = lessons.find(item => item.id === lesson.id);
    await audioStore('readwrite', store => store.delete(materialKey(lesson.id, material.id)));
    renderMaterials(); renderAISummary();
  } catch { message('講義移除失敗，請重新整理後檢查。'); }
};
$('showComparison').onchange = () => document.querySelector('.workspace').classList.toggle('compare-mode', $('showComparison').checked);
