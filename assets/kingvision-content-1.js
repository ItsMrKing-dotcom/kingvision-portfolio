const state = { content: null };

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

async function loadContent() {
  try {
    const response = await fetch('/content.json');
    if (!response.ok) throw new Error(`Content request failed: ${response.status}`);
    state.content = await response.json();
    renderArchive();
    renderWrittenTransmissions();
    setupSignalPlayer();
  } catch (error) {
    console.warn('Could not load content.json', error);
    for (const id of ['media', 'terminalLinks']) {
      const element = document.getElementById(id);
      if (element) {
        element.innerHTML =
          '<p class="fine-print">Archive index is temporarily unavailable. Direct records remain in <a href="#access">ACCESS</a>.</p>';
      }
    }
  }
}

function encodeMediaUrl(url) {
  if (!url) return '';
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  return encodeURI(url);
}

function renderArchive() {
  const archive = state.content?.archive;
  const catContainer = document.getElementById('terminalCategories');
  const links = document.getElementById('terminalLinks');
  const promptEl = document.getElementById('terminalPrompt');
  const countEl = document.getElementById('terminalCount');
  if (!archive || !catContainer || !links) return;

  const categories = archive.categories || [];
  const records = archive.records || [];
  state.archive = {
    categories,
    records,
    activeCategory: state.archive?.activeCategory || categories[0]?.id || 'records',
    activeGroupFilter: state.archive?.activeGroupFilter || '',
    selectedRecord: state.archive?.selectedRecord || null,
  };

  function renderCategoryTabs() {
    catContainer.replaceChildren();
    categories.forEach((cat, idx) => {
      const catCount = records.filter((r) => r.category === cat.id).length;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'terminal-cat-btn';
      btn.role = 'tab';
      btn.dataset.category = cat.id;
      btn.setAttribute('aria-selected', cat.id === state.archive.activeCategory ? 'true' : 'false');
      btn.innerHTML = `<span>${cat.label}</span><span class="terminal-cat-count">(${catCount})</span>`;
      btn.addEventListener('click', () => {
        state.archive.activeCategory = cat.id;
        state.archive.activeGroupFilter = '';
        renderCategoryTabs();
        renderRecordList();
      });
      btn.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          const dir = e.key === 'ArrowRight' ? 1 : -1;
          const next = (idx + dir + categories.length) % categories.length;
          const nextCat = categories[next];
          state.archive.activeCategory = nextCat.id;
          state.archive.activeGroupFilter = '';
          renderCategoryTabs();
          renderRecordList();
          catContainer.children[next]?.focus();
        }
      });
      catContainer.appendChild(btn);
    });
  }

  function renderRecordList() {
    const activeCat = categories.find((c) => c.id === state.archive.activeCategory);
    const groupFilter = (state.archive.activeGroupFilter || '').toUpperCase();
    const items = records.filter((r) => {
      if (r.category !== state.archive.activeCategory) return false;
      if (!groupFilter) return true;
      return (r.group || '').toUpperCase().includes(groupFilter);
    });
    if (promptEl) {
      promptEl.textContent = groupFilter
        ? `> ${activeCat?.label || 'ARCHIVE'} // SERIES: ${groupFilter}`
        : `> ${activeCat?.label || 'ARCHIVE'} // ${activeCat?.description || ''}`;
    }
    if (countEl) {
      countEl.textContent = `${items.length} RECORDS`;
    }
    links.replaceChildren();
    if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'terminal-prompt';
      empty.textContent = '> NO TAPES INDEXED YET — STANDING BY FOR TRANSMISSION.';
      links.appendChild(empty);
      return;
    }
    items.forEach((item, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'terminal-record-btn';
      if (state.archive.selectedRecord?.id === item.id) btn.classList.add('is-selected');
      btn.dataset.recordId = item.id;

      const idSpan = document.createElement('span');
      idSpan.className = 'terminal-rec-id';
      idSpan.textContent = item.id;

      const copyDiv = document.createElement('div');
      copyDiv.className = 'terminal-rec-copy';
      const titleEl = document.createElement('strong');
      titleEl.textContent = item.title;
      const descEl = document.createElement('small');
      descEl.textContent = `${item.group} · ${item.description}`;
      copyDiv.append(titleEl, descEl);

      const badge = document.createElement('span');
      badge.className = item.type === 'video' ? 'terminal-rec-badge' : 'terminal-rec-badge is-static';
      badge.textContent = item.type === 'video' ? 'VIDEO' : 'STATIC';

      btn.append(idSpan, copyDiv, badge);
      btn.addEventListener('click', () => state.onArchiveRecordSelect?.(item, btn));
      btn.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const dir = e.key === 'ArrowDown' ? 1 : -1;
          const next = (idx + dir + items.length) % items.length;
          links.children[next]?.focus();
        }
      });
      links.appendChild(btn);
    });
  }

  state.renderArchiveTerminal = (categoryId, highlightId, groupFilter = '') => {
    if (categoryId) state.archive.activeCategory = categoryId;
    state.archive.activeGroupFilter = groupFilter || '';
    if (highlightId) {
      state.archive.selectedRecord = records.find((r) => r.id === highlightId) || state.archive.selectedRecord;
    }
    renderCategoryTabs();
    renderRecordList();
  };

  renderCategoryTabs();
  renderRecordList();

  const deepRecordId = getRecordParamFromHash();
  if (deepRecordId && sectionFromHash() === 'archive') {
    const match = records.find((r) => r.id === deepRecordId);
    if (match && match.type === 'video' && (match.video || match.embedUrl)) {
      state.openArchiveViewer?.(match, document.getElementById('openArchiveTerminal'), { autoplay: false });
    }
  }
}

function renderWrittenTransmissions() {
  const written = state.content?.written;
  const entries = written?.entries || [];
  if (!entries.length) return;

  const featured = entries.find((e) => e.id === written.featuredId) || entries[0];

  // 1. Hydrate SIGNAL featured written transmission (supports automatic rotation)
  const kickerEl = document.getElementById('signalWrittenKicker');
  const telEl = document.getElementById('signalWrittenTelemetry');
  const secEl = document.getElementById('signalWrittenSec');
  const titleEl = document.getElementById('signalWrittenTitle');
  const excerptEl = document.getElementById('signalWrittenExcerpt');
  const tagsEl = document.getElementById('signalWrittenTags');
  const linkEl = document.getElementById('signalWrittenLink');
  const thumbLinkEl = document.getElementById('signalWrittenThumbLink');
  const thumbEl = document.getElementById('signalWrittenThumb');

  if (kickerEl) {
    kickerEl.innerHTML = `<span class="acc-magenta">INTERCEPTED</span> // ${featured.id}`;
  }
  if (telEl) {
    telEl.innerHTML = `[FREQ: ${featured.frequency}] · SECTOR: ${featured.sector} · <span class="status-monitored">${featured.closingMonitor || '[MONITORED]'}</span>`;
  }
  if (secEl) secEl.textContent = featured.sectionLabel || '';
  if (titleEl) {
    if (featured.titlePrefix && featured.titleMain) {
      titleEl.innerHTML = `<span class="written-title-prefix">${featured.titlePrefix}</span> ${featured.titleMain}`;
    } else {
      titleEl.textContent = featured.title;
    }
  }
  if (excerptEl) excerptEl.textContent = featured.excerpt;
  if (linkEl) linkEl.href = featured.url;
  if (thumbLinkEl) {
    thumbLinkEl.href = featured.url;
    thumbLinkEl.setAttribute('aria-label', `Read ${featured.title}`);
  }
  if (thumbEl && featured.image) thumbEl.src = featured.image;
  if (tagsEl && Array.isArray(featured.tags)) {
    tagsEl.replaceChildren();
    featured.tags.forEach((tag) => {
      const span = document.createElement('span');
      span.className = 'written-tag';
      span.textContent = tag;
      tagsEl.appendChild(span);
    });
  }

  // 2. Render ARCHIVE -> WRITTEN ARCHIVE (preserves all older & featured entries)
  const filterBar = document.getElementById('writtenArchiveFilters');
  const listEl = document.getElementById('writtenArchiveList');
  const countEl = document.getElementById('writtenArchiveCount');
  if (!listEl) return;

  const allTags = ['ALL', ...Array.from(new Set(entries.flatMap((e) => e.tags || [])))];
  let activeTag = 'ALL';

  function renderList() {
    const visible = activeTag === 'ALL' ? entries : entries.filter((e) => (e.tags || []).includes(activeTag));
    if (countEl) {
      countEl.textContent = `${String(visible.length).padStart(2, '0')} ${visible.length === 1 ? 'RECORD' : 'RECORDS'}`;
    }
    listEl.replaceChildren();
    visible.forEach((entry) => {
      const row = document.createElement('a');
      row.className = 'written-record-row';
      row.href = entry.url;

      const meta = document.createElement('div');
      meta.className = 'written-row-meta';
      const idEl = document.createElement('span');
      idEl.className = 'written-row-id';
      idEl.textContent = entry.id;
      meta.appendChild(idEl);

      if (entry.id === featured.id) {
        const badge = document.createElement('span');
        badge.className = 'written-row-badge';
        badge.textContent = 'FEATURED IN SIGNAL';
        meta.appendChild(badge);
      }

      const dateEl = document.createElement('span');
      dateEl.className = 'written-row-date';
      const shortDate = (entry.timestamp || '').slice(0, 10);
      dateEl.textContent = `${shortDate} · ${entry.sector || 'CITY-01'}`;
      meta.appendChild(dateEl);

      const main = document.createElement('div');
      main.className = 'written-row-main';
      const h = document.createElement('strong');
      h.textContent = entry.title;
      const p = document.createElement('p');
      p.textContent = entry.excerpt;
      const tagRow = document.createElement('div');
      tagRow.className = 'written-tag-row';
      (entry.tags || []).forEach((t) => {
        const s = document.createElement('span');
        s.className = 'written-tag';
        s.textContent = t;
        tagRow.appendChild(s);
      });
      main.append(h, p, tagRow);

      const cta = document.createElement('span');
      cta.className = 'written-row-cta';
      cta.textContent = 'READ TRANSMISSION →';

      row.append(meta, main, cta);
      listEl.appendChild(row);
    });
  }

  if (filterBar) {
    filterBar.replaceChildren();
    allTags.forEach((tag) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `written-filter-btn${tag === activeTag ? ' is-active' : ''}`;
      btn.textContent = tag;
      btn.addEventListener('click', () => {
        activeTag = tag;
        filterBar.querySelectorAll('.written-filter-btn').forEach((b) => {
          b.classList.toggle('is-active', b.textContent === activeTag);
        });
        renderList();
      });
      filterBar.appendChild(btn);
    });
  }

  renderList();

  // Smooth jump from SIGNAL "WRITTEN ARCHIVE" button straight to the Written Archive section
  document.querySelectorAll('[data-jump-written="true"]').forEach((el) => {
    el.addEventListener('click', () => {
      setTimeout(() => {
        document.getElementById('writtenArchiveSection')?.scrollIntoView({ behavior: 'smooth' });
      }, 60);
    });
  });
}

function setupSignalPlayer() {
  const signal = state.content?.signal;
  const audio = document.getElementById('signalAudio');
  const canvas = document.getElementById('signalWaveform');
  if (!signal || !signal.tracks?.length || !audio || !canvas) return;

  const tracks = signal.tracks;
  const ctx = canvas.getContext('2d');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  const heroPillEl = document.getElementById('signalHeroPill');
  const onAirBadgeEl = document.getElementById('signalOnAirBadge');
  const playerWrapEl = document.getElementById('signalPlayer');
  const scrubEl = document.getElementById('signalScrub');
  const curTimeEl = document.getElementById('signalCurrentTime');
  const durTimeEl = document.getElementById('signalDuration');
  const queueEl = document.getElementById('signalQueueCounter');
  const statusReadoutEl = document.getElementById('signalStatusReadout');
  const progressFillEl = document.getElementById('signalProgressFill');
  const playBtn = document.getElementById('signalPlay');
  const prevBtn = document.getElementById('signalPrev');
  const nextBtn = document.getElementById('signalNext');
  const repeatBtn = document.getElementById('signalRepeat');
  const speedBtn = document.getElementById('signalSpeed');
  const muteBtn = document.getElementById('signalMute');
  const volumeRange = document.getElementById('signalVolume');
  const notchEls = [...document.querySelectorAll('#signalVolumeNotches .vol-notch')];
  const trackTitleEl = document.getElementById('signalTrackTitle');
  const trackSubEl = document.getElementById('signalTrackSub');
  const directoryTuneBtn = document.getElementById('signalDirectoryTune');

  let currentIndex = 0;
  let repeatCurrent = false;
  let isSeeking = false;
  let rafId = null;
  const speeds = [1.0, 1.25, 1.5, 0.85];
  let speedIndex = 0;

  audio.volume = 0.8;

  function drawWaveform(progress = 0) {
    const track = tracks[currentIndex];
    const peaks = track?.peaks || [];
    if (!ctx || !peaks.length) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(240, rect.width || 960);
    const cssH = Math.max(60, rect.height || 84);
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssW, cssH);

    const count = peaks.length;
    const step = cssW / count;
    const barW = Math.max(2, step * 0.54);
    const midY = cssH / 2;
    const maxHalfH = cssH * 0.44;
    const isPlaying = !audio.paused && !audio.ended;
    const nowSec = performance.now() * 0.006;

    const playedGrad = ctx.createLinearGradient(0, 0, cssW, 0);
    playedGrad.addColorStop(0, '#00F3FF');
    playedGrad.addColorStop(0.52, '#FF007F');
    playedGrad.addColorStop(1, '#8661dc');

    const unplayedGrad = ctx.createLinearGradient(0, 0, cssW, 0);
    unplayedGrad.addColorStop(0, 'rgba(0, 243, 255, 0.28)');
    unplayedGrad.addColorStop(0.52, 'rgba(255, 0, 127, 0.28)');
    unplayedGrad.addColorStop(1, 'rgba(134, 97, 220, 0.28)');

    for (let i = 0; i < count; i++) {
      const ratio = i / count;
      let amp = peaks[i];
      if (isPlaying && !reducedMotion.matches) {
        const dist = Math.abs(ratio - progress);
        if (dist < 0.09) {
          const boost = (1 - dist / 0.09) * 0.14 * Math.sin(nowSec + i * 0.65);
          amp = Math.max(0.12, Math.min(1, amp + boost));
        }
      }

      const halfH = Math.max(3, amp * maxHalfH);
      const x = i * step + (step - barW) / 2;
      const y = midY - halfH;
      const r = Math.min(barW / 2, 2);

      ctx.fillStyle = ratio <= progress ? playedGrad : unplayedGrad;
      ctx.beginPath();
      ctx.roundRect(x, y, barW, halfH * 2, r);
      ctx.fill();
    }

    ctx.restore();
  }

  function syncProgressUI() {
    const track = tracks[currentIndex];
    const total = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : track.durationSec || 0;
    const current = isSeeking ? (Number(scrubEl.value) / 1000) * total : audio.currentTime || 0;
    const progress = total > 0 ? Math.max(0, Math.min(1, current / total)) : 0;

    curTimeEl.textContent = formatTime(current);
    durTimeEl.textContent = formatTime(total);
    if (!isSeeking) {
      scrubEl.value = String(Math.round(progress * 1000));
    }
    progressFillEl.style.width = `${(progress * 100).toFixed(2)}%`;
    drawWaveform(progress);
  }

  function syncPlayStateUI() {
    const playing = !audio.paused && !audio.ended;
    playBtn.setAttribute('aria-pressed', playing ? 'true' : 'false');
    playBtn.setAttribute('aria-label', playing ? 'Pause transmission' : 'Play transmission');
    heroPillEl?.classList.toggle('is-playing', playing);
    playerWrapEl?.classList.toggle('is-playing', playing);
    if (onAirBadgeEl) {
      const dot = onAirBadgeEl.querySelector('.on-air-dot');
      onAirBadgeEl.replaceChildren();
      if (dot) onAirBadgeEl.appendChild(dot);
      onAirBadgeEl.appendChild(document.createTextNode(playing ? 'ON AIR' : 'PRERECORDED'));
    }
    if (statusReadoutEl) {
      statusReadoutEl.textContent = playing ? '[ ON AIR ]' : '[ PRERECORDED ]';
    }
    if (playing) {
      startTicker();
    } else {
      stopTicker();
    }
  }

  function startTicker() {
    if (rafId !== null) return;
    const tick = () => {
      syncProgressUI();
      if (!audio.paused && !audio.ended) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = null;
      }
    };
    rafId = requestAnimationFrame(tick);
  }

  function stopTicker() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    syncProgressUI();
  }

  function updateVolumeUI() {
    const effective = audio.muted ? 0 : audio.volume;
    const pct = Math.round(effective * 100);
    muteBtn.setAttribute('aria-pressed', audio.muted || effective === 0 ? 'true' : 'false');
    if (volumeRange) {
      volumeRange.value = String(pct);
      volumeRange.setAttribute('aria-valuetext', `${pct}%`);
    }
    notchEls.forEach((notch, idx) => {
      const threshold = (idx + 1) * 0.2;
      const prevThreshold = idx * 0.2;
      const active = !audio.muted && effective > prevThreshold + 0.01;
      notch.classList.toggle('is-active', active);
      if (active && effective < threshold) {
        notch.style.opacity = String(Math.max(0.45, (effective - prevThreshold) / 0.2));
      } else {
        notch.style.opacity = '';
      }
    });
  }

  function loadTrack(index, { autoplay = false } = {}) {
    currentIndex = (index + tracks.length) % tracks.length;
    const track = tracks[currentIndex];
    audio.src = track.src;
    audio.playbackRate = speeds[speedIndex];

    trackTitleEl.textContent = track.title;
    trackSubEl.textContent = `SOURCE / 2.02 RADIO · ASSOCIATED RECORD / ${track.project} · ${track.kind}`;
    queueEl.textContent = `${String(currentIndex + 1).padStart(2, '0')} OF ${String(tracks.length).padStart(2, '0')}`;
    durTimeEl.textContent = track.duration;
    curTimeEl.textContent = '00:00';
    scrubEl.value = '0';
    progressFillEl.style.width = '0%';
    drawWaveform(0);

    if (autoplay) {
      audio.play().catch((err) => console.warn('Audio playback blocked or failed', err));
    } else {
      syncPlayStateUI();
    }
  }

  function togglePlay() {
    if (audio.paused || audio.ended) {
      audio.play().catch((err) => console.warn('Audio playback blocked or failed', err));
    } else {
      audio.pause();
    }
  }

  playBtn.addEventListener('click', togglePlay);
  directoryTuneBtn?.addEventListener('click', () => {
    playerWrapEl?.scrollIntoView({ behavior: reducedMotion.matches ? 'auto' : 'smooth', block: 'center' });
    if (audio.paused || audio.ended) {
      togglePlay();
    } else {
      playBtn.focus({ preventScroll: true });
    }
  });
  prevBtn.addEventListener('click', () => {
    if (audio.currentTime > 3) {
      audio.currentTime = 0;
      syncProgressUI();
    } else {
      loadTrack(currentIndex - 1, { autoplay: !audio.paused });
    }
  });
  nextBtn.addEventListener('click', () => {
    loadTrack(currentIndex + 1, { autoplay: !audio.paused });
  });
  repeatBtn.addEventListener('click', () => {
    repeatCurrent = !repeatCurrent;
    repeatBtn.setAttribute('aria-pressed', repeatCurrent ? 'true' : 'false');
  });
  speedBtn.addEventListener('click', () => {
    speedIndex = (speedIndex + 1) % speeds.length;
    const rate = speeds[speedIndex];
    audio.playbackRate = rate;
    const label = `${rate.toFixed(rate % 1 === 0 ? 1 : 2)}x`;
    speedBtn.textContent = label;
    speedBtn.setAttribute('aria-label', `Playback speed ${label}`);
  });
  muteBtn.addEventListener('click', () => {
    audio.muted = !audio.muted;
    updateVolumeUI();
  });
  volumeRange?.addEventListener('input', () => {
    const nextVol = Math.max(0, Math.min(1, Number(volumeRange.value) / 100));
    audio.muted = nextVol === 0;
    audio.volume = nextVol;
    updateVolumeUI();
  });

  scrubEl.addEventListener('input', () => {
    isSeeking = true;
    syncProgressUI();
  });
  scrubEl.addEventListener('change', () => {
    const track = tracks[currentIndex];
    const total = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : track.durationSec || 0;
    if (total > 0) {
      audio.currentTime = (Number(scrubEl.value) / 1000) * total;
    }
    isSeeking = false;
    syncProgressUI();
  });

  audio.addEventListener('play', syncPlayStateUI);
  audio.addEventListener('pause', syncPlayStateUI);
  audio.addEventListener('loadedmetadata', syncProgressUI);
  audio.addEventListener('timeupdate', () => {
    if (!isSeeking) syncProgressUI();
  });
  audio.addEventListener('volumechange', updateVolumeUI);
  audio.addEventListener('ended', () => {
    if (repeatCurrent) {
      audio.currentTime = 0;
      audio.play().catch(() => {});
    } else {
      loadTrack(currentIndex + 1, { autoplay: true });
    }
  });

  window.addEventListener('resize', () => syncProgressUI());

  updateVolumeUI();
  loadTrack(0, { autoplay: false });
}

function sectionFromHash() {
  const raw = location.hash.slice(1).split('?')[0];
  return ['signal', 'archive', 'access'].includes(raw) ? raw : 'signal';
}

function getRecordParamFromHash() {
  const qIndex = location.hash.indexOf('?');
  if (qIndex === -1) return null;
  return new URLSearchParams(location.hash.slice(qIndex + 1)).get('record');
}

async function shareTransmissionUrl(title, url, btnEl) {
  const orig = btnEl?.textContent || 'SHARE';
  try {
    if (navigator.share) {
      await navigator.share({ title, url });
      return;
    }
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url);
      if (btnEl) {
        btnEl.textContent = 'LINK COPIED';
        setTimeout(() => { btnEl.textContent = orig; }, 1800);
      }
      return;
    }
  } catch {}
  if (btnEl) {
    btnEl.textContent = 'LINK COPIED';
    setTimeout(() => { btnEl.textContent = orig; }, 1800);
  }
}

function showSection(id, { focus = false } = {}) {
  document.querySelectorAll('.panel').forEach((panel) => {
    panel.hidden = panel.id !== id;
  });
  document.querySelectorAll('[data-section]').forEach((link) => {
    if (link.dataset.section === id) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  document.title = `KingVision | ${id[0].toUpperCase() + id.slice(1)}`;
  if (focus) {
    const target = document.getElementById(id);
    target?.setAttribute('tabindex', '-1');
    target?.focus({ preventScroll: true });
    target?.removeAttribute('tabindex');
    window.scrollTo({
      top: 0,
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  }
}

function setupNavigation() {
  showSection(sectionFromHash());
  window.addEventListener('hashchange', () => showSection(sectionFromHash(), { focus: true }));
}

function setupStationId() {
  const dialog = document.getElementById('stationDialog');
  const titleEl = document.getElementById('stationTitle');
  const close = document.getElementById('closeStationId');
  const shareBtn = document.getElementById('shareStationVideo');
  const video = document.getElementById('archiveViewerVideo');
  const embed = document.getElementById('archiveViewerEmbed');
  const controlsBar = dialog?.querySelector('.viewer-controls');
  const playPauseBtn = document.getElementById('viewerPlayPause');
  const backBtn = document.getElementById('viewerBack');
  const fwdBtn = document.getElementById('viewerFwd');
  const scrubEl = document.getElementById('viewerScrub');
  const timeEl = document.getElementById('viewerTime');
  const muteBtn = document.getElementById('viewerMute');
  const fullBtn = document.getElementById('viewerFullscreen');
  if (!dialog || !close || !video) return;

  let returnFocusEl = null;
  let activeRecord = null;
  let isScrubbing = false;

  function syncViewerControls() {
    if (playPauseBtn) {
      playPauseBtn.textContent = video.paused ? 'PLAY' : 'PAUSE';
      playPauseBtn.setAttribute('aria-label', video.paused ? 'Play video' : 'Pause video');
    }
    if (muteBtn) {
      muteBtn.textContent = video.muted ? 'UNMUTE' : 'MUTE';
    }
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const cur = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    if (timeEl) {
      timeEl.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
    }
    if (scrubEl && !isScrubbing) {
      scrubEl.value = dur > 0 ? String(Math.round((cur / dur) * 1000)) : '0';
    }
  }

  state.openArchiveViewer = (record, triggerEl, { autoplay = true } = {}) => {
    if (!record?.video && !record?.embedUrl) return;
    activeRecord = record;
    returnFocusEl = triggerEl || document.activeElement;
    if (titleEl) {
      titleEl.textContent = `${record.id} // ${record.title}`;
    }
    if (record.embedUrl && embed) {
      video.pause();
      video.hidden = true;
      if (controlsBar) controlsBar.hidden = true;
      embed.src = record.embedUrl + (autoplay ? '?autoplay=1&rel=0' : '?rel=0');
      embed.hidden = false;
      dialog.showModal();
      return;
    }
    if (embed) {
      embed.hidden = true;
      embed.removeAttribute('src');
    }
    video.hidden = false;
    if (controlsBar) controlsBar.hidden = false;
    const nextSrc = encodeMediaUrl(record.video);
    if (video.getAttribute('src') !== nextSrc) {
      video.src = nextSrc;
      video.load();
    }
    dialog.showModal();
    syncViewerControls();
    if (autoplay) {
      video.play().catch(() => {});
    }
  };

  function stepVideo(deltaSec) {
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    if (!dur) return;
    const step = dur < 25 ? (deltaSec > 0 ? 2 : -2) : deltaSec;
    video.currentTime = Math.max(0, Math.min(dur, video.currentTime + step));
    syncViewerControls();
  }

  backBtn?.addEventListener('click', () => stepVideo(-5));
  fwdBtn?.addEventListener('click', () => stepVideo(5));

  dialog.addEventListener('keydown', (e) => {
    if (!dialog.open || video.hidden) return;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      stepVideo(-5);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      stepVideo(5);
    }
  });

  playPauseBtn?.addEventListener('click', () => {
    if (video.paused) video.play().catch(() => {});
    else video.pause();
    syncViewerControls();
  });

  muteBtn?.addEventListener('click', () => {
    video.muted = !video.muted;
    syncViewerControls();
  });

  fullBtn?.addEventListener('click', () => {
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    } else if (video.requestFullscreen) {
      video.requestFullscreen().catch(() => {});
    } else if (video.webkitEnterFullscreen) {
      video.webkitEnterFullscreen();
    }
  });

  scrubEl?.addEventListener('input', () => {
    isScrubbing = true;
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    if (dur > 0 && timeEl) {
      timeEl.textContent = `${formatTime((Number(scrubEl.value) / 1000) * dur)} / ${formatTime(dur)}`;
    }
  });
  scrubEl?.addEventListener('change', () => {
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    if (dur > 0) {
      video.currentTime = (Number(scrubEl.value) / 1000) * dur;
    }
    isScrubbing = false;
    syncViewerControls();
  });

  shareBtn?.addEventListener('click', () => {
    const id = activeRecord?.id || 'REC-1847';
    const title = activeRecord ? `${activeRecord.title} — KingVision Archive` : 'KingVision Archive';
    const shareUrl = `${window.location.origin}/#archive?record=${encodeURIComponent(id)}`;
    shareTransmissionUrl(title, shareUrl, shareBtn);
  });

  video.addEventListener('play', syncViewerControls);
  video.addEventListener('pause', syncViewerControls);
  video.addEventListener('loadedmetadata', syncViewerControls);
  video.addEventListener('timeupdate', syncViewerControls);
  video.addEventListener('volumechange', syncViewerControls);

  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    video.pause();
    video.currentTime = 0;
    if (embed) {
      embed.hidden = true;
      embed.removeAttribute('src');
    }
    syncViewerControls();
    if (returnFocusEl && typeof returnFocusEl.focus === 'function') {
      returnFocusEl.focus({ preventScroll: true });
      returnFocusEl = null;
    }
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
}

function setupArchiveTerminal() {
  const dialog = document.getElementById('archiveTerminal');
  const open = document.getElementById('openArchiveTerminal');
  const close = document.getElementById('closeArchiveTerminal');
  const kvtvCard = document.getElementById('archiveCardKvtv');
  const gigasCard = document.getElementById('archiveCardGigas');
  const flowerCard = document.getElementById('archiveCardFlower');

  const crtWrap = document.getElementById('archiveCrtPreview');
  const crtImg = document.getElementById('crtPreviewImg');
  const crtVideo = document.getElementById('crtPreviewVideo');
  const crtCode = document.getElementById('crtPreviewCode');
  const crtTitle = document.getElementById('crtPreviewTitle');
  const crtPlayBtn = document.getElementById('crtPlayRecord');
  const crtClearBtn = document.getElementById('crtClearPreview');

  let terminalTriggerEl = open;

  function getSeriesThumb(record) {
    if (record.thumbnail) return record.thumbnail;
    const g = (record.group || '').toUpperCase();
    if (g.includes('CITY WATCH')) return '/assets/archive/shows/show-city-watch.jpg';
    if (g.includes('YEAR_YOU')) return '/assets/archive/shows/show-year-you.jpg?v=2';
    if (g.includes('BOP')) return '/assets/archive/shows/show-bopcorn.png';
    if (g.includes('FOUND TAPES')) return '/assets/archive/shows/show-found-tapes.jpg';
    return '';
  }

  function updateCrtPreview(record) {
    if (!crtWrap || !record) return;
    state.archive.selectedRecord = record;
    if (crtCode) crtCode.textContent = record.id;
    if (crtTitle) crtTitle.textContent = record.title;

    const thumbUrl = getSeriesThumb(record);
    if (thumbUrl && crtImg) {
      crtImg.src = thumbUrl;
      crtImg.alt = record.title;
      crtImg.hidden = false;
      if (crtVideo) {
        crtVideo.hidden = true;
        crtVideo.removeAttribute('src');
      }
    } else if (record.video && crtVideo) {
      if (crtImg) crtImg.hidden = true;
      crtVideo.hidden = false;
      crtVideo.src = encodeMediaUrl(record.video);
      crtVideo.addEventListener('loadeddata', () => {
        try { crtVideo.currentTime = 0.1; } catch {}
      }, { once: true });
    }

    if (crtPlayBtn) {
      crtPlayBtn.hidden = record.type !== 'video' || (!record.video && !record.embedUrl);
    }
    crtWrap.hidden = false;
  }

  crtPlayBtn?.addEventListener('click', () => {
    const rec = state.archive?.selectedRecord;
    if (rec?.video || rec?.embedUrl) state.openArchiveViewer?.(rec, crtPlayBtn);
  });

  crtClearBtn?.addEventListener('click', () => {
    if (crtWrap) crtWrap.hidden = true;
    if (crtVideo) {
      crtVideo.pause();
      crtVideo.removeAttribute('src');
    }
  });

  state.onArchiveRecordSelect = (record, triggerEl) => {
    const isMobile = window.matchMedia('(max-width: 680px)').matches;
    if (isMobile) {
      if (record.type === 'video' && (record.video || record.embedUrl)) {
        dialog?.close();
        state.openArchiveViewer?.(record, open);
      } else {
        const promptEl = document.getElementById('terminalPrompt');
        if (promptEl) promptEl.textContent = `> ${record.id} // ${record.title} — ${record.description} (STATIC RECORD)`;
      }
      return;
    }

    updateCrtPreview(record);
    dialog?.close();
    if (record.type === 'video' && crtPlayBtn && !crtPlayBtn.hidden) {
      crtPlayBtn.focus({ preventScroll: true });
    }
  };

  kvtvCard?.addEventListener('click', () => {
    const rec = state.archive?.records?.find((r) => r.id === 'REC-1847') || {
      id: 'REC-1847',
      title: 'KVTV Station ID',
      video: 'https://res.cloudinary.com/dq6ylkimk/video/upload/KVTV_station_ID_animation_design_202608082219_ll7akz.mp4',
      type: 'video',
    };
    state.openArchiveViewer?.(rec, kvtvCard);
  });

  gigasCard?.addEventListener('click', () => {
    terminalTriggerEl = gigasCard;
    state.renderArchiveTerminal?.('station-logs', 'COM-0014');
    dialog?.showModal();
  });

  flowerCard?.addEventListener('click', () => {
    const rec = state.archive?.records?.find((r) => r.id === 'EXP-0106') || {
      id: 'EXP-0106',
      title: 'GTA Bop — Dream Trailer',
      video: 'https://res.cloudinary.com/dq6ylkimk/video/upload/v1795832074/kingvision/videos/GTA_Bop_Dream_Trailer.mp4',
      type: 'video',
    };
    state.openArchiveViewer?.(rec, flowerCard);
  });

  document.querySelectorAll('.arch-channel-card').forEach((card) => {
    card.addEventListener('click', () => {
      terminalTriggerEl = card;
      const cat = card.dataset.channelCat || 'records';
      const group = card.dataset.channelGroup || '';
      state.renderArchiveTerminal?.(cat, null, group);
      dialog?.showModal();
    });
  });

  if (!dialog || !open || !close) return;
  open.addEventListener('click', () => {
    terminalTriggerEl = open;
    state.renderArchiveTerminal?.();
    dialog.showModal();
  });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    if (!document.getElementById('stationDialog')?.open) {
      terminalTriggerEl?.focus({ preventScroll: true });
    }
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) {
      const rect = dialog.getBoundingClientRect();
      if (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      ) {
        dialog.close();
      }
    }
  });
  dialog.addEventListener('click', (event) => {
    if (event.target.closest('a[href="#access"]')) dialog.close();
  });
}

function setupAccessForm() {
  const form = document.getElementById('accessInquiryForm');
  const statusEl = document.getElementById('accessFormStatus');
  if (!form) return;
  const submitBtn = form.querySelector('button[type="submit"]');
  const inquirySfx = new Audio('/assets/access/access-inquiry-sfx.mp3?v=2');
  inquirySfx.preload = 'auto';

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = document.getElementById('inquiryName')?.value.trim() || '';
    const email = document.getElementById('inquiryEmail')?.value.trim() || '';
    const type = document.getElementById('inquiryType')?.value || 'GENERAL INQUIRY';
    const message = document.getElementById('inquiryMessage')?.value.trim() || '';

    if (submitBtn) submitBtn.disabled = true;
    if (statusEl) statusEl.textContent = 'TRANSMITTING SIGNAL...';

    inquirySfx.currentTime = 0;
    inquirySfx.play().catch(() => {});

    try {
      const response = await fetch('https://formsubmit.co/ajax/KingVisionHq@gmail.com', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          name,
          email,
          _replyto: email,
          inquiry_type: type,
          _subject: `[KINGVISION // ${type}] ${name}`,
          message,
          _captcha: 'false',
          _template: 'table',
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data.success !== 'false') {
        if (statusEl) statusEl.textContent = 'SIGNAL TRANSMITTED ✓';
        form.reset();
      } else {
        throw new Error(data.message || 'Transmission failed');
      }
    } catch {
      if (statusEl) {
        statusEl.textContent = 'TRANSMISSION FAILED — EMAIL KingVisionHq@gmail.com DIRECTLY';
      }
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });
}

function setupColdOpen() {
  const overlay = document.getElementById('kvColdOpen');
  const video = document.getElementById('coldOpenVideo');
  const muteBtn = document.getElementById('coldOpenMute');
  const skipBtn = document.getElementById('coldOpenSkip');
  const replayBtn = document.getElementById('replayColdOpen');
  const timerEl = document.getElementById('coldOpenTimer');
  const barEl = document.getElementById('coldOpenBar');
  if (!overlay || !video) return;

  const SEEN_KEY = 'kv_night_truck_intro_seen';
  let closing = false;

  const fmt = (sec) => {
    const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
    return `00:${String(s).padStart(2, '0')}`;
  };

  const syncMuteLabel = () => {
    if (!muteBtn) return;
    muteBtn.setAttribute('aria-pressed', String(video.muted));
    muteBtn.textContent = video.muted ? 'UNMUTE AUDIO' : 'MUTE AUDIO';
  };

  const closeIntro = () => {
    if (closing || overlay.hidden) return;
    closing = true;
    try { sessionStorage.setItem(SEEN_KEY, '1'); } catch {}
    overlay.classList.add('is-leaving');
    video.pause();
    window.setTimeout(() => {
      overlay.hidden = true;
      overlay.classList.remove('is-leaving');
      closing = false;
    }, 450);
  };

  const openIntro = ({ withSound = false } = {}) => {
    closing = false;
    // Pause background radio if playing so audio tracks don't clash
    const radioAudio = document.getElementById('signalAudio');
    if (radioAudio && !radioAudio.paused) radioAudio.pause();

    video.currentTime = 0;
    video.muted = !withSound;
    syncMuteLabel();
    if (barEl) barEl.style.width = '0%';
    overlay.classList.remove('is-leaving');
    overlay.hidden = false;
    video.play().catch(() => {
      // If unmuted autoplay was blocked, fall back to muted play
      video.muted = true;
      syncMuteLabel();
      video.play().catch(() => closeIntro());
    });
  };

  video.addEventListener('timeupdate', () => {
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 15;
    if (timerEl) timerEl.textContent = `${fmt(video.currentTime)} / ${fmt(dur)}`;
    if (barEl) barEl.style.width = `${Math.min(100, (video.currentTime / dur) * 100)}%`;
  });

  video.addEventListener('ended', closeIntro);
  video.addEventListener('error', closeIntro);

  muteBtn?.addEventListener('click', () => {
    video.muted = !video.muted;
    syncMuteLabel();
  });

  skipBtn?.addEventListener('click', closeIntro);
  replayBtn?.addEventListener('click', () => openIntro({ withSound: true }));

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !overlay.hidden) closeIntro();
  });

  const params = new URLSearchParams(window.location.search);
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let alreadySeen = false;
  try { alreadySeen = sessionStorage.getItem(SEEN_KEY) === '1'; } catch {}

  if (!alreadySeen && !reducedMotion && !params.has('watch')) {
    openIntro({ withSound: false });
  }
}

function setupRetrofuturismMotion() {
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const finePointer = window.matchMedia?.('(pointer: fine)').matches;
  if (reducedMotion) return;

  // 1. Ambient CRT phosphor cursor glow + subtle hero parallax
  const glowEl = document.getElementById('crtCursorGlow');
  const heroMedia = document.querySelector('.signal-hero-media');
  if (glowEl && finePointer) {
    let targetX = window.innerWidth * 0.5;
    let targetY = window.innerHeight * 0.35;
    let currentX = targetX;
    let currentY = targetY;
    let rafId = 0;

    const tick = () => {
      currentX += (targetX - currentX) * 0.12;
      currentY += (targetY - currentY) * 0.12;
      glowEl.style.setProperty('--cursor-x', `${currentX.toFixed(1)}px`);
      glowEl.style.setProperty('--cursor-y', `${currentY.toFixed(1)}px`);

      if (heroMedia) {
        const nx = (currentX / Math.max(1, window.innerWidth) - 0.5) * -10;
        const ny = (currentY / Math.max(1, window.innerHeight) - 0.5) * -8;
        heroMedia.style.setProperty('--hero-px', `${nx.toFixed(2)}px`);
        heroMedia.style.setProperty('--hero-py', `${ny.toFixed(2)}px`);
      }

      if (Math.abs(targetX - currentX) > 0.35 || Math.abs(targetY - currentY) > 0.35) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = 0;
      }
    };

    window.addEventListener(
      'pointermove',
      (e) => {
        targetX = e.clientX;
        targetY = e.clientY;
        if (!glowEl.classList.contains('is-active')) {
          glowEl.classList.add('is-active');
        }
        if (!rafId) rafId = window.requestAnimationFrame(tick);
      },
      { passive: true },
    );

    window.addEventListener('pointerleave', () => {
      glowEl.classList.remove('is-active');
    });

    // 2. Per-card directional phosphor sheen
    document.addEventListener(
      'pointermove',
      (e) => {
        const card = e.target?.closest?.('.arch-featured-card, .arch-channel-card, .access-dest-row');
        if (!card) return;
        const rect = card.getBoundingClientRect();
        card.style.setProperty('--mx', `${(e.clientX - rect.left).toFixed(1)}px`);
        card.style.setProperty('--my', `${(e.clientY - rect.top).toFixed(1)}px`);
      },
      { passive: true },
    );
  }

  // 3. Staggered scroll reveals for cards and broadcast blocks
  const revealSelector = [
    '.arch-featured-card',
    '.arch-channel-card',
    '.access-dest-row',
    '.written-transmission-card',
    '.signal-bar-wrap',
  ].join(', ');

  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.08, rootMargin: '0px 0px -24px 0px' },
  );

  const observeCards = () => {
    const nodes = document.querySelectorAll(revealSelector);
    nodes.forEach((el, idx) => {
      if (el.classList.contains('is-visible')) return;
      el.classList.add('rf-reveal');
      el.style.setProperty('--rf-delay', `${Math.min(idx % 6, 5) * 55}ms`);
      observer.observe(el);
    });
  };

  observeCards();
  window.addEventListener('hashchange', () => window.setTimeout(observeCards, 60));
}

window.addEventListener('DOMContentLoaded', () => {
  loadContent();
  setupNavigation();
  setupStationId();
  setupArchiveTerminal();
  setupAccessForm();
  setupColdOpen();
  setupRetrofuturismMotion();
});
