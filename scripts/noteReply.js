// В NotesTab Pulse передаёт can-reply=false и больше не обрабатывает click:reply.
// У самой карточки UserActivityNote остались кнопка, подсказка и показ связанного примечания.
(() => {
    const ACTIVITY = '.user-activity--hover-overlay';
    const connected = new WeakSet();
    const editors = new WeakMap();

    function getStackApi(tab) {
        const { provides } = tab.$.appContext;
        const key = Object.getOwnPropertySymbols(provides).find(symbol => symbol.description === 'StackAppContext');
        return provides[key].runtime.stackApi.get();
    }

    // Тот же запрос, что у NotesTab.addNewNote, с дополнительным полем связи.
    // Не перехватываем общие запросы: в Pulse одновременно могут быть открыты две задачи.
    async function saveReply(tab, noteId, text, clearDraft) {
        const { issueId } = tab;
        tab.fetchingSaveNote = true;
        try {
            const request = getStackApi(tab).createTaskRequest();
            request.clear();
            const index = request.updateRecord('Заметки', {
                заметка: text,
                приватный: tab.приватный,
                'заметки-ответ': noteId,
            }, 'вставить', { владелец: issueId });
            await request.run();
            if (!request.getTaskResult(index)?.номерЗаписи) {
                throw new Error('Примечание не создано');
            }
        } catch (error) {
            console.error('[Trick Plus] Не удалось сохранить ответ', error);
            tab.toast('Не удалось сохранить ответ', { color: 'error' });
            return;
        } finally {
            tab.fetchingSaveNote = false;
        }

        clearDraft?.();
        if (tab.$.isUnmounted || tab.issueId !== issueId) return;
        tab.closeEditor();
        try {
            await tab.getNotes();
        } catch (error) {
            console.error('[Trick Plus] Не удалось обновить примечания', error);
            tab.toast('Ответ сохранён. Обновите страницу, чтобы его увидеть', { color: 'info' });
        }
    }

    // Разметка прежнего слота #header в NotesTab.vue после рендера Vuetify.
    function createReplyHeader(tab) {
        const banner = document.createElement('div');
        banner.className = 'trick-plus-reply row no-gutters px-4 pt-1 pb-4 base-4 rounded mb-n2';
        banner.style.overflowWrap = 'anywhere';
        banner.innerHTML = `
            <div class="col col-auto mr-3 mt-1">
                <span class="notranslate v-icon theme--light" aria-hidden="true">
                    <svg class="v-icon__svg" viewBox="0 0 24 24">
                        <path d="M20 13.5V20H18V13.5C18 11 16 9 13.5 9H7.83L10.91 12.09L9.5 13.5L4 8L9.5 2.5L10.92 3.91L7.83 7H13.5C17.09 7 20 9.91 20 13.5Z"/>
                    </svg>
                </span>
            </div>
            <div class="col mt-1" aria-live="polite">
                <span class="text-subtitle-2 font-weight-regular pr-1">Ответить</span><span class="text-subtitle-2 trick-plus-reply__author"></span>
                <div class="text-label ty-secondary--text mt-1 trick-plus-reply__preview"></div>
            </div>
            <div class="col col-auto" align="right">
                <button type="button" class="v-size--default theme--light v-btn v-btn--icon v-btn--round base-8--text"
                        aria-label="Отменить ответ" title="Отменить ответ">
                    <span class="v-btn__content">
                        <span class="notranslate v-icon theme--light" aria-hidden="true">
                            <svg class="v-icon__svg" viewBox="0 0 24 24">
                                <path d="M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12Z"/>
                            </svg>
                        </span>
                    </span>
                </button>
            </div>`;
        banner.querySelector('button').addEventListener('click', () => tab.closeEditor());
        return banner;
    }

    function connectEditor(tab) {
        const addNewNote = tab.addNewNote;
        let noteId = null;
        const banner = createReplyHeader(tab);
        const author = banner.querySelector('.trick-plus-reply__author');
        const preview = banner.querySelector('.trick-plus-reply__preview');

        function reset() {
            noteId = null;
            banner.remove();
        }

        tab.$watch('editorOpened', reset, { flush: 'sync' });
        tab.$watch('issueId', reset, { flush: 'sync' });
        tab.addNewNote = (...args) => noteId === null
            ? addNewNote(...args)
            : saveReply(tab, noteId, ...args);

        // При открытом черновике Vue уже сохранил обработчик внутри слота колонки.
        if (tab.editorOpened) tab.$refs.editor?.$forceUpdate?.();

        return async (note) => {
            if (tab.fetchingSaveNote) return;
            if (!tab.editorOpened) tab.openEditor();
            if (note.приватный) tab.приватный = 1;
            noteId = note.$номерЗаписи;
            author.textContent = note.фио || `Примечание №${noteId}`;
            preview.textContent = tab.cutString(note.заметка ?? '');
            await tab.$nextTick();
            const editor = tab.$refs.editor?.$el ?? tab.$refs.editor;
            if (!editor || noteId === null) return;
            const headerHost = editor.querySelector(':scope > .d-flex.flex-column') ?? editor;
            headerHost.prepend(banner);
            editor.scrollIntoView({ block: 'center' });
            // EasyMDE оставляет скрытый textarea перед настоящим полем ввода.
            const inputs = editor.querySelectorAll('[contenteditable="true"], textarea');
            [...inputs].find(input => input.getClientRects().length)?.focus({ preventScroll: true });
        };
    }

    function connectNote(instance) {
        // Владелец слота — NotesTab, а непосредственный родитель может быть списком Vuetify.
        const owner = instance.vnode.ctx;
        const { note, noReply } = instance.props;
        if (owner?.type.name !== 'NotesTab' || noReply || note?.тип !== 0 || !note.$номерЗаписи
            || instance.vnode.props?.['onClick:reply'] || connected.has(instance)) return;

        const tab = owner.proxy;
        const emit = instance.emit;
        instance.emit = (event, ...args) => {
            if (event !== 'click:reply') return emit(event, ...args);
            if (!editors.has(tab)) editors.set(tab, connectEditor(tab));
            return editors.get(tab)(instance.props.note);
        };
        connected.add(instance);

        // Pulse может заново передать false той же карточке при обновлении списка.
        // Vue сам снимает наблюдение при удалении компонента.
        instance.proxy.$watch('canReply', (enabled) => {
            if (!enabled) instance.props.canReply = true;
        }, { immediate: true, flush: 'sync' });
    }

    function visit(vnode) {
        if (vnode?.suspense) {
            visit(vnode.suspense.activeBranch);
        } else if (vnode?.component) {
            const instance = vnode.component;
            if (instance.type.name === 'UserActivityNote') {
                connectNote(instance);
                return;
            }
            visit(instance.subTree);
        } else if (Array.isArray(vnode?.children)) {
            vnode.children.forEach(visit);
        }
    }

    // Проверяем уже открытые задачи и новые карточки после навигации или фильтрации.
    function scan() {
        visit(document.querySelector('#app[data-v-app]')?._vnode);
    }

    const observer = new MutationObserver((records) => {
        for (const { addedNodes } of records) {
            for (const node of addedNodes) {
                if (node.nodeType === Node.ELEMENT_NODE && (node.matches(ACTIVITY) || node.querySelector(ACTIVITY))) {
                    scan();
                    return;
                }
            }
        }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    scan();
})();
