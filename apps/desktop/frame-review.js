export function initFrameReview(grid, frameUrl) {
    const dialog = document.createElement('dialog');
    dialog.className = 'frame-dialog';
    dialog.setAttribute('aria-label', 'Przegląd ujęć');
    dialog.innerHTML = `
        <header><strong aria-live="polite"></strong>
            <button class="secondary" data-close autofocus>Zamknij ✕</button>
        </header>
        <div class="review-images">
            <figure hidden><img><figcaption></figcaption></figure>
            <figure><img><figcaption></figcaption></figure>
        </div>
        <footer>
            <button class="secondary" data-prev aria-label="Poprzednie ujęcie">←</button>
            <button class="secondary" data-next aria-label="Następne ujęcie">→</button>
            <button class="secondary" data-pin>Porównaj</button>
            <a class="secondary" download>Pobierz JPG ↓</a>
        </footer>`;
    document.body.append(dialog);
    const find = selector => dialog.querySelector(selector);
    const [left, right] = dialog.querySelectorAll('figure');
    let frames = [], current = 0, pinned = -1;

    function show(figure, frame) {
        const image = figure.querySelector('img');
        image.alt = 'Ujęcie ' + (frame.index + 1);
        image.src = frameUrl(frame);
        figure.querySelector('figcaption').textContent =
            image.alt + ' · ostrość ' + Math.round(frame.sharpness);
    }

    function draw() {
        const frame = frames[current];
        find('strong').textContent = 'Podgląd ' + (current + 1) + ' / ' + frames.length;
        show(right, frame);
        left.hidden = pinned < 0;
        if (!left.hidden) show(left, frames[pinned]);
        find('[data-pin]').textContent = left.hidden ? 'Porównaj' : 'Zakończ porównanie';
        find('[data-pin]').disabled = frames.length < 2;
        find('[data-prev]').disabled = find('[data-next]').disabled =
            frames.length < (left.hidden ? 2 : 3);
        find('a').href = frameUrl(frame);
        find('a').download = 'ujecie-' + (frame.index + 1) + '.jpg';
        find('a').textContent = 'Pobierz JPG ' + (frame.index + 1) + ' ↓';
    }

    function move(step) {
        if (frames.length < 2) return;
        do {
            current = (current + step + frames.length) % frames.length;
        } while (current === pinned);
        draw();
    }

    find('[data-prev]').onclick = () => move(-1);
    find('[data-next]').onclick = () => move(1);
    find('[data-pin]').onclick = () => {
        if (pinned < 0) {
            pinned = current;
            move(1);
        } else {
            pinned = -1;
            draw();
        }
    };
    dialog.onkeydown = event => {
        if (['ArrowLeft', 'ArrowRight'].includes(event.key)) {
            event.preventDefault();
            event.stopPropagation();
            move(event.key === 'ArrowLeft' ? -1 : 1);
        }
    };
    find('[data-close]').onclick = () => dialog.close();
    dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
    grid.onclick = event => {
        const button = event.target.closest('[data-frame]');
        if (!button) return;
        current = frames.findIndex(frame => frame.id === button.dataset.frame);
        if (current < 0) return;
        pinned = -1;
        draw();
        dialog.showModal();
    };
    return next => {
        dialog.close();
        frames = next;
    };
}
