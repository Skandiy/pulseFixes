// На «Моей странице» Pulse считает высоту в строках сетки. Ширину, максимумы
// и размещение оставляем самому дашборду, в том числе при смене ширины окна.
(() => {
    // Эти два виджета уже помещались в 6 и 11 строк со старым уголком.
    // Убираем занятую им строку у всех виджетов, включая эти два.
    const HEIGHT_LIMITS = {
        dashboardSchedule: 6,
        calendarWithSchedule: 11,
    };
    const selector = '.my-page__container .stack-dashboard';
    const connected = new WeakSet();
    const compactSizes = new WeakSet();
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const motions = new WeakMap();
    const moveTiming = { duration: 180, easing: 'cubic-bezier(0.25, 0.55, 0.35, 1)' };

    function lowerMinimum(key, sizes, limit = HEIGHT_LIMITS[key]) {
        // Модель и шаблон могут получить один объект. Не вычитаем строку повторно.
        if (!Number.isInteger(sizes?.minHeight) || sizes.minHeight <= 1 || compactSizes.has(sizes)) return sizes;
        const rows = Math.min(sizes.minHeight, limit ?? sizes.minHeight);
        const adjusted = { ...sizes, minHeight: rows - 1 };
        compactSizes.add(adjusted);
        return adjusted;
    }

    function pauseWidgetRendering(page) {
        // Откладываем отрисовку дашборда и его содержимого. Загрузка данных
        // и обработчики Pulse продолжают работать.
        const paused = new Set();
        function pause(instance) {
            const { effect } = instance;
            if (instance.isDeactivated || instance.scope?._isPaused) return true;
            if (effect?.pause && effect.resume && !paused.has(instance)) {
                effect.pause();
                paused.add(instance);
            }
        }
        pause(page.$);
        visit(page.$.subTree, pause);
        return () => {
            for (const instance of paused) {
                if (!instance.isUnmounted) instance.effect.resume();
            }
        };
    }

    // При перемещении вправо и вниз Pulse совмещает дальние края виджетов.
    function swapPosition(from, to) {
        const { w, h } = from.sizes;
        let { x, y } = to.offsets;
        if (x > from.offsets.x) x += to.sizes.w - w;
        if (y > from.offsets.y) y += to.sizes.h - h;
        if (x < 0 || x + w > 12) x = 0;
        return { x, y };
    }

    function previewLayout(cells, source, target, column) {
        // До отпускания мыши Pulse уплотняет только копию раскладки.
        const layout = cells.map(({ sizes, offsets }) => ({ sizes, offsets: { ...offsets } }));
        const moving = layout[source.index];
        if (target) {
            moving.offsets = swapPosition(source, target);
            layout[target.index].offsets = swapPosition(target, source);
        } else {
            // В пустой колонке сначала размещаем остальных, затем ищем свободную строку.
            moving.offsets = { x: column, y: Infinity };
        }
        source.widget.dashboard.widgetsToUp.call({ widgets: layout });
        return layout;
    }

    function settleCards(cells, source) {
        const positions = cells.map(cell => cell.item.getBoundingClientRect());
        cells.forEach((cell, index) => {
            const { card, before } = cell;
            const to = positions[index];
            const x = before.left - to.left;
            const y = before.top - to.top;
            motions.get(card)?.cancel();
            if (Math.abs(x) < 1 && Math.abs(y) < 1) return;
            const zIndex = cell === source ? 2 : 1;
            motions.set(card, card.animate([
                { transform: `translate(${x}px, ${y}px)`, zIndex },
                { transform: 'translate(0, 0)', zIndex },
            ], moveTiming));
        });
    }

    function startDrag(view, page, event, pointerId) {
        const grid = view.$el.parentElement;
        if (grid.hasAttribute('data-trick-moving')) return;
        const origin = grid.getBoundingClientRect();
        const cells = view.widget.dashboard.widgets.filter(w => w.el?.isConnected).map((widget, index) => ({
            widget, index,
            sizes: { ...widget.sizes },
            offsets: { ...widget.offsets },
            item: widget.el,
            card: widget.el.querySelector('.stack-dashboard-widget'),
            rect: widget.el.getBoundingClientRect(),
            transform: widget.el.style.transform,
        }));
        const source = cells.find(cell => cell.item === view.$el);
        if (!source || cells.some(cell => !cell.card)) return;
        const visible = source.card.getBoundingClientRect();
        const stepX = view.getColWidthWithGap(2) - view.getColWidthWithGap(1);
        const stepY = view.getRowHeightWithGap(2) - view.getRowHeightWithGap(1);
        const startColumn = source.offsets.x;
        let column = startColumn;
        let target;
        let layout = cells;
        let pointer = event;
        let frame = 0;
        let scrollX = 0, scrollY = 0;

        // Карточки остаются в своих ячейках. Перемещаем только их видимое
        // представление, без записи в dragging, boxX и widgetToSwap.
        event.preventDefault();
        // При сдвиге таблицы её заголовки могут попасть под мышь. Смена :hover
        // заставляет Chrome пересчитать стили всех строк. Держим мышь на ручке.
        const handle = event.currentTarget;
        if (pointerId !== undefined) handle.setPointerCapture(pointerId);
        const ghost = document.createElement('div');
        ghost.className = 'stack-dashboard__ghost';
        ghost.setAttribute('aria-hidden', 'true');
        ghost.style.gridColumn = `${startColumn + 1} / span ${source.sizes.w}`;
        ghost.style.gridRow = `${source.offsets.y + 1} / span ${source.sizes.h}`;
        const resume = pauseWidgetRendering(page);
        grid.setAttribute('data-trick-moving', '');
        source.item.setAttribute('data-trick-drag', '');
        grid.append(ghost);
        motions.get(source.card)?.cancel();

        function translate(el, x, y) {
            el.style.transform = `translate3d(${x}px, ${y}px, 0)`;
        }

        function place() {
            frame = 0;
            const dx = pointer.clientX - event.clientX + scrollX;
            const dy = pointer.clientY - event.clientY + scrollY;
            translate(source.item, visible.left - source.rect.left + dx, visible.top - source.rect.top + dy);

            const x = pointer.clientX + scrollX;
            const y = pointer.clientY + scrollY;
            const nextTarget = cells.find(cell => cell !== source &&
                x >= cell.rect.left && x < cell.rect.right && y >= cell.rect.top && y < cell.rect.bottom);
            let next = startColumn;
            if (!nextTarget) {
                next = Math.max(0, Math.min(12 - source.sizes.w, startColumn + Math.round(dx / stepX)));
                const shift = (next - startColumn) * stepX;
                // Край карточки может пересечь границу раньше курсора.
                if (shift && cells.some(({ rect }) =>
                    rect !== source.rect && rect.bottom > source.rect.top && rect.top < source.rect.bottom
                    && y < Math.max(source.rect.bottom, rect.bottom)
                    && source.rect.left + shift < rect.right && source.rect.right + shift > rect.left
                )) next = startColumn;
            }
            if (nextTarget === target && next === column) return;
            target?.item.removeAttribute('data-trick-swap');
            target = nextTarget;
            target?.item.setAttribute('data-trick-swap', '');
            column = next;
            layout = target || column !== startColumn ? previewLayout(cells, source, target, column) : cells;
            for (const cell of cells) {
                const { offsets } = layout[cell.index];
                translate(cell === source ? ghost : cell.item,
                    (offsets.x - cell.offsets.x) * stepX, (offsets.y - cell.offsets.y) * stepY);
            }
        }

        function move(e) {
            // Кнопку могли отпустить за пределами окна.
            if (!(e.buttons & 1)) {
                finish(e);
                return;
            }
            pointer = e;
            if (!frame) frame = requestAnimationFrame(place);
        }

        function align(e) {
            if (!e.target.contains(grid)) return;
            const rect = grid.getBoundingClientRect();
            scrollX = origin.left - rect.left;
            scrollY = origin.top - rect.top;
            if (!frame) frame = requestAnimationFrame(place);
        }

        function finish(e) {
            if (e.type === 'keydown' && e.key !== 'Escape') return;
            if (e.type === 'mouseup' && e.button !== 0) return;
            if (e.type === 'pointercancel' && e.pointerId !== pointerId) return;
            document.removeEventListener('mousemove', move);
            document.removeEventListener('mouseup', finish, true);
            document.removeEventListener('pointercancel', finish, true);
            document.removeEventListener('keydown', finish, true);
            document.removeEventListener('visibilitychange', finish);
            document.removeEventListener('scroll', align, true);
            window.removeEventListener('blur', finish);
            window.removeEventListener('resize', finish);
            if (frame) cancelAnimationFrame(frame);
            const drop = e.type === 'mouseup' && cells.every(cell => cell.item.isConnected)
                && (e.clientX !== event.clientX || e.clientY !== event.clientY || scrollX || scrollY);
            try {
                if (drop && (frame || e.clientX !== pointer.clientX || e.clientY !== pointer.clientY)) {
                    pointer = e;
                    place();
                }
                if (!reducedMotion.matches) {
                    for (const cell of cells) cell.before = cell.card.getBoundingClientRect();
                }
                if (drop && layout !== cells) {
                    if (target) target.widget.offsets = swapPosition(target, source);
                    const { x, y } = target ? swapPosition(source, target) : layout[source.index].offsets;
                    view.$emit('move', { offsetX: x, offsetY: y });
                }
            } finally {
                if (pointerId !== undefined && handle.hasPointerCapture(pointerId)) {
                    handle.releasePointerCapture(pointerId);
                }
                ghost.remove();
                grid.removeAttribute('data-trick-moving');
                source.item.removeAttribute('data-trick-drag');
                target?.item.removeAttribute('data-trick-swap');
                for (const cell of cells) {
                    motions.get(cell.card)?.cancel();
                    cell.item.style.transform = cell.transform;
                }
                resume();
            }
            if (source.before && grid.isConnected) {
                view.$nextTick(() => settleCards(cells, source));
            }
        }

        document.addEventListener('mousemove', move);
        document.addEventListener('mouseup', finish, true);
        document.addEventListener('pointercancel', finish, true);
        document.addEventListener('keydown', finish, true);
        document.addEventListener('visibilitychange', finish);
        document.addEventListener('scroll', align, true);
        window.addEventListener('blur', finish);
        window.addEventListener('resize', finish);
        place();
    }

    function enableInstantDrag(view, page) {
        const handle = view.$el.querySelector('.stack-dashboard-widget__drag')?.parentElement;
        if (!handle) return;
        // У штатного mousedown в Pulse нет pointerId. Берём его из предшествующего pointerdown.
        let mouseId;
        handle.addEventListener('pointerdown', event => {
            mouseId = event.isTrusted && event.pointerType === 'mouse' ? event.pointerId : undefined;
        }, true);
        handle.addEventListener('mousedown', event => {
            event.stopImmediatePropagation();
            const pointerId = mouseId;
            mouseId = undefined;
            if (event.button === 0 && !view.isMoving) startDrag(view, page, event, pointerId);
        }, true);
    }

    function enableResizeMotion(page) {
        const pending = new Map();
        function animateNeighbors() {
            const cells = Array.from(pending.values()).filter(cell => cell.item.isConnected);
            pending.clear();
            settleCards(cells);
        }

        // Pulse может пересчитать сетку дважды за один кадр при изменении обеих осей.
        for (const name of ['onResizeMove', 'onResize']) {
            const resize = page[name];
            page[name] = (source, size) => {
                if (reducedMotion.matches || (!source.instance?.resizing && !source.tempSizes)) {
                    return resize(source, size);
                }
                const neighbors = page.dashboard.widgets
                    .filter(widget => widget !== source && widget.el?.isConnected)
                    .map(widget => ({ widget, ...widget.offsets }));
                const result = resize(source, size);
                // Координаты в модели уже новые, а Vue ещё не обновил сетку.
                // Если карточка в движении, продолжаем с её видимой позиции.
                for (const { widget, x, y } of neighbors) {
                    const item = widget.el;
                    if (pending.has(item) || (widget.offsets.x === x && widget.offsets.y === y)) continue;
                    const card = item.querySelector('.stack-dashboard-widget');
                    if (!card) continue;
                    if (!pending.size) page.$nextTick(animateNeighbors);
                    pending.set(item, { item, card, before: card.getBoundingClientRect() });
                }
                return result;
            };
        }
    }

    function anchorResize(view) {
        let snap;
        view.$watch('resizing', active => {
            snap?.cancel();
            if (active || reducedMotion.matches) return;

            // Пока Vue не вернул виджет в сетку, его размер совпадает с положением
            // уголка. Даже при прежнем числе ячеек до границы может оставаться зазор.
            const item = view.$el;
            const from = item.getBoundingClientRect();
            view.$nextTick(() => {
                if (!item.isConnected || view.resizing) return;
                const to = item.getBoundingClientRect();
                if (Math.abs(from.width - to.width) < 1 && Math.abs(from.height - to.height) < 1) return;
                snap = item.animate([
                    { width: `${from.width}px`, height: `${from.height}px`, zIndex: 2 },
                    { width: `${to.width}px`, height: `${to.height}px`, zIndex: 2 },
                ], moveTiming);
            });
        });

        const onResize = view.onResize;
        let offsetX, offsetY;
        view.onResize = event => {
            const last = view.mouseEventStart;
            if (!last) return;
            if (!view.resizing || offsetX === undefined) {
                offsetX = view.boxX + view.boxWidth - last.clientX;
                offsetY = view.boxY + view.boxHeight - last.clientY;
            }
            if (!view.resizing) {
                // Pulse сам определяет, пройден ли порог начала изменения размера.
                onResize(event);
                if (!view.resizing) return;
            }

            // При прокрутке Pulse вызывает onResize без события и смещает рамку.
            // Ограничиваем только размер, сохраняя привязку уголка к мыши.
            const pointer = event ?? last;
            view.correctResizingPosition();
            const width = pointer.clientX + offsetX - view.boxX;
            const height = pointer.clientY + offsetY - view.boxY;
            const minWidth = view.getColWidthWithGap(view.minCols);
            const minHeight = view.getRowHeightWithGap(view.size.minHeight);
            view.boxWidth = Math.max(minWidth, Math.min(width, view.widthToRight));
            view.boxHeight = Math.max(minHeight, Math.min(height, view.heightToBottom ?? Infinity));
            if (event) view.mouseEventStart = event;
        };
    }

    function enableIssueColumns(view, page) {
        const root = view.$el;
        root.setAttribute('data-trick-issues', '');

        function connectTable(table) {
            const { props, proxy, provides } = table;
            if (table.type.name !== 'StackTable') return false;
            if (connected.has(table)) return true;
            if (!['МояСтраница.МоиЗадачи', 'МояСтраница.Задачи'].includes(props.dataModel)) return true;
            connected.add(table);

            // Pulse задаёт эти три ограничения заново при смене размеров и вкладки.
            const skippedCache = props.noMenu;
            proxy.$watch(() => [props.noMenu, props.noHeaders, props.pickHeaders], () => {
                props.noMenu = false;
                props.noHeaders = false;
                if (props.pickHeaders?.length) props.pickHeaders = [];
            }, { immediate: true, flush: 'sync' });

            // При старте с noMenu таблица пропускает чтение сохранённого порядка.
            // Восстанавливаем его один раз, без записи в хранилище Pulse.
            if (skippedCache && typeof props.headers === 'string') {
                const tag = props.cacheTag ?? props.dataModel + props.headers.replaceAll(',', '_');
                const saved = page.getDataFromPermanentStorage(`${tag}_headers_order`);
                if (Array.isArray(saved)) provides.__updateHeadersState?.(saved.slice(), false);
            }
            return true;
        }

        // Вкладки, включая «Отслеживаемые», создают таблицы по мере открытия.
        watchElements(root, '.stacktable', () => visit(view.$.subTree, connectTable));
    }

    function connectWidget(widget, page) {
        const { key } = widget.widget;
        const view = widget.instance;
        if (!view || connected.has(view)) return;
        connected.add(view);
        enableInstantDrag(view, page);
        anchorResize(view);
        if (key === 'issues') enableIssueColumns(view, page);

        // Рамка при перетаскивании опирается на собственный prop шаблона.
        // Календарь пересоздаёт его при смене режима и прямо во время resize.
        view.$watch('sizes', sizes => {
            const adjusted = lowerMinimum(key, sizes);
            if (adjusted !== sizes) view.$.props.sizes = adjusted;
        }, { immediate: true, flush: 'sync' });

        if (key === 'calendar' || key === 'calendarWithSchedule') {
            // Pulse дополняет сетку до 42 дней. Последнее воскресенье всегда
            // в следующем месяце. С 7-го числа в нём уже вся шестая неделя.
            view.$watch(() => view.$parent?.dateEnd, end => {
                const day = end && new Date(end).getDate();
                view.$el.toggleAttribute('data-trick-five-weeks', day >= 7);
            }, { immediate: true });
        }

        if (key === 'dashboardSchedule') {
            // При пересчёте числа видимых дней Pulse вызывает resize(w, 7)
            // даже для уже уменьшенного виджета. У ручного resize есть tempSizes.
            const resize = widget.resize;
            widget.resize = function (width, height, options) {
                if (!this.tempSizes && width === this.sizes.w && height === 7 && this.sizes.h < height) return;
                return resize.call(this, width, height, options);
            };
        }
    }

    function restoreHeight(size, saved, original, adjusted) {
        if (!size || !Number.isInteger(saved?.h) || size.h !== original?.minHeight) return false;
        if (saved.h >= size.h || saved.h < adjusted.minHeight) return false;
        size.h = saved.h;
        return true;
    }

    function connectDashboard(page) {
        if (connected.has(page)) return;
        connected.add(page);
        enableResizeMotion(page);

        // До монтирования календаря Pulse проверяет оба режима по вертикальной
        // раскладке. Разрешаем высоту широкого, затем openSettings уточнит режим.
        const calendarRows = page.widgetsCollection.find(item => item.key === 'calendar')?.sizes?.minHeight;
        function initialSizes({ key, sizes }) {
            return lowerMinimum(key, sizes, key === 'calendarWithSchedule' ? calendarRows : undefined);
        }

        const addWidget = page._addWidget;
        page._addWidget = (definition, position) => {
            return addWidget({ ...definition, sizes: initialSizes(definition) }, position);
        };

        const onMounted = page.onMounted;
        page.onMounted = (widget, event) => {
            onMounted(widget, event);
            connectWidget(widget, page);
        };

        // Календарь повторно передаёт ограничения после каждого изменения размера.
        const openSettings = page.openSettings;
        page.openSettings = (widget, settings) => {
            if (settings?.sizes) {
                const sizes = lowerMinimum(widget.widget.key, settings.sizes);
                settings = { ...settings, sizes };
            }
            return openSettings(widget, settings);
        };

        // Скрипт может загрузиться после первого рендера. Восстанавливаем только
        // высоту, которую Pulse уже успел увеличить до прежнего минимума.
        const cache = page.cacheData;
        const saved = Array.isArray(cache) ? cache : cache?.widgets;
        const breakpoint = page.dashboard.breakpoint;
        let restored = false;
        for (const widget of page.dashboard.widgets) {
            const { key, sizes } = widget.widget;
            const adjusted = lowerMinimum(key, sizes);
            widget.widget.sizes = adjusted;
            connectWidget(widget, page);
            const entry = saved?.find?.(item => item.key === key);
            if (!entry) continue;
            // Pulse проверяет обычный размер даже при запуске в узком окне.
            if (breakpoint) {
                const base = page.widgetsCollection.find(item => item.key === key);
                if (base) restoreHeight(widget._sizes, entry, base.sizes, initialSizes(base));
            }
            const active = breakpoint ? widget.adaptive : widget.sizes;
            const savedSize = breakpoint ? entry.adaptive?.[breakpoint] : entry;
            if (restoreHeight(active, savedSize, sizes, adjusted)) restored = true;
        }
        if (restored) page.widgetsToUp();
    }

    function visit(vnode, connect) {
        if (vnode?.suspense) return visit(vnode.suspense.activeBranch, connect);
        if (vnode?.component) {
            const { component } = vnode;
            if (!connect(component)) visit(component.subTree, connect);
        } else if (Array.isArray(vnode?.children)) {
            vnode.children.forEach(child => visit(child, connect));
        }
    }

    function scan() {
        visit(document.querySelector('#app[data-v-app]')?._vnode, component => {
            if (component.props.cacheId?.startsWith?.('my-page-') && component.props.widgetsCollection
                && component.proxy?.$el?.matches?.(selector)) {
                connectDashboard(component.proxy);
                return true;
            }
        });
    }

    function watchElements(root, query, callback) {
        const observer = new MutationObserver(records => {
            for (const { addedNodes } of records) {
                for (const node of addedNodes) {
                    if (node.nodeType === Node.ELEMENT_NODE && (node.matches(query) || node.querySelector(query))) {
                        callback();
                        return;
                    }
                }
            }
        });
        observer.observe(root, { childList: true, subtree: true });
        if (root.querySelector(query)) callback();
    }

    watchElements(document.body, selector, scan);
})();
