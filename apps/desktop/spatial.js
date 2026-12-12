import { initFrameReview } from './frame-review.js';
import { initAssetLibrary } from './asset-library.js';
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const liveStatuses = ['queued', 'preparing', 'selecting', 'analysing', 'cancelling'];
export function initSpatial({ api, getState, toast }) {
    const flow = document.createElement('div'); flow.className = 'workflow-strip';
    flow.innerHTML = '<div data-step="source"><span>01</span><strong>Dodaj materiał</strong><small>Film lub zdjęcia 360°</small></div><i>→</i><div data-step="reconstruct"><span>02</span><strong>Odtwórz przestrzeń</strong><small>Lokalnie · High Quality</small></div><i>→</i><div data-step="analyse"><span>03</span><strong>Poznaj scenę</strong><small>Jakość klatek i obiekty</small></div><i>→</i><div data-step="export"><span>04</span><strong>Zabierz projekt</strong><small>SOG · PLY · GLB · scena</small></div>';
    document.querySelector('.studio-grid').before(flow);
    for (const id of ['cleanup-panel', 'blender-panel', 'environment-panel']) {
        const section = document.getElementById(id), heading = section.querySelector('.panel-heading');
        const details = document.createElement('details'), summary = document.createElement('summary');
        details.className = 'operation-details'; summary.append(heading);
        details.append(summary, ...section.childNodes); section.append(details);
    }
    const panel = document.createElement('section'); panel.id = 'spatial-panel'; panel.className = 'panel spatial-panel';
    panel.innerHTML = `<div class="panel-heading"><span class="step-pill">AI</span><div><p class="eyebrow">SCENE INTELLIGENCE</p><h2>Poznaj swoją przestrzeń</h2></div><span class="badge">NOWE W 0.6</span></div>
    <p class="spatial-intro">Wybierz najlepsze ujęcia, oceń materiał i przygotuj referencje obiektów do dalszej pracy.</p>
    <div id="analysis-empty" class="analysis-empty">Dodaj materiał lub otwórz projekt z biblioteki, aby rozpocząć analizę.</div>
    <div id="analysis-content" hidden><div class="analysis-controls"><label for="vision-provider">Tryb analizy<select id="vision-provider"><option value="local">Lokalna ocena materiału</option></select></label><button class="primary compact" id="analyse-scene">Analizuj materiał ↗</button></div>
    <p id="provider-note" class="footnote">Lokalnie: ocena ostrości, podobieństwa i wybór ujęć. Bez wysyłania obrazów.</p>
    <details class="provider-help"><summary>Jak włączyć rozpoznawanie obiektów AI?</summary><p>Skopiuj <code>.env.example</code> do <code>.env</code> w katalogu Studio, wpisz <code>OPENAI_API_KEY</code> i uruchom aplikację ponownie. Następnie wybierz tryb AI. Wybrane klatki zostaną wysłane do OpenAI; analiza korzysta z płatnego API. Klucz pozostaje na Twoim komputerze.</p></details>
    <div id="analysis-working" class="analysis-working" hidden><div><span class="mini-spinner"></span><strong id="analysis-phase"></strong><button class="text-button" id="analysis-cancel">Anuluj</button></div><progress id="analysis-progress" max="100" aria-label="Postęp bieżącego etapu analizy"></progress></div>
    <p id="analysis-error" class="analysis-error" role="alert" hidden></p><div id="analysis-result" hidden><div class="analysis-metrics" id="analysis-metrics"></div><p id="analysis-summary"></p><ul id="analysis-warnings" class="analysis-warnings"></ul>
    <div class="section-label"><h3>Wybrane ujęcia</h3><span id="frames-count"></span></div><div id="selected-frames" class="frame-grid"></div>
    <div class="section-label"><h3>Obiekty w scenie</h3><span id="objects-count"></span></div><p id="objects-note" class="footnote"></p><div id="detected-objects" class="object-list"></div><button id="save-references" class="secondary full" hidden>Zapisz zaznaczone referencje w bibliotece ↓</button></div>
    <div id="asset-section" hidden><div class="section-label"><h3>Biblioteka assetów</h3><span id="asset-count"></span></div><p class="footnote">Zapisane referencje są punktem startowym do modeli 3D. Nie są jeszcze izolowanymi obiektami ani gotowymi GLB.</p><div id="asset-list" class="asset-list"></div></div>
    <div id="scene-composer" class="scene-composer" hidden><div class="section-label"><h3>Kompozytor sceny 3D</h3><span id="composer-count"></span></div><p class="footnote">Umieszczaj obiekty z biblioteki w przestrzeni 3D i edytuj ich położenie XYZ oraz skalę w <code>scene.json</code>.</p><div class="composer-add"><select id="composer-asset"></select><button id="composer-place" class="secondary">Umieść w 3D +</button></div><div id="composer-list" class="composer-list"></div></div>
    <div class="scene-footer"><div><strong>Manifest sceny</strong><span id="scene-info"></span></div><a id="download-scene" class="secondary" download>Pobierz scene.json ↓</a></div></div>`;
    document.querySelector('.preview-column').append(panel);
    const $ = id => document.getElementById(id);
    let data = null, projectId = null, loading = false, resultKey = '', providersLoaded = false, disposed = false;
    const library = initAssetLibrary({ api, getData: () => data, getProjectId: () => projectId, refresh, toast });
    function providerNote() {
        const cloud = $('vision-provider').value === 'openai';
        $('provider-note').textContent = cloud ? 'AI wyśle wybrane klatki do OpenAI. Analiza może wiązać się z kosztem API; materiał źródłowy pozostaje lokalnie.' : 'Lokalnie: ocena ostrości, podobieństwa i wybór ujęć. Bez wysyłania obrazów.';
        $('analyse-scene').textContent = cloud ? 'Analizuj obiekty AI ↗' : 'Analizuj materiał ↗';
    }
    async function providers() {
        if (providersLoaded) return;
        try {
            const options = await api('/api/spatial/providers');
            $('vision-provider').replaceChildren(...options.map(p => { const option = new Option(p.name + (!p.configured ? ' · wymaga klucza' : ''), p.id); option.disabled = !p.configured; return option; }));
            providersLoaded = true; providerNote();
        } catch { /* Connection is reported by the main health panel. */ }
    }
    function frameUrl(frame) { return `/api/projects/${projectId}/analysis-frame?run=${encodeURIComponent(data.frames.runId)}&file=${encodeURIComponent(frame.id + '.jpg')}`; }
    const setFrames = initFrameReview($('selected-frames'), frameUrl);
    function render() {
        const { selected, health } = getState(), job = data?.job, busy = liveStatuses.includes(job?.status);
        for (const [id, status] of [['cleanup-panel', selected?.cleanup?.status], ['blender-panel', selected?.meshExport?.status], ['environment-panel', selected?.environmentExport?.status]]) {
            if (['processing', 'cancelling'].includes(status)) document.querySelector(`#${id} details`).open = true;
        }
        const source = Boolean(selected?.metadata), ready = selected?.state === 'ready';
        for (const [name, complete] of [['source', source], ['reconstruct', ready], ['analyse', Boolean(data?.analysis)], ['export', ready]]) flow.querySelector(`[data-step="${name}"]`).classList.toggle('complete', complete);
        flow.querySelector('[data-step="reconstruct"]').classList.toggle('working', selected?.state === 'processing');
        flow.querySelector('[data-step="analyse"]').classList.toggle('working', busy);
        $('analysis-empty').hidden = Boolean(selected); $('analysis-content').hidden = !selected;
        if (!selected) { library.render(); return; }
        $('analyse-scene').disabled = !source || Boolean(health.busy) || busy || ['uploading', 'processing', 'cancelling'].includes(selected.state);
        $('vision-provider').disabled = busy;
        $('analysis-working').hidden = !busy; $('analysis-phase').textContent = job?.phase || '';
        $('analysis-cancel').disabled = job?.status === 'cancelling';
        if (job?.progress == null) $('analysis-progress').removeAttribute('value'); else $('analysis-progress').value = job.progress;
        $('analysis-error').hidden = !job?.error; $('analysis-error').textContent = job?.error || '';
        $('scene-info').textContent = data?.scene ? `v${data.scene.version} · rewizja ${data.scene.revision} · ${data.scene.objects.length} obiektów 3D · ${data.scene.assets.length} assetów` : 'Wczytywanie manifestu…';
        $('download-scene').href = `/api/projects/${selected.id}/scene?download=1`;
        const result = data?.analysis, frames = data?.frames;
        $('analysis-result').hidden = !result || !frames;
        const reportKey = result ? `${result.runId}:${selected.attempt}` : '';
        if (result && frames && resultKey !== reportKey) {
            setFrames(frames.frames);
            resultKey = reportKey;
            const s = frames.summary;
            $('analysis-metrics').innerHTML = `<div><strong>${s.selected}</strong><span>wybranych ujęć</span></div><div><strong>${s.sampled}</strong><span>ocenionych próbek</span></div><div><strong>${s.similar}</strong><span>podobnych widoków</span></div><div><strong>${result.provider === 'local' ? '—' : result.objects.length}</strong><span>${result.provider === 'local' ? 'AI opcjonalnie' : 'obiektów AI'}</span></div>`;
            $('analysis-summary').textContent = result.summary;
            $('analysis-warnings').innerHTML = s.warnings.map(w => `<li>${escape(w)}</li>`).join('');
            $('frames-count').textContent = `${s.selected} ujęć · kliknij, aby powiększyć`;
            $('selected-frames').innerHTML = frames.frames.map(f => `<button class="frame-card" data-frame="${f.id}" aria-label="Powiększ ujęcie ${f.index + 1}"><img loading="lazy" src="${frameUrl(f)}" alt="Wybrane ujęcie ${f.index + 1}"><span>${String(f.index + 1).padStart(2, '0')} <small>ostrość ${Math.round(f.sharpness)}</small></span></button>`).join('');
            $('objects-count').textContent = result.provider === 'local' ? 'TYLKO W TRYBIE AI' : `${result.objects.length} rozpoznanych`;
            $('objects-note').textContent = result.provider === 'local' ? 'Ocena lokalna nie rozpoznaje obiektów. Wybierz skonfigurowany tryb AI, aby otrzymać listę referencji.' : 'Rozpoznanie AI może się mylić. Sprawdź referencje przed zapisem. Ściany i podłogi pozostają częścią środowiska.';
            if (result.sourceAttempt !== undefined && result.sourceAttempt !== selected.attempt) $('objects-note').textContent += ' Raport pochodzi z wcześniejszej próby rekonstrukcji.';
            $('detected-objects').innerHTML = result.objects.map(o => `<label class="detected-object"><input type="checkbox" value="${escape(o.id)}"><div><strong>${escape(o.name)}</strong><p>${escape(o.description)}</p><small>${escape(o.materials.join(' · '))}</small></div><span>${Math.round(o.confidence * 100)}%<small>pewność AI</small></span></label>`).join('');
            $('save-references').hidden = !result.objects.length;
            $('save-references').disabled = true;
        }
        library.render();
        renderComposer();
    }
    let composerKey = '';
    function pushViewerObjects() {
        const objects = data?.scene?.objects || [];
        const assets = data?.assets || [];
        const resolveUrl = obj => {
            const a = assets.find(x => x.id === obj.assetId);
            return a?.files?.model ? `/api/projects/${projectId}/assets/${a.id}/file?slot=model` : null;
        };
        window.dispatchEvent(new CustomEvent('studio-scene-objects', { detail: { objects, resolveUrl } }));
    }
    function renderComposer() {
        const scene = data?.scene, assets = data?.assets || [];
        const show = Boolean(projectId && scene);
        $('scene-composer').hidden = !show;
        if (!show) return;
        const objects = scene.objects || [];
        $('composer-count').textContent = `${objects.length} obiektów`;
        $('composer-place').disabled = !assets.length;
        const key = JSON.stringify([projectId, scene.revision, assets.map(a => a.id), objects]);
        if (composerKey === key) return;
        composerKey = key;
        $('composer-asset').replaceChildren(...(assets.length ? assets.map(a => new Option(`${a.name} (${a.type === 'glb' ? 'GLB' : 'ref'})`, a.id)) : [new Option('Najpierw dodaj asset powyżej', '')]));
        $('composer-list').innerHTML = objects.length ? objects.map((obj, idx) => {
            const pos = obj.transform?.position || [0, 0, 0];
            const rotDeg = Math.round(((obj.transform?.rotation?.[1] || 0) * 180) / Math.PI);
            const scale = obj.transform?.scale?.[0] ?? 1;
            return `<article class="composer-object" data-obj-index="${idx}">
                <div class="composer-object-head"><strong>${escape(obj.name)}</strong><div><button class="text-button" data-obj-remove="${idx}">Usuń</button></div></div>
                <div class="composer-transforms">
                    <label>X (m)<input type="number" step="0.1" data-axis="x" value="${pos[0]}"></label>
                    <label>Y (m)<input type="number" step="0.1" data-axis="y" value="${pos[1]}"></label>
                    <label>Z (m)<input type="number" step="0.1" data-axis="z" value="${pos[2]}"></label>
                    <label>Obrót Y°<input type="number" step="5" data-axis="ry" value="${rotDeg}"></label>
                    <label>Skala<input type="number" step="0.1" min="0.05" max="20" data-axis="s" value="${scale}"></label>
                </div>
            </article>`;
        }).join('') : '<p class="footnote">Brak obiektów w scenie 3D. Wybierz asset z biblioteki i kliknij „Umieść w 3D +”.</p>';
        pushViewerObjects();
    }
    async function saveSceneObjects(nextObjects) {
        if (!projectId || !data?.scene) return;
        const nextScene = { ...data.scene, objects: nextObjects };
        const saved = await api(`/api/projects/${projectId}/scene`, { scene: nextScene, revision: data.scene.revision });
        data = { ...data, scene: saved };
        composerKey = '';
        render();
    }
    $('composer-place').onclick = async () => {
        const assetId = $('composer-asset').value;
        const asset = (data?.assets || []).find(a => a.id === assetId);
        if (!asset) return;
        const next = [...(data.scene.objects || []), {
            id: `obj_${Date.now().toString(36)}`,
            name: asset.name,
            assetId: asset.id,
            asset: asset.files?.model ? `assets/${asset.id}/${asset.files.model}` : '',
            transform: { position: [0, 0.5, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
            physics: 'static',
            visible: true,
            metadata: {}
        }];
        try { await saveSceneObjects(next); toast(`Dodano „${asset.name}” do przestrzeni 3D.`); }
        catch (e) { toast(e.message); await refresh(); }
    };
    $('composer-list').onchange = async e => {
        const card = e.target.closest('[data-obj-index]');
        if (!card || !data?.scene) return;
        const idx = Number(card.dataset.objIndex);
        const objects = structuredClone(data.scene.objects || []);
        const obj = objects[idx];
        if (!obj) return;
        const val = axis => Number(card.querySelector(`[data-axis="${axis}"]`).value) || 0;
        const s = Math.max(0.05, Math.min(20, val('s') || 1));
        obj.transform = {
            position: [val('x'), val('y'), val('z')],
            rotation: [0, (val('ry') * Math.PI) / 180, 0],
            scale: [s, s, s]
        };
        try { await saveSceneObjects(objects); }
        catch (err) { toast(err.message); await refresh(); }
    };
    $('composer-list').onclick = async e => {
        const btn = e.target.closest('[data-obj-remove]');
        if (!btn || !data?.scene) return;
        const idx = Number(btn.dataset.objRemove);
        const next = (data.scene.objects || []).filter((_, i) => i !== idx);
        try { await saveSceneObjects(next); toast('Obiekt usunięty ze sceny 3D.'); }
        catch (err) { toast(err.message); await refresh(); }
    };
    window.addEventListener('studio-viewer-ready', pushViewerObjects);
    async function refresh() {
        if (loading || disposed || !projectId) return;
        loading = true; const id = projectId;
        try { const response = await api(`/api/projects/${id}/spatial`); if (id === projectId) { data = response; render(); } }
        catch (e) { if (id === projectId) { $('analysis-error').hidden = false; $('analysis-error').textContent = e.message; } }
        finally { loading = false; if (id !== projectId) refresh(); }
    }
    window.addEventListener('studio-project-change', () => {
        const id = getState().selected?.id || null;
        if (projectId !== id) { setFrames([]); projectId = id; data = null; resultKey = ''; composerKey = ''; refresh(); }
        render(); providers();
    });
    $('vision-provider').onchange = providerNote;
    $('analyse-scene').onclick = async () => {
        const id = projectId;
        $('analyse-scene').disabled = true;
        try { const job = await api(`/api/projects/${projectId}/analyse`, { provider: $('vision-provider').value }); if (id !== projectId) return; data = { ...data, job }; render(); await refresh(); }
        catch (e) { toast(e.message); render(); }
    };
    $('analysis-cancel').onclick = async () => { try { await api(`/api/projects/${projectId}/analysis-cancel`, {}); await refresh(); } catch (e) { toast(e.message); } };
    $('detected-objects').onchange = () => { $('save-references').disabled = !$('detected-objects').querySelector('input:checked'); };
    $('save-references').onclick = async () => {
        $('save-references').disabled = true;
        try { await api(`/api/projects/${projectId}/assets`, { runId: data.analysis.runId, objectIds: [...$('detected-objects').querySelectorAll('input:checked')].map(i => i.value) }); await refresh(); toast('Referencje zapisane w bibliotece projektu.'); }
        catch (e) { toast(e.message); }
        finally { $('save-references').disabled = !$('detected-objects').querySelector('input:checked'); }
    };
    const timer = setInterval(refresh, 2200);
    window.addEventListener('pagehide', () => { disposed = true; clearInterval(timer); });
    providers(); render();
}
