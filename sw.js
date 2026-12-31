"use strict";
// Change BUILD whenever any shell file changes. Paths are relative to this Pages project.
const BUILD = "2.27.03-telegram-catalog-refresh-20270101";
const PREFIX = "madenmusic:" + encodeURIComponent(self.registration.scope) + ":";
const SHELL = PREFIX + "shell:" + BUILD;
const MEDIA = PREFIX + "assets:v1";
const AUDIO = PREFIX + "audio:v1";
const CORE = ["index.html", "style.css", "app.js", "visualizer.js", "songs.js", "lyrics.js", "stats.js", "manifest.json", "icon.svg", "icon-192.png", "icon-512.png"];
const absolute = path => new URL(path, self.registration.scope).href;
const coreURLs = new Set(CORE.map(absolute));
self.addEventListener("install", event => {
    event.waitUntil((async () => {
        // Fetch every required file before publishing the new cache.
        const entries = [];
        for(const path of CORE){
            const url = absolute(path);
            const versioned = new URL(url);
            versioned.searchParams.set("v", BUILD);
            const response = await fetch(new Request(versioned.href, {cache: "reload"}));
            if(!response.ok || response.type === "opaque") throw new Error("Missing shell: " + path);
            entries.push([url, new Response(await response.arrayBuffer(), {status: response.status, headers: response.headers})]);
        }
        const cache = await caches.open(SHELL);
        try{ await Promise.all(entries.map(([url, response]) => cache.put(url, response))); }
        catch(error){ await caches.delete(SHELL); throw error; }
        // No automatic skipWaiting: an open player keeps its current release.
    })());
});
self.addEventListener("activate", event => {
    event.waitUntil((async () => {
        for(const name of await caches.keys()){
            if(name.startsWith(PREFIX) && name !== SHELL && name !== MEDIA && name !== AUDIO) await caches.delete(name);
        }
        await self.clients.claim();
    })());
});
const AUDIO_LIMIT = 10;
const TRACK_MAX_BYTES = 24 * 1024 * 1024;
let pendingAudio = [];
let protectedAudio = [];
let audioJob = null;
function audioURL(value){
    try{
        const url = new URL(value, self.registration.scope);
        if(url.origin !== self.location.origin || !url.href.startsWith(self.registration.scope)) return null;
        const path = url.pathname.slice(new URL(self.registration.scope).pathname.length);
        return path.startsWith("songs/") && /\.mp3$/i.test(path) ? url.href : null;
    }catch{ return null; }
}
async function trimAudio(cache, protectedUrls, limit = AUDIO_LIMIT){
    const keys = await cache.keys();
    let excess = keys.length - limit;
    for(const key of keys){
        if(excess <= 0) break;
        if(!protectedUrls.includes(key.url) && await cache.delete(key)) excess--;
    }
}
async function prefetchAudio(){
    while(pendingAudio.length){
        const url = pendingAudio.shift();
        try{
            const cache = await caches.open(AUDIO);
            if(await cache.match(url)) continue;
            const response = await fetch(url, {credentials:"same-origin", priority:"low"});
            const type = response.headers.get("content-type") || "";
            const length = Number(response.headers.get("content-length"));
            if(response.status !== 200 || response.type === "opaque" || response.headers.has("content-range") || /^text\//i.test(type) || length > TRACK_MAX_BYTES) continue;
            const blob = await response.blob();
            if(!blob.size || blob.size > TRACK_MAX_BYTES) continue;
            const headers = new Headers(response.headers);
            headers.delete("content-encoding");
            headers.set("content-length", String(blob.size));
            headers.set("accept-ranges", "bytes");
            await trimAudio(cache, protectedAudio, AUDIO_LIMIT - 1);
            await cache.put(url, new Response(blob, {status:200, headers}));
            await trimAudio(cache, protectedAudio);
        }catch{ /* Download or storage errors never stop online streaming. */ }
    }
}
function startAudioPrefetch(urls){
    protectedAudio = [...new Set(urls.map(audioURL).filter(Boolean))].slice(0,4);
    pendingAudio = [...protectedAudio];
    if(!audioJob){
        audioJob = prefetchAudio().finally(() => { audioJob = null; });
    }
    return audioJob;
}
async function cachedAudio(request, url){
    let hit;
    try{ hit = await (await caches.open(AUDIO)).match(url); }catch{}
    if(!hit) return fetch(request);
    const range = request.headers.get("range");
    if(!range) return hit;
    const match = /^bytes=(\d*)-(\d*)$/i.exec(range.trim());
    if(!match || (!match[1] && !match[2])) return fetch(request);
    const blob = await hit.blob();
    const size = blob.size;
    let start, end;
    if(!match[1]){
        const suffix = Number(match[2]);
        start = Math.max(0,size - suffix);
        end = size - 1;
    }else{
        start = Number(match[1]);
        end = match[2] ? Math.min(Number(match[2]),size - 1) : size - 1;
    }
    if(!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || end < start){
        return new Response(null,{status:416,headers:{"Content-Range":"bytes */"+size}});
    }
    const headers = new Headers(hit.headers);
    headers.delete("content-encoding");
    headers.set("accept-ranges","bytes");
    headers.set("content-range",`bytes ${start}-${end}/${size}`);
    headers.set("content-length",String(end-start+1));
    return new Response(blob.slice(start,end+1),{status:206,headers});
}
self.addEventListener("message", event => {
    if(event.data?.type === "MADEN_SKIP_WAITING") event.waitUntil(self.skipWaiting());
    if(event.data?.type === "MADEN_PREFETCH_AUDIO" && Array.isArray(event.data.urls)){
        event.waitUntil(startAudioPrefetch(event.data.urls.filter(url => typeof url === "string").slice(0,4)));
    }
});
self.addEventListener("fetch", event => {
    const request = event.request;
    const url = new URL(request.url);
    if(request.method !== "GET" || url.origin !== self.location.origin || !url.href.startsWith(self.registration.scope)) return;
    // Uncached songs stream normally. Cached full files also answer byte-range requests.
    const trackUrl = audioURL(url.href);
    if(trackUrl){
        event.respondWith(cachedAudio(request, trackUrl));
        return;
    }
    if(request.headers.has("range") || request.destination === "audio") return;
    if(request.mode === "navigate" || coreURLs.has(url.origin + url.pathname)){
    event.respondWith((async () => {
        const cache = await caches.open(SHELL);
        const key = request.mode === "navigate"
            ? absolute("index.html")
            : url.origin + url.pathname;

        // Каталог песен и тексты всегда пытаемся получить свежими.
        if(url.pathname.endsWith("/songs.js") || url.pathname.endsWith("/lyrics.js")){
            try{
                const freshURL = new URL(request.url);
                freshURL.searchParams.set("md_catalog", String(Date.now()));
                const fresh = await fetch(freshURL.href, {cache: "no-store", credentials: "same-origin"});

                if(fresh.ok){
                    try { await cache.put(key, fresh.clone()); } catch {}
                    return fresh;
                }
            }catch{}

            return await cache.match(key) ||
                new Response("Offline", {status: 503});
        }

        return await cache.match(key) || fetch(request);
    })());
    return;
}
    const relative = url.pathname.slice(new URL(self.registration.scope).pathname.length);
    if(!relative.startsWith("covers/") && !relative.startsWith("lyrics/")) return;
    // Viewed covers and lyrics remain usable offline; audio is not downloaded in bulk.
    event.respondWith((async () => {
        const cache = await caches.open(MEDIA);
        try{
            const fresh = await fetch(request);
            if(!fresh.ok) throw new Error("Asset unavailable");
            try{
                await cache.put(request, fresh.clone());
                const keys = await cache.keys();
                for(const key of keys.slice(0, Math.max(0, keys.length - 180))) await cache.delete(key);
            }catch{ /* Storage quota must never prevent online viewing. */ }
            return fresh;
        }catch(error){
            const cached = await cache.match(request);
            return cached || new Response("Offline", {status: 503});
        }
    })());
});
