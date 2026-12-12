const $=id=>document.getElementById(id),Speech=window.SpeechRecognition||window.webkitSpeechRecognition;let lessons=[];let current,recording=false,rec,recognition,stream,chunks=[],url,interval,started=0,seconds=0;
function message(s){$('status').textContent=s}function save(){current.title=$('title').value;current.text=$('text').value;queueSync();$('count').textContent=current.text.replace(/\s/g,'').length+' 字';renderList();renderTranslation();renderAISummary()}
function renderList(){renderRecordList()}

function open(l){cancelSummary();cancelTranslation();current=l;$('title').value=l.title;$('text').value=l.text;$('count').textContent=l.text.replace(/\s/g,'').length+' 字';$('interim').textContent='';$('audio').hidden=true;$('downloadAudio').disabled=true;if(url){URL.revokeObjectURL(url);url=null}restoreAudio(l);renderList();renderNotes();renderWorkspace();renderMetadata()}
function create(){if(recording)return message('請先結束錄音');const l={id:crypto.randomUUID(),category:$('filter').value==='club'?'club':'course',title:$('filter').value==='club'?'未命名社團紀錄':'未命名課堂',date:Date.now(),text:'',notes:[]};lessons.unshift(l);open(l);save();resetRecordFilters();$('title').focus()}
function renderNotes(){$('notes').replaceChildren();(current.notes||[]).forEach((n,i)=>{const li=document.createElement('li');li.textContent=n;const b=document.createElement('button');b.textContent='移除';b.style.cssText='font-size:13px;padding:2px 7px;margin-left:8px';b.onclick=()=>{current.notes.splice(i,1);save();renderNotes()};li.append(b);$('notes').append(li)});$('empty').hidden=!!current.notes?.length}
$('new').onclick=create;$('title').oninput=save;$('text').oninput=save;$('help').onclick=()=>$('guide').showModal();$('close').onclick=()=>$('guide').close();$('delete').onclick=()=>{if(recording)return message('請先結束錄音');if(!confirm('確定刪除這堂課的逐字稿與重點？'))return;deleteAudio(current.id);lessons=lessons.filter(l=>l!==current);if(lessons.length){open(lessons[0]);save()}else create()};
function download(blob,name){const u=URL.createObjectURL(blob),a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)}
$('export').onclick=()=>download(new Blob([current.title+'\n'+new Date(current.date).toLocaleString('zh-TW')+'\n\n'+current.text+'\n\n課堂重點\n'+(current.notes||[]).map(n=>'• '+n).join('\n')+exportTasks(current)],{type:'text/plain;charset=utf-8'}),(current.title||'課堂')+'.txt');$('mark').onclick=()=>{const value=$('text').value.slice($('text').selectionStart,$('text').selectionEnd).trim();if(!value)return message('先在逐字稿中選取要保留的文字');(current.notes??=[]).push(value);save();renderNotes();message('已加入課堂重點')};
let searchPos=0;$('search').oninput=()=>{searchPos=0;findText()};$('search').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();findText()}};function findText(){const q=$('search').value;if(!q){message('');return}let i=$('text').value.toLocaleLowerCase().indexOf(q.toLocaleLowerCase(),searchPos);if(i<0)i=$('text').value.toLocaleLowerCase().indexOf(q.toLocaleLowerCase());if(i<0){message('找不到符合的文字');return}$('text').setSelectionRange(i,i+q.length);searchPos=i+q.length;message('找到文字，按 Enter 尋找下一筆');$('text').focus()}
$('upload').onclick=()=>{if(recording)return message('請先結束錄音');$('file').click()};$('file').onchange=()=>{const f=$('file').files[0];if(!f)return;if(url)URL.revokeObjectURL(url);url=URL.createObjectURL(f);$('audio').src=url;$('audio').hidden=false;$('downloadAudio').disabled=true;message('已匯入 '+f.name+'。請播放音檔並編輯逐字稿；此版本不會自動轉寫音檔。');$('file').value='';uploadAudio(f,current)};
function tick(){seconds=Math.floor((Date.now()-started)/1000);$('timer').textContent=[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n=>String(n).padStart(2,'0')).join(':')}
function stop(){recording=false;clearInterval(interval);recognition?.stop();if(rec&&rec.state!=='inactive')rec.stop();stream?.getTracks().forEach(t=>t.stop());$('record').textContent='● 開始錄音';$('recorder').classList.remove('live');$('recordState').textContent='錄音已結束';$('lang').disabled=false;$('interim').textContent='';message('錄音完成，請下載音檔保存。');save()}
$('record').onclick=async()=>{if(recording){stop();return}if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)return message('此瀏覽器不支援錄音，請改用新版 Chrome 或 Safari。');$('record').disabled=true;try{stream=await navigator.mediaDevices.getUserMedia({audio:true});rec=new MediaRecorder(stream);chunks=[];rec.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)};const recordedLesson=current;rec.onstop=()=>{const blob=new Blob(chunks,{type:rec.mimeType});uploadAudio(blob,recordedLesson);if(url)URL.revokeObjectURL(url);url=URL.createObjectURL(blob);$('audio').src=url;$('audio').hidden=false;$('downloadAudio').disabled=false;$('downloadAudio').onclick=()=>download(blob,(current.title||'課堂')+(rec.mimeType.includes('mp4')?'.m4a':'.webm'))};rec.start(1000);recording=true;started=Date.now();tick();interval=setInterval(tick,1000);$('record').textContent='■ 結束錄音';$('recordState').textContent='正在記錄這堂課';$('recorder').classList.add('live');$('lang').disabled=true;message('錄音進行中，請保持畫面開啟。');if(Speech){recognition=new Speech();recognition.lang=$('lang').value;recognition.continuous=true;recognition.interimResults=true;recognition.onresult=e=>{let interim='';for(let i=e.resultIndex;i<e.results.length;i++){if(e.results[i].isFinal){$('text').value+=($('text').value?'\n':'')+e.results[i][0].transcript;save()}else interim+=e.results[i][0].transcript}$('interim').textContent=interim};recognition.onerror=e=>{message('語音辨識狀態：'+e.error+'。音訊仍在錄製，可下載後保留。');if(['not-allowed','service-not-allowed','audio-capture'].includes(e.error))recognition.onend=null};recognition.onend=()=>{if(recording)try{recognition.start()}catch{}};try{recognition.start()}catch{message('即時辨識啟動失敗，音訊仍在錄製。')}}}catch(e){stream?.getTracks().forEach(t=>t.stop());message('無法開啟麥克風。請在瀏覽器允許麥克風權限後再試。')}finally{$('record').disabled=false}};
$('support').textContent=Speech?'即時語音辨識可用 · 辨識結果可隨時修正':'此瀏覽器不支援即時轉寫 · 可錄音、匯入音檔並手動編輯';$('.wave');
window.addEventListener('beforeunload',e=>{if(recording){e.preventDefault();e.returnValue=''}});


const categoryOf = lesson => lesson.category === 'club' ? 'club' : 'course';
const categoryLabel = lesson => categoryOf(lesson) === 'club' ? '社團' : '課程';
const tasksOf = lesson => Array.isArray(lesson.tasks) ? lesson.tasks : [];
let draftLessonId, draftTaskId, draftSource;
function renderWorkspace(){
  $('category').value=categoryOf(current);
  renderTasks();
}
$('category').onchange=()=>{
  current.category=$('category').value;
  $('filter').value='all';
  save();
  renderMetadata();
};
$('filter').onchange=renderList;
function beginTask(task){
  draftLessonId=current.id;
  draftTaskId=task?.id;
  draftSource=task?.source ?? $('text').value.slice($('text').selectionStart,$('text').selectionEnd).trim();
  $('taskTitle').value=task?.title ?? draftSource;
  $('assignee').value=task?.owner || '';
  $('deadline').value=task?.due || '';
  $('taskSource').textContent=draftSource ? '原文：'+draftSource : '';
  $('removeTask').hidden=!task;
  $('taskModal').showModal();
  $('taskTitle').focus();
}
$('addTask').onclick=()=>beginTask();
$('taskCancel').onclick=()=>$('taskModal').close();
$('taskForm').onsubmit=event=>{
  event.preventDefault();
  const title=$('taskTitle').value.trim();
  if(!title){$('taskTitle').focus();return}
  const lesson=lessons.find(l=>l.id===draftLessonId);
  if(!lesson){message('原紀錄已刪除');$('taskModal').close();return}
  lesson.tasks??=[];
  const prior=lesson.tasks.find(t=>t.id===draftTaskId);
  if(draftTaskId&&!prior){message('待辦已刪除');$('taskModal').close();return}
  const task=prior || {id:crypto.randomUUID(),done:false};
  Object.assign(task,{title,owner:$('assignee').value.trim(),due:$('deadline').value,source:draftSource});
  if(!prior)lesson.tasks.push(task);
  queueSync();renderTasks();$('taskModal').close();
};
$('removeTask').onclick=()=>{
  const lesson=lessons.find(l=>l.id===draftLessonId);
  if(lesson&&confirm('移除這項待辦？')){lesson.tasks=tasksOf(lesson).filter(t=>t.id!==draftTaskId);queueSync();renderTasks();$('taskModal').close()}
};
function taskRows(){
  let rows=[];
  for(const lesson of lessons){
    if($('scope').value==='current' && lesson.id!==current.id)continue;
    for(const task of tasksOf(lesson))rows.push({lesson,task});
  }
  return rows.sort((a,b)=>Number(a.task.done)-Number(b.task.done)||(a.task.due||'9999').localeCompare(b.task.due||'9999'));
}
function renderTasks(){
  const list=$('taskList');list.replaceChildren();
  for(const {lesson,task} of taskRows()){
    const row=document.createElement('div');row.className='taskRow';
    const check=document.createElement('input');check.type='checkbox';check.checked=task.done;check.setAttribute('aria-label','完成 '+task.title);
    check.onchange=()=>{task.done=check.checked;queueSync();renderTasks()};
    const edit=document.createElement('button');edit.className='taskLink';edit.textContent=task.title;edit.onclick=()=>{
      if(current.id!==lesson.id){if(recording)return message('請先結束錄音');open(lesson)}
      beginTask(task);
    };
    const info=document.createElement('small');info.textContent=[lesson.title,task.owner,task.due].filter(Boolean).join(' · ');
    row.append(check,edit,info);list.append(row);
  }
  if(!list.childElementCount)list.textContent='尚無待辦';
}
$('scope').onchange=renderTasks;
function exportTasks(lesson){
  const lines=tasksOf(lesson).map(t=>[t.done?'☑':'☐',t.title,t.owner,t.due].filter(Boolean).join('　'));
  return '\n\n'+categoryLabel(lesson)+(lines.length?'待辦\n'+lines.join('\n'):'');
}


function queueSync(){
 try{localStorage.setItem('device-lessons-v1',JSON.stringify(lessons));$('saved').textContent='已儲存於此裝置'}
 catch{$('saved').textContent='無法存檔，請匯出 TXT 備份'}
}
function audioStore(mode, action) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('classnote-device-audio', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('files');
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(Error('另一個分頁佔用資料庫，請先關閉後重試。'));
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction('files', mode);
      let operation;
      try { operation = action(transaction.objectStore('files')); }
      catch (error) { transaction.abort(); db.close(); reject(error); return; }
      transaction.oncomplete = () => { db.close(); resolve(operation.result); };
      transaction.onabort = () => { db.close(); reject(transaction.error || Error('檔案儲存失敗')); };
      transaction.onerror = () => {};
    };
  });
}

async function uploadAudio(blob,lesson){try{await audioStore('readwrite',s=>s.put(blob,lesson.id));lesson.audio=true;queueSync()}catch{message('此裝置未能保存音檔，請下載備份。')}}
function deleteAudio(id){audioStore('readwrite',s=>s.delete(id)).catch(()=>{})}
async function restoreAudio(lesson){
 const player=$('audio');player.removeAttribute('src');player.load();if(!lesson.audio)return;
 try{const blob=await audioStore('readonly',s=>s.get(lesson.id));if(current!==lesson||!blob)return;url=URL.createObjectURL(blob);player.src=url;player.hidden=false;$('downloadAudio').disabled=false;$('downloadAudio').onclick=()=>download(blob,lesson.title+(blob.type.includes('mp4')?'.m4a':blob.type.includes('mpeg')?'.mp3':'.'+(blob.type.split('/')[1]||'audio').split(';')[0]));}catch{message('無法讀取本機音檔')}
}
try{lessons=JSON.parse(localStorage.getItem('device-lessons-v1')||'[]');if(!Array.isArray(lessons))lessons=[]}catch{lessons=[]}


function readLegacyTranscriptFile(contents, filename) {
  const raw = contents.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (!raw.trim() || raw.includes('\0')) throw Error('請選擇 UTF-8 文字檔');
  const lesson = {id:crypto.randomUUID(), title:filename.replace(/\.txt$/i,'')||'匯入的逐字稿',
    date:Date.now(), text:raw, category:'course', notes:[], tasks:[]};
  const header = /^([^\n]*)\n([^\n]+)\n\n/.exec(raw);
  const heading = '\n\n課堂重點\n';
  const notesAt = raw.lastIndexOf(heading);
  if (!header || !/\d/.test(header[2]) || notesAt < header[0].length) return lesson;
  lesson.title = header[1] || lesson.title;
  const stamp = /^(\d{4})\/(\d{1,2})\/(\d{1,2})\s*(上午|下午|AM|PM)?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?$/i.exec(header[2].trim());
  if(stamp){
    const [,y,m,d,period,h,min,sec]=stamp;
    const hour=period?Number(h)%12+(/下午|PM/i.test(period)?12:0):Number(h);
    lesson.date=new Date(+y,+m-1,+d,hour,+min,Number(sec||0)).getTime();
  }
  lesson.text = raw.slice(header[0].length,notesAt);
  let notes = raw.slice(notesAt+heading.length);
  const footer = /\n\n(課程|社團)(?:待辦\n([\s\S]*))?\s*$/.exec(notes);
  if(footer){
    notes=notes.slice(0,footer.index);
    lesson.category=footer[1]==='社團'?'club':'course';
    for(const row of (footer[2]||'').split(/\n(?=[☐☑]　)/)){
      const [mark,title,...meta]=row.split('　');
      if(!title || !['☐','☑'].includes(mark)) continue;
      const due=/^\d{4}-\d{2}-\d{2}$/.test(meta.at(-1)||'')?meta.pop():'';
      lesson.tasks.push({id:crypto.randomUUID(),title,owner:meta.join('　'),due,source:'',done:mark==='☑'});
    }
  }
  if(notes.trim()) lesson.notes=notes.replace(/^• /,'').split(/\n• /);
  return lesson;
}
$('importTxt').onclick=()=>{
  if(recording)return message('請先結束錄音，再匯入逐字稿。');
  $('oldTxt').click();
};
$('oldTxt').onchange=async event=>{
  const files=Array.from(event.target.files);event.target.value='';
  const imported=[],failed=[];
  for(const file of files){
    try{
      if(file.size>8*1024*1024)throw Error('超過 8 MiB');
      imported.push(readTranscriptFile(await file.text(),file.name));
    }catch{failed.push(file.name)}
  }
  if(imported.length){
    lessons.unshift(...imported);resetRecordFilters();
    if(!recording)open(imported[0]);else renderList();
    queueSync();
  }
  message('已匯入 '+imported.length+' 筆紀錄。'+(failed.length?'無法匯入：'+failed.join('、'):''));
};
