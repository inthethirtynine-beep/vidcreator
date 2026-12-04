/* Video pack: several videos at once, the same ad banner on each, one export job and one ZIP.
   Banner choice, size, animation and style are shared with the "Реклама и экспорт" step (adConfig). */
const PACK_KEY = 'vidcreator.pack.v1';
const PACK_POSITIONS = { top: 20, center: 48, bottom: 82 };
let packItems = [];          // { key, name, status: 'queued'|'uploading'|'ready'|'error', percent, video, error }
let packUploading = false;
let packTemplate = 'source';
try {
  const saved = JSON.parse(localStorage.getItem(PACK_KEY)) || {};
  packTemplate = saved.template || 'source';
  packItems = (saved.ids || []).map(id => ({ key: id, name: '…', status: 'restoring', percent: 100, video: { id } }));
} catch {}

function savePack() {
  try { localStorage.setItem(PACK_KEY, JSON.stringify({ template: packTemplate, ids: packItems.filter(i => i.status === 'ready').map(i => i.video.id) })); } catch {}
}

(function initPack() {
  const zone = document.getElementById('pack-zone'), input = document.getElementById('pack-input');
  zone.addEventListener('click', () => input.click());
  zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('dragover'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('dragover'));
  zone.addEventListener('drop', e => { e.preventDefault(); zone.classList.remove('dragover'); addPackFiles(e.dataTransfer.files); });
  input.addEventListener('change', () => { addPackFiles(input.files); input.value = ''; });
  // Videos of a pack saved earlier are still in the library: bring them back with their details.
  packItems.filter(i => i.status === 'restoring').forEach(async item => {
    try {
      const response = await fetch(`/api/videos/${item.video.id}`);
      if (!response.ok) throw new Error();
      item.video = await response.json(); item.name = item.video.originalName; item.status = 'ready';
    } catch { packItems = packItems.filter(i => i !== item); savePack(); }
    renderPack();
  });
  fetch('/api/templates').then(r => r.json()).then(templates => {
    const select = document.getElementById('pack-template');
    templates.forEach(t => select.add(new Option(t.name, t.id)));
    select.value = [...select.options].some(o => o.value === packTemplate) ? packTemplate : 'source';
  }).catch(() => {});
})();

// The banner library is drawn by the ads step; draw the pack's copy whenever that one changes.
const packOriginalRenderAdEditor = renderAdEditor;
renderAdEditor = function () { packOriginalRenderAdEditor(); addBannerPreviews(document.getElementById('ad-library')); renderPackBanners(); };

/* Banner preview: cards show a frame from inside the video (the first one is often black), and a
   play button opens the banner full size with sound. Cards are buttons themselves, so the play button
   sits next to each card in a wrapper rather than inside it. Library cards follow bannerAssets order. */
function addBannerPreviews(library) {
  if (!library) return;
  [...library.querySelectorAll(':scope > .ad-asset')].forEach((card, i) => {
    const asset = bannerAssets[i];
    if (!asset) return;
    const video = card.querySelector('video');
    if (video && asset.posterUrl) video.replaceWith(Object.assign(document.createElement('img'), { src: asset.posterUrl, alt: '' }));
    const wrap = document.createElement('div');
    wrap.className = 'ad-asset-wrap';
    card.replaceWith(wrap);
    const play = document.createElement('button');
    play.type = 'button'; play.className = 'ad-asset-play';
    play.setAttribute('aria-label', `Посмотреть баннер ${asset.name}`); play.title = 'Посмотреть';
    play.innerHTML = uiIcon('play-fill');
    play.onclick = () => openBannerViewer(asset);
    wrap.append(card, play);
  });
}

function openBannerViewer(asset) {
  let dialog = document.getElementById('banner-viewer');
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.id = 'banner-viewer'; dialog.className = 'banner-viewer';
    dialog.innerHTML = `<div class="banner-viewer__head"><div><b></b><small></small></div><button type="button" class="banner-viewer__close" aria-label="Закрыть просмотр" title="Закрыть">${uiIcon('x-circle-fill')}</button></div>
      <div class="banner-viewer__media"></div>
      <div class="banner-viewer__foot"><button type="button" class="btn btn--primary banner-viewer__pick"></button></div>`;
    dialog.querySelector('.banner-viewer__close').onclick = () => dialog.close();
    dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
    // Stop the sound when the viewer closes (Esc, the button or a click outside).
    dialog.addEventListener('close', () => dialog.querySelector('.banner-viewer__media').replaceChildren());
    document.body.appendChild(dialog);
  }
  dialog.querySelector('b').textContent = asset.name;
  dialog.querySelector('small').textContent = `${asset.width}×${asset.height}${asset.animated ? ` · ${String(Math.round(asset.duration * 10) / 10).replace('.', ',')} с` : ' · картинка'}`;
  const media = asset.animated && !/\.gif$/i.test(asset.url) ? Object.assign(document.createElement('video'), { src: asset.url, controls: true, autoplay: true, playsInline: true })
    : Object.assign(document.createElement('img'), { src: asset.url, alt: asset.name });
  dialog.querySelector('.banner-viewer__media').replaceChildren(media);
  const pick = dialog.querySelector('.banner-viewer__pick');
  const sync = () => {
    const selected = adConfig.assetIds.includes(asset.id);
    pick.innerHTML = selected ? `${uiIcon('check-circle-fill')} Выбран — убрать` : `${uiIcon('plus-circle-fill')} Выбрать для рекламы`;
    pick.classList.toggle('btn--primary', !selected); pick.classList.toggle('btn--secondary', selected);
  };
  pick.onclick = () => {
    adConfig.assetIds = adConfig.assetIds.includes(asset.id) ? adConfig.assetIds.filter(id => id !== asset.id) : [...adConfig.assetIds, asset.id];
    saveAds(); renderAdEditor(); if (typeof updateAdPlan === 'function') updateAdPlan(); sync();
  };
  sync();
  if (!dialog.open) dialog.showModal();
}

function addPackFiles(files) {
  const videos = [...files].filter(f => /\.(mp4|mkv|avi|mov|webm|flv|wmv)$/i.test(f.name));
  if (videos.length < files.length) showToast('Пропущены файлы, которые не похожи на видео', 'warning');
  videos.forEach(file => packItems.push({ key: crypto.randomUUID(), name: file.name, file, status: 'queued', percent: 0 }));
  renderPack();
  uploadPackQueue();
}

// One file at a time: several big uploads in parallel only slow each other down on one disk.
async function uploadPackQueue() {
  if (packUploading) return;
  packUploading = true;
  let item;
  while ((item = packItems.find(i => i.status === 'queued'))) {
    item.status = 'uploading'; renderPack();
    try {
      item.video = await uploadPackFile(item);
      item.status = 'ready'; delete item.file;
    } catch (err) { item.status = 'error'; item.error = err.message; }
    renderPack(); savePack();
  }
  packUploading = false;
}

function uploadPackFile(item) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest(), data = new FormData();
    data.append('video', item.file);
    item.xhr = xhr;
    xhr.upload.addEventListener('progress', e => {
      if (!e.lengthComputable) return;
      item.percent = Math.round(e.loaded / e.total * 100);
      const bar = document.querySelector(`[data-pack="${item.key}"] .progress-bar__fill`);
      if (bar) bar.style.width = item.percent + '%';
    });
    xhr.onload = () => {
      let body = {};
      try { body = JSON.parse(xhr.responseText); } catch {}
      xhr.status >= 200 && xhr.status < 300 ? resolve(body) : reject(new Error(body.error || 'Не удалось загрузить'));
    };
    xhr.onerror = () => reject(new Error('Сеть недоступна'));
    xhr.onabort = () => reject(new Error('Отменено'));
    xhr.open('POST', '/api/videos/upload');
    xhr.send(data);
  });
}

function removePackItem(key) {
  const item = packItems.find(i => i.key === key);
  if (item?.xhr && item.status === 'uploading') item.xhr.abort();
  packItems = packItems.filter(i => i.key !== key);
  savePack(); renderPack();
}

function clearPack() {
  packItems.forEach(i => { if (i.status === 'uploading') i.xhr?.abort(); });
  packItems = []; savePack(); renderPack();
}

function renderPack() {
  const list = document.getElementById('pack-list');
  if (!list) return;
  list.replaceChildren(...packItems.map(item => {
    const row = document.createElement('li');
    row.className = `pack-item pack-item--${item.status}`;
    row.dataset.pack = item.key;
    const thumb = item.status === 'ready' && item.video.thumbnailUrl
      ? `<img class="pack-item__thumb" src="${item.video.thumbnailUrl}" alt="">`
      : `<span class="pack-item__thumb">${item.status === 'error' ? uiIcon('exclamation-triangle-fill') : '<span class="spinner"></span>'}</span>`;
    row.innerHTML = `${thumb}<div class="pack-item__body"><b></b><small></small>${item.status === 'uploading' ? `<div class="progress-bar"><div class="progress-bar__fill" style="width:${item.percent}%"></div></div>` : ''}</div>
      <button type="button" class="pack-item__remove" aria-label="Убрать из пака" title="Убрать из пака">${uiIcon('x-circle-fill')}</button>`;
    row.querySelector('b').textContent = item.name;
    const info = item.video?.info;
    row.querySelector('small').textContent = item.status === 'ready' ? `${formatTime(info.duration)} · ${info.width}×${info.height}`
      : item.status === 'error' ? item.error : item.status === 'uploading' ? 'Загружается…' : item.status === 'restoring' ? 'Загружается из библиотеки…' : 'В очереди';
    row.querySelector('button').onclick = () => removePackItem(item.key);
    return row;
  }));
  const ready = packItems.filter(i => i.status === 'ready');
  const waiting = packItems.some(i => ['queued', 'uploading', 'restoring'].includes(i.status));
  const total = ready.reduce((sum, i) => sum + (i.video.info?.duration || 0), 0);
  document.getElementById('pack-summary').textContent = ready.length ? `${plural(ready.length, 'видео', 'видео', 'видео')} · ${formatTime(total)}` : waiting ? 'Загрузка…' : 'Пак пуст';
  document.getElementById('pack-summary').classList.toggle('ready', ready.length > 0 && !waiting);
  document.getElementById('pack-zone').classList.toggle('pack-zone--compact', packItems.length > 0);
  document.getElementById('pack-clear').hidden = !packItems.length;
  const start = document.getElementById('pack-start');
  start.disabled = !ready.length || waiting;
  start.innerHTML = `${uiIcon('badge-ad-fill')} ${ready.length ? `Наложить рекламу на ${plural(ready.length, 'видео', 'видео', 'видео')}` : 'Наложить рекламу'}`;
  renderPackSettings();
  renderPackBanners();
}

function renderPackSettings() {
  document.getElementById('pack-shows').value = Math.max(1, adConfig.count || 1);
  document.getElementById('pack-first').value = adConfig.firstStart;
  document.getElementById('pack-freeze').checked = !!adConfig.freezeOnAd;
  const position = Object.keys(PACK_POSITIONS).find(k => PACK_POSITIONS[k] === Number(adConfig.y) && Number(adConfig.x) === 50) || 'custom';
  const select = document.getElementById('pack-position');
  select.querySelector('[value="custom"]').hidden = position !== 'custom';
  select.value = position;
}

function renderPackBanners() {
  const library = document.getElementById('pack-banners');
  if (!library) return;
  library.replaceChildren(...bannerAssets.map(asset => {
    const el = document.createElement('button');
    const selected = adConfig.assetIds.includes(asset.id);
    el.type = 'button'; el.className = `ad-asset ${selected ? 'selected' : ''}`;
    el.setAttribute('aria-pressed', selected);
    el.innerHTML = `${asset.animated && (!/\.gif$/i.test(asset.url) || asset.previewUrl) ? `<video src="${asset.previewUrl || asset.url}" muted preload="metadata"></video>` : `<img src="${asset.url}" alt="">`}<p></p>`;
    el.querySelector('p').textContent = `${asset.name}${asset.animated ? ` · ${asset.duration}с` : ''}`;
    el.title = asset.name;
    el.onclick = () => {
      adConfig.assetIds = selected ? adConfig.assetIds.filter(id => id !== asset.id) : [...adConfig.assetIds, asset.id];
      saveAds(); renderAdEditor();
    };
    return el;
  }));
  if (!bannerAssets.length) library.innerHTML = '<p class="ad-help pack-empty">Баннеров пока нет — загрузи PNG, GIF или видео.</p>';
  else addBannerPreviews(library);
}

// Several banners can be picked at once; each one is added to the library and selected.
async function uploadPackBanner(files) {
  files = [...(files || [])];
  if (!files.length) return;
  let added = 0;
  for (const [i, file] of files.entries()) {
    const data = new FormData(); data.append('banner', file);
    try {
      showToast(files.length > 1 ? `Загружаю баннеры… ${i + 1} из ${files.length}` : 'Загружаю баннер…', 'info');
      const response = await fetch('/api/banners', { method: 'POST', body: data });
      const asset = await response.json();
      if (!response.ok) throw new Error(asset.error);
      bannerAssets.push(asset); adConfig.assetIds.push(asset.id); added++;
    } catch (err) { showToast(`${file.name}: ${err.message}`, 'error'); }
  }
  saveAds(); renderAdEditor();
  if (added) showToast(added > 1 ? `Добавлено баннеров: ${added}` : 'Баннер добавлен', 'success');
}

function setPackOption(key, value) {
  if (key === 'template') { packTemplate = value; savePack(); return; }
  if (key === 'count') adConfig.count = Math.max(1, Math.min(20, Math.round(Number(value) || 1)));
  else if (key === 'firstStart') adConfig.firstStart = Math.max(0, Number(value) || 0);
  else adConfig[key] = value;
  saveAds(); renderPackSettings();
}

function setPackPosition(value) {
  if (!PACK_POSITIONS[value]) return;
  adConfig.x = 50; adConfig.y = PACK_POSITIONS[value];
  saveAds(); renderPackSettings();
}

async function startPack() {
  const ready = packItems.filter(i => i.status === 'ready');
  if (!ready.length) return showToast('Добавь в пак хотя бы одно видео', 'warning');
  if (!adConfig.assetIds.length) {
    document.getElementById('pack-banners').scrollIntoView({ behavior: 'smooth', block: 'center' });
    return showToast('Выбери рекламный баннер', 'warning');
  }
  const button = document.getElementById('pack-start');
  button.disabled = true;
  button.innerHTML = '<span class="spinner"></span> Запуск…';
  try {
    const response = await fetch('/api/render/pack', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ videoIds: ready.map(i => i.video.id), templateId: packTemplate, adConfig: { ...adConfig, enabled: true }, fps: typeof getExportFps === 'function' ? getExportFps() : 30 }),
    });
    const job = await response.json();
    if (!response.ok) throw new Error(job.error);
    showToast(`Пак в работе · ${plural(job.totalSegments, 'видео', 'видео', 'видео')}`, 'success');
    if (job.withoutAds) showToast(`${plural(job.withoutAds, 'видео', 'видео', 'видео')} короче баннера — останутся без рекламы. Включи стоп-кадр, чтобы показать баннер и на них.`, 'warning');
    navigate('render');
    watchJobProgress(job.jobId);
    loadRenderJobs();
  } catch (err) {
    showToast('Пак не запустился: ' + err.message, 'error');
  } finally { renderPack(); }
}
