// MaDenMusic — listener name stays local unless the listener opts in to statistics.
(() => {
    "use strict";
    const ENDPOINT = "https://script.google.com/macros/s/AKfycbyG08oCB3VfNL30jTh7YMvG0GRvzhzv2NXF95-uRSbYOwHBF3361bIjfvO2LCrL7vPT_A/exec";
    const KEY = "madenmusic_listener_v1";
    const byId = id => document.getElementById(id);
    const dialog = byId("listenerDialog");
    const form = byId("listenerForm");
    const input = byId("listenerName");
    const consent = byId("listenerConsent");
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
            ? profile.name + (profile.share ? " · Статистика включена" : " · Статистика выключена")
            : "Имя не указано.";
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
        input.value = profile?.name || "";
        consent.checked = profile?.share === true;
        close.hidden = !profile;
        byId("listenerTitle").textContent = profile ? "Профиль слушателя" : "Добро пожаловать в MaDenMusic";
        byId("listenerSubmit").textContent = profile ? "Сохранить" : "Войти";
        input.setCustomValidity("");
        if(!dialog.open) dialog.showModal();
    }
    profile = readProfile();
    updateStatus();
    form.addEventListener("submit", e => {
        e.preventDefault();
        const name = input.value.trim().slice(0,48);
        if(!name){
            input.setCustomValidity("Укажи имя или псевдоним.");
            input.reportValidity();
            return;
        }
        let id = profile?.id || "";
        if(consent.checked && !/^[a-zA-Z0-9-]{16,80}$/.test(id)){
            try { id = makeId(); } catch { id = ""; }
        }
        profile = {name, share:consent.checked && !!id, id};
        try { localStorage.setItem(KEY, JSON.stringify(profile)); } catch {}
        updateStatus();
        dialog.close();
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
    if(profile) visit();
    else openProfile();
})();
