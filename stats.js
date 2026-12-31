// MD·music — Name sign-in defaults to disclosed statistics; preferences are retained.
(async () => {
    "use strict";
    const ENDPOINT = "https://script.google.com/macros/s/AKfycbyG08oCB3VfNL30jTh7YMvG0GRvzhzv2NXF95-uRSbYOwHBF3361bIjfvO2LCrL7vPT_A/exec";
    const telegramLaunch = !!window.MaDenTelegramBridge;
    const bridge = telegramLaunch ? await window.MaDenTelegramBridge : null;
    // Unverified Telegram data is used only for listener analytics/display, never authentication.
    const user = bridge?.initData ? bridge.initDataUnsafe?.user : null;
    const telegramName = typeof user?.first_name === "string" ? user.first_name.trim().slice(0,48) : "";
    const account = Number.isSafeInteger(user?.id) && user.id > 0 ? String(user.id) : "";
    // Separate local profiles by Telegram account; the ID is used for analytics only when enabled.
    const telegramStatsId = account ? "telegram-user-id-" + account : "";
    const KEY = telegramLaunch
        ? "madenmusic_telegram_listener_v1:" + (account || "guest")
        : "madenmusic_listener_v1";
    const byId = id => document.getElementById(id);
    const dialog = byId("listenerDialog");
    const form = byId("listenerForm");
    const input = byId("listenerName");
    const statsToggle = byId("listenerStatsToggle");
    const close = byId("listenerClose");
    const status = byId("listenerStatus");
    const edit = byId("listenerEdit");
    const audio = byId("audio");
    let profile = null;
    let visitSent = false;
    let trackReported = false;
    let pendingTelegramNotice = false;

    function readProfile(){
        try {
            const p = JSON.parse(localStorage.getItem(KEY) || "null");
            if(p && typeof p.name === "string" && p.name.trim()){
                return {name:p.name.trim().slice(0,48), share:p.share === true, id:typeof p.id === "string" ? p.id : ""};
            }
        } catch {}
        return null;
    }
    function makeId(){
        if(typeof crypto.randomUUID === "function") return crypto.randomUUID();
        return Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,"0")).join("");
    }
    function updateStatus(){
        status.textContent = profile
            ? profile.name
            : "Имя не указано.";
        statsToggle.hidden = !profile;
        statsToggle.textContent = profile?.share ? "Отключить статистику" : "Включить статистику";
    }
    function transmit(event, song = ""){
        if(pendingTelegramNotice || !profile?.share || !profile.id || navigator.onLine === false) return false;
        try {
            // Apps Script accepts simple POSTs. No response is exposed to this origin.
            // Do not block playback or retry an ambiguous response (it might have been recorded).
            fetch(ENDPOINT, {
                method:"POST",
                mode:"no-cors",
                credentials:"omit",
                cache:"no-store",
                keepalive:true,
                headers:{"Content-Type":"text/plain;charset=UTF-8"},
                body:JSON.stringify({event,id:profile.id,name:profile.name,song,...(account && profile.id === telegramStatsId ? {telegramId:account} : {})})
            }).catch(() => {});
            return true;
        } catch { return false; }
    }
    function visit(){
        if(!visitSent && transmit("visit")) visitSent = true;
    }
    function active(){
        if(!profile?.share) return;
        if(!visitSent) visit();
        else transmit("active");
    }
    function played(song){
        if(!song?.title || trackReported || !profile?.share) return;
        visit();
        if(transmit("play", String(song.title).slice(0,120))) trackReported = true;
    }
    function openProfile(){
        byId("listenerEntryNotice").hidden = !!profile && !pendingTelegramNotice;
        if(telegramLaunch) byId("listenerEntryNotice").textContent = account
            ? "Статистика включена по умолчанию: имя, Telegram ID, посещения и прослушивания передаются владельцу MD·music. Отключить её можно в разделе «О MD·music»."
            : "Статистика включена по умолчанию. Отключить её можно в разделе «О MD·music».";
        input.value = profile?.name || telegramName || "";
        close.hidden = !profile || pendingTelegramNotice;
        byId("listenerTitle").textContent = pendingTelegramNotice ? "MD·music" : profile ? "Профиль слушателя" : "MD·music";
        byId("listenerSubmit").textContent = pendingTelegramNotice ? "Продолжить" : profile ? "Сохранить" : "Войти";
        input.setCustomValidity("");
        if(!dialog.open) dialog.showModal();
    }
    function saveProfile(name, share){
        let id = telegramStatsId || profile?.id || "";
        if(share && !/^[a-zA-Z0-9-]{16,80}$/.test(id)){
            try { id = makeId(); } catch { id = ""; }
        }
        profile = {name, share:share && !!id, id};
        try { localStorage.setItem(KEY, JSON.stringify(profile)); } catch {}
        updateStatus();
    }
    function setupTelegramScreen(bridge){
        try { bridge.ready(); } catch {}
        try { bridge.expand(); } catch {}
        if(!bridge.initData || typeof bridge.requestFullscreen !== "function" ||
            typeof bridge.exitFullscreen !== "function" || !bridge.isVersionAtLeast?.("8.0")) return;
        const section = byId("telegramScreenSettings");
        const button = byId("telegramFullscreenToggle");
        const message = byId("telegramFullscreenStatus");
        const root = document.documentElement;
        root.dataset.telegramPlatform = String(bridge.platform || "").toLowerCase();
        const preferenceKey = "madenmusic_telegram_fullscreen";
        let wantsFullscreen = true;
        try { wantsFullscreen = localStorage.getItem(preferenceKey) !== "off"; } catch {}
        function syncInsets(){
            // The SDK CSS variables can initially be zero in the iOS webview.
            // Also read the numeric properties directly on every geometry change.
            const safe = bridge.safeAreaInset || {};
            const content = bridge.contentSafeAreaInset || {};
            for(const side of ["top","right","bottom","left"]){
                const n = v => Number.isFinite(Number(v)) ? Math.max(0,Number(v)) : 0;
                root.style.setProperty("--md-tg-"+side, (n(safe[side])+n(content[side]))+"px");
            }
        }
        function sync(){
            const full = bridge.isFullscreen === true;
            root.dataset.telegramFullscreen = String(full);
            syncInsets();
            button.textContent = full ? "Выйти из полноэкранного режима" : "На весь экран";
            button.setAttribute("aria-pressed", String(full));
            try { bridge.setHeaderColor(root.dataset.theme === "mist" ? "#f1edf5" : "#070611"); } catch {}
        }
        function fail(){
            sync();
            message.hidden = false;
            message.textContent = "Полноэкранный режим недоступен. Обычный режим остаётся доступен.";
        }
        function request(full){
            message.hidden = true;
            try {
                if(full && !bridge.isFullscreen) bridge.requestFullscreen();
                else if(!full && bridge.isFullscreen) bridge.exitFullscreen();
            } catch { fail(); }
        }
        section.hidden = false;
        bridge.onEvent?.("fullscreenChanged", () => { message.hidden = true; sync(); });
        bridge.onEvent?.("fullscreenFailed", fail);
        bridge.onEvent?.("safeAreaChanged", syncInsets);
        bridge.onEvent?.("contentSafeAreaChanged", syncInsets);
        bridge.onEvent?.("viewportChanged", syncInsets);
        button.addEventListener("click", () => {
            wantsFullscreen = !bridge.isFullscreen;
            try { localStorage.setItem(preferenceKey, wantsFullscreen ? "on" : "off"); } catch {}
            request(wantsFullscreen);
        });
        if(typeof MutationObserver === "function"){
            new MutationObserver(sync).observe(root,{attributes:true,attributeFilter:["data-theme"]});
        }
        sync();
        if(wantsFullscreen) request(true);
    }

    profile = readProfile();
    if(telegramLaunch){
        byId("listenerDataInfo").textContent = account
            ? "При включённой статистике имя, Telegram ID, посещения и прослушивания передаются владельцу MD·music в Google Таблицу. Отключение не удаляет прежние записи."
            : "При включённой статистике имя, случайный ID устройства, посещения и прослушивания передаются владельцу MD·music в Google Таблицу. Отключение не удаляет прежние записи.";
        pendingTelegramNotice = !profile || (!!account && profile.share && profile.id !== telegramStatsId);
        if(bridge){
            setupTelegramScreen(bridge);
        }
    }
    updateStatus();
    statsToggle.addEventListener("click", () => {
        if(!profile) return;
        saveProfile(profile.name, !profile.share);
        if(profile.share) active();
    });
    form.addEventListener("submit", e => {
        e.preventDefault();
        const name = input.value.trim().slice(0,48);
        if(!name){
            input.setCustomValidity("Укажи имя или псевдоним.");
            input.reportValidity();
            return;
        }
        const share = pendingTelegramNotice || !profile ? true : profile.share;
        pendingTelegramNotice = false;
        saveProfile(name, share);
        dialog.close();
        window.dispatchEvent(new Event("maden:listener-ready"));
        if(profile.share) active();
    });
    input.addEventListener("input", () => input.setCustomValidity(""));
    dialog.addEventListener("cancel", e => { if(!profile || pendingTelegramNotice) e.preventDefault(); });
    close.addEventListener("click", () => { if(profile && !pendingTelegramNotice) dialog.close(); });
    edit.addEventListener("click", () => {
        const about = byId("aboutDialog");
        if(about.open) about.close();
        openProfile();
    });
    window.addEventListener("storage", e => {
        if(e.key === KEY || e.key === null){
            profile = readProfile();
            updateStatus();
        }
    });
    window.addEventListener("online", () => {
        if(document.visibilityState === "visible" || !audio.paused) active();
    });
    document.addEventListener("visibilitychange", () => {
        if(document.visibilityState === "visible") active();
    });
    setInterval(() => {
        if(document.visibilityState === "visible" || !audio.paused) active();
    }, 120000);
    window.MaDenStats = Object.freeze({
        newTrack(){ trackReported = false; },
        played
    });
    if(profile && !pendingTelegramNotice){
        visit();
        window.dispatchEvent(new Event("maden:listener-ready"));
    }else openProfile();
})();
