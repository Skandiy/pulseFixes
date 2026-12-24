(() => {
    const THEME_STORAGE_KEY = 'trickPlus.theme';

    if (document.readyState === 'complete') {
        _();
    } else {
        window.addEventListener('load', _);
    }

    function _ () {
        function registerHeaderButton(definition) {
            if (window.TrickPlusHeaderButtons) {
                window.TrickPlusHeaderButtons.register(definition);
                return;
            }

            window.addEventListener('TrickPlusHeaderButtonsReady', () => {
                window.TrickPlusHeaderButtons?.register(definition);
            }, { once: true });
        }

        function addThemeBtn() {
            const svg = '<svg id="_Слой_1" class="v-icon__svg" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="M12,2C6.48,2,2,6.48,2,12s4.48,10,10,10,10-4.48,10-10S17.52,2,12,2Zm0,16.98c-3.85,0-6.98-3.12-6.98-6.98s3.12-6.98,6.98-6.98,6.98,3.12,6.98,6.98-3.12,6.98-6.98,6.98Z"/><path d="M12,6.04v11.93c3.29,0,5.96-2.67,5.96-5.96s-2.67-5.96-5.96-5.96Z"/></svg>';

            registerHeaderButton({
                id: 'theme',
                title: 'Сменить тему оформления',
                icon: svg,
                placement: 'before-user-menu-previous',
                onClick: themeChange
            });
        }

        function themeChange() {
            if (theme === 'light') {
                theme = 'dark';
                localStorage.setItem(THEME_STORAGE_KEY, theme);
            } else {
                theme = 'light';
                localStorage.setItem(THEME_STORAGE_KEY, theme);
            }
            themeSet()
        }

        function themeSet() {
            if (theme === 'light') {
                document.body.classList.toggle('pulse-fixed-dark-theme', false)
            } else {
                document.body.classList.toggle('pulse-fixed-dark-theme', true)
            }
        }

        let theme = localStorage.getItem(THEME_STORAGE_KEY);

        if (!theme) {
            theme = 'light'
        }

        getPulseSettings()
            .then((settings) => {
                if (!!settings.changeTheme) {
                    addThemeBtn()
                    themeSet()
                }
            })
    }
})()
