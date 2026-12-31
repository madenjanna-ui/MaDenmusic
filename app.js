// MD·music 2.8 — каталог и окно о проекте
"use strict";

const $ = (id) => document.getElementById(id);

const themeButtons = document.querySelectorAll("[data-theme-choice]");
function applyTheme(theme, save = false){
    const selected = theme === "mist" ? "mist" : "midnight";
    document.documentElement.dataset.theme = selected;
    document.querySelector('meta[name="theme-color"]').content = selected === "mist" ? "#f1edf5" : "#070611";
    themeButtons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.themeChoice === selected)));
    if(save){
        try{
            localStorage.setItem("madenmusic_theme", selected);
            $("themeStatus").textContent = `Выбрана тема ${selected === "mist" ? "Mist" : "Midnight"}.`;
        }catch{
            $("themeStatus").textContent = "Тема применена. Браузер не разрешает сохранить выбор.";
        }
    }
}
applyTheme(document.documentElement.dataset.theme);
themeButtons.forEach(button => button.addEventListener("click", () => applyTheme(button.dataset.themeChoice, true)));
window.addEventListener("storage", event => {
    if(event.key === "madenmusic_theme" || event.key === null) applyTheme(event.newValue);
});

// Compact layout is the only layout.
document.documentElement.dataset.layout = "compact";
const compactDock = $("compactDock");
compactDock.hidden = false;
compactDock.append($("miniPlayer"), document.querySelector(".page-tabs"));
try { localStorage.removeItem("madenmusic_layout"); } catch {}

const aboutDialog = $("aboutDialog");
const subscribeLink = $("telegramSubscribe");
subscribeLink?.addEventListener("click", event => {
    const bridge = window.Telegram?.WebApp;
    if(bridge?.initData && typeof bridge.openTelegramLink === "function"){
        try { bridge.openTelegramLink(subscribeLink.href); event.preventDefault(); } catch {}
    }
});
const aboutOpen = $("aboutOpen");
aboutOpen.addEventListener("click", () => {
    if(aboutDialog.open) return;
    aboutDialog.showModal();
    document.body.classList.add("about-is-open");
});
$("aboutClose").addEventListener("click", () => aboutDialog.close());
aboutDialog.addEventListener("close", () => {
    document.body.classList.remove("about-is-open");
    aboutOpen.focus();
});
// Native dialog handles Escape, focus trapping and the inert background.
let aboutPointerOnBackdrop = false;
function isAboutBackdrop(event){
    const rect = aboutDialog.getBoundingClientRect();
    return event.target === aboutDialog && (event.clientX < rect.left ||
        event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom);
}
aboutDialog.addEventListener("pointerdown", (event) => {
    aboutPointerOnBackdrop = isAboutBackdrop(event);
});
aboutDialog.addEventListener("click", (event) => {
    if(aboutPointerOnBackdrop && isAboutBackdrop(event)) aboutDialog.close();
    aboutPointerOnBackdrop = false;
});
// A waiting release is activated only by the update button.
const swURL = new URL("sw.js", document.baseURI);
let swRegistrationPromise;
function registerMaDenWorker(){
    if(!("serviceWorker" in navigator) || !window.isSecureContext) return Promise.resolve(null);
    if(!swRegistrationPromise){
        swRegistrationPromise = navigator.serviceWorker.register(swURL.href, {scope: "./", updateViaCache: "none"})
            .catch(error => { swRegistrationPromise = null; throw error; });
    }
    return swRegistrationPromise;
}
// A unique navigation URL also refreshes Telegram/iOS WebViews without service workers.
function reloadFreshPage(){
    const url = new URL(location.href);
    url.searchParams.set("md_refresh", String(Date.now()));
    location.replace(url.href);
}
function boundedUpdate(promise){
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Update timeout")), 45000);
        promise.then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
    });
}
function waitForWorker(worker, target){
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => finish(new Error("Обновление заняло слишком много времени. Повторите попытку.")), 45000);
        function finish(error){
            clearTimeout(timer);
            worker.removeEventListener("statechange", check);
            error ? reject(error) : resolve();
        }
        function check(){
            if(worker.state === target || (target === "installed" && worker.state === "activated")) finish();
            else if(worker.state === "redundant") finish(new Error("Не удалось загрузить новую версию. Текущая версия сохранена."));
        }
        worker.addEventListener("statechange", check);
        check();
    });
}
// Check for a new shell without activating it or interrupting music.
const UPDATE_CHECK_INTERVAL = 48 * 60 * 60 * 1000;
const UPDATE_RETRY_INTERVAL = 15 * 60 * 1000;
const UPDATE_CHECK_KEY = "madenmusic_last_update_check";
let backgroundUpdate = null;
let lastUpdateAttempt = 0;
let lastSuccessfulCheck = 0;
let pendingUpdateNotice = null;
let noticedUpdate = null;
function updateCheckTime(){
    try { return Math.max(lastSuccessfulCheck, Number(localStorage.getItem(UPDATE_CHECK_KEY)) || 0); }
    catch { return lastSuccessfulCheck; }
}
function rememberUpdateCheck(){
    lastSuccessfulCheck = Date.now();
    try { localStorage.setItem(UPDATE_CHECK_KEY, String(lastSuccessfulCheck)); } catch {}
}
function reportWaitingUpdate(registration){
    if(!registration?.waiting) return;
    pendingUpdateNotice = registration.waiting;
    const button = $("aboutRefresh");
    if(!button.disabled){
        aboutOpen.classList.add("update-available");
        aboutOpen.setAttribute("aria-label", "О MD·music — доступно обновление");
        button.textContent = "↻ Доступно обновление MD·music";
        $("aboutRefreshStatus").textContent = "Новая версия готова. Обновите приложение, когда удобно. Перезапуск остановит воспроизведение; любимые песни сохранены.";
    }
    if(document.visibilityState === "visible" && !$("listenerDialog").open && !button.disabled && noticedUpdate !== pendingUpdateNotice){
        noticedUpdate = pendingUpdateNotice;
        showToast("Доступно обновление MD·music (раздел ⓘ)");
    }
}
let watchedRegistration = null;
function watchUpdate(registration){
    if(!registration || watchedRegistration === registration) return;
    watchedRegistration = registration;
    const observe = worker => {
        if(!worker) return;
        worker.addEventListener("statechange", () => {
            if(worker.state === "installed") reportWaitingUpdate(registration);
        });
    };
    registration.addEventListener("updatefound", () => observe(registration.installing));
    observe(registration.installing);
}
async function checkUpdateInBackground(){
    if(document.visibilityState !== "visible" || navigator.onLine === false || $("aboutRefresh").disabled || backgroundUpdate) return;
    const now = Date.now();
    backgroundUpdate = (async () => {
        const registration = await boundedUpdate(registerMaDenWorker());
        if(!registration) return;
        watchUpdate(registration);
        reportWaitingUpdate(registration);
        if(registration.waiting || now - updateCheckTime() < UPDATE_CHECK_INTERVAL || now - lastUpdateAttempt < UPDATE_RETRY_INTERVAL) return;
        lastUpdateAttempt = now;
        await boundedUpdate(registration.update());
        if(registration.installing) await waitForWorker(registration.installing, "installed");
        rememberUpdateCheck();
        reportWaitingUpdate(registration);
    })();
    try { await backgroundUpdate; } catch { /* Offline or temporary failure: try again later. */ }
    finally { backgroundUpdate = null; }
}
registerMaDenWorker().catch(() => {
    $("aboutRefreshStatus").textContent = "Не удалось подготовить офлайн-запуск. Нажмите «Обновить MD·music», когда появится интернет.";
});
$("aboutRefresh").addEventListener("click", async () => {
    const button = $("aboutRefresh");
    const status = $("aboutRefreshStatus");
    if(!navigator.onLine){
        status.textContent = "Нет подключения к интернету. Текущая офлайн-версия сохранена.";
        return;
    }
    button.disabled = true;
    status.textContent = "Проверяем новую версию…";
    try{
        const registration = await boundedUpdate(registerMaDenWorker());
        if(!registration){
            status.textContent = "Загружаем свежий каталог…";
            reloadFreshPage();
            return;
        }
        if(backgroundUpdate) await backgroundUpdate.catch(() => {});
        await boundedUpdate(registration.update());
        if(registration.installing) await waitForWorker(registration.installing, "installed");
        rememberUpdateCheck();
        const waiting = registration.waiting;
        if(waiting){
            status.textContent = "Новая версия загружена. Обновляем приложение…";
            const activation = waitForWorker(waiting, "activated");
            waiting.postMessage({type: "MADEN_SKIP_WAITING"});
            await activation;
        }
        // The active worker serves its complete versioned shell after reload.
        reloadFreshPage();
    }catch(error){
        // WebViews may expose the service-worker API but reject registration.
        if(!navigator.serviceWorker?.controller){
            status.textContent = "Загружаем свежий каталог…";
            reloadFreshPage();
            return;
        }
        status.textContent = "Не удалось обновить приложение. Текущая версия и любимые песни сохранены. Попробуйте ещё раз при стабильном интернете.";
        console.warn("MD·music update:", error);
    }finally{
        button.disabled = false;
    }
});

const newSongs = $("newSongs");
const newAlbumsSection = $("newAlbumsSection");
const newAlbums = $("newAlbums");
const songList = $("songList");
const albumsHome = $("albumsHome");
const albumsList = $("albumsList");
const albumSongList = $("albumSongList");
const search = $("search");
const sortSongs = $("sortSongs");
const catalogLabel = $("catalogLabel");
const catalogCount = $("catalogCount");

const homePage = $("homePage");
const catalogPage = $("catalogPage");
const albumCatalogPage = $("albumCatalogPage");
const albumPage = $("albumPage");
const pages = [homePage, catalogPage, albumCatalogPage, albumPage];

const songsTab = $("songsTab");
const allSongsTab = $("allSongsTab");
const albumsTab = $("albumsTab");
const favoritesTab = $("favoritesTab");
const tabs = [songsTab, allSongsTab, albumsTab, favoritesTab];

const albumHeroCover = $("albumHeroCover");
const albumTitle = $("albumTitle");
const albumSubtitle = $("albumSubtitle");
const playAlbum = $("playAlbum");
const lumeyaWelcome = $("lumeyaWelcome");
const lumeyaEnter = $("lumeyaEnter");
const lumeyaInside = $("lumeyaInside");

const player = $("player");
const audio = $("audio");
const cover = $("cover");
const playerBg = document.querySelector(".player-bg");
const songTitle = $("songTitle");
const songAlbum = $("songAlbum");
const playBtn = $("play");
const playIcon = $("playIcon");
const prevBtn = $("prev");
const nextBtn = $("next");
const closePlayer = $("closePlayer");
const favoritePlayer = $("favoritePlayer");
const shuffleBtn = $("shuffle");
const repeatBtn = $("repeat");
const repeatBadge = $("repeatBadge");
const progress = $("progress");
const currentTime = $("currentTime");
const duration = $("duration");
const wordsBtn = $("wordsBtn");
const lyricsView = $("lyricsView");
const closeLyrics = $("closeLyrics");
const lyricsViewTitle = $("lyricsViewTitle");
const lyricsViewText = $("lyricsViewText");
const toast = $("toast");

const miniPlayer = $("miniPlayer");
const miniCover = $("miniCover");
const miniTitle = $("miniTitle");
const miniAlbum = $("miniAlbum");
const miniEqualizer = $("miniEqualizer");
const miniPlay = $("miniPlay");
const miniOpen = $("miniOpen");

const FAVORITES_KEY = "madenmusic_favorites";
const SHUFFLE_KEY = "madenmusic_shuffle";
const REPEAT_KEY = "madenmusic_repeat";
const LUMEYA_ALBUM = "Люмейя";

const ALBUM_COVERS = {
    "Моя": "covers/moya.webp",
    "Новый": "covers/novyi.webp",
    "Мой ангел": "covers/My angel.webp",
    "Новая веха": "covers/Novaya veha.webp",
    "Remixes": "covers/Remixes.webp",
    "Люмейя": "covers/album_lumeya.webp"
};

let currentSong = -1;
let currentAlbum = null;
let favoritesOnly = false;
let lumeyaEntered = false;
let toastTimer = null;
let shuffleMode = localStorage.getItem(SHUFFLE_KEY) === "true";
let repeatMode = localStorage.getItem(REPEAT_KEY) || "off";
let currentQueue = [];
let shuffleBag = [];
let shuffleHistory = [];
let shuffleCursor = -1;
let mediaPositionUpdatedAt = 0;
let audioPrefetchTimer = null;
let playbackRequest = 0;

function getFavorites(){
    try{
        const stored = JSON.parse(localStorage.getItem(FAVORITES_KEY));
        return Array.isArray(stored) ? stored : [];
    }catch{
        return [];
    }
}

function saveFavorites(list){
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(list));
}

function isFavorite(id){
    return getFavorites().includes(id);
}

function showToast(message){
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), 1900);
}

function escapeHTML(value){
    return String(value ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#039;");
}

function heartSVG(){
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 8.6c0 5-8.8 10-8.8 10s-8.8-5-8.8-10A4.6 4.6 0 0 1 12 5.7a4.6 4.6 0 0 1 8.8 2.9Z"/></svg>`;
}

function playSVG(){
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>`;
}

function isPlayable(song){
    return Boolean(song && song.available !== false && song.audio);
}

function isWithinNewReleaseWindow(song){
    if(!song?.release) return false;
    const release = new Date(`${song.release}T00:00:00`);
    const days = (new Date() - release) / 86400000;
    return days >= -1 && days <= 14;
}



function songIndex(song){
    return songs.findIndex((item) => item.id === song.id);
}

function playableIndices(list = songs){
    return list.map(songIndex).filter((index) => index >= 0 && isPlayable(songs[index]));
}

function albumNames(){
    const ordered = typeof albumOrder !== "undefined" && Array.isArray(albumOrder) ? albumOrder : [];
    return [...new Set([...ordered, ...songs.map(song => song.album).filter(Boolean)])];
}

// A separate calendar-day window for albums. A new single in an old album
// does not restart the album's release window.
function releaseDay(value){
    if(typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const time = Date.parse(value + "T00:00:00Z");
    return Number.isFinite(time) && new Date(time).toISOString().slice(0,10) === value ? time : null;
}

function localCalendarDay(date = new Date()){
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}

function albumReleaseDay(name){
    const playable = albumSongs(name).filter(isPlayable);
    if(!playable.length) return null;
    const metadata = typeof albumMeta !== "undefined" ? albumMeta[name] : null;
    const explicit = releaseDay(metadata?.release);
    if(explicit !== null) return explicit;
    const dates = playable.map(song => releaseDay(song.release)).filter(day => day !== null);
    return dates.length ? Math.min(...dates) : null;
}

function getNewAlbums(today = new Date()){
    const day = localCalendarDay(today);
    return albumNames().map(name => ({name, release:albumReleaseDay(name)}))
        .filter(album => album.release !== null && day >= album.release && day - album.release < 14 * 86400000)
        .sort((a,b) => b.release - a.release)
        .map(album => album.name);
}

function formatCompositionCount(count){
    const lastTwo = count % 100;
    const lastDigit = count % 10;
    let word = "композиций";
    if(lastTwo < 11 || lastTwo > 14){
        if(lastDigit === 1) word = "композиция";
        else if(lastDigit >= 2 && lastDigit <= 4) word = "композиции";
    }
    return `${count} ${word}`;
}

function albumDetails(name, showCount = true){
    const metadata = typeof albumMeta !== "undefined" ? albumMeta[name] : null;
    return {
        cover: ALBUM_COVERS[name] || metadata?.cover || songs.find((song) => song.album === name)?.cover || "",
        subtitle: [metadata?.subtitle, showCount ? formatCompositionCount(albumSongs(name).length) : ""].filter(Boolean).join(" · ")
    };
}

function albumSongs(name){
    return songs.filter((song) => song.album === name);
}

function toggleFavorite(id){
    const favorites = getFavorites();
    const index = favorites.indexOf(id);

    if(index === -1){
        favorites.push(id);
        showToast("♥ Добавлено в любимые");
    }else{
        favorites.splice(index, 1);
        showToast("♡ Убрано из любимых");
    }

    saveFavorites(favorites);
    updatePlayerFavorite();
    refreshVisibleContent();
}

function createSongCard(song, queue, showAvailability = true, trackNumber = null){
    const index = songIndex(song);
    const card = document.createElement("div");
    const available = isPlayable(song);
    const releaseText = song.release
        ? new Date(`${song.release}T00:00:00`).toLocaleDateString("ru-RU", {day: "numeric", month: "long"})
        : "";

    card.className = `song${available ? "" : " unavailable"}`;
    card.dataset.songIndex = String(index);
    card.classList.toggle("is-current", currentSong === index);
    card.classList.toggle("is-playing", currentSong === index && !audio.paused);
    card.innerHTML = `
        ${trackNumber === null ? "" : `<span class="compact-track-number" aria-hidden="true">${String(trackNumber).padStart(2,"0")}</span>`}
        <img src="${escapeHTML(song.cover)}" alt="Обложка: ${escapeHTML(song.title)}" loading="lazy">
        <div class="info">
            <h2>${escapeHTML(song.title)}${song.album === "Мой выбор — это ты" && song.title === "MJ Style" && isWithinNewReleaseWindow(song) ? '<span class="song-new-badge">Новинка</span>' : ""}</h2>
            ${song.album
                ? `<button class="song-album-link" type="button" data-album="${escapeHTML(song.album)}">${escapeHTML(song.album)}</button>`
                : `<p>${escapeHTML(song.artist || "MaDen")}</p>`}
            ${song.style ? `<div class="song-style">${escapeHTML(song.style)}</div>` : ""}
            ${song.description ? `<div class="song-description">${escapeHTML(song.description)}</div>` : ""}
            ${releaseText ? `<div class="songDate">${escapeHTML(releaseText)}</div>` : ""}
            ${showAvailability && !available ? '<span class="availability">Скоро будет</span>' : ""}
        </div>
        <button class="heartButton ${isFavorite(song.id) ? "active" : ""}" type="button" aria-label="${isFavorite(song.id) ? "Убрать из любимых" : "Добавить в любимые"}">${heartSVG()}</button>
        <div class="playIcon" aria-hidden="true">${currentSong === index && !audio.paused ? "▮▮" : playSVG()}</div>
    `;

    card.addEventListener("click", () => {
        if(!available){
            showToast("🎵 Скоро будет");
            return;
        }

        openSong(index, !audio.paused && !audio.ended, queue);
    });

    card.querySelector(".heartButton").addEventListener("click", (event) => {
        event.stopPropagation();
        toggleFavorite(song.id);
    });

    const albumLink = card.querySelector(".song-album-link");
    if(albumLink){
        albumLink.addEventListener("click", (event) => {
            event.stopPropagation();
            openAlbum(song.album);
        });
    }

    return card;
}

function renderSongs(list, container, queue = playableIndices(list), showAvailability = true){
    container.replaceChildren();

    if(!list.length){
        container.innerHTML = '<div class="emptyState">Пока здесь ничего нет</div>';
        return;
    }

    list.forEach((song, index) => container.appendChild(createSongCard(song, queue, showAvailability, container === albumSongList ? index + 1 : null)));
}

function getNewSongs(){
    const now = new Date();

    return songs
        .filter((song) => {
            if(!song.release) return false;
            const release = new Date(`${song.release}T00:00:00`);
            const days = (now - release) / 86400000;
            return days >= -1 && days <= 14;
        })
        .sort((a, b) => new Date(b.release) - new Date(a.release));
}

// Home playback mirrors the visible latest-first list, followed by older tracks.
function homePlaybackQueue(){
    const latest = getNewSongs().filter(isPlayable);
    const shown = new Set(latest.map(song => song.id));
    const older = songs.filter(song => isPlayable(song) && !shown.has(song.id))
        .sort((a,b) => new Date(b.release || 0) - new Date(a.release || 0));
    return playableIndices([...latest,...older]);
}

let renderedHomeDay = null;
function renderHome(){
    const allPlayable = homePlaybackQueue();
    const featured = getNewAlbums();
    const featuredSet = new Set(featured);
    newAlbumsSection.classList.toggle("hiddenPage", featured.length === 0);
    renderAlbumGrid(newAlbums, featured);
    renderSongs(getNewSongs().filter(isPlayable), newSongs, allPlayable, false);
    renderAlbumGrid(albumsHome, albumNames().filter(name => !featuredSet.has(name)));
    renderedHomeDay = localCalendarDay();
}

function refreshHomeOnNewDay(){
    if(document.visibilityState === "visible" && !homePage.classList.contains("hiddenPage") && renderedHomeDay !== localCalendarDay()){
        renderHome();
    }
}

function getCatalogSongs(){
    let list = [...songs];

    if(favoritesOnly){
        list = list.filter((song) => isFavorite(song.id));
    }

    const query = search.value.trim().toLocaleLowerCase("ru");
    if(query){
        list = list.filter((song) =>
            song.title.toLocaleLowerCase("ru").includes(query) ||
            (song.artist || "MaDen").toLocaleLowerCase("ru").includes(query) ||
            (song.album || "").toLocaleLowerCase("ru").includes(query)
        );
    }

    if(sortSongs.value === "old"){
        list.sort((a, b) => new Date(a.release || 0) - new Date(b.release || 0));
    }else if(sortSongs.value === "name"){
        list.sort((a, b) => a.title.localeCompare(b.title, "ru"));
    }else{
        list.sort((a, b) => new Date(b.release || 0) - new Date(a.release || 0));
    }

    return list;
}

function renderCatalog(){
    const list = getCatalogSongs();
    const queue = playableIndices(list);
    renderSongs(list, songList, queue, true);
    catalogLabel.textContent = favoritesOnly ? "Любимые песни" : "Все песни";
    catalogCount.textContent = `${list.length} ${list.length === 1 ? "песня" : "песен"}`;
}

function createAlbumCard(name, showCount = true){
    const details = albumDetails(name, showCount);
    const button = document.createElement("button");
    button.className = "album-card";
    button.type = "button";
    button.innerHTML = `
        <div class="album-art"><img src="${escapeHTML(details.cover)}" alt="Альбом ${escapeHTML(name)}" loading="lazy"></div>
        <div class="album-name">${escapeHTML(name)}</div>
        ${details.subtitle ? `<div class="album-sub">${escapeHTML(details.subtitle)}</div>` : ""}
    `;
    button.addEventListener("click", () => openAlbum(name));
    return button;
}

function renderAlbumGrid(container, names = albumNames()){
    container.replaceChildren();
    names.forEach((name) => container.appendChild(createAlbumCard(name, container.id !== "relatedAlbums")));
}

// Hash routes work on GitHub Pages and stay intact through the name sign-in.
let listenerReady = false;
function albumHash(name){
    return "#album=" + encodeURIComponent(name);
}
function setRoute(hash){
    if(location.hash === hash) return;
    history.pushState(null, "", location.pathname + location.search + hash);
}
function renderRoute(){
    if(!listenerReady) return;
    const hash = location.hash;
    if(/^#track=\d+$/.test(hash)){
        const index = songs.findIndex(song => String(song.id) === hash.slice(7) && isPlayable(song));
        if(index >= 0){
            showHome(false);
            openSong(index, false);
            return;
        }
        history.replaceState(null, "", location.pathname + location.search);
        showHome(false);
    }else if(hash.startsWith("#album=")){
        try {
            const name = decodeURIComponent(hash.slice(7));
            if(albumNames().includes(name)){
                if(currentAlbum !== name || albumPage.classList.contains("hiddenPage")) openAlbum(name, false);
                return;
            }
        } catch {}
        history.replaceState(null, "", location.pathname + location.search);
        showHome(false);
    }else if(hash === "#albums") openAlbums(false);
    else if(hash === "#songs") openCatalog(false, false);
    else if(hash === "#favorites") openCatalog(true, false);
    else showHome(false);
}
window.addEventListener("popstate", renderRoute);
window.addEventListener("hashchange", renderRoute);
window.addEventListener("maden:listener-ready", () => {
    if(listenerReady) return;
    listenerReady = true;
    const start = window.Telegram?.WebApp?.initDataUnsafe?.start_param;
    if(typeof start === "string" && /^track_\d+$/.test(start) &&
       (!location.hash || /(?:^|[#&])tgWebAppData=/.test(location.hash))){
        history.replaceState(null, "", location.pathname + location.search + "#track=" + start.slice(6));
    }
    renderRoute();
});
function showPage(page){
    pages.forEach((item) => item.classList.toggle("hiddenPage", item !== page));
    const isAlbum = page === albumPage;
    document.body.classList.toggle("album-route", isAlbum);
    if(!isAlbum) document.body.style.removeProperty("--album-cover");
}

function activateTab(tab){
    tabs.forEach((item) => item.classList.toggle("active", item === tab));
}

function showHome(updateURL = true){
    if(updateURL) setRoute("");
    currentAlbum = null;
    favoritesOnly = false;
    search.value = "";
    showPage(homePage);
    activateTab(songsTab);
    renderHome();
}

function openCatalog(showFavorites = false, updateURL = true){
    if(updateURL) setRoute(showFavorites ? "#favorites" : "#songs");
    currentAlbum = null;
    favoritesOnly = showFavorites;
    showPage(catalogPage);
    activateTab(showFavorites ? favoritesTab : allSongsTab);
    renderCatalog();
}

function openAlbums(updateURL = true){
    if(updateURL) setRoute("#albums");
    currentAlbum = null;
    showPage(albumCatalogPage);
    activateTab(albumsTab);
    renderAlbumGrid(albumsList);
}

function openAlbum(name, updateURL = true){
    if(!albumNames().includes(name)) return;
    if(updateURL) setRoute(albumHash(name));
    currentAlbum = name;
    window.scrollTo(0, 0);
    lumeyaEntered = false;

    // Всегда очищаем повторно используемый контейнер до смены раздела.
    // Так список «Все песни» или предыдущего альбома не может остаться в Люмейе.
    albumSongList.replaceChildren();
    albumSongList.classList.add("hiddenPage");

    const details = albumDetails(name);
    albumHeroCover.src = details.cover;
    albumHeroCover.alt = `Обложка альбома ${name}`;
    albumTitle.textContent = name;
    albumSubtitle.textContent = details.subtitle;
    document.body.style.setProperty("--album-cover", "url(" + JSON.stringify(new URL(details.cover, document.baseURI).href) + ")");

    showPage(albumPage);
    activateTab(albumsTab);
    renderAlbumGrid($("relatedAlbums"), albumNames().filter(other => other !== name));

    if(name === LUMEYA_ALBUM){
        lumeyaWelcome.classList.remove("hiddenPage");
        lumeyaInside.classList.add("hiddenPage");
        lumeyaInside.setAttribute("aria-hidden", "true");
        lumeyaEnter.setAttribute("aria-expanded", "false");
        lumeyaEnter.textContent = "Войти в Люмейю →";
    }else{
        lumeyaWelcome.classList.add("hiddenPage");
        albumSongList.classList.remove("hiddenPage");
        const list = albumSongs(name);
        renderSongs(list, albumSongList, playableIndices(list), true);
    }
}

function enterLumeya(){
    if(currentAlbum !== LUMEYA_ALBUM) return;
    lumeyaEntered = true;
    lumeyaInside.classList.remove("hiddenPage");
    lumeyaInside.setAttribute("aria-hidden", "false");
    lumeyaEnter.setAttribute("aria-expanded", "true");
    lumeyaEnter.textContent = "Вы в Люмейе ✦";
    albumSongList.replaceChildren();
    albumSongList.classList.remove("hiddenPage");
    const list = albumSongs(LUMEYA_ALBUM);
    renderSongs(list, albumSongList, playableIndices(list), true);
}

function refreshVisibleContent(){
    if(!homePage.classList.contains("hiddenPage")) renderHome();
    if(!catalogPage.classList.contains("hiddenPage")) renderCatalog();
    if(!albumCatalogPage.classList.contains("hiddenPage")) renderAlbumGrid(albumsList);
    if(!albumPage.classList.contains("hiddenPage") && currentAlbum){
        if(currentAlbum !== LUMEYA_ALBUM || lumeyaEntered){
            const list = albumSongs(currentAlbum);
            renderSongs(list, albumSongList, playableIndices(list), true);
        }
    }
}

function updatePlayerFavorite(){
    const song = songs[currentSong];
    if(!song) return;
    const active = isFavorite(song.id);
    favoritePlayer.innerHTML = heartSVG();
    favoritePlayer.setAttribute("aria-pressed", String(active));
    favoritePlayer.classList.toggle("active", active);
    favoritePlayer.setAttribute("aria-label", active ? "Убрать из любимых" : "Добавить в любимые");
    const miniFavorite = $("miniFavorite");
    miniFavorite.innerHTML = heartSVG();
    miniFavorite.classList.toggle("active", active);
    miniFavorite.setAttribute("aria-label", active ? "Убрать из любимых" : "Добавить в любимые");
    miniFavorite.setAttribute("aria-pressed", String(active));
}

function updatePlayerBackground(song){
    if(!song || !playerBg) return;

    const metadata =
        typeof albumMeta !== "undefined"
            ? albumMeta[song.album]
            : null;

    const albumCover =
        ALBUM_COVERS[song.album] ||
        metadata?.cover ||
        song.cover;

    playerBg.style.backgroundImage = `url("${albumCover}")`;
}

function playbackIconMarkup(isPlaying){
    return isPlaying
        ? '<rect x="6.5" y="5" width="4" height="14" rx="1.35"/><rect x="13.5" y="5" width="4" height="14" rx="1.35"/>'
        : '<path d="M8 5.8a1 1 0 0 1 1.5-.85l10 6.2a1 1 0 0 1 0 1.7l-10 6.2A1 1 0 0 1 8 18.2z"/>';
}
function setPlayIcon(isPlaying){
    playIcon.innerHTML = playbackIconMarkup(isPlaying);
    playBtn.setAttribute("aria-label", isPlaying ? "Пауза" : "Воспроизвести");
}

function setCoverPlaying(isPlaying){
    $("turntable").classList.toggle("is-playing", isPlaying);
}

function setMiniPlaying(isPlaying){
    miniEqualizer.classList.toggle("is-playing", isPlaying);
}

function syncActiveTrackRows(){
    document.querySelectorAll(".song[data-song-index]").forEach(card => {
        const selected = Number(card.dataset.songIndex) === currentSong;
        card.classList.toggle("is-current", selected);
        card.classList.toggle("is-playing", selected && !audio.paused && !audio.ended);
    });
}

function updateMiniPlayer(){
    const song = songs[currentSong];
    document.documentElement.classList.toggle("has-track", !!song);
    syncActiveTrackRows();
    if(!song){
        miniPlayer.classList.add("hidden-mini");
        return;
    }

    miniCover.src = song.cover;
    miniCover.alt = `Обложка: ${song.title}`;
    miniTitle.textContent = song.title;
    miniAlbum.textContent = song.album || song.artist || "MaDen";
    $("miniPlayIcon").innerHTML = playbackIconMarkup(!audio.paused && !audio.ended);
    miniPlay.setAttribute("aria-label", audio.paused ? "Воспроизвести" : "Пауза");
    miniPlayer.classList.remove("hidden-mini");
}

function shuffle(items){
    const result = [...items];
    for(let index = result.length - 1; index > 0; index -= 1){
        const randomIndex = Math.floor(Math.random() * (index + 1));
        [result[index], result[randomIndex]] = [result[randomIndex], result[index]];
    }
    return result;
}

function normalizeQueue(queue){
    const seen = new Set();
    return queue
        .map((item) => typeof item === "number" ? item : songIndex(item))
        .filter((index) => index >= 0 && isPlayable(songs[index]))
        .filter((index) => {
            if(seen.has(index)) return false;
            seen.add(index);
            return true;
        });
}

function resetShuffleCycle(startIndex = currentSong){
    shuffleBag = shuffle(currentQueue.filter((index) => index !== startIndex));
    shuffleHistory = startIndex >= 0 ? [startIndex] : [];
    shuffleCursor = shuffleHistory.length - 1;
}

function setActiveQueue(queue, startIndex){
    currentQueue = normalizeQueue(queue);
    if(startIndex >= 0 && isPlayable(songs[startIndex]) && !currentQueue.includes(startIndex)){
        currentQueue.unshift(startIndex);
    }
    resetShuffleCycle(startIndex);
}

function ensureQueue(){
    if(!currentQueue.length){
        setActiveQueue(playableIndices(songs), currentSong);
    }
}

function getNextIndex(manual = false){
    if(!manual && repeatMode === "one" && currentSong >= 0) return currentSong;
    ensureQueue();
    if(!currentQueue.length) return -1;

    if(shuffleMode){
        if(shuffleCursor < shuffleHistory.length - 1){
            shuffleCursor += 1;
            return shuffleHistory[shuffleCursor];
        }

        if(!shuffleBag.length){
            // Новый круг начинается только после полного исчерпания текущей очереди.
            shuffleBag = shuffle(currentQueue.filter((index) => index !== currentSong));
        }

        if(!shuffleBag.length) return currentSong;
        const nextIndex = shuffleBag.shift();
        shuffleHistory = shuffleHistory.slice(0, shuffleCursor + 1);
        shuffleHistory.push(nextIndex);
        shuffleCursor = shuffleHistory.length - 1;

        if(shuffleHistory.length > 200){
            shuffleHistory.shift();
            shuffleCursor -= 1;
        }

        return nextIndex;
    }

    const position = currentQueue.indexOf(currentSong);
    return currentQueue[position < 0 || position === currentQueue.length - 1 ? 0 : position + 1];
}

// Preview the real queue without consuming tracks or changing shuffle history.
function upcomingCacheIndices(){
    if(currentSong < 0) return [];
    ensureQueue();
    const upcoming = [];
    if(repeatMode !== "one"){
        if(shuffleMode){
            const forward = shuffleHistory.slice(shuffleCursor + 1);
            if(!forward.length && !shuffleBag.length){
                shuffleBag = shuffle(currentQueue.filter(index => index !== currentSong));
            }
            upcoming.push(...forward, ...shuffleBag);
        }else{
            const position = currentQueue.indexOf(currentSong);
            for(let offset = 1; offset < currentQueue.length; offset++){
                upcoming.push(currentQueue[(Math.max(0,position) + offset) % currentQueue.length]);
            }
        }
    }
    // Next songs have priority over a second download of the currently streaming song.
    return [...new Set([...upcoming.filter(index => index !== currentSong).slice(0,3), currentSong])];
}

function scheduleAudioPrefetch(){
    clearTimeout(audioPrefetchTimer);
    if(audio.paused || currentSong < 0 || navigator.onLine === false || navigator.connection?.saveData) return;
    audioPrefetchTimer = setTimeout(() => {
        if(audio.paused || navigator.onLine === false || navigator.connection?.saveData) return;
        const worker = navigator.serviceWorker?.controller;
        if(!worker) return;
        const urls = upcomingCacheIndices().filter(index => isPlayable(songs[index]))
            .map(index => new URL(songs[index].audio, document.baseURI).href);
        try{ worker.postMessage({type:"MADEN_PREFETCH_AUDIO", urls}); }catch{}
    }, 4000);
}

function getPreviousIndex(){
    ensureQueue();
    if(!currentQueue.length) return -1;

    if(shuffleMode){
        if(shuffleCursor > 0){
            shuffleCursor -= 1;
            return shuffleHistory[shuffleCursor];
        }
        return currentSong;
    }

    const position = currentQueue.indexOf(currentSong);
    return currentQueue[position <= 0 ? currentQueue.length - 1 : position - 1];
}

function mediaArtworkType(path){
    const cleanPath = path.split("?")[0].toLowerCase();
    if(cleanPath.endsWith(".jpg") || cleanPath.endsWith(".jpeg")) return "image/jpeg";
    if(cleanPath.endsWith(".webp")) return "image/webp";
    return "image/png";
}

function updateMediaMetadata(song){
    if(!("mediaSession" in navigator) || !song) return;

    try{
        const artwork = song.cover ? [{
            src: new URL(song.cover, document.baseURI).href,
            sizes: "512x512",
            type: mediaArtworkType(song.cover)
        }] : [];

        navigator.mediaSession.metadata = new MediaMetadata({
            title: song.title || "MD·music",
            artist: song.artist || "MaDen",
            album: song.album || "MD·music",
            artwork
        });
    }catch(error){
        console.debug("Media Session metadata is unavailable", error);
    }
}

function updateMediaPlaybackState(state){
    if(!("mediaSession" in navigator)) return;
    try{
        navigator.mediaSession.playbackState = state;
    }catch{
        // Некоторые мобильные браузеры поддерживают metadata, но не playbackState.
    }
}

function updateMediaPosition(force = false){
    if(!("mediaSession" in navigator) || typeof navigator.mediaSession.setPositionState !== "function") return;
    if(!Number.isFinite(audio.duration) || audio.duration <= 0) return;

    const now = performance.now();
    if(!force && now - mediaPositionUpdatedAt < 1000) return;
    mediaPositionUpdatedAt = now;

    try{
        navigator.mediaSession.setPositionState({
            duration: audio.duration,
            playbackRate: audio.playbackRate || 1,
            position: Math.min(Math.max(audio.currentTime, 0), audio.duration)
        });
    }catch{
        // Игнорируем частичную реализацию API на старых устройствах.
    }
}

function setMediaAction(action, handler){
    try{
        navigator.mediaSession.setActionHandler(action, handler);
    }catch{
        // Поддерживаем только действия, доступные в конкретном браузере/ОС.
    }
}

function setupMediaSession(){
    if(!("mediaSession" in navigator)) return;

    setMediaAction("play", () => {
        const promise = audio.play();
        if(promise) promise.catch(() => {});
    });
    setMediaAction("pause", () => audio.pause());
    setMediaAction("stop", () => {
        audio.pause();
        audio.currentTime = 0;
        updateMediaPosition(true);
    });
    setMediaAction("nexttrack", () => {
        const nextIndex = getNextIndex(true);
        if(nextIndex >= 0) openSong(nextIndex, !audio.paused && !audio.ended, null, false);
    });
    setMediaAction("previoustrack", () => {
        if(audio.currentTime > 4){
            audio.currentTime = 0;
            updateMediaPosition(true);
            return;
        }
        const previousIndex = getPreviousIndex();
        if(previousIndex >= 0) openSong(previousIndex, !audio.paused && !audio.ended, null, false);
    });
    setMediaAction("seekbackward", (details) => {
        audio.currentTime = Math.max(0, audio.currentTime - (details.seekOffset || 10));
        updateMediaPosition(true);
    });
    setMediaAction("seekforward", (details) => {
        audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + (details.seekOffset || 10));
        updateMediaPosition(true);
    });
    setMediaAction("seekto", (details) => {
        if(!Number.isFinite(details.seekTime)) return;
        const target = Math.min(Math.max(details.seekTime, 0), audio.duration || details.seekTime);
        if(details.fastSeek && typeof audio.fastSeek === "function") audio.fastSeek(target);
        else audio.currentTime = target;
        updateMediaPosition(true);
    });
}

async function loadLyrics(song){
    if(!song) return "Текст песни скоро появится";
    const text = typeof lyrics !== "undefined" && typeof lyrics[song.id] === "string"
        ? lyrics[song.id].trim() : "";
    return text || "Текст песни скоро появится";
}

async function openLyricsView(){
    const song = songs[currentSong];
    if(!song) return;
    const requestedId = song.id;
    lyricsViewTitle.textContent = song.title;
    lyricsViewText.textContent = "Загрузка текста…";
    player.classList.add("hidden");
    lyricsView.classList.remove("hidden");
    const text = await loadLyrics(song);
    if(songs[currentSong]?.id === requestedId) lyricsViewText.textContent = text;
}

async function openSong(index, autoPlay = false, queue = null, showPlayer = true){
    const song = songs[index];
    if(!isPlayable(song)){
        showToast("🎵 Скоро будет");
        return;
    }

    if(queue) setActiveQueue(queue, index);
    else{
        ensureQueue();
        if(!currentQueue.includes(index)) setActiveQueue(playableIndices(songs), index);
    }

    currentSong = index;
    const request = ++playbackRequest;
    clearTimeout(audioPrefetchTimer);
    window.MaDenStats?.newTrack();
    if(!autoPlay) audio.pause();
    setMiniPlaying(false);

    // During an automatic transition, reuse the existing audio element and
    // start playback immediately, before updating artwork or the UI.
    try{
        audio.src = new URL(song.audio, document.baseURI).href;
    }catch{
        audio.src = song.audio;
    }
    if(autoPlay){
        const promise = audio.play();
        if(promise) promise.catch(() => {
            if(request !== playbackRequest) return;
            updateMediaPlaybackState("paused");
            if(document.visibilityState === "visible") showToast("Нажмите Play для воспроизведения");
        });
    }

    cover.src = song.cover;
    cover.alt = `Обложка: ${song.title}`;
    songTitle.textContent = song.title;
    songAlbum.textContent = song.album || song.artist || "MaDen";
    updatePlayerBackground(song);
    updatePlayerFavorite();
    updateMediaMetadata(song);

    progress.value = 0;
    miniPlayer.style.setProperty("--mini-progress", "0%");
    progress.max = 0;
    currentTime.textContent = "0:00";
    duration.textContent = "0:00";
    setPlayIcon(false);
    setCoverPlaying(false);
    if(showPlayer){
        player.classList.remove("hidden");
        lyricsView.classList.add("hidden");
    }else if(!lyricsView.classList.contains("hidden")){
        // Keep the lyrics screen open, but refresh it for the new track.
        openLyricsView();
    }
    updateMiniPlayer();

}

function startQueue(queue){
    const normalized = normalizeQueue(queue);
    if(!normalized.length){
        showToast("🎵 Здесь пока нет доступных песен");
        return;
    }

    const firstIndex = shuffleMode
        ? normalized[Math.floor(Math.random() * normalized.length)]
        : normalized[0];
    setActiveQueue(normalized, firstIndex);
    openSong(firstIndex, true);
}

function togglePlayback(){
    if(!audio.src){
        startQueue(playableIndices(songs));
        return;
    }

    if(audio.paused){
        const promise = audio.play();
        if(promise) promise.catch(() => {});
    }else{
        audio.pause();
    }
}

function updateRepeatButton(){
    repeatBtn.classList.toggle("active", repeatMode !== "off");
    repeatBadge.textContent = repeatMode === "one" ? "1" : "";
    repeatBtn.setAttribute(
        "aria-label",
        repeatMode === "off" ? "Повтор выключен" : repeatMode === "all" ? "Повтор очереди" : "Повтор одной песни"
    );
}

function formatTime(seconds){
    if(!Number.isFinite(seconds)) return "0:00";
    const minutes = Math.floor(seconds / 60);
    const rest = Math.floor(seconds % 60);
    return `${minutes}:${String(rest).padStart(2, "0")}`;
}

songsTab.addEventListener("click", showHome);
allSongsTab.addEventListener("click", () => openCatalog(false));
albumsTab.addEventListener("click", openAlbums);
favoritesTab.addEventListener("click", () => openCatalog(true));
$("backHomeFromAlbums").addEventListener("click", showHome);
$("backHomeFromCatalog").addEventListener("click", showHome);
$("backAlbums").addEventListener("click", openAlbums);
$("playAllHome").addEventListener("click", () => startQueue(homePlaybackQueue()));
playAlbum.addEventListener("click", () => startQueue(playableIndices(albumSongs(currentAlbum))));
$("shareAlbum").addEventListener("click", async () => {
    if(!currentAlbum) return;
    const title = currentAlbum;
    const url = new URL(document.baseURI);
    url.hash = albumHash(title);
    if(navigator.share){
        try { await navigator.share({title: title + " — MD·music", url: url.href}); return; }
        catch(error){ if(error?.name === "AbortError") return; }
    }
    try { await navigator.clipboard.writeText(url.href); showToast("Ссылка на альбом скопирована"); }
    catch { window.prompt("Скопируйте ссылку на альбом:", url.href); }
});
lumeyaEnter.addEventListener("click", enterLumeya);
songAlbum.addEventListener("click", () => {
    const song = songs[currentSong];
    if(song?.album){
        openAlbum(song.album);
        player.classList.add("hidden");
        updateMiniPlayer();
    }
});
miniAlbum.addEventListener("click", (event) => {
    event.stopPropagation();
    const song = songs[currentSong];
    if(song?.album) openAlbum(song.album);
});

document.querySelectorAll(".lumeya-word").forEach((button) => {
    button.setAttribute("aria-expanded", "false");
    button.addEventListener("click", () => {
        const open = button.classList.toggle("is-open");
        button.setAttribute("aria-expanded", String(open));
        button.querySelector(".lumeya-word-arrow").textContent = open ? "−" : "+";
    });
});

search.addEventListener("input", () => {
    if(catalogPage.classList.contains("hiddenPage")) openCatalog(false);
    else renderCatalog();
});
sortSongs.addEventListener("change", renderCatalog);

playBtn.addEventListener("click", togglePlayback);
miniPlay.addEventListener("click", togglePlayback);
$("miniFavorite").addEventListener("click", event => {
    event.stopPropagation();
    if(songs[currentSong]) toggleFavorite(songs[currentSong].id);
});
nextBtn.addEventListener("click", () => {
    const nextIndex = getNextIndex(true);
    if(nextIndex >= 0) openSong(nextIndex, !audio.paused && !audio.ended);
});
prevBtn.addEventListener("click", () => {
    const previousIndex = getPreviousIndex();
    if(previousIndex >= 0) openSong(previousIndex, !audio.paused && !audio.ended);
});

closePlayer.addEventListener("click", () => {
    player.classList.add("hidden");
    updateMiniPlayer();
});
miniOpen.addEventListener("click", () => player.classList.remove("hidden"));
// Animate the artwork and track text, never the dock or its controls.
let miniTrackAnimations = [];
function animateMiniTrack(direction){
    miniTrackAnimations.forEach(animation => animation.cancel());
    miniTrackAnimations = [];
    if(window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const distance = direction === "next" ? 20 : -20;
    for(const element of [miniCover, miniPlayer.querySelector(".mini-info")]){
        if(!element?.animate) continue;
        miniTrackAnimations.push(element.animate(
            [{transform:`translateX(${distance}px)`, opacity:.3},
             {transform:"translateX(0)", opacity:1}],
            {duration:230, easing:"cubic-bezier(.2,.75,.2,1)"}
        ));
    }
}
// Horizontal swipes on the mini-player change the queue without opening a screen.
let miniSwipe = null;
let suppressMiniClickUntil = 0;
miniPlayer.addEventListener("pointerdown", event => {
    if(!event.isPrimary){ miniSwipe = null; return; }
    // A new intentional tap must not be swallowed by the previous swipe.
    suppressMiniClickUntil = 0;
    if(event.pointerType !== "touch" && event.pointerType !== "pen") return;
    miniSwipe = {id:event.pointerId, x:event.clientX, y:event.clientY, axis:null};
});
miniPlayer.addEventListener("pointermove", event => {
    if(!miniSwipe || event.pointerId !== miniSwipe.id || miniSwipe.axis) return;
    const dx = Math.abs(event.clientX - miniSwipe.x);
    const dy = Math.abs(event.clientY - miniSwipe.y);
    if(Math.max(dx, dy) < 12) return;
    if(dx > dy * 1.35) miniSwipe.axis = "x";
    else if(dy > dx * 1.35) miniSwipe.axis = "y";
});
miniPlayer.addEventListener("pointercancel", event => {
    if(miniSwipe?.id === event.pointerId) miniSwipe = null;
});
miniPlayer.addEventListener("pointerup", event => {
    if(!miniSwipe || event.pointerId !== miniSwipe.id) return;
    const gesture = miniSwipe;
    miniSwipe = null;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    if(gesture.axis === "y" || Math.abs(dx) < 12 || Math.abs(dx) <= Math.abs(dy) * 1.35) return;
    // Suppress the synthesized click, including clicks on buttons inside the dock.
    suppressMiniClickUntil = performance.now() + 500;
    if(Math.abs(dx) < 48) return;
    const index = dx < 0 ? getNextIndex(true) : getPreviousIndex();
    if(index >= 0 && index !== currentSong){
        openSong(index, !audio.paused && !audio.ended, null, false);
        if(currentSong === index) animateMiniTrack(dx < 0 ? "next" : "previous");
    }
});
miniPlayer.addEventListener("click", event => {
    if(performance.now() >= suppressMiniClickUntil) return;
    suppressMiniClickUntil = 0;
    event.preventDefault();
    event.stopImmediatePropagation();
}, true);
miniPlayer.addEventListener("click", (event) => {
    if(event.target.closest("#miniPlay") || event.target.closest("#miniOpen")) return;
    player.classList.remove("hidden");
});
favoritePlayer.addEventListener("click", () => {
    if(songs[currentSong]) toggleFavorite(songs[currentSong].id);
});
wordsBtn.addEventListener("click", openLyricsView);
closeLyrics.addEventListener("click", () => {
    lyricsView.classList.add("hidden");
    player.classList.remove("hidden");
});

shuffleBtn.addEventListener("click", () => {
    shuffleMode = !shuffleMode;
    localStorage.setItem(SHUFFLE_KEY, String(shuffleMode));
    shuffleBtn.classList.toggle("active", shuffleMode);
    resetShuffleCycle(currentSong);
    scheduleAudioPrefetch();
    showToast(shuffleMode ? "🔀 Перемешивание без повторов" : "Обычный порядок");
});

repeatBtn.addEventListener("click", () => {
    repeatMode = repeatMode === "off" ? "all" : repeatMode === "all" ? "one" : "off";
    localStorage.setItem(REPEAT_KEY, repeatMode);
    updateRepeatButton();
    scheduleAudioPrefetch();
});

audio.addEventListener("play", () => {
    setPlayIcon(true);
    setCoverPlaying(true);
    updateMiniPlayer();
    updateMediaPlaybackState("playing");
});

audio.addEventListener("playing", () => {
    window.MaDenStats?.played(songs[currentSong]);
    scheduleAudioPrefetch();
    setMiniPlaying(true);
    updateMediaPlaybackState("playing");
});

audio.addEventListener("pause", () => {
    // The old track's terminal pause may arrive immediately before/after ended.
    if(audio.ended || !audio.paused) return;
    clearTimeout(audioPrefetchTimer);
    setPlayIcon(false);
    setCoverPlaying(false);
    setMiniPlaying(false);
    updateMiniPlayer();
    updateMediaPlaybackState("paused");
});

["waiting", "stalled", "seeking"].forEach((eventName) => {
    audio.addEventListener(eventName, () => setMiniPlaying(false));
});

audio.addEventListener("seeked", () => {
    if(!audio.paused) setMiniPlaying(true);
    updateMediaPosition(true);
});

audio.addEventListener("ended", () => {
    const nextIndex = getNextIndex();
    if(nextIndex >= 0) openSong(nextIndex, true, null, false);
    else{
        setCoverPlaying(false);
        setMiniPlaying(false);
        updateMediaPlaybackState("paused");
    }
});

audio.addEventListener("loadedmetadata", () => {
    progress.max = Math.floor(audio.duration) || 0;
    duration.textContent = formatTime(audio.duration);
    updateMediaPosition(true);
});

audio.addEventListener("durationchange", () => updateMediaPosition(true));
audio.addEventListener("ratechange", () => updateMediaPosition(true));
audio.addEventListener("timeupdate", () => {
    progress.value = Math.floor(audio.currentTime) || 0;
    currentTime.textContent = formatTime(audio.currentTime);
    const percent = Number.isFinite(audio.duration) && audio.duration > 0 ? Math.min(100, 100 * audio.currentTime / audio.duration) : 0;
    miniPlayer.style.setProperty("--mini-progress", `${percent}%`);
    updateMediaPosition(false);
});

audio.addEventListener("error", () => {
    clearTimeout(audioPrefetchTimer);
    updateMediaPlaybackState("paused");
    setCoverPlaying(false);
    setMiniPlaying(false);
    updateMiniPlayer();
    if(audio.src) showToast("Не удалось загрузить аудиофайл");
});

progress.addEventListener("input", () => {
    audio.currentTime = Number(progress.value);
    updateMediaPosition(true);
});

shuffleBtn.classList.toggle("active", shuffleMode);
updateRepeatButton();
setupMediaSession();
window.addEventListener("online", scheduleAudioPrefetch);
navigator.serviceWorker?.addEventListener("controllerchange", scheduleAudioPrefetch);
showHome(false);
document.addEventListener("visibilitychange", refreshHomeOnNewDay);
setInterval(refreshHomeOnNewDay, 60000);
player.classList.add("hidden");
lyricsView.classList.add("hidden");
miniPlayer.classList.add("hidden-mini");
setMiniPlaying(false);

// Timers do not wake a suspended iPhone; recheck when its app becomes visible.
window.addEventListener("online", checkUpdateInBackground);
document.addEventListener("visibilitychange", checkUpdateInBackground);
window.addEventListener("maden:listener-ready", checkUpdateInBackground);
setInterval(checkUpdateInBackground, UPDATE_RETRY_INTERVAL);
checkUpdateInBackground();
