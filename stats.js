// MD·music — Name sign-in defaults to disclosed statistics; preferences are retained.
(async () => {
    "use strict";
    const ENDPOINT = "https://script.google.com/macros/s/AKfycbyG08oCB3VfNL30jTh7YMvG0GRvzhzv2NXF95-uRSbYOwHBF3361bIjfvO2LCrL7vPT_A/exec";
    const telegramLaunch = !!window.MaDenTelegramBridge;
    const bridge = telegramLaunch ? await window.MaDenTelegramBridge : null;
    // Unverified Telegram data is only a local display-name hint, never authentication.
    const user = bridge?.initData ? bridge.initDataUnsafe?.user : null;
    const telegramName = typeof user?.first_name === "string" ? user.first_name.trim().slice(0,48) : "";
    const account = Number.isSafeInteger(user?.id) && user.id > 0 ? String(user.id) : "";
    // Separate local profiles by Telegram account, never transmit the Telegram ID.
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
        if(!profile?.share || !profile.id || navigator.onLine === false) return false;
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
                body:JSON.stringify({event,id:profile.id,name:profile.name,song})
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
        byId("listenerEntryNotice").hidden = !!profile;
        if(telegramLaunch) byId("listenerEntryNotice").textContent =
            "Статистика выключена по умолчанию. Включить её можно в разделе «О MD·music».";
        input.value = profile?.name || "";
        close.hidden = !profile;
        byId("listenerTitle").textContent = profile ? "Профиль слушателя" : "MD·music";
        byId("listenerSubmit").textContent = profile ? "Сохранить" : "Войти";
        input.setCustomValidity("");
        if(!dialog.open) dialog.showModal();
    }
    function saveProfile(name, share){
        let id = profile?.id || "";
        if(share && !/^[a-zA-Z0-9-]{16,80}$/.test(id)){
            try { id = makeId(); } catch { id = ""; }
        }
        profile = {name, share:share && !!id, id};
        try { localStorage.setItem(KEY, JSON.stringify(profile)); } catch {}
        updateStatus();
    }
    profile = readProfile();
    if(telegramLaunch){
        byId("listenerDataInfo").textContent =
            "Статистика для нового профиля Telegram выключена по умолчанию. Если включить её, имя, случайный ID устройства, посещения и прослушивания будут передаваться владельцу MD·music в Google Таблицу. Telegram ID не передаётся. Отключение не удаляет прежние записи.";
        if(!profile && account && telegramName) saveProfile(telegramName, false);
        if(bridge){
            try { bridge.ready(); bridge.expand(); } catch {}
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
        const share = profile ? profile.share : !telegramLaunch;
        saveProfile(name, share);
        dialog.close();
        window.dispatchEvent(new Event("maden:listener-ready"));
        if(profile.share) active();
    });
    input.addEventListener("input", () => input.setCustomValidity(""));
    dialog.addEventListener("cancel", e => { if(!profile) e.preventDefault(); });
    close.addEventListener("click", () => { if(profile) dialog.close(); });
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
    if(profile){
        visit();
        window.dispatchEvent(new Event("maden:listener-ready"));
    }else openProfile();
})();
